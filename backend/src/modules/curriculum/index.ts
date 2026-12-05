import { Router } from 'express';
import { z } from 'zod';
import type { ModuleContext } from '../../types.js';
import { hasTermRole, primaryRoleLabel, requireAuth } from '../../middleware/auth.js';
import { logAudit } from '../../utils/audit.js';
import { parseCsv } from '../../utils/csv.js';

const progressSchema = z.object({
  status: z.enum(['not_started', 'studying', 'needs_review', 'completed']),
});

const importCsvSchema = z.object({
  csv: z.string().min(10, 'CSV metni çok kısa.'),
  replace_existing: z.boolean().optional().default(false),
});

const dateRegex = /^(\d{4}-\d{2}-\d{2})?$/;
const examDateSchema = z.object({
  exam_start_date: z.string().trim().regex(dateRegex, 'Geçersiz başlangıç tarihi (YYYY-AA-GG).'),
  exam_end_date: z.string().trim().regex(dateRegex, 'Geçersiz bitiş tarihi (YYYY-AA-GG).').default(''),
});

const COURSE_PALETTE = [
  '#0F6B5E',
  '#C87D32',
  '#2A6F97',
  '#B83B3B',
  '#7A3E65',
  '#3B7A57',
  '#6B5B95',
];

const DAY_NAME_MAP: Record<string, number> = {
  '1': 1,
  pazartesi: 1,
  pzt: 1,
  '2': 2,
  sali: 2,
  salı: 2,
  sal: 2,
  '3': 3,
  carsamba: 3,
  çarşamba: 3,
  car: 3,
  çar: 3,
  '4': 4,
  persembe: 4,
  perşembe: 4,
  per: 4,
  '5': 5,
  cuma: 5,
  cum: 5,
  '6': 6,
  cumartesi: 6,
  cmt: 6,
  '7': 7,
  pazar: 7,
  paz: 7,
};

function parseDayOfWeek(dayRaw: string, lessonDate: string): number {
  const normalized = dayRaw.trim().toLowerCase();
  if (normalized && DAY_NAME_MAP[normalized]) {
    return DAY_NAME_MAP[normalized];
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(lessonDate)) {
    const d = new Date(`${lessonDate}T12:00:00Z`);
    if (!Number.isNaN(d.getTime())) {
      const jsDay = d.getUTCDay(); // 0=Pazar..6=Cumartesi
      return jsDay === 0 ? 7 : jsDay;
    }
  }
  return 1;
}

function parseBoolFlag(val: string | undefined, defaultVal: boolean): number {
  if (!val) return defaultVal ? 1 : 0;
  const v = val.trim().toLowerCase();
  if (['0', 'false', 'hayir', 'hayır', 'no', 'yok'].includes(v)) return 0;
  if (['1', 'true', 'evet', 'yes', 'var'].includes(v)) return 1;
  return defaultVal ? 1 : 0;
}

function normalizeTime(val: string | undefined): string {
  if (!val) return '';
  const m = val.trim().match(/^(\d{1,2})[:.](\d{2})$/);
  if (!m) return '';
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return '';
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function createCurriculumRouter({ db }: ModuleContext): Router {
  const router = Router();

  router.get('/terms', (_req, res) => {
    const terms = db
      .prepare(
        'SELECT id, code, name, kind, sort_order, exam_start_date, exam_end_date FROM terms ORDER BY sort_order ASC, id ASC'
      )
      .all();
    res.json({ terms });
  });

  router.get('/csv-template', (_req, res) => {
    const csv = [
      'week_number,day_of_week,lesson_date,start_time,end_time,course_name,title,lecture_hours,requires_qr,is_high_yield',
      '1,Pazartesi,2026-03-02,09:00,10:50,Kardiyoloji,"Akut Koroner Sendromlar, EKG Yorumu",2,1,1',
      '1,Salı,2026-03-03,11:00,11:50,Endokrinoloji,Diyabetik Ketoasidoz Yönetimi,1,1,1',
      '1,Çarşamba,2026-03-04,13:30,15:20,Genel Cerrahi,Akut Karın Değerlendirmesi,2,1,0',
    ].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="gelengi-ders-programi-sablon.csv"');
    res.send(csv);
  });

  router.get('/terms/:termId/syllabus', (req, res) => {
    const termId = Number(req.params.termId);
    const term = db
      .prepare('SELECT id, code, name, kind, sort_order, exam_start_date, exam_end_date FROM terms WHERE id = ?')
      .get(termId);
    if (!term) {
      return res.status(404).json({ error: 'Dönem veya staj bulunamadı.' });
    }

    const courses = db
      .prepare('SELECT id, term_id, name, color, sort_order FROM courses WHERE term_id = ? ORDER BY sort_order ASC, id ASC')
      .all(termId) as Array<{ id: number; term_id: number; name: string; color: string; sort_order: number }>;

    const userId = req.user?.id ?? null;
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const params: unknown[] = [userId ?? -1, termId];
    let searchSql = '';
    if (search) {
      const pat = `%${search}%`;
      searchSql =
        ' AND (t.title LIKE ? OR t.summary LIKE ? OR t.super_summary LIKE ? OR t.oral_summary LIKE ? OR t.oral_super_summary LIKE ? OR t.high_yield_traps LIKE ?)';
      params.push(pat, pat, pat, pat, pat, pat);
    }

    const topics = db
      .prepare(
        `
        SELECT
          t.id,
          t.course_id,
          t.week_number,
          t.day_of_week,
          t.schedule_order,
          t.lecture_hours,
          t.lesson_date,
          t.start_time,
          t.end_time,
          t.requires_qr,
          t.title,
          t.is_high_yield,
          t.updated_at,
          COALESCE(tp.status, 'not_started') AS progress_status
        FROM topics t
        JOIN courses c ON c.id = t.course_id
        LEFT JOIN topic_progress tp ON tp.topic_id = t.id AND tp.user_id = ?
        WHERE c.term_id = ?${searchSql}
        ORDER BY t.week_number ASC, t.day_of_week ASC, t.start_time ASC, t.schedule_order ASC, t.id ASC
      `
      )
      .all(...params);

    res.json({ term, courses, topics });
  });

  router.get('/search', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const termId = req.query.termId ? Number(req.query.termId) : null;
    if (q.length < 2) {
      return res.json({ topics: [], flashcards: [], oral_questions: [], extra_notes: [] });
    }
    const pat = `%${q}%`;
    const hasTerm = termId && !Number.isNaN(termId);

    const topics = db
      .prepare(
        `
        SELECT t.id, t.title, c.name AS course_name, tm.name AS term_name, t.week_number
        FROM topics t
        JOIN courses c ON c.id = t.course_id
        JOIN terms tm ON tm.id = c.term_id
        WHERE (t.title LIKE ? OR t.summary LIKE ? OR t.super_summary LIKE ? OR t.oral_summary LIKE ? OR t.oral_super_summary LIKE ?)
        ${hasTerm ? 'AND c.term_id = ?' : ''}
        ORDER BY t.is_high_yield DESC, t.id ASC
        LIMIT 8
      `
      )
      .all(...(hasTerm ? [pat, pat, pat, pat, pat, termId] : [pat, pat, pat, pat, pat]));

    const flashcards = db
      .prepare(
        `
        SELECT f.id, f.front, f.back, f.topic_id, d.name AS deck_name, d.term_id
        FROM flashcards f
        JOIN decks d ON d.id = f.deck_id
        WHERE (f.front LIKE ? OR f.back LIKE ? OR f.explanation LIKE ?)
        ${hasTerm ? 'AND d.term_id = ?' : ''}
        ORDER BY f.is_high_yield DESC, f.id ASC
        LIMIT 8
      `
      )
      .all(...(hasTerm ? [pat, pat, pat, termId] : [pat, pat, pat]));

    const oral_questions = db
      .prepare(
        `
        SELECT oq.id, oq.prompt, oq.model_answer, oq.topic_id, oq.examiner_surname, c.name AS course_name
        FROM oral_questions oq
        LEFT JOIN courses c ON c.id = oq.course_id
        WHERE (oq.prompt LIKE ? OR oq.model_answer LIKE ? OR oq.examiner_surname LIKE ?)
        ${hasTerm ? 'AND oq.term_id = ?' : ''}
        ORDER BY oq.is_high_yield DESC, oq.id ASC
        LIMIT 8
      `
      )
      .all(...(hasTerm ? [pat, pat, pat, termId] : [pat, pat, pat]));

    const extra_notes = db
      .prepare(
        `
        SELECT e.id, e.topic_id, e.category, e.content, e.author_label, t.title AS topic_title
        FROM extra_notes e
        JOIN topics t ON t.id = e.topic_id
        JOIN courses c ON c.id = t.course_id
        WHERE e.content LIKE ?
        ${hasTerm ? 'AND c.term_id = ?' : ''}
        ORDER BY e.upvotes DESC, e.id DESC
        LIMIT 8
      `
      )
      .all(...(hasTerm ? [pat, termId] : [pat]));

    res.json({ topics, flashcards, oral_questions, extra_notes });
  });

  router.get('/terms/:termId/offline-pack', (req, res) => {
    const termId = Number(req.params.termId);
    const term = db
      .prepare('SELECT id, code, name, kind, sort_order, exam_start_date, exam_end_date FROM terms WHERE id = ?')
      .get(termId);
    if (!term) {
      return res.status(404).json({ error: 'Dönem veya staj bulunamadı.' });
    }
    const courses = db
      .prepare('SELECT id, term_id, name, color, sort_order FROM courses WHERE term_id = ? ORDER BY sort_order ASC, id ASC')
      .all(termId);
    const topics = db
      .prepare(
        `
        SELECT
          t.*,
          c.name AS course_name,
          c.color AS course_color,
          c.term_id AS term_id,
          tm.name AS term_name,
          tm.kind AS term_kind,
          'not_started' AS progress_status
        FROM topics t
        JOIN courses c ON c.id = t.course_id
        JOIN terms tm ON tm.id = c.term_id
        WHERE c.term_id = ?
        ORDER BY t.week_number ASC, t.day_of_week ASC, t.start_time ASC, t.schedule_order ASC, t.id ASC
      `
      )
      .all(termId);

    res.json({
      term,
      courses,
      topics,
      generated_at: new Date().toISOString(),
    });
  });

  router.post('/terms/:termId/import-csv', requireAuth, (req, res) => {
    const termId = Number(req.params.termId);
    const term = db.prepare('SELECT id, name FROM terms WHERE id = ?').get(termId) as
      | { id: number; name: string }
      | undefined;
    if (!term) {
      return res.status(404).json({ error: 'Dönem veya staj bulunamadı.' });
    }
    if (!hasTermRole(req.user, termId, ['moderator'])) {
      return res.status(403).json({
        error: 'CSV ders programı içe aktarma yetkisi yalnız yönetici ve bu dönemin moderatörüne aittir.',
      });
    }

    const parsedBody = importCsvSchema.safeParse(req.body);
    if (!parsedBody.success) {
      return res.status(400).json({ error: parsedBody.error.issues[0]?.message || 'Geçersiz CSV.' });
    }

    const rows = parseCsv(parsedBody.data.csv);
    if (rows.length === 0) {
      return res.status(400).json({ error: 'CSV içinde içe aktarılacak geçerli satır bulunamadı.' });
    }

    let importedTopics = 0;
    let createdCourses = 0;
    let skippedRows = 0;

    const tx = db.transaction(() => {
      if (parsedBody.data.replace_existing) {
        db.prepare('DELETE FROM courses WHERE term_id = ?').run(termId);
      }

      const existingCourses = db
        .prepare('SELECT id, name FROM courses WHERE term_id = ?')
        .all(termId) as Array<{ id: number; name: string }>;
      const courseMap = new Map<string, number>();
      for (const c of existingCourses) {
        courseMap.set(c.name.trim().toLowerCase(), c.id);
      }

      const insertCourse = db.prepare(
        'INSERT INTO courses (term_id, name, color, sort_order) VALUES (?, ?, ?, ?)'
      );
      const insertTopic = db.prepare(`
        INSERT INTO topics (
          course_id, week_number, day_of_week, schedule_order, lecture_hours,
          lesson_date, start_time, end_time, requires_qr,
          title, is_high_yield
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      rows.forEach((r, idx) => {
        const title = (r.title || r.konu || r.ders_adi || '').trim();
        const courseName = (r.course_name || r.ders || r.brans || 'Genel').trim();
        if (!title) {
          skippedRows += 1;
          return;
        }

        const courseKey = courseName.toLowerCase();
        let courseId = courseMap.get(courseKey);
        if (!courseId) {
          const color = COURSE_PALETTE[courseMap.size % COURSE_PALETTE.length];
          const info = insertCourse.run(termId, courseName, color, courseMap.size + 1);
          courseId = Number(info.lastInsertRowid);
          courseMap.set(courseKey, courseId);
          createdCourses += 1;
        }

        const weekNumber = Math.max(1, Number.parseInt(r.week_number || r.hafta || '1', 10) || 1);
        const lessonDate = /^\d{4}-\d{2}-\d{2}$/.test((r.lesson_date || r.tarih || '').trim())
          ? (r.lesson_date || r.tarih).trim()
          : '';
        const dayOfWeek = parseDayOfWeek(r.day_of_week || r.gun || '', lessonDate);
        const startTime = normalizeTime(r.start_time || r.baslangic || '');
        const endTime = normalizeTime(r.end_time || r.bitis || '');
        const lectureHours = Math.max(1, Number.parseInt(r.lecture_hours || r.saat || '1', 10) || 1);
        const requiresQr = parseBoolFlag(r.requires_qr || r.qr, true);
        const isHighYield = parseBoolFlag(r.is_high_yield || r.high_yield, false);

        insertTopic.run(
          courseId,
          weekNumber,
          dayOfWeek,
          idx + 1,
          lectureHours,
          lessonDate,
          startTime,
          endTime,
          requiresQr,
          title,
          isHighYield
        );
        importedTopics += 1;
      });
    });

    tx();

    logAudit(db, {
      action: 'curriculum.csv_imported',
      actorId: req.user!.id,
      actorRole: primaryRoleLabel(req.user),
      targetType: 'term',
      targetId: termId,
      meta: { imported_topics: importedTopics, created_courses: createdCourses, skipped_rows: skippedRows },
    });

    res.status(201).json({
      imported_topics: importedTopics,
      created_courses: createdCourses,
      skipped_rows: skippedRows,
    });
  });

  router.get('/topics/:id', (req, res) => {
    const topicId = Number(req.params.id);
    const userId = req.user?.id ?? -1;

    const topic = db
      .prepare(
        `
        SELECT
          t.*,
          c.name AS course_name,
          c.color AS course_color,
          c.term_id AS term_id,
          tm.name AS term_name,
          tm.kind AS term_kind,
          COALESCE(tp.status, 'not_started') AS progress_status
        FROM topics t
        JOIN courses c ON c.id = t.course_id
        JOIN terms tm ON tm.id = c.term_id
        LEFT JOIN topic_progress tp ON tp.topic_id = t.id AND tp.user_id = ?
        WHERE t.id = ?
      `
      )
      .get(userId, topicId);

    if (!topic) {
      return res.status(404).json({ error: 'Konu bulunamadı.' });
    }

    const flashcards = db
      .prepare(
        `
        SELECT id, deck_id, topic_id, front, back, explanation, source_type, exam_year, is_high_yield, answer_status, verification_note
        FROM flashcards
        WHERE topic_id = ?
        ORDER BY is_high_yield DESC, id ASC
      `
      )
      .all(topicId);

    res.json({ topic, flashcards });
  });

  router.put('/topics/:id/progress', requireAuth, (req, res) => {
    const topicId = Number(req.params.id);
    const parsed = progressSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Geçersiz konu durumu.' });
    }

    const exists = db.prepare('SELECT id FROM topics WHERE id = ?').get(topicId);
    if (!exists) {
      return res.status(404).json({ error: 'Konu bulunamadı.' });
    }

    db.prepare(
      `
      INSERT INTO topic_progress (user_id, topic_id, status, updated_at)
      VALUES (?, ?, ?, datetime('now'))
      ON CONFLICT(user_id, topic_id) DO UPDATE SET
        status = excluded.status,
        updated_at = datetime('now')
    `
    ).run(req.user!.id, topicId, parsed.data.status);

    res.json({ ok: true, topic_id: topicId, status: parsed.data.status });
  });

  router.patch('/terms/:termId/exam-date', requireAuth, (req, res) => {
    const termId = Number(req.params.termId);
    if (!hasTermRole(req.user, termId, ['moderator'])) {
      return res.status(403).json({ error: 'Bu dönem için sınav tarihini yalnızca moderatör veya admin güncelleyebilir.' });
    }
    const parsed = examDateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Geçersiz sınav tarihi.' });
    }
    const existing = db.prepare('SELECT id FROM terms WHERE id = ?').get(termId);
    if (!existing) {
      return res.status(404).json({ error: 'Dönem veya staj bulunamadı.' });
    }

    const start = parsed.data.exam_start_date;
    const end = parsed.data.exam_end_date && start && parsed.data.exam_end_date >= start
      ? parsed.data.exam_end_date
      : '';

    db.prepare('UPDATE terms SET exam_start_date = ?, exam_end_date = ? WHERE id = ?').run(start, end, termId);

    logAudit(db, {
      action: 'curriculum.exam_date_updated',
      actorId: req.user!.id,
      actorRole: primaryRoleLabel(req.user!),
      targetType: 'term',
      targetId: termId,
      meta: { exam_start_date: start, exam_end_date: end },
    });

    const term = db
      .prepare('SELECT id, code, name, kind, sort_order, exam_start_date, exam_end_date FROM terms WHERE id = ?')
      .get(termId);
    res.json({ term });
  });

  return router;
}

import { Router } from 'express';
import { z } from 'zod';
import type { ModuleContext } from '../../types.js';
import { hasTermRole, primaryRoleLabel, requireAuth } from '../../middleware/auth.js';
import { logAudit } from '../../utils/audit.js';
import { getCourseAbbreviations } from '../../utils/abbreviations.js';
import { parseCsv } from '../../utils/csv.js';
import {
  annotateSyllabusSiblings,
  getSiblingGroup,
  pickHighestTopicStatus,
} from './siblings.js';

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

const timeFieldSchema = z.string().trim().max(10);

const updateTopicScheduleSchema = z.object({
  title: z.string().trim().min(2, 'Konu adı en az 2 karakter olmalı.').max(200).optional(),
  course_id: z.number().int().positive().optional(),
  week_number: z.number().int().min(1).max(52).optional(),
  day_of_week: z.number().int().min(1).max(7).optional(),
  lesson_date: z.string().trim().regex(dateRegex, 'Geçersiz ders tarihi (YYYY-AA-GG).').optional(),
  start_time: timeFieldSchema.optional(),
  end_time: timeFieldSchema.optional(),
  lecture_hours: z.number().int().min(1).max(12).optional(),
  requires_qr: z.boolean().optional(),
});

const swapTopicScheduleSchema = z.object({
  topic_a_id: z.number().int().positive(),
  topic_b_id: z.number().int().positive(),
});

const createTopicSchema = z.object({
  course_id: z.number().int().positive().optional(),
  course_name: z.string().trim().max(120).optional(),
  title: z.string().trim().min(2, 'Konu adı en az 2 karakter olmalı.').max(200),
  week_number: z.number().int().min(1).max(52).optional().default(1),
  day_of_week: z.number().int().min(1).max(7).optional(),
  lesson_date: z.string().trim().regex(dateRegex, 'Geçersiz ders tarihi (YYYY-AA-GG).').optional().default(''),
  start_time: timeFieldSchema.optional().default(''),
  end_time: timeFieldSchema.optional().default(''),
  lecture_hours: z.number().int().min(1).max(12).optional().default(1),
  requires_qr: z.boolean().optional().default(true),
  is_high_yield: z.boolean().optional().default(false),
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
      .all(...params) as Array<{
        id: number;
        title: string;
        progress_status: string;
      } & Record<string, unknown>>;

    const allTermTopics = search
      ? (db
          .prepare(
            `
            SELECT
              t.id,
              t.title,
              COALESCE(tp.status, 'not_started') AS progress_status
            FROM topics t
            JOIN courses c ON c.id = t.course_id
            LEFT JOIN topic_progress tp ON tp.topic_id = t.id AND tp.user_id = ?
            WHERE c.term_id = ?
          `
          )
          .all(userId ?? -1, termId) as Array<{
            id: number;
            title: string;
            progress_status: string;
          }>)
      : undefined;

    res.json({ term, courses, topics: annotateSyllabusSiblings(topics, allTermTopics) });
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
    const { canonicalId, siblingIds } = getSiblingGroup(db, topicId);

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
      .get(userId, canonicalId) as (Record<string, unknown> & { progress_status: string }) | undefined;

    if (!topic) {
      return res.status(404).json({ error: 'Konu bulunamadı.' });
    }

    const sibPlaceholders = siblingIds.map(() => '?').join(',');
    let progressStatus = topic.progress_status;
    if (userId > 0 && siblingIds.length > 1) {
      const progressRows = db
        .prepare(
          `SELECT status FROM topic_progress WHERE user_id = ? AND topic_id IN (${sibPlaceholders})`
        )
        .all(userId, ...siblingIds) as Array<{ status: string }>;
      if (progressRows.length > 0) {
        progressStatus = pickHighestTopicStatus(progressRows.map((r) => r.status));
      }
    }

    const flashcards = db
      .prepare(
        `
        SELECT id, deck_id, topic_id, front, back, explanation, source_type, exam_year, is_high_yield, answer_status, verification_note
        FROM flashcards
        WHERE topic_id IN (${sibPlaceholders})
        ORDER BY is_high_yield DESC, id ASC
      `
      )
      .all(...siblingIds);

    const abbreviations = getCourseAbbreviations(db, Number(topic.course_id), canonicalId);

    res.json({
      topic: {
        ...topic,
        progress_status: progressStatus,
        canonical_topic_id: canonicalId,
        sibling_topic_ids: siblingIds,
        abbreviations,
      },
      flashcards,
    });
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

    const { siblingIds } = getSiblingGroup(db, topicId);
    const upsertProgress = db.prepare(
      `
      INSERT INTO topic_progress (user_id, topic_id, status, updated_at)
      VALUES (?, ?, ?, datetime('now'))
      ON CONFLICT(user_id, topic_id) DO UPDATE SET
        status = excluded.status,
        updated_at = datetime('now')
    `
    );

    const tx = db.transaction(() => {
      for (const id of siblingIds) {
        upsertProgress.run(req.user!.id, id, parsed.data.status);
      }
    });
    tx();

    res.json({
      ok: true,
      topic_id: topicId,
      synced_topic_ids: siblingIds,
      status: parsed.data.status,
    });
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

  // Moderatör / Admin: Tek dersin tarih, saat, başlık veya branşını güncelle
  router.patch('/topics/:id/schedule', requireAuth, (req, res) => {
    const topicId = Number(req.params.id);
    const existing = db
      .prepare(
        `
        SELECT t.*, c.term_id
        FROM topics t
        JOIN courses c ON c.id = t.course_id
        WHERE t.id = ?
      `
      )
      .get(topicId) as
      | {
          id: number;
          course_id: number;
          term_id: number;
          title: string;
          week_number: number;
          day_of_week: number;
          lesson_date: string;
          start_time: string;
          end_time: string;
          lecture_hours: number;
          requires_qr: number;
        }
      | undefined;

    if (!existing) {
      return res.status(404).json({ error: 'Ders konusu bulunamadı.' });
    }
    if (!hasTermRole(req.user, existing.term_id, ['moderator'])) {
      return res.status(403).json({
        error: 'Ders programını düzenleme yetkisi yalnızca ilgili dönem moderatörüne veya admine aittir.',
      });
    }

    const parsed = updateTopicScheduleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Geçersiz ders programı verisi.' });
    }

    const data = parsed.data;
    let nextCourseId = existing.course_id;
    if (data.course_id !== undefined) {
      const targetCourse = db
        .prepare('SELECT id FROM courses WHERE id = ? AND term_id = ?')
        .get(data.course_id, existing.term_id);
      if (!targetCourse) {
        return res.status(400).json({ error: 'Seçilen ders/branş bu döneme ait değil.' });
      }
      nextCourseId = data.course_id;
    }

    const nextDate = data.lesson_date !== undefined ? data.lesson_date : existing.lesson_date;
    let nextDay = data.day_of_week !== undefined ? data.day_of_week : existing.day_of_week;
    if (data.lesson_date !== undefined && data.lesson_date && data.day_of_week === undefined) {
      nextDay = parseDayOfWeek('', data.lesson_date);
    }

    const nextStart =
      data.start_time !== undefined
        ? data.start_time === ''
          ? ''
          : normalizeTime(data.start_time) || existing.start_time
        : existing.start_time;
    const nextEnd =
      data.end_time !== undefined
        ? data.end_time === ''
          ? ''
          : normalizeTime(data.end_time) || existing.end_time
        : existing.end_time;
    const nextTitle = data.title !== undefined ? data.title : existing.title;
    const nextWeek = data.week_number !== undefined ? data.week_number : existing.week_number;
    const nextHours = data.lecture_hours !== undefined ? data.lecture_hours : existing.lecture_hours;
    const nextQr =
      data.requires_qr !== undefined ? (data.requires_qr ? 1 : 0) : existing.requires_qr;

    db.prepare(
      `
      UPDATE topics
      SET
        course_id = ?,
        title = ?,
        week_number = ?,
        day_of_week = ?,
        lesson_date = ?,
        start_time = ?,
        end_time = ?,
        lecture_hours = ?,
        requires_qr = ?,
        updated_at = datetime('now')
      WHERE id = ?
    `
    ).run(
      nextCourseId,
      nextTitle,
      nextWeek,
      nextDay,
      nextDate,
      nextStart,
      nextEnd,
      nextHours,
      nextQr,
      topicId
    );

    logAudit(db, {
      action: 'curriculum.topic_schedule_updated',
      actorId: req.user!.id,
      actorRole: primaryRoleLabel(req.user!),
      targetType: 'topic',
      targetId: topicId,
      meta: {
        lesson_date: nextDate,
        start_time: nextStart,
        end_time: nextEnd,
        week_number: nextWeek,
        day_of_week: nextDay,
      },
    });

    const updated = db.prepare('SELECT * FROM topics WHERE id = ?').get(topicId);
    res.json({ topic: updated });
  });

  // Moderatör / Admin: Aynı veya farklı saatteki iki dersin tarih ve saatini yer değiştir
  router.post('/topics/swap-schedule', requireAuth, (req, res) => {
    const parsed = swapTopicScheduleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Geçersiz takas isteği.' });
    }
    const { topic_a_id, topic_b_id } = parsed.data;
    if (topic_a_id === topic_b_id) {
      return res.status(400).json({ error: 'Takas için iki farklı ders seçilmelidir.' });
    }

    const getRow = db.prepare(
      `
      SELECT t.id, t.week_number, t.day_of_week, t.lesson_date, t.start_time, t.end_time, t.schedule_order, c.term_id
      FROM topics t
      JOIN courses c ON c.id = t.course_id
      WHERE t.id = ?
    `
    );
    const a = getRow.get(topic_a_id) as
      | {
          id: number;
          week_number: number;
          day_of_week: number;
          lesson_date: string;
          start_time: string;
          end_time: string;
          schedule_order: number;
          term_id: number;
        }
      | undefined;
    const b = getRow.get(topic_b_id) as typeof a;

    if (!a || !b) {
      return res.status(404).json({ error: 'Takas edilecek derslerden biri bulunamadı.' });
    }
    if (a.term_id !== b.term_id) {
      return res.status(400).json({ error: 'Yalnızca aynı dönem/staj içindeki dersler takas edilebilir.' });
    }
    if (!hasTermRole(req.user, a.term_id, ['moderator'])) {
      return res.status(403).json({
        error: 'Derslerin saatini değiştirme yetkisi yalnızca dönem moderatörüne veya admine aittir.',
      });
    }

    const updateSlot = db.prepare(
      `
      UPDATE topics
      SET week_number = ?, day_of_week = ?, lesson_date = ?, start_time = ?, end_time = ?, schedule_order = ?, updated_at = datetime('now')
      WHERE id = ?
    `
    );
    const tx = db.transaction(() => {
      updateSlot.run(b.week_number, b.day_of_week, b.lesson_date, b.start_time, b.end_time, b.schedule_order, a.id);
      updateSlot.run(a.week_number, a.day_of_week, a.lesson_date, a.start_time, a.end_time, a.schedule_order, b.id);
    });
    tx();

    logAudit(db, {
      action: 'curriculum.topics_swapped',
      actorId: req.user!.id,
      actorRole: primaryRoleLabel(req.user!),
      targetType: 'topic',
      targetId: a.id,
      meta: { topic_a_id: a.id, topic_b_id: b.id },
    });

    res.json({ ok: true, swapped: [a.id, b.id] });
  });

  // Moderatör / Admin: Programa yeni ders veya aynı saate 2. eşzamanlı ders ekle
  router.post('/terms/:termId/topics', requireAuth, (req, res) => {
    const termId = Number(req.params.termId);
    if (!hasTermRole(req.user, termId, ['moderator'])) {
      return res.status(403).json({
        error: 'Programa ders ekleme yetkisi yalnızca ilgili dönem moderatörüne veya admine aittir.',
      });
    }
    const term = db.prepare('SELECT id FROM terms WHERE id = ?').get(termId);
    if (!term) {
      return res.status(404).json({ error: 'Dönem veya staj bulunamadı.' });
    }

    const parsed = createTopicSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Geçersiz ders bilgisi.' });
    }
    const data = parsed.data;

    let courseId = data.course_id;
    if (courseId) {
      const c = db.prepare('SELECT id FROM courses WHERE id = ? AND term_id = ?').get(courseId, termId);
      if (!c) {
        return res.status(400).json({ error: 'Seçilen branş bu döneme ait değil.' });
      }
    } else {
      const cName = (data.course_name || 'Genel').trim();
      const existingCourse = db
        .prepare('SELECT id FROM courses WHERE term_id = ? AND LOWER(name) = LOWER(?)')
        .get(termId, cName) as { id: number } | undefined;
      if (existingCourse) {
        courseId = existingCourse.id;
      } else {
        const cntRow = db
          .prepare('SELECT COUNT(*) AS cnt FROM courses WHERE term_id = ?')
          .get(termId) as { cnt: number };
        const color = COURSE_PALETTE[cntRow.cnt % COURSE_PALETTE.length];
        const cInfo = db
          .prepare('INSERT INTO courses (term_id, name, color, sort_order) VALUES (?, ?, ?, ?)')
          .run(termId, cName, color, cntRow.cnt + 1);
        courseId = Number(cInfo.lastInsertRowid);
      }
    }

    const dayOfWeek =
      data.day_of_week !== undefined
        ? data.day_of_week
        : data.lesson_date
          ? parseDayOfWeek('', data.lesson_date)
          : 1;
    const startTime = data.start_time ? normalizeTime(data.start_time) : '';
    const endTime = data.end_time ? normalizeTime(data.end_time) : '';
    const maxOrder = db
      .prepare(
        'SELECT COALESCE(MAX(t.schedule_order), 0) AS mx FROM topics t JOIN courses c ON c.id = t.course_id WHERE c.term_id = ?'
      )
      .get(termId) as { mx: number };

    const info = db
      .prepare(
        `
        INSERT INTO topics (
          course_id, week_number, day_of_week, schedule_order, lecture_hours,
          lesson_date, start_time, end_time, requires_qr, title, is_high_yield
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
      )
      .run(
        courseId,
        data.week_number,
        dayOfWeek,
        maxOrder.mx + 1,
        data.lecture_hours,
        data.lesson_date,
        startTime,
        endTime,
        data.requires_qr ? 1 : 0,
        data.title,
        data.is_high_yield ? 1 : 0
      );

    const newTopicId = Number(info.lastInsertRowid);
    logAudit(db, {
      action: 'curriculum.topic_created',
      actorId: req.user!.id,
      actorRole: primaryRoleLabel(req.user!),
      targetType: 'topic',
      targetId: newTopicId,
      meta: {
        term_id: termId,
        lesson_date: data.lesson_date,
        start_time: startTime,
        end_time: endTime,
      },
    });

    const created = db.prepare('SELECT * FROM topics WHERE id = ?').get(newTopicId);
    res.status(201).json({ topic: created });
  });

  return router;
}

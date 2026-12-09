import { Router } from 'express';
import { z } from 'zod';
import type { ModuleContext } from '../../types.js';
import { computeSm2, expandSiblingTopicIds } from '../flashcards/index.js';

const scoreSchema = z.object({
  answers: z
    .array(
      z.object({
        question_id: z.number().int().positive(),
        matched_points: z.array(z.number().int().min(0)),
        elapsed_seconds: z.number().int().min(0).optional(),
      })
    )
    .min(1),
});

const reviewSchema = z.object({
  quality: z.number().int().min(1).max(4),
  prev_ease: z.number().optional(),
  prev_interval: z.number().int().optional(),
  prev_reps: z.number().int().optional(),
});

export function createOralRouter({ db }: ModuleContext): Router {
  const router = Router();

  router.get('/stats', (req, res) => {
    const rawTerm = req.query.term_id ?? req.query.termId;
    const rawCourse = req.query.course_id ?? req.query.courseId;
    const termId = rawTerm ? Number(rawTerm) : null;
    const courseId = rawCourse ? Number(rawCourse) : null;
    const userId = req.user?.id ?? -1;

    const clauses: string[] = ["t.kind = 'staj'"];
    const params: unknown[] = [userId];

    if (termId && !Number.isNaN(termId)) {
      const term = db.prepare('SELECT id, kind FROM terms WHERE id = ?').get(termId) as
        | { id: number; kind: string }
        | undefined;
      if (!term || term.kind !== 'staj') {
        return res.json({
          total: 0,
          reviewed_count: 0,
          new_count: 0,
          young_count: 0,
          mature_count: 0,
          due_today: 0,
          due_reviews: 0,
          due_tomorrow: 0,
          due_7d: 0,
          avg_ease: 2.5,
          upcoming_7d: Array.from({ length: 7 }, (_, idx) => ({
            day_offset: idx,
            label: idx === 0 ? 'Bugün' : idx === 1 ? 'Yarın' : `+${idx}g`,
            due_count: 0,
          })),
        });
      }
      clauses.push('oq.term_id = ?');
      params.push(termId);
    }
    if (courseId && !Number.isNaN(courseId)) {
      clauses.push('oq.course_id = ?');
      params.push(courseId);
    }

    const where = `WHERE ${clauses.join(' AND ')}`;
    const agg = db
      .prepare(
        `
        SELECT
          COUNT(oq.id) AS total,
          SUM(CASE WHEN r.oral_question_id IS NOT NULL THEN 1 ELSE 0 END) AS reviewed_count,
          SUM(CASE WHEN r.oral_question_id IS NULL THEN 1 ELSE 0 END) AS new_count,
          SUM(CASE WHEN r.oral_question_id IS NOT NULL AND r.interval_days < 21 THEN 1 ELSE 0 END) AS young_count,
          SUM(CASE WHEN r.oral_question_id IS NOT NULL AND r.interval_days >= 21 THEN 1 ELSE 0 END) AS mature_count,
          SUM(CASE WHEN r.oral_question_id IS NULL OR r.due_at <= datetime('now') THEN 1 ELSE 0 END) AS due_today,
          SUM(CASE WHEN r.oral_question_id IS NOT NULL AND r.due_at <= datetime('now') THEN 1 ELSE 0 END) AS due_reviews,
          SUM(CASE WHEN r.oral_question_id IS NOT NULL AND r.due_at > datetime('now') AND r.due_at <= datetime('now', '+1 day') THEN 1 ELSE 0 END) AS due_tomorrow,
          SUM(CASE WHEN r.oral_question_id IS NOT NULL AND r.due_at <= datetime('now', '+7 days') THEN 1 ELSE 0 END) AS due_7d,
          ROUND(AVG(CASE WHEN r.oral_question_id IS NOT NULL THEN r.ease_factor ELSE NULL END), 2) AS avg_ease
        FROM oral_questions oq
        JOIN terms t ON t.id = oq.term_id
        LEFT JOIN oral_reviews r ON r.oral_question_id = oq.id AND r.user_id = ?
        ${where}
      `
      )
      .get(...params) as {
      total: number;
      reviewed_count: number | null;
      new_count: number | null;
      young_count: number | null;
      mature_count: number | null;
      due_today: number | null;
      due_reviews: number | null;
      due_tomorrow: number | null;
      due_7d: number | null;
      avg_ease: number | null;
    };

    const scheduleRows = db
      .prepare(
        `
        SELECT
          CAST(MAX(0, MIN(6, julianday(date(r.due_at)) - julianday(date('now')))) AS INTEGER) AS day_offset,
          COUNT(*) AS cnt
        FROM oral_questions oq
        JOIN terms t ON t.id = oq.term_id
        JOIN oral_reviews r ON r.oral_question_id = oq.id AND r.user_id = ?
        ${where} AND date(r.due_at) <= date('now', '+6 days')
        GROUP BY day_offset
      `
      )
      .all(...params) as Array<{ day_offset: number; cnt: number }>;

    const countsByOffset = new Map(scheduleRows.map((r) => [r.day_offset, r.cnt]));
    const upcoming_7d = Array.from({ length: 7 }, (_, idx) => ({
      day_offset: idx,
      label: idx === 0 ? 'Bugün' : idx === 1 ? 'Yarın' : `+${idx}g`,
      due_count: countsByOffset.get(idx) ?? 0,
    }));

    res.json({
      total: agg.total || 0,
      reviewed_count: agg.reviewed_count || 0,
      new_count: agg.new_count || 0,
      young_count: agg.young_count || 0,
      mature_count: agg.mature_count || 0,
      due_today: agg.due_today || 0,
      due_reviews: agg.due_reviews || 0,
      due_tomorrow: agg.due_tomorrow || 0,
      due_7d: agg.due_7d || 0,
      avg_ease: agg.avg_ease ?? 2.5,
      upcoming_7d,
    });
  });

  router.get('/questions', (req, res) => {
    const termId = req.query.term_id ? Number(req.query.term_id) : null;
    const courseId = req.query.course_id ? Number(req.query.course_id) : null;
    const difficulty = typeof req.query.difficulty === 'string' ? req.query.difficulty : null;
    const examiner = typeof req.query.examiner === 'string' ? req.query.examiner.trim() : '';
    const studiedOnly = req.query.studiedOnly === 'true';
    const difficultOnly = req.query.difficultOnly === 'true';
    const topicIdsRaw = typeof req.query.topicIds === 'string' ? req.query.topicIds : null;

    const clauses: string[] = ["t.kind = 'staj'"];
    const params: unknown[] = [];

    if (termId && !Number.isNaN(termId)) {
      const term = db.prepare('SELECT id, kind FROM terms WHERE id = ?').get(termId) as
        | { id: number; kind: string }
        | undefined;
      if (!term || term.kind !== 'staj') {
        return res.json({ questions: [], examiners: [], staj_only: true });
      }
      clauses.push('oq.term_id = ?');
      params.push(termId);
    }
    if (courseId && !Number.isNaN(courseId)) {
      clauses.push('oq.course_id = ?');
      params.push(courseId);
    }

    const baseWhere = `WHERE ${clauses.join(' AND ')}`;
    const examinerRows = db
      .prepare(
        `
        SELECT DISTINCT oq.examiner_surname
        FROM oral_questions oq
        JOIN terms t ON t.id = oq.term_id
        ${baseWhere}
      `
      )
      .all(...params) as Array<{ examiner_surname: string }>;

    const examinerSet = new Set<string>();
    for (const r of examinerRows) {
      for (const part of (r.examiner_surname || '').split(',')) {
        const clean = part.trim();
        if (clean) examinerSet.add(clean);
      }
    }
    const examiners = Array.from(examinerSet).sort((a, b) => a.localeCompare(b, 'tr'));

    if (topicIdsRaw !== null) {
      const rawIds = topicIdsRaw
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
      if (rawIds.length === 0) {
        return res.json({ questions: [], examiners });
      }
      const ids = expandSiblingTopicIds(db, rawIds);
      clauses.push(`oq.topic_id IN (${ids.map(() => '?').join(',')})`);
      params.push(...ids);
    } else if (studiedOnly) {
      if (!req.user) {
        return res.json({ questions: [], examiners });
      }
      const completedRows = db
        .prepare("SELECT topic_id FROM topic_progress WHERE user_id = ? AND status = 'completed'")
        .all(req.user.id) as Array<{ topic_id: number }>;
      const rawIds = completedRows.map((r) => r.topic_id);
      if (rawIds.length === 0) {
        return res.json({ questions: [], examiners });
      }
      const ids = expandSiblingTopicIds(db, rawIds);
      clauses.push(`oq.topic_id IN (${ids.map(() => '?').join(',')})`);
      params.push(...ids);
    }

    if (difficulty && ['kolay', 'orta', 'zor'].includes(difficulty)) {
      clauses.push('oq.difficulty = ?');
      params.push(difficulty);
    }
    if (examiner) {
      clauses.push('oq.examiner_surname LIKE ?');
      params.push(`%${examiner}%`);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db
      .prepare(
        `
        SELECT
          oq.*,
          t.name AS term_name,
          c.name AS course_name,
          tp.title AS topic_title
        FROM oral_questions oq
        JOIN terms t ON t.id = oq.term_id
        LEFT JOIN courses c ON c.id = oq.course_id
        LEFT JOIN topics tp ON tp.id = oq.topic_id
        ${where}
        ORDER BY oq.is_high_yield DESC, oq.id ASC
      `
      )
      .all(...params) as Array<Record<string, unknown> & { expected_points_json: string }>;

    const questions = rows.map((r) => ({
      ...r,
      expected_points: JSON.parse(r.expected_points_json || '[]') as string[],
    }));

    res.json({ questions, examiners });
  });

  router.get('/study', (req, res) => {
    const termId = req.query.term_id ? Number(req.query.term_id) : null;
    const courseId = req.query.course_id ? Number(req.query.course_id) : null;
    const topicId = req.query.topic_id ? Number(req.query.topic_id) : null;
    const examiner = typeof req.query.examiner === 'string' ? req.query.examiner.trim() : '';
    const studiedOnly = req.query.studiedOnly === 'true';
    const difficultOnly = req.query.difficultOnly === 'true';
    const topicIdsRaw = typeof req.query.topicIds === 'string' ? req.query.topicIds : null;
    const includeAll = req.query.includeAll === 'true';
    const userId = req.user?.id ?? -1;

    const clauses: string[] = ["t.kind = 'staj'"];
    const params: unknown[] = [userId];

    if (termId && !Number.isNaN(termId)) {
      const term = db.prepare('SELECT id, kind FROM terms WHERE id = ?').get(termId) as
        | { id: number; kind: string }
        | undefined;
      if (!term || term.kind !== 'staj') {
        return res.json({ questions: [], staj_only: true });
      }
      clauses.push('oq.term_id = ?');
      params.push(termId);
    }
    if (courseId && !Number.isNaN(courseId)) {
      clauses.push('oq.course_id = ?');
      params.push(courseId);
    }
    if (topicId && !Number.isNaN(topicId)) {
      const ids = expandSiblingTopicIds(db, [topicId]);
      clauses.push(`oq.topic_id IN (${ids.map(() => '?').join(',')})`);
      params.push(...ids);
    }
    if (topicIdsRaw !== null) {
      const rawIds = topicIdsRaw
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
      if (rawIds.length === 0) {
        return res.json({ questions: [] });
      }
      const ids = expandSiblingTopicIds(db, rawIds);
      clauses.push(`oq.topic_id IN (${ids.map(() => '?').join(',')})`);
      params.push(...ids);
    } else if (studiedOnly) {
      if (!req.user) {
        return res.json({ questions: [] });
      }
      const completedRows = db
        .prepare("SELECT topic_id FROM topic_progress WHERE user_id = ? AND status = 'completed'")
        .all(req.user.id) as Array<{ topic_id: number }>;
      const rawIds = completedRows.map((r) => r.topic_id);
      if (rawIds.length === 0) {
        return res.json({ questions: [] });
      }
      const ids = expandSiblingTopicIds(db, rawIds);
      clauses.push(`oq.topic_id IN (${ids.map(() => '?').join(',')})`);
      params.push(...ids);
    }
    if (examiner) {
      clauses.push('oq.examiner_surname LIKE ?');
      params.push(`%${examiner}%`);
    }
    if (difficultOnly) {
      if (!req.user) {
        return res.json({ questions: [] });
      }
      clauses.push('r.oral_question_id IS NOT NULL AND (r.ease_factor < 2.1 OR r.interval_days <= 1)');
    }
    if (req.user && !includeAll && !difficultOnly) {
      clauses.push("(r.due_at IS NULL OR r.due_at <= datetime('now'))");
    }

    const where = `WHERE ${clauses.join(' AND ')}`;
    const rows = db
      .prepare(
        `
        SELECT
          oq.*,
          t.name AS term_name,
          c.name AS course_name,
          tp.title AS topic_title,
          COALESCE(r.ease_factor, 2.5) AS ease_factor,
          COALESCE(r.interval_days, 0) AS interval_days,
          COALESCE(r.repetitions, 0) AS repetitions,
          r.due_at
        FROM oral_questions oq
        JOIN terms t ON t.id = oq.term_id
        LEFT JOIN courses c ON c.id = oq.course_id
        LEFT JOIN topics tp ON tp.id = oq.topic_id
        LEFT JOIN oral_reviews r ON r.oral_question_id = oq.id AND r.user_id = ?
        ${where}
        ORDER BY oq.is_high_yield DESC, COALESCE(r.due_at, '1970-01-01') ASC, oq.id ASC
        LIMIT 80
      `
      )
      .all(...params) as Array<Record<string, unknown> & { expected_points_json: string }>;

    const questions = rows.map((r) => ({
      ...r,
      expected_points: JSON.parse(r.expected_points_json || '[]') as string[],
    }));

    res.json({ questions });
  });

  router.post('/questions/:id/review', (req, res) => {
    const questionId = Number(req.params.id);
    const parsed = reviewSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Geçersiz tekrar puanı.' });
    }

    const q = db.prepare('SELECT id FROM oral_questions WHERE id = ?').get(questionId);
    if (!q) {
      return res.status(404).json({ error: 'Sözlü sorusu bulunamadı.' });
    }

    let prevEase = parsed.data.prev_ease ?? 2.5;
    let prevInterval = parsed.data.prev_interval ?? 0;
    let prevReps = parsed.data.prev_reps ?? 0;

    if (req.user) {
      const existing = db
        .prepare(
          'SELECT ease_factor, interval_days, repetitions FROM oral_reviews WHERE user_id = ? AND oral_question_id = ?'
        )
        .get(req.user.id, questionId) as
        | { ease_factor: number; interval_days: number; repetitions: number }
        | undefined;
      if (existing) {
        prevEase = existing.ease_factor;
        prevInterval = existing.interval_days;
        prevReps = existing.repetitions;
      }
    }

    const next = computeSm2(parsed.data.quality, prevEase, prevInterval, prevReps);

    if (req.user) {
      db.prepare(
        `
        INSERT INTO oral_reviews (user_id, oral_question_id, ease_factor, interval_days, repetitions, due_at, last_reviewed_at)
        VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(user_id, oral_question_id) DO UPDATE SET
          ease_factor = excluded.ease_factor,
          interval_days = excluded.interval_days,
          repetitions = excluded.repetitions,
          due_at = excluded.due_at,
          last_reviewed_at = datetime('now')
      `
      ).run(req.user.id, questionId, next.ease_factor, next.interval_days, next.repetitions, next.due_at);

      db.prepare(
        `
        INSERT INTO study_activity_daily (user_id, activity_date, cards_reviewed, oral_reviewed, study_minutes)
        VALUES (?, date('now'), 0, 1, 0)
        ON CONFLICT(user_id, activity_date) DO UPDATE SET
          oral_reviewed = oral_reviewed + 1
      `
      ).run(req.user.id);

      if (parsed.data.quality === 1) {
        db.prepare(
          `
          INSERT INTO user_mistakes (user_id, item_type, item_id, wrong_count, resolved, last_wrong_at)
          VALUES (?, 'oral', ?, 1, 0, datetime('now'))
          ON CONFLICT(user_id, item_type, item_id) DO UPDATE SET
            wrong_count = wrong_count + 1,
            resolved = 0,
            last_wrong_at = datetime('now')
        `
        ).run(req.user.id, questionId);
      }
    }

    res.json({ oral_question_id: questionId, review: next });
  });

  router.post('/sessions/score', (req, res) => {
    const parsed = scoreSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Geçersiz oturum puan verisi.' });
    }

    let totalPoints = 0;
    let earnedPoints = 0;

    for (const ans of parsed.data.answers) {
      const q = db
        .prepare('SELECT expected_points_json, difficulty FROM oral_questions WHERE id = ?')
        .get(ans.question_id) as { expected_points_json: string; difficulty: string } | undefined;
      if (!q) continue;
      const expected = JSON.parse(q.expected_points_json || '[]') as string[];
      const count = Math.max(1, expected.length);
      const uniqueMatched = new Set(ans.matched_points.filter((idx) => idx >= 0 && idx < count));
      totalPoints += count;
      earnedPoints += uniqueMatched.size;
    }

    const percent = totalPoints > 0 ? Math.round((earnedPoints / totalPoints) * 100) : 0;
    const xp = earnedPoints * 15 + (percent >= 80 ? 25 : 0);

    res.json({
      total_expected: totalPoints,
      matched_count: earnedPoints,
      percent,
      xp_earned: xp,
    });
  });

  return router;
}

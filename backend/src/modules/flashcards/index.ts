import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { ModuleContext } from '../../types.js';
import { hasTermRole, primaryRoleLabel, requireAuth } from '../../middleware/auth.js';
import { logAudit } from '../../utils/audit.js';
import { parseExamPeriod } from '../../utils/examPeriod.js';
import { extractApkgCards } from './apkg.js';

const createCardSchema = z.object({
  deck_id: z.number().int().positive(),
  topic_id: z.number().int().positive().nullable().optional(),
  front: z.string().trim().min(2).max(2000),
  back: z.string().trim().min(1).max(2000),
  explanation: z.string().trim().max(3000).optional(),
  source_type: z.enum(['cikmis', 'ders', 'sozlu']).default('cikmis'),
  exam_year: z.number().int().min(1990).max(2100).nullable().optional(),
  exam_period: z.string().trim().max(40).optional(),
  similar_to_period: z.string().trim().max(40).optional(),
  source_deck_name: z.string().trim().max(120).optional(),
  is_high_yield: z.boolean().optional(),
});

const reviewSchema = z.object({
  quality: z.number().int().min(1).max(4), // 1: Tekrar, 2: Zor, 3: İyi, 4: Kolay
  prev_ease: z.number().optional(),
  prev_interval: z.number().int().optional(),
  prev_reps: z.number().int().optional(),
});

const verifySchema = z.object({
  answer_status: z.enum(['unverified', 'verified', 'disputed']),
  verification_note: z.string().trim().max(500).optional(),
});

const moveSchema = z.object({
  target_deck_id: z.number().int().positive(),
});

const importSchema = z.object({
  deck_id: z.number().int().positive(),
  cards: z
    .array(
      z.object({
        front: z.string().trim().min(1),
        back: z.string().trim().min(1),
        explanation: z.string().optional(),
        source_type: z.enum(['cikmis', 'ders', 'sozlu']).optional(),
        exam_year: z.number().int().nullable().optional(),
        exam_period: z.string().trim().max(40).optional(),
        similar_to_period: z.string().trim().max(40).optional(),
        source_deck_name: z.string().trim().max(120).optional(),
        is_high_yield: z.boolean().optional(),
      })
    )
    .min(1)
    .max(5000),
});

export function computeSm2(
  qualityChoice: number,
  prevEase = 2.5,
  prevInterval = 0,
  prevReps = 0
) {
  // 1..4 butonlarını SM-2 0..5 skalasına eşle: 1->1, 2->3, 3->4, 4->5
  const qMap: Record<number, number> = { 1: 1, 2: 3, 3: 4, 4: 5 };
  const q = qMap[qualityChoice] ?? 4;

  let reps = prevReps;
  let interval = prevInterval;
  let ease = prevEase;

  if (q < 3) {
    reps = 0;
    interval = 1;
  } else {
    if (reps === 0) {
      interval = 1;
    } else if (reps === 1) {
      interval = 6;
    } else {
      interval = Math.round(interval * ease);
    }
    reps += 1;
  }

  ease = Math.max(1.3, Number((ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))).toFixed(2)));
  const dueDate = new Date(Date.now() + interval * 24 * 60 * 60 * 1000).toISOString();

  return { ease_factor: ease, interval_days: interval, repetitions: reps, due_at: dueDate };
}

function csvEscape(val: string): string {
  if (/[",\n\r]/.test(val)) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

function stripTopicPartSuffix(title: string): string {
  return title
    .replace(/-(?:1|2|II|I)$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function expandSiblingTopicIds(db: ModuleContext['db'], baseTopicIds: number[]): number[] {
  if (baseTopicIds.length === 0) return [];
  const placeholders = baseTopicIds.map(() => '?').join(',');
  const baseTopics = db
    .prepare(
      `
      SELECT t.id, t.title, c.term_id
      FROM topics t
      JOIN courses c ON c.id = t.course_id
      WHERE t.id IN (${placeholders})
    `
    )
    .all(...baseTopicIds) as Array<{ id: number; title: string; term_id: number }>;

  if (baseTopics.length === 0) return baseTopicIds;

  const termIds = Array.from(new Set(baseTopics.map((t) => t.term_id)));
  const baseKeys = new Set(baseTopics.map((t) => stripTopicPartSuffix(t.title)));

  const termPlaceholders = termIds.map(() => '?').join(',');
  const termTopics = db
    .prepare(
      `
      SELECT t.id, t.title
      FROM topics t
      JOIN courses c ON c.id = t.course_id
      WHERE c.term_id IN (${termPlaceholders})
    `
    )
    .all(...termIds) as Array<{ id: number; title: string }>;

  const expanded = new Set<number>(baseTopicIds);
  for (const tp of termTopics) {
    if (baseKeys.has(stripTopicPartSuffix(tp.title))) {
      expanded.add(tp.id);
    }
  }
  return Array.from(expanded);
}

export function createFlashcardsRouter({ db }: ModuleContext): Router {
  const router = Router();

  router.get('/decks', (req, res) => {
    const termId = req.query.term_id ? Number(req.query.term_id) : null;
    const userId = req.user?.id ?? -1;

    const where = termId && !Number.isNaN(termId) ? 'WHERE d.term_id = ?' : '';
    const params = termId && !Number.isNaN(termId) ? [userId, termId] : [userId];

    const decks = db
      .prepare(
        `
        SELECT
          d.*,
          t.name AS term_name,
          COUNT(f.id) AS total_cards,
          SUM(CASE WHEN f.answer_status = 'verified' THEN 1 ELSE 0 END) AS verified_count,
          SUM(CASE WHEN f.answer_status = 'unverified' THEN 1 ELSE 0 END) AS unverified_count,
          SUM(CASE WHEN f.answer_status = 'disputed' THEN 1 ELSE 0 END) AS disputed_count,
          SUM(CASE WHEN f.id IS NOT NULL AND (r.due_at IS NULL OR r.due_at <= datetime('now')) THEN 1 ELSE 0 END) AS due_count
        FROM decks d
        JOIN terms t ON t.id = d.term_id
        LEFT JOIN flashcards f ON f.deck_id = d.id
        LEFT JOIN flashcard_reviews r ON r.flashcard_id = f.id AND r.user_id = ?
        ${where}
        GROUP BY d.id
        ORDER BY d.term_id ASC, d.id ASC
      `
      )
      .all(...params);

    res.json({ decks });
  });

  router.get('/stats', (req, res) => {
    const termId = req.query.termId ? Number(req.query.termId) : null;
    const deckId = req.query.deckId ? Number(req.query.deckId) : null;
    const userId = req.user?.id ?? -1;

    const clauses: string[] = [];
    const params: unknown[] = [userId];
    if (deckId && !Number.isNaN(deckId)) {
      clauses.push('f.deck_id = ?');
      params.push(deckId);
    }
    if (termId && !Number.isNaN(termId)) {
      clauses.push('d.term_id = ?');
      params.push(termId);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const agg = db
      .prepare(
        `
        SELECT
          COUNT(f.id) AS total,
          SUM(CASE WHEN r.flashcard_id IS NULL THEN 1 ELSE 0 END) AS new_count,
          SUM(CASE WHEN r.flashcard_id IS NOT NULL AND r.interval_days < 21 THEN 1 ELSE 0 END) AS young_count,
          SUM(CASE WHEN r.flashcard_id IS NOT NULL AND r.interval_days >= 21 THEN 1 ELSE 0 END) AS mature_count,
          SUM(CASE WHEN r.flashcard_id IS NULL OR r.due_at <= datetime('now') THEN 1 ELSE 0 END) AS due_today,
          SUM(CASE WHEN r.flashcard_id IS NOT NULL AND r.due_at <= datetime('now') THEN 1 ELSE 0 END) AS due_reviews,
          SUM(CASE WHEN r.flashcard_id IS NOT NULL AND r.due_at > datetime('now') AND r.due_at <= datetime('now', '+1 day') THEN 1 ELSE 0 END) AS due_tomorrow,
          SUM(CASE WHEN r.flashcard_id IS NOT NULL AND r.due_at <= datetime('now', '+7 days') THEN 1 ELSE 0 END) AS due_7d,
          ROUND(AVG(CASE WHEN r.flashcard_id IS NOT NULL THEN r.ease_factor ELSE NULL END), 2) AS avg_ease
        FROM flashcards f
        JOIN decks d ON d.id = f.deck_id
        LEFT JOIN flashcard_reviews r ON r.flashcard_id = f.id AND r.user_id = ?
        ${where}
      `
      )
      .get(...params) as {
      total: number;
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
        FROM flashcards f
        JOIN decks d ON d.id = f.deck_id
        JOIN flashcard_reviews r ON r.flashcard_id = f.id AND r.user_id = ?
        ${where ? `${where} AND` : 'WHERE'} date(r.due_at) <= date('now', '+6 days')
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

  router.get('/decks/:id/cards', (req, res) => {
    const deckId = Number(req.params.id);
    const deck = db
      .prepare(
        `
        SELECT d.*, t.name AS term_name
        FROM decks d
        JOIN terms t ON t.id = d.term_id
        WHERE d.id = ?
      `
      )
      .get(deckId);
    if (!deck) {
      return res.status(404).json({ error: 'Deste bulunamadı.' });
    }

    const userId = req.user?.id ?? -1;
    const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : null;
    const limit =
      rawLimit !== null && Number.isInteger(rawLimit) && rawLimit > 0
        ? Math.min(100, rawLimit)
        : null;
    const rawOffset = req.query.offset !== undefined ? Number(req.query.offset) : 0;
    const offset = Number.isInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;
    const statusFilter =
      typeof req.query.status === 'string' &&
      ['unverified', 'verified', 'disputed'].includes(req.query.status)
        ? req.query.status
        : null;
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

    const whereClauses: string[] = ['f.deck_id = ?'];
    const filterParams: unknown[] = [deckId];

    if (statusFilter) {
      whereClauses.push('f.answer_status = ?');
      filterParams.push(statusFilter);
    }
    if (search) {
      whereClauses.push('(f.front LIKE ? OR f.back LIKE ? OR f.explanation LIKE ?)');
      const pat = `%${search}%`;
      filterParams.push(pat, pat, pat);
    }

    const whereSql = `WHERE ${whereClauses.join(' AND ')}`;
    const countRow = db
      .prepare(`SELECT COUNT(*) AS cnt FROM flashcards f ${whereSql}`)
      .get(...filterParams) as { cnt: number };
    const total = countRow.cnt;

    const limitSql = limit !== null ? 'LIMIT ? OFFSET ?' : '';
    const queryParams =
      limit !== null ? [userId, ...filterParams, limit, offset] : [userId, ...filterParams];

    const cards = db
      .prepare(
        `
        SELECT
          f.*,
          tp_info.title AS topic_title,
          u.username AS verified_by_username,
          r.ease_factor,
          r.interval_days,
          r.repetitions,
          r.due_at,
          r.last_reviewed_at
        FROM flashcards f
        LEFT JOIN topics tp_info ON tp_info.id = f.topic_id
        LEFT JOIN users u ON u.id = f.verified_by
        LEFT JOIN flashcard_reviews r ON r.flashcard_id = f.id AND r.user_id = ?
        ${whereSql}
        ORDER BY f.is_high_yield DESC, f.id ASC
        ${limitSql}
      `
      )
      .all(...queryParams);

    const has_more = limit !== null ? offset + cards.length < total : false;

    res.json({ deck, cards, total, limit, offset, has_more });
  });

  router.post('/cards', requireAuth, (req, res) => {
    const parsed = createCardSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Geçersiz kart.' });
    }
    const data = parsed.data;
    const deck = db.prepare('SELECT id, term_id FROM decks WHERE id = ?').get(data.deck_id) as
      | { id: number; term_id: number }
      | undefined;

    if (!deck) {
      return res.status(404).json({ error: 'Deste bulunamadı.' });
    }
    if (!hasTermRole(req.user, deck.term_id, ['moderator', 'qa_checker'])) {
      return res.status(403).json({ error: 'Kart ekleme yetkisi moderatör ve çıkmış kontrol ekibine aittir.' });
    }

    const inferred = data.source_deck_name ? parseExamPeriod(data.source_deck_name) : { exam_period: '', similar_to_period: '' };
    const examPeriod = data.exam_period?.trim() || inferred.exam_period;
    const similarTo = data.similar_to_period?.trim() || inferred.similar_to_period;

    const info = db
      .prepare(
        `
        INSERT INTO flashcards (
          deck_id, topic_id, front, back, explanation, source_type, exam_year,
          exam_period, similar_to_period, is_high_yield, answer_status, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unverified', ?)
      `
      )
      .run(
        data.deck_id,
        data.topic_id ?? null,
        data.front,
        data.back,
        data.explanation ?? '',
        data.source_type,
        data.exam_year ?? null,
        examPeriod,
        similarTo,
        data.is_high_yield ? 1 : 0,
        req.user!.id
      );

    const cardId = Number(info.lastInsertRowid);
    logAudit(db, {
      action: 'flashcard.created',
      actorId: req.user!.id,
      actorRole: primaryRoleLabel(req.user),
      targetType: 'flashcard',
      targetId: cardId,
    });

    const card = db.prepare('SELECT * FROM flashcards WHERE id = ?').get(cardId);
    res.status(201).json({ card });
  });

  router.get('/study', (req, res) => {
    const deckId = req.query.deckId ? Number(req.query.deckId) : null;
    const termId = req.query.termId ? Number(req.query.termId) : null;
    const highYieldOnly = req.query.highYield === 'true';
    const studiedOnly = req.query.studiedOnly === 'true';
    const difficultOnly = req.query.difficultOnly === 'true';
    const includeAll = req.query.includeAll === 'true';
    const shouldShuffle =
      req.query.shuffle === 'true' || Boolean(termId && !Number.isNaN(termId)) || studiedOnly;
    const topicIdsRaw = typeof req.query.topicIds === 'string' ? req.query.topicIds : null;
    const excludeIdsRaw = typeof req.query.excludeIds === 'string' ? req.query.excludeIds : '';
    const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : 120;
    const limit =
      Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(120, rawLimit) : 120;
    const userId = req.user?.id ?? -1;

    const clauses: string[] = [];
    const whereParams: unknown[] = [];

    if (deckId && !Number.isNaN(deckId)) {
      clauses.push('f.deck_id = ?');
      whereParams.push(deckId);
    }
    if (termId && !Number.isNaN(termId)) {
      clauses.push('d.term_id = ?');
      whereParams.push(termId);
    }
    if (highYieldOnly) {
      clauses.push('f.is_high_yield = 1');
    }

    const excludeIds = excludeIdsRaw
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0);
    if (excludeIds.length > 0) {
      clauses.push(`f.id NOT IN (${excludeIds.map(() => '?').join(',')})`);
      whereParams.push(...excludeIds);
    }

    if (topicIdsRaw !== null) {
      const rawIds = topicIdsRaw
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
      if (rawIds.length === 0) {
        return res.json({ cards: [], total_matching: 0, has_more: false });
      }
      const ids = expandSiblingTopicIds(db, rawIds);
      clauses.push(`f.topic_id IN (${ids.map(() => '?').join(',')})`);
      whereParams.push(...ids);
    } else if (studiedOnly) {
      if (!req.user) {
        return res.json({ cards: [], total_matching: 0, has_more: false });
      }
      const completedRows = db
        .prepare("SELECT topic_id FROM topic_progress WHERE user_id = ? AND status = 'completed'")
        .all(req.user.id) as Array<{ topic_id: number }>;
      const rawIds = completedRows.map((r) => r.topic_id);
      if (rawIds.length === 0) {
        return res.json({ cards: [], total_matching: 0, has_more: false });
      }
      const ids = expandSiblingTopicIds(db, rawIds);
      clauses.push(`f.topic_id IN (${ids.map(() => '?').join(',')})`);
      whereParams.push(...ids);
    }

    if (difficultOnly) {
      if (!req.user) {
        return res.json({ cards: [], total_matching: 0, has_more: false });
      }
      clauses.push('r.flashcard_id IS NOT NULL AND (r.ease_factor < 2.1 OR r.interval_days <= 1)');
    }

    if (req.user && !includeAll && !difficultOnly) {
      clauses.push("(r.due_at IS NULL OR r.due_at <= datetime('now'))");
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const orderSql = shouldShuffle
      ? 'ORDER BY RANDOM()'
      : "ORDER BY f.is_high_yield DESC, COALESCE(r.due_at, '1970-01-01') ASC, f.id ASC";

    const countRow = db
      .prepare(
        `
        SELECT COUNT(*) AS cnt
        FROM flashcards f
        JOIN decks d ON d.id = f.deck_id
        LEFT JOIN flashcard_reviews r ON r.flashcard_id = f.id AND r.user_id = ?
        ${where}
      `
      )
      .get(userId, ...whereParams) as { cnt: number };
    const total_matching = countRow.cnt;

    const cards = db
      .prepare(
        `
        SELECT
          f.*,
          d.name AS deck_name,
          d.term_id AS term_id,
          tp_info.title AS topic_title,
          COALESCE(r.ease_factor, 2.5) AS ease_factor,
          COALESCE(r.interval_days, 0) AS interval_days,
          COALESCE(r.repetitions, 0) AS repetitions,
          r.due_at
        FROM flashcards f
        JOIN decks d ON d.id = f.deck_id
        LEFT JOIN topics tp_info ON tp_info.id = f.topic_id
        LEFT JOIN flashcard_reviews r ON r.flashcard_id = f.id AND r.user_id = ?
        ${where}
        ${orderSql}
        LIMIT ?
      `
      )
      .all(userId, ...whereParams, limit);

    const has_more = cards.length < total_matching;

    res.json({ cards, total_matching, has_more });
  });

  router.post('/cards/:id/review', (req, res) => {
    const cardId = Number(req.params.id);
    const parsed = reviewSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Geçersiz tekrar puanı.' });
    }

    const card = db.prepare('SELECT id FROM flashcards WHERE id = ?').get(cardId);
    if (!card) {
      return res.status(404).json({ error: 'Kart bulunamadı.' });
    }

    let prevEase = parsed.data.prev_ease ?? 2.5;
    let prevInterval = parsed.data.prev_interval ?? 0;
    let prevReps = parsed.data.prev_reps ?? 0;

    if (req.user) {
      const existing = db
        .prepare('SELECT ease_factor, interval_days, repetitions FROM flashcard_reviews WHERE user_id = ? AND flashcard_id = ?')
        .get(req.user.id, cardId) as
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
        INSERT INTO flashcard_reviews (user_id, flashcard_id, ease_factor, interval_days, repetitions, due_at, last_reviewed_at)
        VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(user_id, flashcard_id) DO UPDATE SET
          ease_factor = excluded.ease_factor,
          interval_days = excluded.interval_days,
          repetitions = excluded.repetitions,
          due_at = excluded.due_at,
          last_reviewed_at = datetime('now')
      `
      ).run(req.user.id, cardId, next.ease_factor, next.interval_days, next.repetitions, next.due_at);

      db.prepare(
        `
        INSERT INTO study_activity_daily (user_id, activity_date, cards_reviewed, oral_reviewed, study_minutes)
        VALUES (?, date('now'), 1, 0, 0)
        ON CONFLICT(user_id, activity_date) DO UPDATE SET
          cards_reviewed = cards_reviewed + 1
      `
      ).run(req.user.id);

      if (parsed.data.quality === 1) {
        db.prepare(
          `
          INSERT INTO user_mistakes (user_id, item_type, item_id, wrong_count, resolved, last_wrong_at)
          VALUES (?, 'flashcard', ?, 1, 0, datetime('now'))
          ON CONFLICT(user_id, item_type, item_id) DO UPDATE SET
            wrong_count = wrong_count + 1,
            resolved = 0,
            last_wrong_at = datetime('now')
        `
        ).run(req.user.id, cardId);
      }
    }

    res.json({ flashcard_id: cardId, review: next });
  });

  router.patch('/cards/:id/verify', requireAuth, (req, res) => {
    const cardId = Number(req.params.id);
    const parsed = verifySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Geçersiz doğrulama durumu.' });
    }

    const row = db
      .prepare(
        `
        SELECT f.id, d.term_id
        FROM flashcards f
        JOIN decks d ON d.id = f.deck_id
        WHERE f.id = ?
      `
      )
      .get(cardId) as { id: number; term_id: number } | undefined;

    if (!row) {
      return res.status(404).json({ error: 'Kart bulunamadı.' });
    }
    if (!hasTermRole(req.user, row.term_id, ['qa_checker', 'moderator'])) {
      return res.status(403).json({
        error: 'Cevap kontrol yetkisi yalnız bu dönemin çıkmış kontrol ekibine ve moderatörüne aittir.',
      });
    }

    db.prepare(
      `
      UPDATE flashcards
      SET
        answer_status = ?,
        verified_by = ?,
        verified_at = datetime('now'),
        verification_note = ?
      WHERE id = ?
    `
    ).run(parsed.data.answer_status, req.user!.id, parsed.data.verification_note ?? '', cardId);

    logAudit(db, {
      action: `flashcard.verify_${parsed.data.answer_status}`,
      actorId: req.user!.id,
      actorRole: primaryRoleLabel(req.user),
      targetType: 'flashcard',
      targetId: cardId,
    });

    const updated = db
      .prepare('SELECT f.*, u.username AS verified_by_username FROM flashcards f LEFT JOIN users u ON u.id = f.verified_by WHERE f.id = ?')
      .get(cardId);
    res.json({ card: updated });
  });

  router.patch('/cards/:id/move', requireAuth, (req, res) => {
    const cardId = Number(req.params.id);
    const parsed = moveSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Geçersiz hedef deste.' });
    }

    const row = db
      .prepare(
        `
        SELECT f.id, f.deck_id AS old_deck_id, d.term_id
        FROM flashcards f
        JOIN decks d ON d.id = f.deck_id
        WHERE f.id = ?
      `
      )
      .get(cardId) as { id: number; old_deck_id: number; term_id: number } | undefined;

    if (!row) {
      return res.status(404).json({ error: 'Kart bulunamadı.' });
    }
    if (!hasTermRole(req.user, row.term_id, ['qa_checker', 'moderator'])) {
      return res.status(403).json({ error: 'Deste değiştirme yetkisi yalnız moderatör ve kontrol ekibine aittir.' });
    }

    const targetDeck = db.prepare('SELECT id FROM decks WHERE id = ?').get(parsed.data.target_deck_id);
    if (!targetDeck) {
      return res.status(404).json({ error: 'Hedef deste bulunamadı.' });
    }

    db.prepare('UPDATE flashcards SET deck_id = ? WHERE id = ?').run(parsed.data.target_deck_id, cardId);

    logAudit(db, {
      action: 'flashcard.moved_deck',
      actorId: req.user!.id,
      actorRole: primaryRoleLabel(req.user),
      targetType: 'flashcard',
      targetId: cardId,
      meta: { from_deck: row.old_deck_id, to_deck: parsed.data.target_deck_id },
    });

    const updated = db.prepare('SELECT * FROM flashcards WHERE id = ?').get(cardId);
    res.json({ card: updated });
  });

  router.get('/export', (req, res) => {
    const format = typeof req.query.format === 'string' ? req.query.format : 'anki_tsv';
    const deckId = req.query.deckId ? Number(req.query.deckId) : null;
    const userId = req.user?.id ?? -1;

    const where = deckId && !Number.isNaN(deckId) ? 'WHERE f.deck_id = ?' : '';
    const params = deckId && !Number.isNaN(deckId) ? [userId, deckId] : [userId];

    const rows = db
      .prepare(
        `
        SELECT
          f.id,
          f.front,
          f.back,
          f.explanation,
          f.source_type,
          f.exam_year,
          f.is_high_yield,
          f.answer_status,
          d.name AS deck_name,
          COALESCE(r.ease_factor, 2.5) AS ease_factor,
          COALESCE(r.interval_days, 0) AS interval_days,
          COALESCE(r.repetitions, 0) AS repetitions,
          COALESCE(r.due_at, '') AS due_at,
          COALESCE(r.last_reviewed_at, '') AS last_reviewed_at
        FROM flashcards f
        JOIN decks d ON d.id = f.deck_id
        LEFT JOIN flashcard_reviews r ON r.flashcard_id = f.id AND r.user_id = ?
        ${where}
        ORDER BY d.id ASC, f.id ASC
      `
      )
      .all(...params) as Array<{
      id: number;
      front: string;
      back: string;
      explanation: string;
      source_type: string;
      exam_year: number | null;
      is_high_yield: number;
      answer_status: string;
      deck_name: string;
      ease_factor: number;
      interval_days: number;
      repetitions: number;
      due_at: string;
      last_reviewed_at: string;
    }>;

    if (format === 'json') {
      res.setHeader('Content-Disposition', 'attachment; filename="gelengi-flashcards.json"');
      return res.json({
        exported_at: new Date().toISOString(),
        algorithm: 'sm2',
        count: rows.length,
        cards: rows,
      });
    }

    if (format === 'csv') {
      const header = [
        'id',
        'deck',
        'front',
        'back',
        'explanation',
        'source_type',
        'answer_status',
        'ease_factor',
        'interval_days',
        'repetitions',
        'due_at',
      ].join(',');
      const lines = rows.map((r) =>
        [
          r.id,
          csvEscape(r.deck_name),
          csvEscape(r.front),
          csvEscape(r.back),
          csvEscape(r.explanation),
          r.source_type,
          r.answer_status,
          r.ease_factor,
          r.interval_days,
          r.repetitions,
          csvEscape(r.due_at),
        ].join(',')
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="gelengi-flashcards.csv"');
      return res.send([header, ...lines].join('\n'));
    }

    if (format === 'md') {
      const mdLines = ['# Gelengi Flashcard Dışa Aktarımı', ''];
      for (const r of rows) {
        mdLines.push(`## ${r.deck_name} (#${r.id})`);
        mdLines.push(`**Soru:** ${r.front}`);
        mdLines.push(`**Cevap:** ${r.back}`);
        if (r.explanation) mdLines.push(`**Açıklama:** ${r.explanation}`);
        mdLines.push(
          `**Durum:** ${r.answer_status} | **SM-2:** tekrar=${r.repetitions}, aralık=${r.interval_days}g, kolaylık=${r.ease_factor}`
        );
        mdLines.push('');
      }
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="gelengi-flashcards.md"');
      return res.send(mdLines.join('\n'));
    }

    // Varsayılan: Anki TSV (Anki'nin doğrudan içe aktarabildiği tab ayrılmış format + etiketler + SM-2 ilerleme notu)
    const tsvHeaders = [
      '#separator:tab',
      '#html:true',
      '#tags column:4',
    ];
    const tsvRows = rows.map((r) => {
      const clean = (s: string) => s.replace(/\t/g, ' ').replace(/\r?\n/g, '<br>');
      const backWithMeta = [
        clean(r.back),
        r.explanation ? `<br><small>${clean(r.explanation)}</small>` : '',
        `<br><small>[Gelengi SM-2: tekrar=${r.repetitions}, aralik=${r.interval_days}g, ease=${r.ease_factor}${r.due_at ? `, due=${r.due_at}` : ''}]</small>`,
      ].join('');
      const tags = [
        'gelengi',
        r.source_type,
        r.answer_status,
        r.is_high_yield ? 'high_yield' : '',
        r.exam_year ? `yil_${r.exam_year}` : '',
      ]
        .filter(Boolean)
        .join(' ');
      return `${clean(r.front)}\t${backWithMeta}\t${clean(r.deck_name)}\t${tags}`;
    });

    res.setHeader('Content-Type', 'text/tab-separated-values; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="gelengi-anki.tsv"');
    return res.send([...tsvHeaders, ...tsvRows].join('\n'));
  });

  router.post('/import', requireAuth, (req, res) => {
    const parsed = importSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Geçersiz içe aktarma verisi.' });
    }
    const { deck_id, cards } = parsed.data;
    const deck = db.prepare('SELECT id, term_id FROM decks WHERE id = ?').get(deck_id) as
      | { id: number; term_id: number }
      | undefined;
    if (!deck) {
      return res.status(404).json({ error: 'Deste bulunamadı.' });
    }
    if (!hasTermRole(req.user, deck.term_id, ['moderator', 'qa_checker'])) {
      return res.status(403).json({ error: 'Toplu içe aktarma yetkisi moderatör ve kontrol ekibine aittir.' });
    }

    const insertStmt = db.prepare(
      `
      INSERT INTO flashcards (
        deck_id, front, back, explanation, source_type, exam_year,
        exam_period, similar_to_period, is_high_yield, answer_status, created_by
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unverified', ?)
    `
    );

    const tx = db.transaction(() => {
      for (const c of cards) {
        const inf = c.source_deck_name
          ? parseExamPeriod(c.source_deck_name)
          : { exam_period: '', similar_to_period: '' };
        insertStmt.run(
          deck_id,
          c.front,
          c.back,
          c.explanation ?? '',
          c.source_type ?? 'cikmis',
          c.exam_year ?? null,
          c.exam_period?.trim() || inf.exam_period,
          c.similar_to_period?.trim() || inf.similar_to_period,
          c.is_high_yield ? 1 : 0,
          req.user!.id
        );
      }
    });
    tx();

    logAudit(db, {
      action: 'flashcard.imported',
      actorId: req.user!.id,
      actorRole: primaryRoleLabel(req.user),
      targetType: 'deck',
      targetId: deck_id,
      meta: { count: cards.length },
    });

    res.status(201).json({ imported: cards.length });
  });

  const apkgUpload = multer({
    dest: os.tmpdir(),
    limits: { fileSize: 80 * 1024 * 1024 },
  });

  router.post('/import-apkg', requireAuth, apkgUpload.single('file'), (req, res) => {
    const deckId = Number(req.body?.deck_id);
    if (!deckId || Number.isNaN(deckId)) {
      if (req.file) fs.rmSync(req.file.path, { force: true });
      return res.status(400).json({ error: 'Hedef deste (deck_id) belirtilmelidir.' });
    }
    if (!req.file) {
      return res.status(400).json({ error: '.apkg dosyası yüklenmedi.' });
    }

    const deck = db.prepare('SELECT id, term_id FROM decks WHERE id = ?').get(deckId) as
      | { id: number; term_id: number }
      | undefined;
    if (!deck) {
      fs.rmSync(req.file.path, { force: true });
      return res.status(404).json({ error: 'Deste bulunamadı.' });
    }
    if (!hasTermRole(req.user, deck.term_id, ['moderator', 'qa_checker'])) {
      fs.rmSync(req.file.path, { force: true });
      return res.status(403).json({
        error: 'Anki paketi içe aktarma yetkisi moderatör ve çıkmış kontrol ekibine aittir.',
      });
    }

    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gelengi-apkg-'));
    try {
      const parsedCards = extractApkgCards(req.file.path, workDir);
      if (parsedCards.length === 0) {
        return res.status(400).json({ error: 'Paket içinde içe aktarılabilir kart bulunamadı.' });
      }

      const termTopics = db
        .prepare(
          `
          SELECT t.id, t.title
          FROM topics t
          JOIN courses c ON c.id = t.course_id
          WHERE c.term_id = ?
        `
        )
        .all(deck.term_id) as Array<{ id: number; title: string }>;

      const matchTopicId = (ankiDeckName: string, topicHint: string, tags: string): number | null => {
        const hay = `${ankiDeckName} ${topicHint} ${tags}`.toLowerCase().replace(/_/g, ' ');
        for (const tp of termTopics) {
          const tLower = tp.title.toLowerCase();
          if (hay.includes(tLower) || (tLower.length >= 6 && hay.includes(tLower.slice(0, 12)))) {
            return tp.id;
          }
        }
        return null;
      };

      const insertStmt = db.prepare(`
        INSERT INTO flashcards (
          deck_id, topic_id, front, back, explanation, source_type,
          exam_period, similar_to_period, is_high_yield, answer_status, created_by
        ) VALUES (?, ?, ?, ?, ?, 'cikmis', ?, ?, 0, 'unverified', ?)
      `);

      let matchedTopics = 0;
      const detectedPeriods = new Set<string>();

      const tx = db.transaction(() => {
        for (const c of parsedCards) {
          const topicId = matchTopicId(c.ankiDeckName, c.topicHint, c.tags);
          if (topicId) matchedTopics += 1;
          if (c.exam_period) detectedPeriods.add(`${c.exam_period} Çıkmış`);
          if (c.similar_to_period) detectedPeriods.add(`${c.similar_to_period} Benzeri`);

          insertStmt.run(
            deckId,
            topicId,
            c.front,
            c.back,
            c.explanation,
            c.exam_period,
            c.similar_to_period,
            req.user!.id
          );
        }
      });
      tx();

      logAudit(db, {
        action: 'flashcard.imported_apkg',
        actorId: req.user!.id,
        actorRole: primaryRoleLabel(req.user),
        targetType: 'deck',
        targetId: deckId,
        meta: { count: parsedCards.length, matched_topics: matchedTopics },
      });

      return res.status(201).json({
        imported_cards: parsedCards.length,
        matched_topics: matchedTopics,
        detected_periods: Array.from(detectedPeriods),
      });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Anki paketi açılamadı.',
      });
    } finally {
      fs.rmSync(req.file.path, { force: true });
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  });

  return router;
}

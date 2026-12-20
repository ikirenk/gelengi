import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { ModuleContext } from '../../types.js';
import { hasTermRole, primaryRoleLabel, requireAuth } from '../../middleware/auth.js';
import { logAudit } from '../../utils/audit.js';

const createNoteSchema = z.object({
  category: z.enum(['hoca_ipucu', 'kaynak', 'kodlama', 'ek_not']),
  content: z.string().trim().min(3, 'Ek bilgi en az 3 karakter olmalı.').max(2000),
  author_label: z.string().trim().max(40).optional(),
});

const personalNoteSchema = z.object({
  text_note: z.string().max(50000).default(''),
  strokes_json: z.string().max(4000000).default('[]'),
  canvas_height: z.number().int().min(320).max(12000).default(420),
});

const sharePersonalSchema = z.object({
  share_title: z.string().trim().max(120).optional().default(''),
  text_note: z.string().max(50000).optional(),
  strokes_json: z.string().max(4000000).optional(),
  canvas_height: z.number().int().min(320).max(12000).optional(),
});

const minutesSchema = z.object({
  minutes: z.number().int().min(1).max(180),
});

const contentReportSchema = z.object({
  category: z.enum(['telif', 'kvkk', 'yanlis_bilgi', 'uygunsuz', 'diger']),
  target_ref: z.string().trim().max(200).optional().default(''),
  reason: z.string().trim().min(10, 'Bildirim açıklaması en az 10 karakter olmalı.').max(2000),
  contact_note: z.string().trim().max(200).optional().default(''),
});

const bookmarkToggleSchema = z.object({
  item_type: z.enum(['topic', 'flashcard', 'oral']),
  item_id: z.number().int().positive(),
});

const mistakeCreateSchema = z.object({
  item_type: z.enum(['flashcard', 'oral']),
  item_id: z.number().int().positive(),
  reason_note: z.string().max(500).optional(),
});

const mistakePatchSchema = z.object({
  reason_note: z.string().max(500).optional(),
  resolved: z.boolean().optional(),
});

const playlistCreateSchema = z.object({
  title: z.string().trim().min(2, 'Liste adı en az 2 karakter olmalı.').max(100),
  description: z.string().trim().max(300).optional().default(''),
  is_shared: z.boolean().optional().default(false),
});

const playlistItemSchema = z.object({
  item_type: z.enum(['topic', 'flashcard', 'oral']),
  item_id: z.number().int().positive(),
});

const noteTabEnum = z.enum(['ozet', 'super', 'sozlu']);
type NoteReadingTab = z.infer<typeof noteTabEnum>;

const scrollEntrySchema = z.object({
  scrollY: z.number().min(0).max(500000),
  ratio: z.number().min(0).max(1),
  updatedAt: z.number().min(0),
});

const rsvpEntrySchema = z.object({
  wordIndex: z.number().int().min(0).max(500000),
  totalWords: z.number().int().min(1).max(500000),
  updatedAt: z.number().min(0),
});

const ttsEntrySchema = z.object({
  positionSec: z.number().min(0).max(86400),
  durationSec: z.number().min(0).max(86400),
  updatedAt: z.number().min(0),
});

const tabRecord = <T extends z.ZodTypeAny>(entrySchema: T) =>
  z.object({
    ozet: entrySchema.optional(),
    super: entrySchema.optional(),
    sozlu: entrySchema.optional(),
  });

const readingProgressSchema = z.object({
  lastTab: noteTabEnum.optional(),
  lastOpenedAt: z.number().min(0).optional(),
  scrollByTab: tabRecord(scrollEntrySchema).optional(),
  rsvpByTab: tabRecord(rsvpEntrySchema).optional(),
  ttsByTab: tabRecord(ttsEntrySchema).optional(),
});

type ReadingProgressPayload = z.infer<typeof readingProgressSchema>;

const READING_TABS: readonly NoteReadingTab[] = ['ozet', 'super', 'sozlu'];

function latestTimestampOf(p: ReadingProgressPayload): number {
  let latest = p.lastOpenedAt || 0;
  for (const tab of READING_TABS) {
    const s = p.scrollByTab?.[tab];
    if (s && s.updatedAt > latest) latest = s.updatedAt;
    const r = p.rsvpByTab?.[tab];
    if (r && r.updatedAt > latest) latest = r.updatedAt;
    const t = p.ttsByTab?.[tab];
    if (t && t.updatedAt > latest) latest = t.updatedAt;
  }
  return latest;
}

function mergeTabMaps<T extends { updatedAt: number }>(
  a?: Partial<Record<NoteReadingTab, T>>,
  b?: Partial<Record<NoteReadingTab, T>>
): Partial<Record<NoteReadingTab, T>> | undefined {
  const out: Partial<Record<NoteReadingTab, T>> = {};
  let hasAny = false;
  for (const tab of READING_TABS) {
    const va = a?.[tab];
    const vb = b?.[tab];
    if (va && vb) {
      out[tab] = vb.updatedAt >= va.updatedAt ? vb : va;
      hasAny = true;
    } else if (va || vb) {
      out[tab] = (va || vb)!;
      hasAny = true;
    }
  }
  return hasAny ? out : undefined;
}

function mergeReadingProgress(
  existing: ReadingProgressPayload,
  incoming: ReadingProgressPayload
): ReadingProgressPayload {
  const existingTs = latestTimestampOf(existing);
  const incomingTs = latestTimestampOf(incoming);
  const lastTab =
    incomingTs >= existingTs
      ? incoming.lastTab ?? existing.lastTab
      : existing.lastTab ?? incoming.lastTab;
  const lastOpenedAt = Math.max(existing.lastOpenedAt || 0, incoming.lastOpenedAt || 0);

  return {
    ...(lastTab ? { lastTab } : {}),
    ...(lastOpenedAt > 0 ? { lastOpenedAt } : {}),
    ...(mergeTabMaps(existing.scrollByTab, incoming.scrollByTab)
      ? { scrollByTab: mergeTabMaps(existing.scrollByTab, incoming.scrollByTab) }
      : {}),
    ...(mergeTabMaps(existing.rsvpByTab, incoming.rsvpByTab)
      ? { rsvpByTab: mergeTabMaps(existing.rsvpByTab, incoming.rsvpByTab) }
      : {}),
    ...(mergeTabMaps(existing.ttsByTab, incoming.ttsByTab)
      ? { ttsByTab: mergeTabMaps(existing.ttsByTab, incoming.ttsByTab) }
      : {}),
  };
}

const backupImportSchema = z.object({
  personal_notes: z
    .array(
      z.object({
        topic_id: z.number().int().positive(),
        text_note: z.string().max(50000).default(''),
        strokes_json: z.string().max(4000000).default('[]'),
        canvas_height: z.number().int().min(320).max(12000).default(420),
      })
    )
    .optional()
    .default([]),
  topic_progress: z
    .array(
      z.object({
        topic_id: z.number().int().positive(),
        status: z.enum(['not_started', 'studying', 'needs_review', 'completed']),
      })
    )
    .optional()
    .default([]),
  bookmarks: z
    .array(
      z.object({
        item_type: z.enum(['topic', 'flashcard', 'oral']),
        item_id: z.number().int().positive(),
      })
    )
    .optional()
    .default([]),
  mistakes: z
    .array(
      z.object({
        item_type: z.enum(['flashcard', 'oral']),
        item_id: z.number().int().positive(),
        wrong_count: z.number().int().min(1).default(1),
        reason_note: z.string().max(500).default(''),
        resolved: z.union([z.boolean(), z.number()]).optional().default(0),
      })
    )
    .optional()
    .default([]),
  flashcard_reviews: z
    .array(
      z.object({
        flashcard_id: z.number().int().positive(),
        ease_factor: z.number().min(1.1).max(4).default(2.5),
        interval_days: z.number().int().min(0).default(0),
        repetitions: z.number().int().min(0).default(0),
        due_at: z.string().max(40).default(''),
      })
    )
    .optional()
    .default([]),
  oral_reviews: z
    .array(
      z.object({
        oral_question_id: z.number().int().positive(),
        ease_factor: z.number().min(1.1).max(4).default(2.5),
        interval_days: z.number().int().min(0).default(0),
        repetitions: z.number().int().min(0).default(0),
        due_at: z.string().max(40).default(''),
      })
    )
    .optional()
    .default([]),
});

export function createNotesRouter({ db, config }: ModuleContext): Router {
  const router = Router();
  const reportRateBuckets = new Map<string, { count: number; resetAt: number }>();

  const reportLimiter = (req: Request, res: Response, next: NextFunction) => {
    if (config.nodeEnv === 'test') return next();
    const now = Date.now();
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const current = reportRateBuckets.get(ip);
    const windowMs = 15 * 60 * 1000;
    if (!current || current.resetAt <= now) {
      reportRateBuckets.set(ip, { count: 1, resetAt: now + windowMs });
      if (reportRateBuckets.size > 5000) {
        for (const [k, v] of reportRateBuckets) {
          if (v.resetAt <= now) reportRateBuckets.delete(k);
        }
      }
      return next();
    }
    if (current.count >= 10) {
      return res.status(429).json({
        error: 'Çok fazla bildirim gönderildi. Lütfen biraz sonra tekrar deneyin.',
      });
    }
    current.count += 1;
    return next();
  };

  router.post('/reports', reportLimiter, (req, res) => {
    const parsed = contentReportSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Geçersiz bildirim.' });
    }
    const { category, target_ref, reason, contact_note } = parsed.data;
    const info = db
      .prepare(
        `
        INSERT INTO content_reports (category, target_ref, reason, contact_note, reporter_user_id)
        VALUES (?, ?, ?, ?, ?)
      `
      )
      .run(category, target_ref, reason, contact_note, req.user?.id ?? null);

    const reportId = Number(info.lastInsertRowid);
    logAudit(db, {
      action: 'report.created',
      actorId: req.user?.id ?? null,
      actorRole: primaryRoleLabel(req.user),
      targetType: 'content_report',
      targetId: reportId,
      meta: { category },
    });

    res.status(201).json({ ok: true, id: reportId });
  });

  router.get('/topics/:id/personal', requireAuth, (req, res) => {
    const topicId = Number(req.params.id);
    const topic = db.prepare('SELECT id FROM topics WHERE id = ?').get(topicId);
    if (!topic) {
      return res.status(404).json({ error: 'Konu bulunamadı.' });
    }
    const row = db
      .prepare(
        'SELECT text_note, strokes_json, canvas_height, is_shared, share_title, shared_at, updated_at FROM user_topic_notes WHERE user_id = ? AND topic_id = ?'
      )
      .get(req.user!.id, topicId) as
      | {
          text_note: string;
          strokes_json: string;
          canvas_height: number;
          is_shared: number;
          share_title: string;
          shared_at: string;
          updated_at: string;
        }
      | undefined;
    res.json({
      note: row || {
        text_note: '',
        strokes_json: '[]',
        canvas_height: 420,
        is_shared: 0,
        share_title: '',
        shared_at: '',
        updated_at: '',
      },
    });
  });

  router.put('/topics/:id/personal', requireAuth, (req, res) => {
    const topicId = Number(req.params.id);
    const topic = db.prepare('SELECT id FROM topics WHERE id = ?').get(topicId);
    if (!topic) {
      return res.status(404).json({ error: 'Konu bulunamadı.' });
    }
    const parsed = personalNoteSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Geçersiz kişisel not verisi.' });
    }
    db.prepare(
      `
      INSERT INTO user_topic_notes (user_id, topic_id, text_note, strokes_json, canvas_height, updated_at)
      VALUES (?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(user_id, topic_id) DO UPDATE SET
        text_note = excluded.text_note,
        strokes_json = excluded.strokes_json,
        canvas_height = excluded.canvas_height,
        updated_at = datetime('now')
    `
    ).run(
      req.user!.id,
      topicId,
      parsed.data.text_note,
      parsed.data.strokes_json,
      parsed.data.canvas_height
    );
    const saved = db
      .prepare(
        'SELECT text_note, strokes_json, canvas_height, is_shared, share_title, shared_at, updated_at FROM user_topic_notes WHERE user_id = ? AND topic_id = ?'
      )
      .get(req.user!.id, topicId);
    res.json({ note: saved });
  });

  router.post('/topics/:id/personal/share', requireAuth, (req, res) => {
    const topicId = Number(req.params.id);
    const topic = db.prepare('SELECT id FROM topics WHERE id = ?').get(topicId);
    if (!topic) {
      return res.status(404).json({ error: 'Konu bulunamadı.' });
    }
    const parsed = sharePersonalSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Geçersiz paylaşım verisi.' });
    }

    const existing = db
      .prepare(
        'SELECT text_note, strokes_json, canvas_height FROM user_topic_notes WHERE user_id = ? AND topic_id = ?'
      )
      .get(req.user!.id, topicId) as
      | { text_note: string; strokes_json: string; canvas_height: number }
      | undefined;

    const textNote = parsed.data.text_note ?? existing?.text_note ?? '';
    const strokesJson = parsed.data.strokes_json ?? existing?.strokes_json ?? '[]';
    const canvasHeight = parsed.data.canvas_height ?? existing?.canvas_height ?? 420;
    const shareTitle = parsed.data.share_title ?? '';

    db.prepare(
      `
      INSERT INTO user_topic_notes (
        user_id, topic_id, text_note, strokes_json, canvas_height, is_shared, share_title, shared_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, 1, ?, datetime('now'), datetime('now'))
      ON CONFLICT(user_id, topic_id) DO UPDATE SET
        text_note = excluded.text_note,
        strokes_json = excluded.strokes_json,
        canvas_height = excluded.canvas_height,
        is_shared = 1,
        share_title = excluded.share_title,
        shared_at = datetime('now'),
        updated_at = datetime('now')
    `
    ).run(req.user!.id, topicId, textNote, strokesJson, canvasHeight, shareTitle);

    logAudit(db, {
      action: 'notes.personal_shared',
      actorId: req.user!.id,
      actorRole: primaryRoleLabel(req.user!),
      targetType: 'topic',
      targetId: topicId,
    });

    const note = db
      .prepare(
        'SELECT text_note, strokes_json, canvas_height, is_shared, share_title, shared_at, updated_at FROM user_topic_notes WHERE user_id = ? AND topic_id = ?'
      )
      .get(req.user!.id, topicId);
    res.json({ ok: true, note });
  });

  router.delete('/topics/:id/personal/share', requireAuth, (req, res) => {
    const topicId = Number(req.params.id);
    db.prepare(
      "UPDATE user_topic_notes SET is_shared = 0, updated_at = datetime('now') WHERE user_id = ? AND topic_id = ?"
    ).run(req.user!.id, topicId);

    logAudit(db, {
      action: 'notes.personal_unshared',
      actorId: req.user!.id,
      actorRole: primaryRoleLabel(req.user!),
      targetType: 'topic',
      targetId: topicId,
    });
    res.json({ ok: true });
  });

  router.get('/topics/:id/shared-notes', (req, res) => {
    const topicId = Number(req.params.id);
    const notes = db
      .prepare(
        `
        SELECT
          n.user_id,
          u.username,
          n.text_note,
          n.strokes_json,
          n.canvas_height,
          n.share_title,
          n.shared_at,
          n.updated_at
        FROM user_topic_notes n
        JOIN users u ON u.id = n.user_id
        WHERE n.topic_id = ? AND n.is_shared = 1 AND u.is_active = 1
        ORDER BY n.shared_at DESC, n.updated_at DESC
      `
      )
      .all(topicId);
    res.json({ notes });
  });

  router.get('/topics/:id/extra', (req, res) => {
    const topicId = Number(req.params.id);
    const notes = db
      .prepare(
        `
        SELECT id, topic_id, category, content, author_label, upvotes, is_pinned, created_at
        FROM extra_notes
        WHERE topic_id = ?
        ORDER BY is_pinned DESC, upvotes DESC, created_at DESC
      `
      )
      .all(topicId);
    res.json({ notes });
  });

  router.post('/topics/:id/extra', (req, res) => {
    const topicId = Number(req.params.id);
    const topic = db.prepare('SELECT id FROM topics WHERE id = ?').get(topicId);
    if (!topic) {
      return res.status(404).json({ error: 'Konu bulunamadı.' });
    }

    const parsed = createNoteSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Geçersiz içerik.' });
    }

    const label = req.user
      ? req.user.username
      : parsed.data.author_label?.trim() || 'Anonim';

    const info = db
      .prepare(
        `
        INSERT INTO extra_notes (topic_id, category, content, author_id, author_label)
        VALUES (?, ?, ?, ?, ?)
      `
      )
      .run(topicId, parsed.data.category, parsed.data.content, req.user?.id ?? null, label);

    const created = db
      .prepare('SELECT id, topic_id, category, content, author_label, upvotes, is_pinned, created_at FROM extra_notes WHERE id = ?')
      .get(info.lastInsertRowid);

    logAudit(db, {
      action: 'note.extra_created',
      actorId: req.user?.id ?? null,
      actorRole: primaryRoleLabel(req.user),
      targetType: 'extra_note',
      targetId: Number(info.lastInsertRowid),
    });

    res.status(201).json({ note: created });
  });

  router.post('/extra/:id/upvote', (req, res) => {
    const id = Number(req.params.id);
    const info = db.prepare('UPDATE extra_notes SET upvotes = upvotes + 1 WHERE id = ?').run(id);
    if (info.changes === 0) {
      return res.status(404).json({ error: 'Kayıt bulunamadı.' });
    }
    const updated = db.prepare('SELECT id, upvotes FROM extra_notes WHERE id = ?').get(id);
    res.json({ note: updated });
  });

  router.patch('/extra/:id/pin', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const row = db
      .prepare(
        `
        SELECT e.id, e.is_pinned, c.term_id
        FROM extra_notes e
        JOIN topics t ON t.id = e.topic_id
        JOIN courses c ON c.id = t.course_id
        WHERE e.id = ?
      `
      )
      .get(id) as { id: number; is_pinned: number; term_id: number } | undefined;

    if (!row) {
      return res.status(404).json({ error: 'Kayıt bulunamadı.' });
    }
    if (!hasTermRole(req.user, row.term_id, ['moderator'])) {
      return res.status(403).json({ error: 'Sabitleme yetkisi yalnız dönem moderatörüne aittir.' });
    }

    const nextPin = row.is_pinned ? 0 : 1;
    db.prepare('UPDATE extra_notes SET is_pinned = ? WHERE id = ?').run(nextPin, id);
    res.json({ id, is_pinned: nextPin });
  });

  router.get('/leaderboard', (_req, res) => {
    const leaders = db
      .prepare(
        `
        SELECT
          u.id,
          u.username,
          COALESCE(en.cnt, 0) AS extra_notes_count,
          COALESCE(en.ups, 0) AS upvotes_received,
          COALESCE(sn.cnt, 0) AS shared_notes_count,
          COALESCE(cr.cnt, 0) AS approved_proposals_count,
          COALESCE(fc.cnt, 0) AS verified_cards_count,
          COALESCE(cq.cnt, 0) AS harvest_questions_count,
          (
            COALESCE(en.cnt, 0) * 5 +
            COALESCE(sn.cnt, 0) * 10 +
            COALESCE(cr.cnt, 0) * 15 +
            COALESCE(fc.cnt, 0) * 3 +
            COALESCE(cq.cnt, 0) * 4 +
            COALESCE(en.ups, 0)
          ) AS total_score
        FROM users u
        LEFT JOIN (
          SELECT author_id, COUNT(*) AS cnt, COALESCE(SUM(upvotes), 0) AS ups
          FROM extra_notes
          WHERE author_id IS NOT NULL
          GROUP BY author_id
        ) en ON en.author_id = u.id
        LEFT JOIN (
          SELECT user_id, COUNT(*) AS cnt
          FROM user_topic_notes
          WHERE is_shared = 1
          GROUP BY user_id
        ) sn ON sn.user_id = u.id
        LEFT JOIN (
          SELECT proposer_id, COUNT(*) AS cnt
          FROM change_requests
          WHERE proposer_id IS NOT NULL AND status = 'approved'
          GROUP BY proposer_id
        ) cr ON cr.proposer_id = u.id
        LEFT JOIN (
          SELECT verified_by, COUNT(*) AS cnt
          FROM flashcards
          WHERE verified_by IS NOT NULL
          GROUP BY verified_by
        ) fc ON fc.verified_by = u.id
        LEFT JOIN (
          SELECT contributor_label, COUNT(*) AS cnt
          FROM collected_questions
          GROUP BY contributor_label
        ) cq ON cq.contributor_label = u.username
        WHERE u.is_active = 1
          AND (
            COALESCE(en.cnt, 0) + COALESCE(sn.cnt, 0) + COALESCE(cr.cnt, 0) +
            COALESCE(fc.cnt, 0) + COALESCE(cq.cnt, 0)
          ) > 0
        ORDER BY total_score DESC, extra_notes_count DESC, u.username ASC
        LIMIT 10
      `
      )
      .all();

    res.json({ leaders });
  });

  router.get('/activity', requireAuth, (req, res) => {
    const rows = db
      .prepare(
        `
        SELECT activity_date, cards_reviewed, oral_reviewed, study_minutes
        FROM study_activity_daily
        WHERE user_id = ? AND activity_date >= date('now', '-59 days')
        ORDER BY activity_date ASC
      `
      )
      .all(req.user!.id) as Array<{
      activity_date: string;
      cards_reviewed: number;
      oral_reviewed: number;
      study_minutes: number;
    }>;

    const byDate = new Map(rows.map((r) => [r.activity_date, r]));
    const now = new Date();
    const days: Array<{
      date: string;
      cards_reviewed: number;
      oral_reviewed: number;
      study_minutes: number;
      total_actions: number;
    }> = [];

    let totalReviews60d = 0;
    let totalMinutes60d = 0;

    for (let offset = -59; offset <= 0; offset++) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offset));
      const key = d.toISOString().slice(0, 10);
      const r = byDate.get(key);
      const cards = r?.cards_reviewed ?? 0;
      const oral = r?.oral_reviewed ?? 0;
      const mins = r?.study_minutes ?? 0;
      const totalActions = cards + oral;
      totalReviews60d += totalActions;
      totalMinutes60d += mins;
      days.push({
        date: key,
        cards_reviewed: cards,
        oral_reviewed: oral,
        study_minutes: mins,
        total_actions: totalActions,
      });
    }

    const isActiveDay = (item: { total_actions: number; study_minutes: number }) =>
      item.total_actions > 0 || item.study_minutes > 0;
    let streakDays = 0;
    let idx = days.length - 1;
    if (!isActiveDay(days[idx]) && idx > 0) {
      idx -= 1;
    }
    while (idx >= 0 && isActiveDay(days[idx])) {
      streakDays += 1;
      idx -= 1;
    }

    res.json({
      days,
      streak_days: streakDays,
      total_reviews_60d: totalReviews60d,
      total_minutes_60d: totalMinutes60d,
      today_minutes: days[days.length - 1]?.study_minutes ?? 0,
    });
  });

  router.post('/activity/minutes', requireAuth, (req, res) => {
    const parsed = minutesSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Geçersiz süre.' });
    }
    db.prepare(
      `
      INSERT INTO study_activity_daily (user_id, activity_date, cards_reviewed, oral_reviewed, study_minutes)
      VALUES (?, date('now'), 0, 0, ?)
      ON CONFLICT(user_id, activity_date) DO UPDATE SET
        study_minutes = study_minutes + excluded.study_minutes
    `
    ).run(req.user!.id, parsed.data.minutes);
    res.json({ ok: true });
  });

  router.get('/bookmarks', requireAuth, (req, res) => {
    const raw = db
      .prepare('SELECT item_type, item_id FROM user_bookmarks WHERE user_id = ?')
      .all(req.user!.id) as Array<{ item_type: 'topic' | 'flashcard' | 'oral'; item_id: number }>;

    const ids = {
      topic: raw.filter((r) => r.item_type === 'topic').map((r) => r.item_id),
      flashcard: raw.filter((r) => r.item_type === 'flashcard').map((r) => r.item_id),
      oral: raw.filter((r) => r.item_type === 'oral').map((r) => r.item_id),
    };

    const topics = db
      .prepare(
        `
        SELECT t.id, t.title, c.name AS course_name, tm.name AS term_name
        FROM user_bookmarks b
        JOIN topics t ON t.id = b.item_id
        JOIN courses c ON c.id = t.course_id
        JOIN terms tm ON tm.id = c.term_id
        WHERE b.user_id = ? AND b.item_type = 'topic'
        ORDER BY b.created_at DESC
      `
      )
      .all(req.user!.id);

    const flashcards = db
      .prepare(
        `
        SELECT f.id, f.front, f.back, f.topic_id, d.name AS deck_name
        FROM user_bookmarks b
        JOIN flashcards f ON f.id = b.item_id
        JOIN decks d ON d.id = f.deck_id
        WHERE b.user_id = ? AND b.item_type = 'flashcard'
        ORDER BY b.created_at DESC
      `
      )
      .all(req.user!.id);

    const oral = db
      .prepare(
        `
        SELECT oq.id, oq.prompt, oq.model_answer, oq.topic_id, c.name AS course_name
        FROM user_bookmarks b
        JOIN oral_questions oq ON oq.id = b.item_id
        LEFT JOIN courses c ON c.id = oq.course_id
        WHERE b.user_id = ? AND b.item_type = 'oral'
        ORDER BY b.created_at DESC
      `
      )
      .all(req.user!.id);

    res.json({ ids, topics, flashcards, oral });
  });

  router.post('/bookmarks/toggle', requireAuth, (req, res) => {
    const parsed = bookmarkToggleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Geçersiz favori isteği.' });
    }
    const { item_type, item_id } = parsed.data;
    const existing = db
      .prepare('SELECT 1 FROM user_bookmarks WHERE user_id = ? AND item_type = ? AND item_id = ?')
      .get(req.user!.id, item_type, item_id);

    if (existing) {
      db.prepare('DELETE FROM user_bookmarks WHERE user_id = ? AND item_type = ? AND item_id = ?').run(
        req.user!.id,
        item_type,
        item_id
      );
      return res.json({ bookmarked: false });
    }
    db.prepare('INSERT INTO user_bookmarks (user_id, item_type, item_id) VALUES (?, ?, ?)').run(
      req.user!.id,
      item_type,
      item_id
    );
    return res.json({ bookmarked: true });
  });

  // ============================================================================
  // Özellik 5: Hata Defteri (Mistake Notebook)
  // ============================================================================
  router.get('/mistakes', requireAuth, (req, res) => {
    const includeResolved = req.query.includeResolved === '1';
    const userId = req.user!.id;

    const flashMistakes = db
      .prepare(
        `
        SELECT
          m.id, m.item_type, m.item_id, m.wrong_count, m.reason_note, m.resolved, m.last_wrong_at,
          f.front AS prompt, f.back AS answer, f.explanation, f.topic_id,
          t.title AS topic_title, c.name AS course_name, d.name AS deck_name
        FROM user_mistakes m
        JOIN flashcards f ON f.id = m.item_id
        JOIN decks d ON d.id = f.deck_id
        LEFT JOIN topics t ON t.id = f.topic_id
        LEFT JOIN courses c ON c.id = t.course_id
        WHERE m.user_id = ? AND m.item_type = 'flashcard' ${includeResolved ? '' : 'AND m.resolved = 0'}
      `
      )
      .all(userId) as Array<Record<string, unknown>>;

    const oralMistakes = db
      .prepare(
        `
        SELECT
          m.id, m.item_type, m.item_id, m.wrong_count, m.reason_note, m.resolved, m.last_wrong_at,
          oq.prompt AS prompt, oq.model_answer AS answer, oq.follow_up AS explanation, oq.topic_id,
          t.title AS topic_title, c.name AS course_name, NULL AS deck_name
        FROM user_mistakes m
        JOIN oral_questions oq ON oq.id = m.item_id
        LEFT JOIN topics t ON t.id = oq.topic_id
        LEFT JOIN courses c ON c.id = oq.course_id
        WHERE m.user_id = ? AND m.item_type = 'oral' ${includeResolved ? '' : 'AND m.resolved = 0'}
      `
      )
      .all(userId) as Array<Record<string, unknown>>;

    const mistakes = [...flashMistakes, ...oralMistakes].sort((a, b) =>
      String(b.last_wrong_at || '').localeCompare(String(a.last_wrong_at || ''))
    );

    const cntRow = db
      .prepare('SELECT COUNT(*) AS cnt FROM user_mistakes WHERE user_id = ? AND resolved = 0')
      .get(userId) as { cnt: number };

    res.json({ mistakes, unresolved_count: cntRow.cnt });
  });

  router.post('/mistakes', requireAuth, (req, res) => {
    const parsed = mistakeCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Geçersiz hata defteri kaydı.' });
    }
    const { item_type, item_id, reason_note } = parsed.data;
    db.prepare(
      `
      INSERT INTO user_mistakes (user_id, item_type, item_id, wrong_count, reason_note, resolved, last_wrong_at)
      VALUES (?, ?, ?, 1, ?, 0, datetime('now'))
      ON CONFLICT(user_id, item_type, item_id) DO UPDATE SET
        wrong_count = wrong_count + 1,
        resolved = 0,
        reason_note = CASE WHEN excluded.reason_note != '' THEN excluded.reason_note ELSE user_mistakes.reason_note END,
        last_wrong_at = datetime('now')
    `
    ).run(req.user!.id, item_type, item_id, reason_note ?? '');

    const row = db
      .prepare('SELECT * FROM user_mistakes WHERE user_id = ? AND item_type = ? AND item_id = ?')
      .get(req.user!.id, item_type, item_id);
    res.status(201).json({ mistake: row });
  });

  router.patch('/mistakes/:id', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const parsed = mistakePatchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Geçersiz güncelleme.' });
    }
    const existing = db
      .prepare('SELECT * FROM user_mistakes WHERE id = ? AND user_id = ?')
      .get(id, req.user!.id) as { reason_note: string; resolved: number } | undefined;
    if (!existing) {
      return res.status(404).json({ error: 'Hata kaydı bulunamadı.' });
    }
    const nextNote =
      parsed.data.reason_note !== undefined ? parsed.data.reason_note : existing.reason_note;
    const nextResolved =
      parsed.data.resolved !== undefined ? (parsed.data.resolved ? 1 : 0) : existing.resolved;
    db.prepare('UPDATE user_mistakes SET reason_note = ?, resolved = ? WHERE id = ? AND user_id = ?').run(
      nextNote,
      nextResolved,
      id,
      req.user!.id
    );
    const updated = db.prepare('SELECT * FROM user_mistakes WHERE id = ?').get(id);
    res.json({ mistake: updated });
  });

  router.delete('/mistakes/:id', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const info = db
      .prepare('DELETE FROM user_mistakes WHERE id = ? AND user_id = ?')
      .run(id, req.user!.id);
    if (info.changes === 0) {
      return res.status(404).json({ error: 'Kayıt bulunamadı.' });
    }
    res.json({ ok: true });
  });

  // ============================================================================
  // Özellik 6: Özel Çalışma Listeleri (Custom Study Playlists)
  // ============================================================================
  const hydratePlaylistItems = (playlistId: number) => {
    const topicItems = db
      .prepare(
        `
        SELECT
          i.id AS row_id, i.item_type, i.item_id, i.sort_order, i.added_at,
          t.title AS title, c.name AS course_name, t.id AS topic_id, t.title AS topic_title,
          NULL AS answer, NULL AS explanation
        FROM study_playlist_items i
        JOIN topics t ON t.id = i.item_id
        JOIN courses c ON c.id = t.course_id
        WHERE i.playlist_id = ? AND i.item_type = 'topic'
      `
      )
      .all(playlistId) as Array<Record<string, unknown>>;

    const flashItems = db
      .prepare(
        `
        SELECT
          i.id AS row_id, i.item_type, i.item_id, i.sort_order, i.added_at,
          f.front AS title, d.name AS course_name, f.topic_id AS topic_id, t.title AS topic_title,
          f.back AS answer, f.explanation AS explanation
        FROM study_playlist_items i
        JOIN flashcards f ON f.id = i.item_id
        JOIN decks d ON d.id = f.deck_id
        LEFT JOIN topics t ON t.id = f.topic_id
        WHERE i.playlist_id = ? AND i.item_type = 'flashcard'
      `
      )
      .all(playlistId) as Array<Record<string, unknown>>;

    const oralItems = db
      .prepare(
        `
        SELECT
          i.id AS row_id, i.item_type, i.item_id, i.sort_order, i.added_at,
          oq.prompt AS title, c.name AS course_name, oq.topic_id AS topic_id, t.title AS topic_title,
          oq.model_answer AS answer, oq.follow_up AS explanation
        FROM study_playlist_items i
        JOIN oral_questions oq ON oq.id = i.item_id
        LEFT JOIN courses c ON c.id = oq.course_id
        LEFT JOIN topics t ON t.id = oq.topic_id
        WHERE i.playlist_id = ? AND i.item_type = 'oral'
      `
      )
      .all(playlistId) as Array<Record<string, unknown>>;

    return [...topicItems, ...flashItems, ...oralItems].sort(
      (a, b) => Number(a.sort_order) - Number(b.sort_order) || Number(a.row_id) - Number(b.row_id)
    );
  };

  router.get('/playlists', requireAuth, (req, res) => {
    const playlists = db
      .prepare(
        `
        SELECT
          p.id, p.title, p.description, p.is_shared, p.share_code, p.created_at, p.updated_at,
          (SELECT COUNT(*) FROM study_playlist_items i WHERE i.playlist_id = p.id) AS item_count
        FROM study_playlists p
        WHERE p.user_id = ?
        ORDER BY p.updated_at DESC, p.id DESC
      `
      )
      .all(req.user!.id);
    res.json({ playlists });
  });

  router.post('/playlists', requireAuth, (req, res) => {
    const parsed = playlistCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Geçersiz liste.' });
    }
    const shareCode = crypto.randomBytes(4).toString('hex');
    const info = db
      .prepare(
        `
        INSERT INTO study_playlists (user_id, title, description, is_shared, share_code)
        VALUES (?, ?, ?, ?, ?)
      `
      )
      .run(
        req.user!.id,
        parsed.data.title,
        parsed.data.description,
        parsed.data.is_shared ? 1 : 0,
        shareCode
      );
    const created = db
      .prepare('SELECT *, 0 AS item_count FROM study_playlists WHERE id = ?')
      .get(info.lastInsertRowid);
    res.status(201).json({ playlist: created });
  });

  // Paylaşım koduyla liste getir (/:id öncesinde tanımlanmalı)
  router.get('/playlists/shared/:code', (req, res) => {
    const code = String(req.params.code || '').trim().toLowerCase();
    const playlist = db
      .prepare(
        `
        SELECT p.id, p.title, p.description, p.share_code, p.created_at, u.username AS author_username
        FROM study_playlists p
        JOIN users u ON u.id = p.user_id
        WHERE LOWER(p.share_code) = ? AND p.is_shared = 1
      `
      )
      .get(code) as { id: number } | undefined;
    if (!playlist) {
      return res.status(404).json({ error: 'Paylaşımlı çalışma listesi bulunamadı.' });
    }
    res.json({ playlist, items: hydratePlaylistItems(playlist.id) });
  });

  router.get('/playlists/:id', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const playlist = db
      .prepare('SELECT * FROM study_playlists WHERE id = ? AND user_id = ?')
      .get(id, req.user!.id) as { id: number } | undefined;
    if (!playlist) {
      return res.status(404).json({ error: 'Liste bulunamadı.' });
    }
    res.json({ playlist, items: hydratePlaylistItems(playlist.id) });
  });

  router.post('/playlists/:id/items', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const playlist = db
      .prepare('SELECT id FROM study_playlists WHERE id = ? AND user_id = ?')
      .get(id, req.user!.id);
    if (!playlist) {
      return res.status(404).json({ error: 'Liste bulunamadı.' });
    }
    const parsed = playlistItemSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Geçersiz liste öğesi.' });
    }
    db.prepare(
      `
      INSERT OR IGNORE INTO study_playlist_items (playlist_id, item_type, item_id)
      VALUES (?, ?, ?)
    `
    ).run(id, parsed.data.item_type, parsed.data.item_id);
    db.prepare("UPDATE study_playlists SET updated_at = datetime('now') WHERE id = ?").run(id);
    res.status(201).json({ ok: true, items: hydratePlaylistItems(id) });
  });

  router.delete('/playlists/:id/items/:itemRowId', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const itemRowId = Number(req.params.itemRowId);
    const playlist = db
      .prepare('SELECT id FROM study_playlists WHERE id = ? AND user_id = ?')
      .get(id, req.user!.id);
    if (!playlist) {
      return res.status(404).json({ error: 'Liste bulunamadı.' });
    }
    db.prepare('DELETE FROM study_playlist_items WHERE id = ? AND playlist_id = ?').run(itemRowId, id);
    db.prepare("UPDATE study_playlists SET updated_at = datetime('now') WHERE id = ?").run(id);
    res.json({ ok: true });
  });

  router.delete('/playlists/:id', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const info = db
      .prepare('DELETE FROM study_playlists WHERE id = ? AND user_id = ?')
      .run(id, req.user!.id);
    if (info.changes === 0) {
      return res.status(404).json({ error: 'Liste bulunamadı.' });
    }
    res.json({ ok: true });
  });

  // ============================================================================
  // Özellik 9: Tam Kişisel Yedek Dışa/İçe Aktarma (JSON / Markdown için)
  // ============================================================================
  router.get('/export', requireAuth, (req, res) => {
    const userId = req.user!.id;
    const personal_notes = db
      .prepare(
        `
        SELECT n.topic_id, t.title AS topic_title, n.text_note, n.strokes_json, n.canvas_height, n.updated_at
        FROM user_topic_notes n
        JOIN topics t ON t.id = n.topic_id
        WHERE n.user_id = ?
      `
      )
      .all(userId);
    const topic_progress = db
      .prepare('SELECT topic_id, status, updated_at FROM topic_progress WHERE user_id = ?')
      .all(userId);
    const bookmarks = db
      .prepare('SELECT item_type, item_id, created_at FROM user_bookmarks WHERE user_id = ?')
      .all(userId);
    const mistakes = db
      .prepare(
        'SELECT item_type, item_id, wrong_count, reason_note, resolved, last_wrong_at FROM user_mistakes WHERE user_id = ?'
      )
      .all(userId);
    const flashcard_reviews = db
      .prepare(
        'SELECT flashcard_id, ease_factor, interval_days, repetitions, due_at FROM flashcard_reviews WHERE user_id = ?'
      )
      .all(userId);
    const oral_reviews = db
      .prepare(
        'SELECT oral_question_id, ease_factor, interval_days, repetitions, due_at FROM oral_reviews WHERE user_id = ?'
      )
      .all(userId);
    const study_activity_daily = db
      .prepare(
        'SELECT activity_date, cards_reviewed, oral_reviewed, study_minutes FROM study_activity_daily WHERE user_id = ?'
      )
      .all(userId);

    res.json({
      version: 1,
      exported_at: new Date().toISOString(),
      username: req.user!.username,
      personal_notes,
      topic_progress,
      bookmarks,
      mistakes,
      flashcard_reviews,
      oral_reviews,
      study_activity_daily,
    });
  });

  router.post('/import', requireAuth, (req, res) => {
    const parsed = backupImportSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Geçersiz yedek dosyası biçimi.' });
    }
    const userId = req.user!.id;
    const data = parsed.data;
    const restored = {
      personal_notes: 0,
      topic_progress: 0,
      bookmarks: 0,
      mistakes: 0,
      flashcard_reviews: 0,
      oral_reviews: 0,
    };

    const topicExists = db.prepare('SELECT 1 FROM topics WHERE id = ?');
    const cardExists = db.prepare('SELECT 1 FROM flashcards WHERE id = ?');
    const oralExists = db.prepare('SELECT 1 FROM oral_questions WHERE id = ?');

    const tx = db.transaction(() => {
      const upsertNote = db.prepare(
        `
        INSERT INTO user_topic_notes (user_id, topic_id, text_note, strokes_json, canvas_height, updated_at)
        VALUES (?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(user_id, topic_id) DO UPDATE SET
          text_note = excluded.text_note,
          strokes_json = excluded.strokes_json,
          canvas_height = excluded.canvas_height,
          updated_at = datetime('now')
      `
      );
      for (const n of data.personal_notes) {
        if (!topicExists.get(n.topic_id)) continue;
        upsertNote.run(userId, n.topic_id, n.text_note, n.strokes_json, n.canvas_height);
        restored.personal_notes += 1;
      }

      const upsertProg = db.prepare(
        `
        INSERT INTO topic_progress (user_id, topic_id, status, updated_at)
        VALUES (?, ?, ?, datetime('now'))
        ON CONFLICT(user_id, topic_id) DO UPDATE SET
          status = excluded.status,
          updated_at = datetime('now')
      `
      );
      for (const p of data.topic_progress) {
        if (!topicExists.get(p.topic_id)) continue;
        upsertProg.run(userId, p.topic_id, p.status);
        restored.topic_progress += 1;
      }

      const insertBm = db.prepare(
        'INSERT OR IGNORE INTO user_bookmarks (user_id, item_type, item_id) VALUES (?, ?, ?)'
      );
      for (const b of data.bookmarks) {
        insertBm.run(userId, b.item_type, b.item_id);
        restored.bookmarks += 1;
      }

      const upsertMistake = db.prepare(
        `
        INSERT INTO user_mistakes (user_id, item_type, item_id, wrong_count, reason_note, resolved, last_wrong_at)
        VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(user_id, item_type, item_id) DO UPDATE SET
          wrong_count = MAX(user_mistakes.wrong_count, excluded.wrong_count),
          reason_note = CASE WHEN excluded.reason_note != '' THEN excluded.reason_note ELSE user_mistakes.reason_note END,
          resolved = excluded.resolved
      `
      );
      for (const m of data.mistakes) {
        upsertMistake.run(
          userId,
          m.item_type,
          m.item_id,
          m.wrong_count,
          m.reason_note,
          m.resolved ? 1 : 0
        );
        restored.mistakes += 1;
      }

      const upsertFlash = db.prepare(
        `
        INSERT INTO flashcard_reviews (user_id, flashcard_id, ease_factor, interval_days, repetitions, due_at, last_reviewed_at)
        VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(user_id, flashcard_id) DO UPDATE SET
          ease_factor = excluded.ease_factor,
          interval_days = excluded.interval_days,
          repetitions = excluded.repetitions,
          due_at = excluded.due_at
      `
      );
      for (const r of data.flashcard_reviews) {
        if (!cardExists.get(r.flashcard_id)) continue;
        upsertFlash.run(
          userId,
          r.flashcard_id,
          r.ease_factor,
          r.interval_days,
          r.repetitions,
          r.due_at || new Date().toISOString()
        );
        restored.flashcard_reviews += 1;
      }

      const upsertOral = db.prepare(
        `
        INSERT INTO oral_reviews (user_id, oral_question_id, ease_factor, interval_days, repetitions, due_at, last_reviewed_at)
        VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(user_id, oral_question_id) DO UPDATE SET
          ease_factor = excluded.ease_factor,
          interval_days = excluded.interval_days,
          repetitions = excluded.repetitions,
          due_at = excluded.due_at
      `
      );
      for (const r of data.oral_reviews) {
        if (!oralExists.get(r.oral_question_id)) continue;
        upsertOral.run(
          userId,
          r.oral_question_id,
          r.ease_factor,
          r.interval_days,
          r.repetitions,
          r.due_at || new Date().toISOString()
        );
        restored.oral_reviews += 1;
      }
    });

    tx();
    res.json({ ok: true, restored });
  });

  // Cihazlar arası kaldığın yer (okuma, RSVP, TTS ses) senkronizasyonu
  router.get('/reading-progress', requireAuth, (req, res) => {
    const rows = db
      .prepare(
        `
        SELECT
          rp.topic_id,
          c.term_id AS term_id,
          t.title AS topic_title,
          c.name AS course_name,
          rp.last_tab,
          rp.progress_json,
          rp.updated_at_ms
        FROM user_reading_progress rp
        JOIN topics t ON t.id = rp.topic_id
        JOIN courses c ON c.id = t.course_id
        WHERE rp.user_id = ?
        ORDER BY rp.updated_at_ms DESC
        LIMIT 100
      `
      )
      .all(req.user!.id) as Array<{
      topic_id: number;
      term_id: number;
      topic_title: string;
      course_name: string;
      last_tab: NoteReadingTab;
      progress_json: string;
      updated_at_ms: number;
    }>;

    const items = rows.map((row) => {
      let progress: ReadingProgressPayload = {};
      try {
        progress = JSON.parse(row.progress_json || '{}') as ReadingProgressPayload;
      } catch {
        progress = {};
      }
      return {
        topic_id: row.topic_id,
        term_id: row.term_id,
        topic_title: row.topic_title,
        course_name: row.course_name,
        last_tab: row.last_tab,
        progress,
        updated_at_ms: row.updated_at_ms,
      };
    });

    res.json({ items, last_studied: items[0] || null });
  });

  router.get('/topics/:id/reading-progress', requireAuth, (req, res) => {
    const topicId = Number(req.params.id);
    if (!Number.isInteger(topicId) || topicId <= 0) {
      return res.status(400).json({ error: 'Geçersiz konu kimliği.' });
    }
    const row = db
      .prepare(
        'SELECT last_tab, progress_json, updated_at_ms FROM user_reading_progress WHERE user_id = ? AND topic_id = ?'
      )
      .get(req.user!.id, topicId) as
      | { last_tab: NoteReadingTab; progress_json: string; updated_at_ms: number }
      | undefined;

    if (!row) {
      return res.json({ progress: null, updated_at_ms: 0 });
    }

    let progress: ReadingProgressPayload = {};
    try {
      progress = JSON.parse(row.progress_json || '{}') as ReadingProgressPayload;
    } catch {
      progress = {};
    }
    if (!progress.lastTab && row.last_tab) {
      progress.lastTab = row.last_tab;
    }

    return res.json({ progress, updated_at_ms: row.updated_at_ms });
  });

  router.put('/topics/:id/reading-progress', requireAuth, (req, res) => {
    const topicId = Number(req.params.id);
    if (!Number.isInteger(topicId) || topicId <= 0) {
      return res.status(400).json({ error: 'Geçersiz konu kimliği.' });
    }
    const topicExists = db.prepare('SELECT id FROM topics WHERE id = ?').get(topicId);
    if (!topicExists) {
      return res.status(404).json({ error: 'Konu bulunamadı.' });
    }

    const parsed = readingProgressSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Geçersiz okuma konumu verisi.' });
    }

    const existingRow = db
      .prepare(
        'SELECT last_tab, progress_json, updated_at_ms FROM user_reading_progress WHERE user_id = ? AND topic_id = ?'
      )
      .get(req.user!.id, topicId) as
      | { last_tab: NoteReadingTab; progress_json: string; updated_at_ms: number }
      | undefined;

    let existingProgress: ReadingProgressPayload = {};
    if (existingRow) {
      try {
        existingProgress = JSON.parse(existingRow.progress_json || '{}') as ReadingProgressPayload;
      } catch {
        existingProgress = {};
      }
      if (!existingProgress.lastTab && existingRow.last_tab) {
        existingProgress.lastTab = existingRow.last_tab;
      }
    }

    const merged = mergeReadingProgress(existingProgress, parsed.data);
    const effectiveLastTab: NoteReadingTab = merged.lastTab || 'ozet';
    const existingTs = latestTimestampOf(existingProgress);
    const incomingTs = latestTimestampOf(parsed.data);
    const hasNewerActivity =
      !existingRow ||
      (parsed.data.lastOpenedAt || 0) > (existingProgress.lastOpenedAt || 0) ||
      incomingTs >= existingTs;
    const serverNow = Date.now();
    const updatedAtMs = hasNewerActivity
      ? Math.max(serverNow, (existingRow?.updated_at_ms || 0) + 1)
      : existingRow?.updated_at_ms || serverNow;

    db.prepare(
      `
      INSERT INTO user_reading_progress (user_id, topic_id, last_tab, progress_json, updated_at_ms)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id, topic_id) DO UPDATE SET
        last_tab = excluded.last_tab,
        progress_json = excluded.progress_json,
        updated_at_ms = excluded.updated_at_ms
    `
    ).run(req.user!.id, topicId, effectiveLastTab, JSON.stringify(merged), updatedAtMs);

    return res.json({ progress: merged, updated_at_ms: updatedAtMs });
  });

  return router;
}

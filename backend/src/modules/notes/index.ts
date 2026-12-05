import { Router } from 'express';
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
  strokes_json: z.string().max(1500000).default('[]'),
  canvas_height: z.number().int().min(320).max(12000).default(420),
});

const sharePersonalSchema = z.object({
  share_title: z.string().trim().max(120).optional().default(''),
  text_note: z.string().max(50000).optional(),
  strokes_json: z.string().max(1500000).optional(),
  canvas_height: z.number().int().min(320).max(12000).optional(),
});

const minutesSchema = z.object({
  minutes: z.number().int().min(1).max(180),
});

const bookmarkToggleSchema = z.object({
  item_type: z.enum(['topic', 'flashcard', 'oral']),
  item_id: z.number().int().positive(),
});

export function createNotesRouter({ db }: ModuleContext): Router {
  const router = Router();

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

  return router;
}

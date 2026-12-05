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

export function createNotesRouter({ db }: ModuleContext): Router {
  const router = Router();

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

  return router;
}

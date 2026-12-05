import { Router } from 'express';
import { z } from 'zod';
import type { ModuleContext } from '../../types.js';
import { primaryRoleLabel, requireAuth } from '../../middleware/auth.js';
import { logAudit } from '../../utils/audit.js';

const createFeatureSchema = z.object({
  title: z.string().trim().min(4, 'Başlık en az 4 karakter olmalı.').max(140),
  description: z.string().trim().min(10, 'Açıklama en az 10 karakter olmalı.').max(2000),
  category: z.string().trim().min(2).max(40).default('genel'),
  author_label: z.string().trim().max(40).optional(),
});

const statusSchema = z.object({
  status: z.enum(['onerildi', 'inceleniyor', 'planlandi', 'yapildi', 'reddedildi']),
});

export function createFeaturesRouter({ db }: ModuleContext): Router {
  const router = Router();

  router.get('/', (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : null;
    const where = status ? 'WHERE status = ?' : '';
    const params = status ? [status] : [];

    const features = db
      .prepare(
        `
        SELECT id, title, description, category, status, author_label, votes_count, created_at
        FROM feature_requests
        ${where}
        ORDER BY votes_count DESC, created_at DESC
      `
      )
      .all(...params);

    res.json({ features });
  });

  router.post('/', (req, res) => {
    const parsed = createFeatureSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Geçersiz talep.' });
    }

    const label = req.user ? req.user.username : parsed.data.author_label?.trim() || 'Anonim';
    const info = db
      .prepare(
        `
        INSERT INTO feature_requests (title, description, category, author_id, author_label)
        VALUES (?, ?, ?, ?, ?)
      `
      )
      .run(
        parsed.data.title,
        parsed.data.description,
        parsed.data.category,
        req.user?.id ?? null,
        label
      );

    const featureId = Number(info.lastInsertRowid);
    logAudit(db, {
      action: 'feature.created',
      actorId: req.user?.id ?? null,
      actorRole: primaryRoleLabel(req.user),
      targetType: 'feature_request',
      targetId: featureId,
    });

    const feature = db.prepare('SELECT * FROM feature_requests WHERE id = ?').get(featureId);
    res.status(201).json({ feature });
  });

  router.post('/:id/vote', (req, res) => {
    const featureId = Number(req.params.id);
    const exists = db.prepare('SELECT id FROM feature_requests WHERE id = ?').get(featureId);
    if (!exists) {
      return res.status(404).json({ error: 'Özellik talebi bulunamadı.' });
    }

    const anonKey =
      typeof req.body?.voter_key === 'string' && req.body.voter_key.trim()
        ? req.body.voter_key.trim().slice(0, 64)
        : `anon-${Date.now()}-${Math.random()}`;
    const voterKey = req.user ? `user-${req.user.id}` : anonKey;

    const already = db
      .prepare('SELECT 1 FROM feature_votes WHERE feature_id = ? AND voter_key = ?')
      .get(featureId, voterKey);

    if (already) {
      return res.status(409).json({ error: 'Bu talebe zaten oy verdiniz.' });
    }

    db.transaction(() => {
      db.prepare('INSERT INTO feature_votes (feature_id, voter_key) VALUES (?, ?)').run(featureId, voterKey);
      db.prepare('UPDATE feature_requests SET votes_count = votes_count + 1 WHERE id = ?').run(featureId);
    })();

    const updated = db.prepare('SELECT id, votes_count FROM feature_requests WHERE id = ?').get(featureId);
    res.json({ feature: updated });
  });

  router.patch('/:id/status', requireAuth, (req, res) => {
    const canManage =
      req.user!.isAdmin || req.user!.roles.some((r) => r.role === 'moderator');
    if (!canManage) {
      return res.status(403).json({ error: 'Durum değiştirme yetkisi yönetici ve moderatörlere aittir.' });
    }

    const featureId = Number(req.params.id);
    const parsed = statusSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Geçersiz durum.' });
    }

    const info = db
      .prepare('UPDATE feature_requests SET status = ? WHERE id = ?')
      .run(parsed.data.status, featureId);
    if (info.changes === 0) {
      return res.status(404).json({ error: 'Talep bulunamadı.' });
    }

    const updated = db.prepare('SELECT * FROM feature_requests WHERE id = ?').get(featureId);
    res.json({ feature: updated });
  });

  return router;
}

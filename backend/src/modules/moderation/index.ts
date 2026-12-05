import { Router } from 'express';
import { z } from 'zod';
import type { ModuleContext } from '../../types.js';
import { hasTermRole, primaryRoleLabel, requireAuth } from '../../middleware/auth.js';
import { logAudit } from '../../utils/audit.js';

const assignRoleSchema = z.object({
  user_id: z.number().int().positive().optional(),
  username: z.string().trim().min(3).optional(),
  role: z.enum(['moderator', 'qa_checker']),
});

export function createModerationRouter({ db }: ModuleContext): Router {
  const router = Router();

  router.get('/terms/:termId/team', (req, res) => {
    const termId = Number(req.params.termId);
    const term = db.prepare('SELECT id, code, name, kind FROM terms WHERE id = ?').get(termId);
    if (!term) {
      return res.status(404).json({ error: 'Dönem veya staj bulunamadı.' });
    }

    const members = db
      .prepare(
        `
        SELECT ur.id, ur.user_id, ur.term_id, ur.role, ur.created_at, u.username
        FROM user_roles ur
        JOIN users u ON u.id = ur.user_id
        WHERE ur.term_id = ?
        ORDER BY CASE ur.role WHEN 'moderator' THEN 1 ELSE 2 END, ur.id ASC
      `
      )
      .all(termId);

    const users = req.user?.isAdmin
      ? db.prepare('SELECT id, username FROM users WHERE is_active = 1 ORDER BY username ASC').all()
      : [];

    res.json({ term, members, users });
  });

  router.post('/terms/:termId/team', requireAuth, (req, res) => {
    const termId = Number(req.params.termId);
    const term = db.prepare('SELECT id FROM terms WHERE id = ?').get(termId);
    if (!term) {
      return res.status(404).json({ error: 'Dönem veya staj bulunamadı.' });
    }
    if (!hasTermRole(req.user, termId, ['moderator'])) {
      return res.status(403).json({ error: 'Ekip atama yetkisi yalnız yönetici veya dönem moderatörüne aittir.' });
    }

    const parsed = assignRoleSchema.safeParse(req.body);
    if (!parsed.success || (!parsed.data.user_id && !parsed.data.username)) {
      return res.status(400).json({ error: 'Kullanıcı ve rol seçimi gerekli.' });
    }

    const targetUser = parsed.data.user_id
      ? (db.prepare('SELECT id, username FROM users WHERE id = ?').get(parsed.data.user_id) as
          | { id: number; username: string }
          | undefined)
      : (db.prepare('SELECT id, username FROM users WHERE username = ?').get(parsed.data.username) as
          | { id: number; username: string }
          | undefined);

    if (!targetUser) {
      return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
    }

    const role = parsed.data.role;

    const existingSameTerm = db
      .prepare('SELECT role FROM user_roles WHERE user_id = ? AND term_id = ?')
      .get(targetUser.id, termId) as { role: string } | undefined;

    if (existingSameTerm) {
      return res.status(409).json({
        error:
          existingSameTerm.role === role
            ? 'Bu kullanıcı zaten bu rolde atanmış.'
            : 'Aynı kişi aynı dönem/stajda hem moderatör hem çıkmış kontrol ekibi üyesi olamaz.',
      });
    }

    if (role === 'moderator') {
      const existingMod = db
        .prepare("SELECT user_id FROM user_roles WHERE term_id = ? AND role = 'moderator'")
        .get(termId);
      if (existingMod) {
        return res.status(409).json({ error: 'Her dönem veya staj için yalnızca 1 moderatör atanabilir.' });
      }
    }

    if (role === 'qa_checker') {
      const qaCount = db
        .prepare("SELECT COUNT(*) AS cnt FROM user_roles WHERE term_id = ? AND role = 'qa_checker'")
        .get(termId) as { cnt: number };
      if (qaCount.cnt >= 3) {
        return res.status(409).json({
          error: 'Bir dönem veya staj için çıkmış kontrol ekibi en fazla 3 kişiden oluşabilir.',
        });
      }
    }

    const info = db
      .prepare('INSERT INTO user_roles (user_id, term_id, role) VALUES (?, ?, ?)')
      .run(targetUser.id, termId, role);

    logAudit(db, {
      action: 'moderation.role_assigned',
      actorId: req.user!.id,
      actorRole: primaryRoleLabel(req.user),
      targetType: 'user_role',
      targetId: Number(info.lastInsertRowid),
      meta: { term_id: termId, assigned_user_id: targetUser.id, role },
    });

    const member = db
      .prepare(
        `
        SELECT ur.id, ur.user_id, ur.term_id, ur.role, ur.created_at, u.username
        FROM user_roles ur
        JOIN users u ON u.id = ur.user_id
        WHERE ur.id = ?
      `
      )
      .get(info.lastInsertRowid);

    res.status(201).json({ member });
  });

  router.delete('/terms/:termId/team/:userId', requireAuth, (req, res) => {
    const termId = Number(req.params.termId);
    const userId = Number(req.params.userId);
    if (!hasTermRole(req.user, termId, ['moderator'])) {
      return res.status(403).json({ error: 'Bu işlem için yetkiniz yok.' });
    }

    const info = db
      .prepare('DELETE FROM user_roles WHERE term_id = ? AND user_id = ?')
      .run(termId, userId);

    if (info.changes === 0) {
      return res.status(404).json({ error: 'Rol kaydı bulunamadı.' });
    }

    logAudit(db, {
      action: 'moderation.role_removed',
      actorId: req.user!.id,
      actorRole: primaryRoleLabel(req.user),
      targetType: 'user_role',
      targetId: userId,
      meta: { term_id: termId },
    });

    res.json({ ok: true });
  });

  return router;
}

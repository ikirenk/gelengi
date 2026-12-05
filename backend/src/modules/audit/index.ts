import { Router } from 'express';
import type { ModuleContext } from '../../types.js';
import { requireAuth } from '../../middleware/auth.js';

export function createAuditRouter({ db }: ModuleContext): Router {
  const router = Router();

  router.get('/', requireAuth, (req, res) => {
    const isStaff =
      req.user!.isAdmin ||
      req.user!.roles.some((r) => r.role === 'moderator' || r.role === 'qa_checker');

    if (!isStaff) {
      return res.status(403).json({ error: 'Denetim kayıtları yalnız moderasyon ve kontrol ekibine açıktır.' });
    }

    const limit = Math.min(200, Math.max(10, Number(req.query.limit || 100)));
    const logs = db
      .prepare(
        `
        SELECT
          al.id,
          al.timestamp,
          al.action,
          al.actor_role,
          al.target_type,
          al.target_id,
          al.status,
          al.meta_json,
          u.username AS actor_username
        FROM audit_logs al
        LEFT JOIN users u ON u.id = al.actor_id
        ORDER BY al.id DESC
        LIMIT ?
      `
      )
      .all(limit);

    res.json({ logs });
  });

  return router;
}

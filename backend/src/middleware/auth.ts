import type { NextFunction, Request, Response } from 'express';
import type Database from 'better-sqlite3';
import type { AppConfig } from '../config.js';
import type { AuthUser, RoleName, UserRoleRow } from '../types.js';
import { verifyToken } from '../utils/crypto.js';

export const SESSION_COOKIE_NAME = 'gelengi_session';

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser | null;
    }
  }
}

export function loadUserWithRoles(db: Database.Database, userId: number): AuthUser | null {
  const user = db
    .prepare(
      `
      SELECT
        u.id,
        u.username,
        u.selected_term_id,
        u.is_active,
        t.code AS term_code,
        t.name AS term_name,
        t.kind AS term_kind
      FROM users u
      LEFT JOIN terms t ON t.id = u.selected_term_id
      WHERE u.id = ?
    `
    )
    .get(userId) as
    | {
        id: number;
        username: string;
        selected_term_id: number | null;
        is_active: number;
        term_code: string | null;
        term_name: string | null;
        term_kind: 'donem' | 'staj' | null;
      }
    | undefined;
  if (!user || user.is_active === 0) return null;

  const roles = db
    .prepare('SELECT id, user_id, term_id, role FROM user_roles WHERE user_id = ?')
    .all(userId) as UserRoleRow[];

  return {
    id: user.id,
    username: user.username,
    selected_term_id: user.selected_term_id,
    selected_term:
      user.selected_term_id && user.term_code && user.term_name && user.term_kind
        ? {
            id: user.selected_term_id,
            code: user.term_code,
            name: user.term_name,
            kind: user.term_kind,
          }
        : null,
    roles,
    isAdmin: roles.some((r) => r.role === 'admin'),
  };
}

export function createAuthMiddleware(db: Database.Database, config: AppConfig) {
  return (req: Request, _res: Response, next: NextFunction) => {
    let token: string | undefined;
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    } else if (req.cookies && typeof req.cookies[SESSION_COOKIE_NAME] === 'string') {
      token = req.cookies[SESSION_COOKIE_NAME];
    }

    if (!token) {
      req.user = null;
      return next();
    }

    const payload = verifyToken(token, config.sessionSecret);
    if (!payload) {
      req.user = null;
      return next();
    }

    req.user = loadUserWithRoles(db, payload.userId);
    next();
  };
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({ error: 'Bu işlem için giriş yapmanız gerekiyor.' });
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({ error: 'Bu işlem için giriş yapmanız gerekiyor.' });
  }
  if (!req.user.isAdmin) {
    return res.status(403).json({ error: 'Bu işlem yalnız yönetici (admin) yetkisiyle yapılabilir.' });
  }
  next();
}

export function hasTermRole(user: AuthUser | null | undefined, termId: number | null, allowed: RoleName[]): boolean {
  if (!user) return false;
  if (user.isAdmin) return true;
  return user.roles.some((r) => allowed.includes(r.role) && (r.term_id === null || r.term_id === termId));
}

export function primaryRoleLabel(user: AuthUser | null | undefined): string {
  if (!user) return 'anonim';
  if (user.isAdmin) return 'admin';
  if (user.roles.some((r) => r.role === 'moderator')) return 'moderator';
  if (user.roles.some((r) => r.role === 'qa_checker')) return 'qa_checker';
  return 'ogrenci';
}

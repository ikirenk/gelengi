import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { ModuleContext } from '../../types.js';
import { hashPassword, signToken, verifyPassword } from '../../utils/crypto.js';
import { logAudit } from '../../utils/audit.js';
import {
  getUserTokenVersion,
  loadUserWithRoles,
  primaryRoleLabel,
  requireAuth,
  SESSION_COOKIE_NAME,
} from '../../middleware/auth.js';

const registerSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, 'Kullanıcı adı en az 3 karakter olmalı.')
    .max(32, 'Kullanıcı adı en fazla 32 karakter olmalı.')
    .regex(/^[a-zA-Z0-9_.-]+$/, 'Sadece harf, rakam, nokta, tire ve alt çizgi kullanılabilir.'),
  password: z.string().min(6, 'Şifre en az 6 karakter olmalı.').max(128),
  selected_term_id: z.number().int().positive().nullable().optional(),
  registration_passcode: z.string().trim().max(128).optional(),
  kvkk_accepted: z.literal(true, {
    errorMap: () => ({
      message: 'Kayıt olmak için KVKK aydınlatma ve açık rıza onayını işaretlemelisiniz.',
    }),
  }),
});

const loginSchema = z.object({
  username: z.string().trim().min(3).max(32),
  password: z.string().min(6).max(128),
});

const profileSchema = z.object({
  selected_term_id: z.number().int().positive().nullable(),
});

const deleteAccountSchema = z.object({
  password: z.string().min(1, 'Hesabı silmek için mevcut şifrenizi girmelisiniz.').max(128),
});

export function createAuthRouter({ db, config }: ModuleContext): Router {
  const router = Router();
  const rateBuckets = new Map<string, { count: number; resetAt: number }>();

  const makeRateLimiter =
    (bucketPrefix: string, maxRequests: number, windowMs = 15 * 60 * 1000) =>
    (req: Request, res: Response, next: NextFunction) => {
      if (config.nodeEnv === 'test') return next();
      const now = Date.now();
      const ip = req.ip || req.socket.remoteAddress || 'unknown';
      const key = `${bucketPrefix}:${ip}`;
      const current = rateBuckets.get(key);
      if (!current || current.resetAt <= now) {
        rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
        if (rateBuckets.size > 5000) {
          for (const [k, v] of rateBuckets) {
            if (v.resetAt <= now) rateBuckets.delete(k);
          }
        }
        return next();
      }
      if (current.count >= maxRequests) {
        return res.status(429).json({
          error: 'Çok fazla deneme yapıldı. Lütfen birkaç dakika sonra tekrar deneyin.',
        });
      }
      current.count += 1;
      return next();
    };

  const loginLimiter = makeRateLimiter('login', 25);
  const registerLimiter = makeRateLimiter('register', 15);

  const timingSafeEqualText = (a: string, b: string): boolean => {
    const aBuf = Buffer.from(a, 'utf8');
    const bBuf = Buffer.from(b, 'utf8');
    if (aBuf.length !== bBuf.length) return false;
    return crypto.timingSafeEqual(aBuf, bBuf);
  };

  const getSettingValue = (key: string): string => {
    const row = db
      .prepare('SELECT value FROM app_settings WHERE key = ?')
      .get(key) as { value: string } | undefined;
    return (row?.value || '').trim();
  };

  const getSettingFlag = (key: string): boolean => getSettingValue(key) === '1';

  router.get('/registration-status', (_req, res) => {
    const passcode = getSettingValue('registration_passcode');
    res.json({
      invite_only: getSettingFlag('test_mode_invite_only'),
      anon_access_disabled: getSettingFlag('anon_access_disabled'),
      audio_upload_hidden: getSettingFlag('audio_upload_hidden'),
      maintenance_admin_only: getSettingFlag('maintenance_admin_only'),
      registration_passcode_required: Boolean(passcode),
    });
  });

  router.post('/register', registerLimiter, (req, res) => {
    if (getSettingFlag('maintenance_admin_only')) {
      return res.status(503).json({
        error: 'Site şu anda yalnızca yönetici erişimine açıktır.',
      });
    }
    if (getSettingFlag('test_mode_invite_only')) {
      return res.status(403).json({
        error: 'Test modu aktif: Yeni hesaplar şu anda yalnızca yönetici tarafından açılabilir.',
      });
    }
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Geçersiz bilgiler.' });
    }
    const expectedPasscode = getSettingValue('registration_passcode');
    if (
      expectedPasscode &&
      !timingSafeEqualText((parsed.data.registration_passcode || '').trim(), expectedPasscode)
    ) {
      return res.status(403).json({
        error: 'Sınıf / davet kodu hatalı veya eksik.',
      });
    }
    const { username, password, selected_term_id } = parsed.data;

    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (existing) {
      return res.status(409).json({ error: 'Bu kullanıcı adı zaten alınmış.' });
    }

    let termId: number | null = selected_term_id ?? null;
    if (termId !== null) {
      const termExists = db.prepare('SELECT id FROM terms WHERE id = ?').get(termId);
      if (!termExists) {
        return res.status(404).json({ error: 'Seçilen dönem veya staj bulunamadı.' });
      }
    } else {
      const firstTerm = db.prepare('SELECT id FROM terms ORDER BY sort_order ASC, id ASC LIMIT 1').get() as
        | { id: number }
        | undefined;
      termId = firstTerm?.id ?? null;
    }

    const passwordHash = hashPassword(password);
    const info = db
      .prepare(
        "INSERT INTO users (username, password_hash, selected_term_id, kvkk_accepted_at) VALUES (?, ?, ?, datetime('now'))"
      )
      .run(username, passwordHash, termId);
    const userId = Number(info.lastInsertRowid);

    const user = loadUserWithRoles(db, userId)!;
    const token = signToken({ userId: user.id, username: user.username, tv: 1 }, config.sessionSecret);

    logAudit(db, {
      action: 'auth.register',
      actorId: user.id,
      actorRole: 'ogrenci',
      targetType: 'user',
      targetId: user.id,
      meta: { selected_term_id: termId },
    });

    res.cookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.nodeEnv === 'production',
      maxAge: 1000 * 60 * 60 * 24 * 180,
    });

    return res.status(201).json({ user, token });
  });

  router.post('/login', loginLimiter, (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Kullanıcı adı veya şifre geçersiz.' });
    }
    const { username, password } = parsed.data;

    const row = db
      .prepare('SELECT id, username, password_hash, is_active, token_version FROM users WHERE username = ?')
      .get(username) as
      | { id: number; username: string; password_hash: string; is_active: number; token_version: number }
      | undefined;

    if (!row || !verifyPassword(password, row.password_hash)) {
      logAudit(db, {
        action: 'auth.login_failed',
        actorRole: 'anonim',
        targetType: 'user',
        status: 'denied',
      });
      return res.status(401).json({ error: 'Kullanıcı adı veya şifre hatalı.' });
    }

    if (row.is_active === 0) {
      return res.status(403).json({ error: 'Bu hesap yönetici tarafından devre dışı bırakıldı.' });
    }

    const user = loadUserWithRoles(db, row.id)!;
    const token = signToken(
      { userId: user.id, username: user.username, tv: row.token_version || 1 },
      config.sessionSecret
    );

    logAudit(db, {
      action: 'auth.login',
      actorId: user.id,
      actorRole: user.isAdmin ? 'admin' : 'ogrenci',
      targetType: 'user',
      targetId: user.id,
    });

    res.cookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.nodeEnv === 'production',
      maxAge: 1000 * 60 * 60 * 24 * 180,
    });

    return res.json({ user, token });
  });

  router.patch('/profile', requireAuth, (req, res) => {
    const parsed = profileSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Geçersiz dönem/staj seçimi.' });
    }
    const { selected_term_id } = parsed.data;
    if (selected_term_id !== null) {
      const termExists = db.prepare('SELECT id FROM terms WHERE id = ?').get(selected_term_id);
      if (!termExists) {
        return res.status(404).json({ error: 'Seçilen dönem veya staj bulunamadı.' });
      }
    }

    db.prepare('UPDATE users SET selected_term_id = ? WHERE id = ?').run(selected_term_id, req.user!.id);

    logAudit(db, {
      action: 'auth.term_updated',
      actorId: req.user!.id,
      actorRole: primaryRoleLabel(req.user),
      targetType: 'user',
      targetId: req.user!.id,
      meta: { selected_term_id },
    });

    const user = loadUserWithRoles(db, req.user!.id)!;
    return res.json({ user });
  });

  router.post('/logout', (req, res) => {
    if (req.user) {
      db.prepare('UPDATE users SET token_version = token_version + 1 WHERE id = ?').run(req.user.id);
    }
    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.nodeEnv === 'production',
    });
    return res.json({ ok: true });
  });

  router.delete('/account', requireAuth, (req, res) => {
    const parsed = deleteAccountSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Şifre gerekli.' });
    }
    const row = db
      .prepare('SELECT id, password_hash FROM users WHERE id = ?')
      .get(req.user!.id) as { id: number; password_hash: string } | undefined;

    if (!row || !verifyPassword(parsed.data.password, row.password_hash)) {
      return res.status(401).json({ error: 'Mevcut şifreniz hatalı.' });
    }

    if (req.user!.isAdmin) {
      const otherAdmins = db
        .prepare(
          `
          SELECT COUNT(DISTINCT u.id) AS cnt
          FROM users u
          JOIN user_roles r ON r.user_id = u.id
          WHERE r.role = 'admin' AND u.is_active = 1 AND u.id != ?
        `
        )
        .get(req.user!.id) as { cnt: number };
      if (otherAdmins.cnt === 0) {
        return res.status(400).json({ error: 'Son aktif yönetici hesabı silinemez.' });
      }
    }

    db.prepare('DELETE FROM users WHERE id = ?').run(req.user!.id);

    logAudit(db, {
      action: 'auth.account_deleted',
      actorRole: primaryRoleLabel(req.user),
      targetType: 'user',
      targetId: req.user!.id,
    });

    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.nodeEnv === 'production',
    });
    return res.json({ ok: true });
  });

  router.get('/me', (req, res) => {
    if (req.user) {
      const tv = getUserTokenVersion(db, req.user.id);
      const freshToken = signToken(
        { userId: req.user.id, username: req.user.username, tv },
        config.sessionSecret
      );
      res.cookie(SESSION_COOKIE_NAME, freshToken, {
        httpOnly: true,
        sameSite: 'lax',
        secure: config.nodeEnv === 'production',
        maxAge: 1000 * 60 * 60 * 24 * 180,
      });
      return res.json({ user: req.user, token: freshToken });
    }
    return res.json({ user: null });
  });

  return router;
}

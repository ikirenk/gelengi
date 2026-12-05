import { Router } from 'express';
import { z } from 'zod';
import type { ModuleContext } from '../../types.js';
import { hashPassword, signToken, verifyPassword } from '../../utils/crypto.js';
import { logAudit } from '../../utils/audit.js';
import { loadUserWithRoles, primaryRoleLabel, requireAuth, SESSION_COOKIE_NAME } from '../../middleware/auth.js';

const registerSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, 'Kullanıcı adı en az 3 karakter olmalı.')
    .max(32, 'Kullanıcı adı en fazla 32 karakter olmalı.')
    .regex(/^[a-zA-Z0-9_.-]+$/, 'Sadece harf, rakam, nokta, tire ve alt çizgi kullanılabilir.'),
  password: z.string().min(6, 'Şifre en az 6 karakter olmalı.').max(128),
  selected_term_id: z.number().int().positive().nullable().optional(),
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

export function createAuthRouter({ db, config }: ModuleContext): Router {
  const router = Router();

  const isInviteOnlyMode = (): boolean => {
    const row = db
      .prepare("SELECT value FROM app_settings WHERE key = 'test_mode_invite_only'")
      .get() as { value: string } | undefined;
    return row?.value === '1';
  };

  router.get('/registration-status', (_req, res) => {
    res.json({ invite_only: isInviteOnlyMode() });
  });

  router.post('/register', (req, res) => {
    if (isInviteOnlyMode()) {
      return res.status(403).json({
        error: 'Test modu aktif: Yeni hesaplar şu anda yalnızca yönetici tarafından açılabilir.',
      });
    }
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Geçersiz bilgiler.' });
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
    const token = signToken({ userId: user.id, username: user.username }, config.sessionSecret);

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

  router.post('/login', (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Kullanıcı adı veya şifre geçersiz.' });
    }
    const { username, password } = parsed.data;

    const row = db
      .prepare('SELECT id, username, password_hash, is_active FROM users WHERE username = ?')
      .get(username) as { id: number; username: string; password_hash: string; is_active: number } | undefined;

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
    const token = signToken({ userId: user.id, username: user.username }, config.sessionSecret);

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

  router.post('/logout', (_req, res) => {
    res.clearCookie(SESSION_COOKIE_NAME);
    return res.json({ ok: true });
  });

  router.get('/me', (req, res) => {
    if (req.user) {
      const freshToken = signToken(
        { userId: req.user.id, username: req.user.username },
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

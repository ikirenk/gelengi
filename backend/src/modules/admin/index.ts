import { Router } from 'express';
import { z } from 'zod';
import type { ModuleContext } from '../../types.js';
import { requireAdmin, requireAuth } from '../../middleware/auth.js';
import { logAudit } from '../../utils/audit.js';
import { hashPassword } from '../../utils/crypto.js';

const termSchema = z.object({
  code: z.string().trim().min(2).max(24),
  name: z.string().trim().min(3).max(120),
  kind: z.enum(['donem', 'staj']),
  sort_order: z.number().int().min(0).default(0),
  exam_start_date: z.string().trim().regex(/^(\d{4}-\d{2}-\d{2})?$/).optional().default(''),
  exam_end_date: z.string().trim().regex(/^(\d{4}-\d{2}-\d{2})?$/).optional().default(''),
});

const termPatchSchema = termSchema.partial();

const courseSchema = z.object({
  term_id: z.number().int().positive(),
  name: z.string().trim().min(2).max(120),
  color: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).default('#0F6B5E'),
  sort_order: z.number().int().min(0).default(0),
});

const topicSchema = z.object({
  course_id: z.number().int().positive(),
  week_number: z.number().int().min(1).max(52).default(1),
  day_of_week: z.number().int().min(1).max(7).default(1),
  schedule_order: z.number().int().min(1).default(1),
  lecture_hours: z.number().int().min(1).max(12).default(2),
  lesson_date: z.string().trim().default(''),
  start_time: z.string().trim().default(''),
  end_time: z.string().trim().default(''),
  requires_qr: z.boolean().default(true),
  title: z.string().trim().min(3).max(160),
  summary: z.string().trim().default(''),
  super_summary: z.string().trim().default(''),
  oral_summary: z.string().trim().default(''),
  oral_super_summary: z.string().trim().default(''),
  is_high_yield: z.boolean().default(false),
  high_yield_traps: z.string().trim().default(''),
});

const deckSchema = z.object({
  term_id: z.number().int().positive(),
  course_id: z.number().int().positive().nullable().optional(),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(400).default(''),
});

const toggleAdminSchema = z.object({
  is_admin: z.boolean(),
});

const toggleActiveSchema = z.object({
  is_active: z.boolean(),
});

const updateReportSchema = z.object({
  status: z.enum(['open', 'resolved', 'dismissed']),
  admin_note: z.string().trim().max(500).optional(),
});

const adminCreateUserSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, 'Kullanıcı adı en az 3 karakter olmalı.')
    .max(32, 'Kullanıcı adı en fazla 32 karakter olmalı.')
    .regex(/^[a-zA-Z0-9_.-]+$/, 'Sadece harf, rakam, nokta, tire ve alt çizgi kullanılabilir.'),
  password: z.string().min(6, 'Şifre en az 6 karakter olmalı.').max(128),
  selected_term_id: z.number().int().positive().nullable().optional(),
  is_admin: z.boolean().optional().default(false),
});

const settingsSchema = z.object({
  test_mode_invite_only: z.boolean().optional(),
  anon_access_disabled: z.boolean().optional(),
  audio_upload_hidden: z.boolean().optional(),
  maintenance_admin_only: z.boolean().optional(),
  registration_passcode: z.string().trim().max(128).optional(),
});

function readAppSettings(db: ModuleContext['db']) {
  const rows = db
    .prepare(
      "SELECT key, value FROM app_settings WHERE key IN ('test_mode_invite_only', 'anon_access_disabled', 'audio_upload_hidden', 'maintenance_admin_only', 'registration_passcode')"
    )
    .all() as Array<{ key: string; value: string }>;
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    test_mode_invite_only: map.get('test_mode_invite_only') === '1',
    anon_access_disabled: map.get('anon_access_disabled') === '1',
    audio_upload_hidden: map.get('audio_upload_hidden') === '1',
    maintenance_admin_only: map.get('maintenance_admin_only') === '1',
    registration_passcode: (map.get('registration_passcode') || '').trim(),
  };
}

export function createAdminRouter({ db }: ModuleContext): Router {
  const router = Router();
  router.use(requireAuth, requireAdmin);

  router.get('/settings', (_req, res) => {
    res.json(readAppSettings(db));
  });

  router.patch('/settings', (req, res) => {
    const parsed = settingsSchema.safeParse(req.body);
    if (
      !parsed.success ||
      (parsed.data.test_mode_invite_only === undefined &&
        parsed.data.anon_access_disabled === undefined &&
        parsed.data.audio_upload_hidden === undefined &&
        parsed.data.maintenance_admin_only === undefined &&
        parsed.data.registration_passcode === undefined)
    ) {
      return res.status(400).json({ error: 'Geçersiz ayar verisi.' });
    }

    const upsert = db.prepare(`
      INSERT INTO app_settings (key, value, updated_at)
      VALUES (?, ?, datetime('now'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
    `);

    if (parsed.data.test_mode_invite_only !== undefined) {
      upsert.run('test_mode_invite_only', parsed.data.test_mode_invite_only ? '1' : '0');
    }
    if (parsed.data.anon_access_disabled !== undefined) {
      upsert.run('anon_access_disabled', parsed.data.anon_access_disabled ? '1' : '0');
    }
    if (parsed.data.audio_upload_hidden !== undefined) {
      upsert.run('audio_upload_hidden', parsed.data.audio_upload_hidden ? '1' : '0');
    }
    if (parsed.data.maintenance_admin_only !== undefined) {
      upsert.run('maintenance_admin_only', parsed.data.maintenance_admin_only ? '1' : '0');
    }
    if (parsed.data.registration_passcode !== undefined) {
      upsert.run('registration_passcode', parsed.data.registration_passcode.trim());
    }

    const updated = readAppSettings(db);
    logAudit(db, {
      action: 'admin.settings_updated',
      actorId: req.user!.id,
      actorRole: 'admin',
      targetType: 'settings',
      meta: {
        test_mode_invite_only: updated.test_mode_invite_only,
        anon_access_disabled: updated.anon_access_disabled,
        audio_upload_hidden: updated.audio_upload_hidden,
        maintenance_admin_only: updated.maintenance_admin_only,
        registration_passcode_set: Boolean(updated.registration_passcode),
      },
    });

    res.json(updated);
  });

  router.get('/overview', (_req, res) => {
    const counts = {
      users: (db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c,
      terms: (db.prepare('SELECT COUNT(*) AS c FROM terms').get() as { c: number }).c,
      courses: (db.prepare('SELECT COUNT(*) AS c FROM courses').get() as { c: number }).c,
      topics: (db.prepare('SELECT COUNT(*) AS c FROM topics').get() as { c: number }).c,
      flashcards: (db.prepare('SELECT COUNT(*) AS c FROM flashcards').get() as { c: number }).c,
      pending_proposals: (
        db.prepare("SELECT COUNT(*) AS c FROM change_requests WHERE status = 'pending'").get() as { c: number }
      ).c,
      audio_recordings: (db.prepare('SELECT COUNT(*) AS c FROM audio_recordings').get() as { c: number }).c,
      open_reports: (
        db.prepare("SELECT COUNT(*) AS c FROM content_reports WHERE status = 'open'").get() as { c: number }
      ).c,
    };
    res.json({ counts });
  });

  router.get('/reports', (_req, res) => {
    const reports = db
      .prepare(
        `
        SELECT
          r.id,
          r.category,
          r.target_ref,
          r.reason,
          r.contact_note,
          r.reporter_user_id,
          u.username AS reporter_username,
          r.status,
          r.admin_note,
          r.created_at,
          r.resolved_at
        FROM content_reports r
        LEFT JOIN users u ON u.id = r.reporter_user_id
        ORDER BY CASE WHEN r.status = 'open' THEN 0 ELSE 1 END ASC, r.id DESC
        LIMIT 200
      `
      )
      .all();
    res.json({ reports });
  });

  router.patch('/reports/:id', (req, res) => {
    const id = Number(req.params.id);
    const parsed = updateReportSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Geçersiz bildirim durumu.' });
    }
    const resolvedAt = parsed.data.status === 'open' ? '' : new Date().toISOString();
    const info = db
      .prepare(
        `
        UPDATE content_reports
        SET status = ?, admin_note = COALESCE(?, admin_note), resolved_at = ?
        WHERE id = ?
      `
      )
      .run(parsed.data.status, parsed.data.admin_note ?? null, resolvedAt, id);

    if (info.changes === 0) {
      return res.status(404).json({ error: 'İçerik bildirimi bulunamadı.' });
    }

    logAudit(db, {
      action: 'admin.report_updated',
      actorId: req.user!.id,
      actorRole: 'admin',
      targetType: 'content_report',
      targetId: id,
      meta: { status: parsed.data.status },
    });

    const report = db.prepare('SELECT * FROM content_reports WHERE id = ?').get(id);
    res.json({ report });
  });

  router.get('/users', (_req, res) => {
    const users = db
      .prepare(
        `
        SELECT
          u.id,
          u.username,
          u.selected_term_id,
          u.is_active,
          t.name AS selected_term_name,
          u.created_at
        FROM users u
        LEFT JOIN terms t ON t.id = u.selected_term_id
        ORDER BY u.id ASC
      `
      )
      .all() as Array<{
      id: number;
      username: string;
      selected_term_id: number | null;
      is_active: number;
      selected_term_name: string | null;
      created_at: string;
    }>;

    const roles = db
      .prepare(
        `
        SELECT ur.user_id, ur.term_id, ur.role, t.name AS term_name
        FROM user_roles ur
        LEFT JOIN terms t ON t.id = ur.term_id
      `
      )
      .all() as Array<{ user_id: number; term_id: number | null; role: string; term_name: string | null }>;

    const result = users.map((u) => ({
      ...u,
      roles: roles.filter((r) => r.user_id === u.id),
      isAdmin: roles.some((r) => r.user_id === u.id && r.role === 'admin'),
    }));

    res.json({ users: result });
  });

  router.patch('/users/:id/admin', (req, res) => {
    const userId = Number(req.params.id);
    const parsed = toggleAdminSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Geçersiz istek.' });
    }
    if (userId === req.user!.id && !parsed.data.is_admin) {
      return res.status(400).json({ error: 'Kendi yönetici yetkinizi kaldıramazsınız.' });
    }
    const target = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
    if (!target) {
      return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
    }

    if (parsed.data.is_admin) {
      const has = db.prepare("SELECT id FROM user_roles WHERE user_id = ? AND role = 'admin'").get(userId);
      if (!has) {
        db.prepare("INSERT INTO user_roles (user_id, term_id, role) VALUES (?, NULL, 'admin')").run(userId);
      }
    } else {
      db.prepare("DELETE FROM user_roles WHERE user_id = ? AND role = 'admin'").run(userId);
    }

    logAudit(db, {
      action: parsed.data.is_admin ? 'admin.grant_admin' : 'admin.revoke_admin',
      actorId: req.user!.id,
      actorRole: 'admin',
      targetType: 'user',
      targetId: userId,
    });

    res.json({ ok: true, user_id: userId, is_admin: parsed.data.is_admin });
  });

  router.post('/users', (req, res) => {
    const parsed = adminCreateUserSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Geçersiz kullanıcı bilgileri.' });
    }
    const { username, password, selected_term_id, is_admin } = parsed.data;

    const dup = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (dup) {
      return res.status(409).json({ error: 'Bu kullanıcı adı zaten mevcut.' });
    }

    let termId: number | null = selected_term_id ?? null;
    if (termId !== null) {
      const termExists = db.prepare('SELECT id FROM terms WHERE id = ?').get(termId);
      if (!termExists) {
        return res.status(404).json({ error: 'Seçilen dönem/staj bulunamadı.' });
      }
    } else {
      const firstTerm = db.prepare('SELECT id FROM terms ORDER BY sort_order ASC, id ASC LIMIT 1').get() as
        | { id: number }
        | undefined;
      termId = firstTerm?.id ?? null;
    }

    const info = db
      .prepare('INSERT INTO users (username, password_hash, selected_term_id, is_active) VALUES (?, ?, ?, 1)')
      .run(username, hashPassword(password), termId);
    const newId = Number(info.lastInsertRowid);

    if (is_admin) {
      db.prepare("INSERT OR IGNORE INTO user_roles (user_id, term_id, role) VALUES (?, NULL, 'admin')").run(newId);
    }

    logAudit(db, {
      action: 'admin.user_created',
      actorId: req.user!.id,
      actorRole: 'admin',
      targetType: 'user',
      targetId: newId,
      meta: { is_admin },
    });

    res.status(201).json({ ok: true, id: newId, username, is_admin });
  });

  router.patch('/users/:id/active', (req, res) => {
    const userId = Number(req.params.id);
    const parsed = toggleActiveSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Geçersiz durum verisi.' });
    }
    if (userId === req.user!.id && !parsed.data.is_active) {
      return res.status(400).json({ error: 'Kendi aktif oturumunuzu devre dışı bırakamazsınız.' });
    }
    const info = parsed.data.is_active
      ? db.prepare('UPDATE users SET is_active = 1 WHERE id = ?').run(userId)
      : db
          .prepare('UPDATE users SET is_active = 0, token_version = token_version + 1 WHERE id = ?')
          .run(userId);
    if (info.changes === 0) {
      return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
    }

    logAudit(db, {
      action: parsed.data.is_active ? 'admin.user_enabled' : 'admin.user_disabled',
      actorId: req.user!.id,
      actorRole: 'admin',
      targetType: 'user',
      targetId: userId,
    });

    res.json({ ok: true, user_id: userId, is_active: parsed.data.is_active ? 1 : 0 });
  });

  router.delete('/users/:id', (req, res) => {
    const userId = Number(req.params.id);
    if (userId === req.user!.id) {
      return res.status(400).json({
        error: 'Kendi hesabınızı buradan silemezsiniz. Önce yeni bir yönetici hesabı oluşturup ona giriş yapın, ardından bu hesabı silin.',
      });
    }
    const info = db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    if (info.changes === 0) {
      return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
    }

    logAudit(db, {
      action: 'admin.user_deleted',
      actorId: req.user!.id,
      actorRole: 'admin',
      targetType: 'user',
      targetId: userId,
    });

    res.json({ ok: true });
  });

  router.post('/terms', (req, res) => {
    const parsed = termSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Geçersiz dönem/staj.' });
    }
    const dup = db.prepare('SELECT id FROM terms WHERE code = ?').get(parsed.data.code);
    if (dup) {
      return res.status(409).json({ error: 'Bu kodla başka bir dönem veya staj zaten var.' });
    }
    const info = db
      .prepare(
        'INSERT INTO terms (code, name, kind, sort_order, exam_start_date, exam_end_date) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(
        parsed.data.code,
        parsed.data.name,
        parsed.data.kind,
        parsed.data.sort_order,
        parsed.data.exam_start_date,
        parsed.data.exam_end_date
      );

    const termId = Number(info.lastInsertRowid);
    logAudit(db, {
      action: 'admin.term_created',
      actorId: req.user!.id,
      actorRole: 'admin',
      targetType: 'term',
      targetId: termId,
    });
    const term = db.prepare('SELECT * FROM terms WHERE id = ?').get(termId);
    res.status(201).json({ term });
  });

  router.patch('/terms/:id', (req, res) => {
    const id = Number(req.params.id);
    const parsed = termPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Geçersiz veri.' });
    }
    const existing = db.prepare('SELECT * FROM terms WHERE id = ?').get(id) as
      | {
          id: number;
          code: string;
          name: string;
          kind: string;
          sort_order: number;
          exam_start_date: string;
          exam_end_date: string;
        }
      | undefined;
    if (!existing) {
      return res.status(404).json({ error: 'Dönem/staj bulunamadı.' });
    }

    db.prepare(
      'UPDATE terms SET code = ?, name = ?, kind = ?, sort_order = ?, exam_start_date = ?, exam_end_date = ? WHERE id = ?'
    ).run(
      parsed.data.code ?? existing.code,
      parsed.data.name ?? existing.name,
      parsed.data.kind ?? existing.kind,
      parsed.data.sort_order ?? existing.sort_order,
      parsed.data.exam_start_date ?? existing.exam_start_date,
      parsed.data.exam_end_date ?? existing.exam_end_date,
      id
    );
    const term = db.prepare('SELECT * FROM terms WHERE id = ?').get(id);
    res.json({ term });
  });

  router.delete('/terms/:id', (req, res) => {
    const id = Number(req.params.id);
    const info = db.prepare('DELETE FROM terms WHERE id = ?').run(id);
    if (info.changes === 0) {
      return res.status(404).json({ error: 'Dönem/staj bulunamadı.' });
    }
    logAudit(db, {
      action: 'admin.term_deleted',
      actorId: req.user!.id,
      actorRole: 'admin',
      targetType: 'term',
      targetId: id,
    });
    res.json({ ok: true });
  });

  router.post('/courses', (req, res) => {
    const parsed = courseSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Geçersiz ders.' });
    }
    const term = db.prepare('SELECT id FROM terms WHERE id = ?').get(parsed.data.term_id);
    if (!term) {
      return res.status(404).json({ error: 'Dönem veya staj bulunamadı.' });
    }
    const info = db
      .prepare('INSERT INTO courses (term_id, name, color, sort_order) VALUES (?, ?, ?, ?)')
      .run(parsed.data.term_id, parsed.data.name, parsed.data.color, parsed.data.sort_order);

    const course = db.prepare('SELECT * FROM courses WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json({ course });
  });

  router.delete('/courses/:id', (req, res) => {
    const id = Number(req.params.id);
    const info = db.prepare('DELETE FROM courses WHERE id = ?').run(id);
    if (info.changes === 0) {
      return res.status(404).json({ error: 'Ders bulunamadı.' });
    }
    res.json({ ok: true });
  });

  router.post('/topics', (req, res) => {
    const parsed = topicSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Geçersiz konu.' });
    }
    const course = db.prepare('SELECT id FROM courses WHERE id = ?').get(parsed.data.course_id);
    if (!course) {
      return res.status(404).json({ error: 'Ders bulunamadı.' });
    }
    const info = db
      .prepare(
        `
        INSERT INTO topics (
          course_id, week_number, day_of_week, schedule_order, lecture_hours,
          lesson_date, start_time, end_time, requires_qr,
          title, summary, super_summary, oral_summary, oral_super_summary,
          is_high_yield, high_yield_traps
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
      )
      .run(
        parsed.data.course_id,
        parsed.data.week_number,
        parsed.data.day_of_week,
        parsed.data.schedule_order,
        parsed.data.lecture_hours,
        parsed.data.lesson_date,
        parsed.data.start_time,
        parsed.data.end_time,
        parsed.data.requires_qr ? 1 : 0,
        parsed.data.title,
        parsed.data.summary,
        parsed.data.super_summary,
        parsed.data.oral_summary,
        parsed.data.oral_super_summary,
        parsed.data.is_high_yield ? 1 : 0,
        parsed.data.high_yield_traps
      );
    const topic = db.prepare('SELECT * FROM topics WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json({ topic });
  });

  router.delete('/topics/:id', (req, res) => {
    const id = Number(req.params.id);
    const info = db.prepare('DELETE FROM topics WHERE id = ?').run(id);
    if (info.changes === 0) {
      return res.status(404).json({ error: 'Konu bulunamadı.' });
    }
    res.json({ ok: true });
  });

  router.post('/decks', (req, res) => {
    const parsed = deckSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Geçersiz deste.' });
    }
    const term = db.prepare('SELECT id FROM terms WHERE id = ?').get(parsed.data.term_id);
    if (!term) {
      return res.status(404).json({ error: 'Dönem/staj bulunamadı.' });
    }
    const info = db
      .prepare('INSERT INTO decks (term_id, course_id, name, description) VALUES (?, ?, ?, ?)')
      .run(parsed.data.term_id, parsed.data.course_id ?? null, parsed.data.name, parsed.data.description);
    const deck = db.prepare('SELECT * FROM decks WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json({ deck });
  });

  router.delete('/decks/:id', (req, res) => {
    const id = Number(req.params.id);
    const info = db.prepare('DELETE FROM decks WHERE id = ?').run(id);
    if (info.changes === 0) {
      return res.status(404).json({ error: 'Deste bulunamadı.' });
    }
    res.json({ ok: true });
  });

  return router;
}

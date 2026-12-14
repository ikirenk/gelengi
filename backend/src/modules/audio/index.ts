import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import type { ModuleContext } from '../../types.js';
import { primaryRoleLabel } from '../../middleware/auth.js';
import { logAudit } from '../../utils/audit.js';
import { createTranscriptionProvider } from './provider.js';

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/aac',
  'audio/ogg',
  'audio/webm',
]);

const ALLOWED_AUDIO_EXTS = new Set(['.mp3', '.m4a', '.wav', '.ogg', '.webm', '.aac', '.mp4']);

function isAudioHidden(db: ModuleContext['db']): boolean {
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = 'audio_upload_hidden'")
    .get() as { value: string } | undefined;
  return row?.value === '1';
}

export function createAudioRouter({ db, config }: ModuleContext): Router {
  const router = Router();
  fs.mkdirSync(config.audioDir, { recursive: true });
  const provider = createTranscriptionProvider(config);

  const rejectIfAudioHidden = (req: Request, res: Response, next: NextFunction) => {
    if (isAudioHidden(db) && !req.user?.isAdmin) {
      return res.status(403).json({ error: 'Ses kaydı özelliği yönetici tarafından kapatılmıştır.' });
    }
    return next();
  };

  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, config.audioDir),
    filename: (_req, file, cb) => {
      const rawExt = path.extname(file.originalname).toLowerCase();
      const safeExt = ALLOWED_AUDIO_EXTS.has(rawExt) ? rawExt : '.mp3';
      cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${safeExt}`);
    },
  });

  const upload = multer({
    storage,
    limits: { fileSize: 50 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      const rawExt = path.extname(file.originalname).toLowerCase();
      const mimeOk = ALLOWED_AUDIO_MIMES.has(file.mimetype) || file.mimetype.startsWith('audio/');
      const extOk = !rawExt || ALLOWED_AUDIO_EXTS.has(rawExt);
      if (mimeOk && extOk) {
        cb(null, true);
      } else {
        cb(new Error('Yalnızca ses dosyaları yüklenebilir (mp3, m4a, wav, ogg, webm, aac, mp4).'));
      }
    },
  });

  router.get('/topics/:id/audio', (req, res) => {
    if (isAudioHidden(db) && !req.user?.isAdmin) {
      return res.json({ recordings: [] });
    }
    const topicId = Number(req.params.id);
    const recordings = db
      .prepare(
        `
        SELECT id, topic_id, title, original_filename, mime_type, size_bytes, status, transcript, auto_summary, uploader_label, created_at
        FROM audio_recordings
        WHERE topic_id = ?
        ORDER BY created_at DESC
      `
      )
      .all(topicId);
    res.json({ recordings });
  });

  router.post('/topics/:id/audio', rejectIfAudioHidden, upload.single('file'), (req, res) => {
    const topicId = Number(req.params.id);
    const topic = db.prepare('SELECT id, title FROM topics WHERE id = ?').get(topicId) as
      | { id: number; title: string }
      | undefined;

    if (!topic) {
      if (req.file) fs.unlinkSync(req.file.path);
      return res.status(404).json({ error: 'Konu bulunamadı.' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'Ses dosyası seçilmedi.' });
    }

    const title =
      typeof req.body?.title === 'string' && req.body.title.trim().length > 0
        ? req.body.title.trim().slice(0, 120)
        : req.file.originalname;

    const uploaderLabel = req.user
      ? req.user.username
      : typeof req.body?.uploader_label === 'string' && req.body.uploader_label.trim()
        ? req.body.uploader_label.trim().slice(0, 40)
        : 'Anonim';

    const storedFilename = path.basename(req.file.path);
    const info = db
      .prepare(
        `
        INSERT INTO audio_recordings (
          topic_id, title, original_filename, stored_path, mime_type, size_bytes, status, uploader_id, uploader_label
        ) VALUES (?, ?, ?, ?, ?, ?, 'uploaded', ?, ?)
      `
      )
      .run(
        topicId,
        title,
        req.file.originalname,
        storedFilename,
        req.file.mimetype,
        req.file.size,
        req.user?.id ?? null,
        uploaderLabel
      );

    const recordingId = Number(info.lastInsertRowid);
    logAudit(db, {
      action: 'audio.uploaded',
      actorId: req.user?.id ?? null,
      actorRole: primaryRoleLabel(req.user),
      targetType: 'audio_recording',
      targetId: recordingId,
    });

    const recording = db
      .prepare(
        'SELECT id, topic_id, title, original_filename, mime_type, size_bytes, status, transcript, auto_summary, uploader_label, created_at FROM audio_recordings WHERE id = ?'
      )
      .get(recordingId);

    res.status(201).json({ recording });
  });

  router.get('/audio/:id/stream', rejectIfAudioHidden, (req, res) => {
    const id = Number(req.params.id);
    const rec = db
      .prepare('SELECT stored_path, mime_type, original_filename FROM audio_recordings WHERE id = ?')
      .get(id) as { stored_path: string; mime_type: string; original_filename: string } | undefined;

    if (!rec) {
      return res.status(404).json({ error: 'Ses kaydı bulunamadı.' });
    }
    const fullPath = path.resolve(config.audioDir, path.basename(rec.stored_path));
    if (!fs.existsSync(fullPath)) {
      return res.status(404).json({ error: 'Ses dosyası diskte bulunamadı.' });
    }
    const ext = path.extname(fullPath);
    res.setHeader('Content-Type', rec.mime_type || 'audio/mpeg');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `inline; filename="recording${ext}"`);
    res.sendFile(fullPath);
  });

  router.post('/audio/:id/transcribe', rejectIfAudioHidden, async (req, res) => {
    const id = Number(req.params.id);
    const rec = db
      .prepare(
        `
        SELECT a.id, a.stored_path, a.mime_type, t.title AS topic_title
        FROM audio_recordings a
        JOIN topics t ON t.id = a.topic_id
        WHERE a.id = ?
      `
      )
      .get(id) as { id: number; stored_path: string; mime_type: string; topic_title: string } | undefined;

    if (!rec) {
      return res.status(404).json({ error: 'Ses kaydı bulunamadı.' });
    }

    const fullPath = path.resolve(config.audioDir, path.basename(rec.stored_path));
    db.prepare("UPDATE audio_recordings SET status = 'processing' WHERE id = ?").run(id);

    try {
      const { transcript, autoSummary } = await provider.transcribe(
        fullPath,
        rec.topic_title,
        rec.mime_type
      );

      db.prepare(
        `
        UPDATE audio_recordings
        SET status = 'completed', transcript = ?, auto_summary = ?
        WHERE id = ?
      `
      ).run(transcript, autoSummary, id);

      logAudit(db, {
        action: 'audio.transcribed',
        actorId: req.user?.id ?? null,
        actorRole: primaryRoleLabel(req.user),
        targetType: 'audio_recording',
        targetId: id,
      });

      const updated = db
        .prepare(
          'SELECT id, topic_id, title, original_filename, mime_type, size_bytes, status, transcript, auto_summary, uploader_label, created_at FROM audio_recordings WHERE id = ?'
        )
        .get(id);

      return res.json({ recording: updated });
    } catch (err) {
      db.prepare("UPDATE audio_recordings SET status = 'failed' WHERE id = ?").run(id);
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Transkript işlemi başarısız oldu.',
      });
    }
  });

  return router;
}

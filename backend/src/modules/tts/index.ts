import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import type { ModuleContext } from '../../types.js';
import { normalizeMedicalMarkdownForTts, splitIntoTtsChunks } from './textNormalizer.js';
import { TtsService, type TtsAudioExt } from './service.js';

type NoteSection = 'ozet' | 'super' | 'sozlu';

interface TopicRow {
  id: number;
  title: string;
  summary: string;
  super_summary: string;
  oral_summary: string;
  oral_super_summary: string;
  high_yield_traps: string;
  term_kind: 'donem' | 'staj';
}

const VALID_SECTIONS = new Set<NoteSection>(['ozet', 'super', 'sozlu']);
const SAFE_CACHE_FILENAME_RE = /^[a-f0-9]{16,64}\.(ogg|mp3|m4a|wav)$/;

const CONTENT_TYPES: Record<TtsAudioExt, string> = {
  ogg: 'audio/ogg',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
};

export function extractSectionMarkdown(topic: TopicRow, section: NoteSection): string {
  if (section === 'ozet') {
    return topic.summary || '';
  }
  if (section === 'super') {
    return [
      topic.super_summary || '',
      topic.high_yield_traps ? `## Sınav Tuzakları\n${topic.high_yield_traps}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
  }
  return [
    topic.oral_summary || '',
    topic.oral_super_summary ? `## Sözlü Hızlı Özet\n${topic.oral_super_summary}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function createTtsRouter({ db, config }: ModuleContext): Router {
  const router = Router();
  const ttsService = new TtsService(config);

  const loadTopicSection = (topicIdRaw: string, sectionRaw: string) => {
    const topicId = Number(topicIdRaw);
    if (!Number.isInteger(topicId) || topicId <= 0) {
      return { ok: false, errorStatus: 400, error: 'Geçersiz konu kimliği.' } as const;
    }
    if (!VALID_SECTIONS.has(sectionRaw as NoteSection)) {
      return { ok: false, errorStatus: 400, error: 'Geçersiz özet bölümü.' } as const;
    }
    const section = sectionRaw as NoteSection;

    const topic = db
      .prepare(
        `
        SELECT t.id, t.title, t.summary, t.super_summary, t.oral_summary, t.oral_super_summary, t.high_yield_traps, tm.kind AS term_kind
        FROM topics t
        JOIN courses c ON c.id = t.course_id
        JOIN terms tm ON tm.id = c.term_id
        WHERE t.id = ?
      `
      )
      .get(topicId) as TopicRow | undefined;

    if (!topic) {
      return { ok: false, errorStatus: 404, error: 'Konu bulunamadı.' } as const;
    }

    const rawMarkdown = extractSectionMarkdown(topic, section);
    const normalized = normalizeMedicalMarkdownForTts(rawMarkdown);
    const chunks = splitIntoTtsChunks(normalized);

    return { ok: true, topic, section, normalized, chunks } as const;
  };

  router.get('/status', (_req, res) => {
    const status = ttsService.detectModelStatus();
    res.json(status);
  });

  router.get('/topics/:id/sections/:section/meta', (req, res) => {
    const loaded = loadTopicSection(req.params.id, req.params.section);
    if (!loaded.ok) {
      return res.status(loaded.errorStatus).json({ error: loaded.error });
    }

    const { normalized, chunks } = loaded;
    if (!normalized || chunks.length === 0) {
      return res.json({
        empty: true,
        status: 'empty',
        charCount: 0,
        estimatedSeconds: 0,
        totalChunks: 0,
        doneChunks: 0,
      });
    }

    const modelStatus = ttsService.detectModelStatus();
    const charCount = normalized.length;
    const estimatedSeconds = Math.max(2, Math.round(charCount / 14));

    if (!modelStatus.enabled || !modelStatus.ready) {
      return res.json({
        empty: false,
        status: 'unavailable',
        engine: modelStatus.engine,
        format: modelStatus.format,
        message: modelStatus.message,
        setupHint: modelStatus.setupHint,
        charCount,
        estimatedSeconds,
        totalChunks: chunks.length,
        doneChunks: 0,
      });
    }

    const cacheKey = ttsService.buildCacheKey(normalized, modelStatus);
    const cached = ttsService.getCachedFile(cacheKey, modelStatus.ext);
    if (cached) {
      return res.json({
        empty: false,
        status: 'ready',
        cacheKey,
        audioUrl: `/api/tts/cache/${cached.filename}`,
        sizeBytes: cached.sizeBytes,
        engine: modelStatus.engine,
        format: modelStatus.format,
        charCount,
        estimatedSeconds,
        totalChunks: chunks.length,
        doneChunks: chunks.length,
      });
    }

    const job = ttsService.getJobSnapshot(cacheKey);
    if (job && (job.status === 'queued' || job.status === 'generating')) {
      return res.json({
        empty: false,
        status: 'generating',
        cacheKey,
        engine: modelStatus.engine,
        format: modelStatus.format,
        charCount,
        estimatedSeconds,
        totalChunks: job.totalChunks,
        doneChunks: job.doneChunks,
      });
    }

    if (job && job.status === 'failed') {
      return res.json({
        empty: false,
        status: 'failed',
        cacheKey,
        engine: modelStatus.engine,
        format: modelStatus.format,
        error: job.error || 'Ses sentezi başarısız oldu.',
        charCount,
        estimatedSeconds,
        totalChunks: job.totalChunks,
        doneChunks: job.doneChunks,
      });
    }

    return res.json({
      empty: false,
      status: 'idle',
      cacheKey,
      engine: modelStatus.engine,
      format: modelStatus.format,
      charCount,
      estimatedSeconds,
      totalChunks: chunks.length,
      doneChunks: 0,
    });
  });

  router.post('/topics/:id/sections/:section/synthesize', (req, res) => {
    const loaded = loadTopicSection(req.params.id, req.params.section);
    if (!loaded.ok) {
      return res.status(loaded.errorStatus).json({ error: loaded.error });
    }

    const { topic, section, normalized, chunks } = loaded;
    if (!normalized || chunks.length === 0) {
      return res.status(400).json({ error: 'Bu bölümde seslendirilecek metin bulunmuyor.' });
    }

    const modelStatus = ttsService.detectModelStatus();
    if (!modelStatus.enabled || !modelStatus.ready) {
      return res.status(503).json({
        error: modelStatus.message,
        setupHint: modelStatus.setupHint,
      });
    }

    const cacheKey = ttsService.buildCacheKey(normalized, modelStatus);
    const job = ttsService.enqueueSynthesis(cacheKey, chunks, modelStatus);
    const charCount = normalized.length;
    const estimatedSeconds = Math.max(2, Math.round(charCount / 14));
    const metaUrl = `/api/tts/topics/${topic.id}/sections/${section}/meta`;

    if (job.status === 'ready' && job.filename) {
      return res.status(200).json({
        status: 'ready',
        cacheKey,
        audioUrl: `/api/tts/cache/${job.filename}`,
        metaUrl,
        engine: modelStatus.engine,
        format: modelStatus.format,
        charCount,
        estimatedSeconds,
        totalChunks: job.totalChunks,
        doneChunks: job.doneChunks,
      });
    }

    return res.status(202).json({
      status: 'generating',
      cacheKey,
      metaUrl,
      engine: modelStatus.engine,
      format: modelStatus.format,
      charCount,
      estimatedSeconds,
      totalChunks: job.totalChunks,
      doneChunks: job.doneChunks,
    });
  });

  router.get('/cache/:filename', (req, res) => {
    const filename = req.params.filename || '';
    const match = filename.match(SAFE_CACHE_FILENAME_RE);
    if (!match) {
      return res.status(400).json({ error: 'Geçersiz ses dosyası adı.' });
    }

    const ext = match[1] as TtsAudioExt;
    const fullPath = path.resolve(config.ttsCacheDir, path.basename(filename));
    if (!fullPath.startsWith(path.resolve(config.ttsCacheDir) + path.sep) || !fs.existsSync(fullPath)) {
      return res.status(404).json({ error: 'Önbellekte ses dosyası bulunamadı.' });
    }

    res.setHeader('Content-Type', CONTENT_TYPES[ext]);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
    return res.sendFile(fullPath);
  });

  return router;
}

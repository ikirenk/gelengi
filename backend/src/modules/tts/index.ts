import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import type { ModuleContext } from '../../types.js';
import { splitMarkdownIntoBlocks, type TtsMarkdownBlock } from './textNormalizer.js';
import {
  extractTopicSectionMarkdown,
  TtsService,
  type TtsAudioExt,
  type TtsNoteSection,
} from './service.js';

interface TopicRow {
  id: number;
  title: string;
  updated_at: string;
  summary: string;
  super_summary: string;
  oral_summary: string;
  oral_super_summary: string;
  high_yield_traps: string;
  term_kind: 'donem' | 'staj';
}

interface CachedSectionInfo {
  blocks: TtsMarkdownBlock[];
  normalized: string;
  totalChunks: number;
}

const MAX_SECTION_CACHE_ENTRIES = 300;

const VALID_SECTIONS = new Set<TtsNoteSection>(['ozet', 'super', 'sozlu']);
const SAFE_CACHE_FILENAME_RE = /^[a-f0-9]{16,64}\.(ogg|mp3|m4a|wav)$/;

const CONTENT_TYPES: Record<TtsAudioExt, string> = {
  ogg: 'audio/ogg',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
};

export function extractSectionMarkdown(
  topic: Pick<
    TopicRow,
    'summary' | 'super_summary' | 'oral_summary' | 'oral_super_summary' | 'high_yield_traps'
  >,
  section: TtsNoteSection
): string {
  return extractTopicSectionMarkdown(topic, section);
}

export function createTtsRouter({ db, config }: ModuleContext): Router {
  const router = Router();
  const ttsService = new TtsService(config);
  ttsService.startBackgroundScheduler(db);
  const sectionCache = new Map<string, CachedSectionInfo>();

  const loadTopicSection = (topicIdRaw: string, sectionRaw: string) => {
    const topicId = Number(topicIdRaw);
    if (!Number.isInteger(topicId) || topicId <= 0) {
      return { ok: false, errorStatus: 400, error: 'Geçersiz konu kimliği.' } as const;
    }
    if (!VALID_SECTIONS.has(sectionRaw as TtsNoteSection)) {
      return { ok: false, errorStatus: 400, error: 'Geçersiz özet bölümü.' } as const;
    }
    const section = sectionRaw as TtsNoteSection;

    const topic = db
      .prepare(
        `
        SELECT t.id, t.title, t.updated_at, t.summary, t.super_summary, t.oral_summary, t.oral_super_summary, t.high_yield_traps, tm.kind AS term_kind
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

    const cacheKey = `${topic.id}:${section}:${topic.updated_at}`;
    const cached = sectionCache.get(cacheKey);
    if (cached) {
      return { ok: true, topic, section, ...cached } as const;
    }

    const rawMarkdown = extractTopicSectionMarkdown(topic, section);
    const blocks = splitMarkdownIntoBlocks(rawMarkdown);
    const normalized = blocks.map((b) => b.normalized).join('\n');
    const totalChunks = blocks.reduce((acc, b) => acc + b.chunks.length, 0);

    if (sectionCache.size >= MAX_SECTION_CACHE_ENTRIES) {
      const oldestKey = sectionCache.keys().next().value;
      if (oldestKey) sectionCache.delete(oldestKey);
    }
    sectionCache.set(cacheKey, { blocks, normalized, totalChunks });

    return { ok: true, topic, section, blocks, normalized, totalChunks } as const;
  };

  router.get('/status', (_req, res) => {
    const status = ttsService.detectModelStatus();
    res.json({
      ...status,
      background: ttsService.getBackgroundStatus(),
    });
  });

  router.get('/topics/:id/sections/:section/meta', (req, res) => {
    const loaded = loadTopicSection(req.params.id, req.params.section);
    if (!loaded.ok) {
      return res.status(loaded.errorStatus).json({ error: loaded.error });
    }

    const { blocks, normalized, totalChunks } = loaded;
    if (!normalized || totalChunks === 0) {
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
        totalChunks,
        doneChunks: 0,
      });
    }

    const cacheKey = ttsService.buildCacheKey(blocks, modelStatus);
    const cached = ttsService.getCachedFile(cacheKey, modelStatus.ext);
    if (cached) {
      return res.json({
        empty: false,
        status: 'ready',
        cacheKey,
        audioUrl: `/api/tts/cache/${cached.filename}`,
        sizeBytes: cached.sizeBytes,
        durationSec: cached.manifest.durationSec,
        blocks: cached.manifest.blocks,
        engine: modelStatus.engine,
        format: modelStatus.format,
        charCount,
        estimatedSeconds,
        totalChunks,
        doneChunks: totalChunks,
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
      totalChunks,
      doneChunks: 0,
    });
  });

  router.post('/topics/:id/sections/:section/synthesize', (req, res) => {
    const loaded = loadTopicSection(req.params.id, req.params.section);
    if (!loaded.ok) {
      return res.status(loaded.errorStatus).json({ error: loaded.error });
    }

    const { topic, section, blocks, normalized, totalChunks } = loaded;
    if (!normalized || totalChunks === 0) {
      return res.status(400).json({ error: 'Bu bölümde seslendirilecek metin bulunmuyor.' });
    }

    const modelStatus = ttsService.detectModelStatus();
    if (!modelStatus.enabled || !modelStatus.ready) {
      return res.status(503).json({
        error: modelStatus.message,
        setupHint: modelStatus.setupHint,
      });
    }

    const cacheKey = ttsService.buildCacheKey(blocks, modelStatus);
    const job = ttsService.enqueueSynthesis(cacheKey, blocks, 'high', modelStatus);
    const charCount = normalized.length;
    const estimatedSeconds = Math.max(2, Math.round(charCount / 14));
    const metaUrl = `/api/tts/topics/${topic.id}/sections/${section}/meta`;

    if (job.status === 'ready' && job.filename) {
      const cached = ttsService.getCachedFile(cacheKey, modelStatus.ext);
      return res.status(200).json({
        status: 'ready',
        cacheKey,
        audioUrl: `/api/tts/cache/${job.filename}`,
        durationSec: cached?.manifest.durationSec,
        blocks: cached?.manifest.blocks,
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
    if (
      !fullPath.startsWith(path.resolve(config.ttsCacheDir) + path.sep) ||
      !fs.existsSync(fullPath)
    ) {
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

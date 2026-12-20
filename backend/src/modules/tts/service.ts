import { execFile, execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type Database from 'better-sqlite3';
import type { AppConfig } from '../../config.js';
import {
  NORMALIZER_VERSION,
  splitMarkdownIntoBlocks,
  type TtsMarkdownBlock,
} from './textNormalizer.js';

const execFileAsync = promisify(execFile);

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(CURRENT_DIR, '../../../..');
export const WORKER_SCRIPT_PATH = path.join(REPO_ROOT, 'scripts', 'tts-worker.mjs');

export type TtsAudioExt = 'ogg' | 'mp3' | 'm4a' | 'wav';
export type TtsPriority = 'high' | 'background';
export type TtsNoteSection = 'ozet' | 'super' | 'sozlu';

export interface TtsBlockTiming {
  index: number;
  startSec: number;
  endSec: number;
  markdown: string;
}

export interface TtsCachedManifest {
  version: 1;
  durationSec: number;
  blocks: TtsBlockTiming[];
}

export interface TtsStatusInfo {
  enabled: boolean;
  ready: boolean;
  engine: 'supertonic' | 'piper' | 'mock' | 'disabled' | 'unconfigured';
  modelName: string;
  format: AppConfig['ttsAudioFormat'];
  ext: TtsAudioExt;
  message: string;
  setupHint?: string;
}

export interface TtsBackgroundStatus {
  enabled: boolean;
  cpuThreshold: number;
  lastCpuPercent: number | null;
  activePriority: TtsPriority | null;
  highQueueLength: number;
  bgQueueLength: number;
  allCached?: boolean;
}

export interface TtsJobSnapshot {
  cacheKey: string;
  priority: TtsPriority;
  status: 'queued' | 'generating' | 'ready' | 'failed';
  doneChunks: number;
  totalChunks: number;
  filename?: string;
  error?: string;
}

interface WorkerChunkItem {
  blockIndex: number;
  text: string;
}

interface WorkerTimingItem {
  index: number;
  startSec: number;
  endSec: number;
}

interface WorkerDoneResult {
  durationSec: number;
  blockTimings: WorkerTimingItem[];
}

interface PendingJob extends TtsJobSnapshot {
  blocks: TtsMarkdownBlock[];
  chunks: WorkerChunkItem[];
  ext: TtsAudioExt;
  targetPath: string;
  manifestPath: string;
  updatedAt: number;
  cancelRequested?: boolean;
}

interface SchedulerTopicMetaRow {
  id: number;
  updated_at: string;
  term_kind: 'donem' | 'staj';
}

interface SchedulerTopicBodyRow {
  summary: string;
  super_summary: string;
  oral_summary: string;
  oral_super_summary: string;
  high_yield_traps: string;
}

export type TtsBgTickResult = 'idle_cached' | 'enqueued' | 'scanned_partial' | 'skipped';

export function extractTopicSectionMarkdown(
  topic: Pick<
    SchedulerTopicBodyRow,
    'summary' | 'super_summary' | 'oral_summary' | 'oral_super_summary' | 'high_yield_traps'
  >,
  section: TtsNoteSection
): string {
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

function collectCandidateDirs(baseDir: string): string[] {
  const dirs: string[] = [];
  if (!baseDir || !fs.existsSync(baseDir)) return dirs;
  dirs.push(baseDir);
  try {
    for (const entry of fs.readdirSync(baseDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const sub = path.join(baseDir, entry.name);
      dirs.push(sub);
      try {
        for (const nested of fs.readdirSync(sub, { withFileTypes: true })) {
          if (nested.isDirectory()) {
            dirs.push(path.join(sub, nested.name));
          }
        }
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
  return dirs;
}

function hasOnnxVariant(dir: string, baseName: string): boolean {
  return (
    fs.existsSync(path.join(dir, `${baseName}.int8.onnx`)) ||
    fs.existsSync(path.join(dir, `${baseName}.onnx`))
  );
}

function detectSupertonicModel(dirs: string[]): string | null {
  for (const dir of dirs) {
    if (
      hasOnnxVariant(dir, 'duration_predictor') &&
      hasOnnxVariant(dir, 'text_encoder') &&
      hasOnnxVariant(dir, 'vector_estimator') &&
      hasOnnxVariant(dir, 'vocoder') &&
      fs.existsSync(path.join(dir, 'tts.json')) &&
      fs.existsSync(path.join(dir, 'unicode_indexer.bin')) &&
      fs.existsSync(path.join(dir, 'voice.bin'))
    ) {
      return path.basename(dir);
    }
  }
  return null;
}

function detectPiperModel(dirs: string[]): string | null {
  for (const dir of dirs) {
    if (!fs.existsSync(path.join(dir, 'tokens.txt'))) continue;
    try {
      const files = fs.readdirSync(dir);
      const hasVitsOnnx = files.some(
        (f) =>
          f.endsWith('.onnx') &&
          !f.startsWith('duration_predictor') &&
          !f.startsWith('text_encoder') &&
          !f.startsWith('vector_estimator') &&
          !f.startsWith('vocoder')
      );
      if (hasVitsOnnx) {
        return path.basename(dir);
      }
    } catch {
      // ignore
    }
  }
  return null;
}

function isSherpaPackageInstalled(): boolean {
  const candidates = [
    path.join(REPO_ROOT, 'backend', 'package.json'),
    path.join(REPO_ROOT, 'package.json'),
    path.join(process.cwd(), 'package.json'),
  ];
  for (const pkgPath of candidates) {
    if (!fs.existsSync(pkgPath)) continue;
    try {
      const req = createRequire(pkgPath);
      req.resolve('sherpa-onnx-node');
      return true;
    } catch {
      // try next
    }
  }
  return false;
}

function writeMockWav(filePath: string, chunkCount: number): number {
  const sampleRate = 22050;
  const durationSec = Math.min(2.0, Math.max(0.35, chunkCount * 0.15));
  const numSamples = Math.round(sampleRate * durationSec);
  const dataByteLength = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataByteLength);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataByteLength, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataByteLength, 40);

  for (let i = 0; i < numSamples; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * 220 * i) / sampleRate) * 400);
    buffer.writeInt16LE(sample, 44 + i * 2);
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, buffer);
  return Number(durationSec.toFixed(3));
}

function buildMockBlockTimings(
  blocks: TtsMarkdownBlock[],
  totalDurationSec: number
): TtsBlockTiming[] {
  const totalWeight = blocks.reduce((acc, b) => acc + Math.max(1, b.normalized.length), 0);
  let cursor = 0;
  return blocks.map((block, idx) => {
    const weight = Math.max(1, block.normalized.length);
    const slice = (weight / Math.max(1, totalWeight)) * totalDurationSec;
    const startSec = Number(cursor.toFixed(3));
    const endSec =
      idx === blocks.length - 1
        ? Number(totalDurationSec.toFixed(3))
        : Number((cursor + slice).toFixed(3));
    cursor += slice;
    return {
      index: block.index,
      startSec,
      endSec,
      markdown: block.markdown,
    };
  });
}

function readCpuTotals(): { idle: number; total: number } {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    idle += cpu.times.idle;
    total +=
      cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq;
  }
  return { idle, total };
}

export async function sampleCpuPercent(sampleMs = 400): Promise<number> {
  const first = readCpuTotals();
  await new Promise((r) => setTimeout(r, sampleMs));
  const second = readCpuTotals();
  const totalDelta = second.total - first.total;
  const idleDelta = second.idle - first.idle;
  if (totalDelta <= 0) return 0;
  const usage = ((totalDelta - idleDelta) / totalDelta) * 100;
  return Math.max(0, Math.min(100, Number(usage.toFixed(1))));
}

export class TtsService {
  private ffmpegEncoders: string | null | undefined = undefined;
  private highQueue: PendingJob[] = [];
  private bgQueue: PendingJob[] = [];
  private activeJob: PendingJob | null = null;
  private jobsByKey = new Map<string, PendingJob>();
  private worker: ChildProcessWithoutNullStreams | null = null;
  private workerReadyPromise: Promise<void> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private bgSchedulerTimer: ReturnType<typeof setTimeout> | null = null;
  private bgDisposed = false;
  private bgTickRunning = false;
  private bgCheckedSignatures = new Map<string, string>();
  private bgAllCachedFingerprint: string | null = null;
  private bgScanCount = 0;
  private cachedModelStatus: { value: TtsStatusInfo; expiresAt: number } | null = null;
  private lastCpuPercent: number | null = null;
  private activeWorkerCallbacks = new Map<
    string,
    {
      onProgress: (done: number, total: number) => void;
      resolve: (result: WorkerDoneResult) => void;
      reject: (err: Error) => void;
      onCancelled: () => void;
    }
  >();

  constructor(private config: AppConfig) {
    fs.mkdirSync(this.config.ttsCacheDir, { recursive: true });
  }

  private getFfmpegEncoders(): string | null {
    if (this.ffmpegEncoders !== undefined) return this.ffmpegEncoders;
    try {
      this.ffmpegEncoders = execFileSync('ffmpeg', ['-hide_banner', '-encoders'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
    } catch {
      this.ffmpegEncoders = null;
    }
    return this.ffmpegEncoders;
  }

  resolveExt(format = this.config.ttsAudioFormat): TtsAudioExt {
    if (format === 'wav') return 'wav';
    const encoders = this.getFfmpegEncoders();
    if (!encoders) return 'wav';
    if (format === 'mp3' && encoders.includes('libmp3lame')) return 'mp3';
    if (format === 'm4a' && encoders.includes('aac')) return 'm4a';
    if (format === 'opus' && encoders.includes('libopus')) return 'ogg';
    return 'wav';
  }

  detectModelStatus(forceRefresh = false): TtsStatusInfo {
    const ext = this.resolveExt();
    const effectiveFormat = ext === 'ogg' ? 'opus' : ext;

    if (this.config.ttsEngine === 'disabled') {
      return {
        enabled: false,
        ready: false,
        engine: 'disabled',
        modelName: '',
        format: effectiveFormat,
        ext,
        message: 'Sesli okuma özelliği sunucuda devre dışı bırakılmıştır.',
      };
    }

    if (this.config.ttsEngine === 'mock') {
      return {
        enabled: true,
        ready: true,
        engine: 'mock',
        modelName: 'mock-tts',
        format: effectiveFormat,
        ext,
        message: 'Test TTS motoru hazır.',
      };
    }

    const now = Date.now();
    if (!forceRefresh && this.cachedModelStatus && now < this.cachedModelStatus.expiresAt) {
      return this.cachedModelStatus.value;
    }

    const pkgInstalled = isSherpaPackageInstalled();
    const dirs = collectCandidateDirs(this.config.ttsModelDir);
    const supertonicModel =
      this.config.ttsEngine === 'piper' ? null : detectSupertonicModel(dirs);
    const piperModel = this.config.ttsEngine === 'supertonic' ? null : detectPiperModel(dirs);

    let result: TtsStatusInfo;

    if (!pkgInstalled) {
      result = {
        enabled: true,
        ready: false,
        engine: 'unconfigured',
        modelName: supertonicModel || piperModel || '',
        format: effectiveFormat,
        ext,
        message: 'Sunucuda sherpa-onnx-node paketi kurulu değil.',
        setupHint: './scripts/setup-tts-model.sh',
      };
    } else if (
      (this.config.ttsEngine === 'supertonic' ||
        (this.config.ttsEngine === 'auto' && supertonicModel)) &&
      supertonicModel
    ) {
      result = {
        enabled: true,
        ready: true,
        engine: 'supertonic',
        modelName: supertonicModel,
        format: effectiveFormat,
        ext,
        message: `Supertonic 3 (${supertonicModel}) hazır.`,
      };
    } else if (
      (this.config.ttsEngine === 'piper' || (this.config.ttsEngine === 'auto' && piperModel)) &&
      piperModel
    ) {
      result = {
        enabled: true,
        ready: true,
        engine: 'piper',
        modelName: piperModel,
        format: effectiveFormat,
        ext,
        message: `Piper (${piperModel}) hazır.`,
      };
    } else {
      result = {
        enabled: true,
        ready: false,
        engine: 'unconfigured',
        modelName: '',
        format: effectiveFormat,
        ext,
        message: 'Sunucuda yerel TTS modeli henüz kurulmamış.',
        setupHint: './scripts/setup-tts-model.sh',
      };
    }

    this.cachedModelStatus = {
      value: result,
      expiresAt: now + 30_000,
    };
    return result;
  }

  getBackgroundStatus(): TtsBackgroundStatus {
    return {
      enabled: this.config.ttsBgEnabled,
      cpuThreshold: this.config.ttsBgCpuThreshold,
      lastCpuPercent: this.lastCpuPercent,
      activePriority: this.activeJob?.priority ?? null,
      highQueueLength: this.highQueue.length,
      bgQueueLength: this.bgQueue.length,
      allCached: this.bgAllCachedFingerprint !== null,
    };
  }

  getBackgroundScanCount(): number {
    return this.bgScanCount;
  }

  buildCacheKey(blocks: TtsMarkdownBlock[], status = this.detectModelStatus()): string {
    const normalizedJoined = blocks.map((b) => b.normalized).join('\n');
    const raw = [
      status.engine,
      status.modelName || 'default',
      String(this.config.ttsSpeakerId),
      status.ext,
      NORMALIZER_VERSION,
      normalizedJoined,
    ].join('|');
    return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 32);
  }

  getCachedManifest(cacheKey: string): TtsCachedManifest | null {
    const manifestPath = path.join(this.config.ttsCacheDir, `${cacheKey}.json`);
    if (!fs.existsSync(manifestPath)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as TtsCachedManifest;
      if (parsed && parsed.version === 1 && Array.isArray(parsed.blocks)) {
        return parsed;
      }
    } catch {
      // ignore invalid manifest
    }
    return null;
  }

  hasCachedFiles(cacheKey: string, ext: TtsAudioExt): boolean {
    const audioPath = path.join(this.config.ttsCacheDir, `${cacheKey}.${ext}`);
    const manifestPath = path.join(this.config.ttsCacheDir, `${cacheKey}.json`);
    try {
      const audioStat = fs.statSync(audioPath);
      if (!audioStat.isFile() || audioStat.size < 44) return false;
      const manifestStat = fs.statSync(manifestPath);
      return manifestStat.isFile() && manifestStat.size >= 2;
    } catch {
      return false;
    }
  }

  getCachedFile(
    cacheKey: string,
    ext: TtsAudioExt
  ): { filename: string; fullPath: string; sizeBytes: number; manifest: TtsCachedManifest } | null {
    const filename = `${cacheKey}.${ext}`;
    const fullPath = path.join(this.config.ttsCacheDir, filename);
    if (!fs.existsSync(fullPath)) return null;
    const manifest = this.getCachedManifest(cacheKey);
    if (!manifest) return null;
    try {
      const stat = fs.statSync(fullPath);
      if (!stat.isFile() || stat.size < 44) return null;
      return { filename, fullPath, sizeBytes: stat.size, manifest };
    } catch {
      return null;
    }
  }

  getJobSnapshot(cacheKey: string): TtsJobSnapshot | null {
    const job = this.jobsByKey.get(cacheKey);
    if (!job) return null;
    return this.toSnapshot(job);
  }

  private toSnapshot(job: PendingJob): TtsJobSnapshot {
    return {
      cacheKey: job.cacheKey,
      priority: job.priority,
      status: job.status,
      doneChunks: job.doneChunks,
      totalChunks: job.totalChunks,
      filename: job.filename,
      error: job.error,
    };
  }

  private cancelActiveBackgroundJob(): void {
    const active = this.activeJob;
    if (!active || active.priority !== 'background' || active.cancelRequested) return;
    active.cancelRequested = true;
    if (this.worker && this.worker.stdin.writable) {
      try {
        this.worker.stdin.write(`${JSON.stringify({ type: 'cancel', id: active.cacheKey })}\n`);
      } catch {
        // ignore
      }
    }
  }

  enqueueSynthesis(
    cacheKey: string,
    blocks: TtsMarkdownBlock[],
    priority: TtsPriority = 'high',
    status = this.detectModelStatus()
  ): TtsJobSnapshot {
    const chunks: WorkerChunkItem[] = [];
    for (const block of blocks) {
      for (const text of block.chunks) {
        chunks.push({ blockIndex: block.index, text });
      }
    }

    const cached = this.getCachedFile(cacheKey, status.ext);
    if (cached) {
      return {
        cacheKey,
        priority,
        status: 'ready',
        doneChunks: chunks.length,
        totalChunks: chunks.length,
        filename: cached.filename,
      };
    }

    const existing = this.jobsByKey.get(cacheKey);
    if (existing && (existing.status === 'queued' || existing.status === 'generating')) {
      if (priority === 'high' && existing.priority === 'background') {
        existing.priority = 'high';
        existing.cancelRequested = false;
        const bgIdx = this.bgQueue.indexOf(existing);
        if (bgIdx !== -1) {
          this.bgQueue.splice(bgIdx, 1);
          this.highQueue.push(existing);
          this.cancelActiveBackgroundJob();
        }
      }
      return this.toSnapshot(existing);
    }

    if (priority === 'high') {
      this.cancelActiveBackgroundJob();
    }

    const filename = `${cacheKey}.${status.ext}`;
    const targetPath = path.join(this.config.ttsCacheDir, filename);
    const manifestPath = path.join(this.config.ttsCacheDir, `${cacheKey}.json`);

    const job: PendingJob = {
      cacheKey,
      priority,
      status: 'queued',
      doneChunks: 0,
      totalChunks: chunks.length,
      blocks,
      chunks,
      ext: status.ext,
      targetPath,
      manifestPath,
      filename,
      updatedAt: Date.now(),
    };

    this.pruneOldJobRecords();
    this.jobsByKey.set(cacheKey, job);
    if (priority === 'high') {
      this.highQueue.push(job);
    } else {
      this.bgQueue.push(job);
    }
    void this.pumpQueue();

    return this.toSnapshot(job);
  }

  private pruneOldJobRecords(): void {
    const cutoff = Date.now() - 10 * 60 * 1000;
    for (const [key, job] of this.jobsByKey.entries()) {
      if ((job.status === 'ready' || job.status === 'failed') && job.updatedAt < cutoff) {
        this.jobsByKey.delete(key);
      }
    }
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private scheduleIdleShutdown(): void {
    this.clearIdleTimer();
    this.idleTimer = setTimeout(() => {
      this.stopWorker();
    }, this.config.ttsWorkerIdleMs);
    if (typeof this.idleTimer.unref === 'function') {
      this.idleTimer.unref();
    }
  }

  private stopWorker(): void {
    this.clearIdleTimer();
    if (this.worker) {
      try {
        this.worker.kill('SIGTERM');
      } catch {
        // ignore
      }
      this.worker = null;
      this.workerReadyPromise = null;
    }
  }

  private getCorpusFingerprint(db: Database.Database, modelStatus: TtsStatusInfo): string {
    const row = db
      .prepare("SELECT COUNT(*) AS cnt, COALESCE(MAX(updated_at), '') AS max_updated_at FROM topics")
      .get() as { cnt: number; max_updated_at: string };
    let cacheDirMtime = 0;
    try {
      cacheDirMtime = Math.floor(fs.statSync(this.config.ttsCacheDir).mtimeMs);
    } catch {
      cacheDirMtime = 0;
    }
    return [
      row.cnt,
      row.max_updated_at,
      cacheDirMtime,
      modelStatus.engine,
      modelStatus.modelName || 'default',
      this.config.ttsSpeakerId,
      modelStatus.ext,
      NORMALIZER_VERSION,
    ].join('|');
  }

  private scheduleNextBackgroundTick(db: Database.Database, delayMs: number): void {
    if (this.bgDisposed || !this.config.ttsBgEnabled) return;
    if (this.bgSchedulerTimer) {
      clearTimeout(this.bgSchedulerTimer);
      this.bgSchedulerTimer = null;
    }
    this.bgSchedulerTimer = setTimeout(() => {
      this.bgSchedulerTimer = null;
      void this.runScheduledTick(db);
    }, delayMs);
    if (typeof this.bgSchedulerTimer.unref === 'function') {
      this.bgSchedulerTimer.unref();
    }
  }

  private async runScheduledTick(db: Database.Database): Promise<void> {
    if (this.bgDisposed || !this.config.ttsBgEnabled) return;
    const outcome = await this.tickBackgroundSchedulerNow(db);
    if (this.bgDisposed) return;

    const nextDelay =
      outcome === 'idle_cached'
        ? Math.max(this.config.ttsBgIntervalMs, 60_000)
        : outcome === 'scanned_partial'
          ? Math.min(2_000, this.config.ttsBgIntervalMs)
          : this.config.ttsBgIntervalMs;
    this.scheduleNextBackgroundTick(db, nextDelay);
  }

  startBackgroundScheduler(db: Database.Database): void {
    if (!this.config.ttsBgEnabled || this.bgSchedulerTimer || this.bgDisposed) {
      return;
    }
    const initialDelay = Math.min(10_000, this.config.ttsBgIntervalMs);
    this.scheduleNextBackgroundTick(db, initialDelay);
  }

  async tickBackgroundSchedulerNow(db: Database.Database): Promise<TtsBgTickResult> {
    if (this.bgTickRunning || !this.config.ttsBgEnabled || this.bgDisposed) return 'skipped';
    if (this.activeJob || this.highQueue.length > 0 || this.bgQueue.length > 0) return 'skipped';

    const modelStatus = this.detectModelStatus();
    if (!modelStatus.enabled || !modelStatus.ready) return 'skipped';

    // Hızlı yol: konu sayısı, en son güncelleme zamanı ve cache dizini değişmediyse
    // hiçbir CPU örneklemesi, DB metin okuması veya regex normalizasyonu yapma.
    try {
      const preFingerprint = this.getCorpusFingerprint(db, modelStatus);
      if (this.bgAllCachedFingerprint === preFingerprint) {
        return 'idle_cached';
      }
    } catch {
      return 'skipped';
    }

    this.bgTickRunning = true;
    try {
      const cpu = await sampleCpuPercent(400);
      this.lastCpuPercent = cpu;
      if (cpu >= this.config.ttsBgCpuThreshold) {
        return 'skipped';
      }
      if (this.activeJob || this.highQueue.length > 0 || this.bgQueue.length > 0) {
        return 'skipped';
      }

      const topics = db
        .prepare(
          `
          SELECT t.id, t.updated_at, tm.kind AS term_kind
          FROM topics t
          JOIN courses c ON c.id = t.course_id
          JOIN terms tm ON tm.id = c.term_id
          ORDER BY t.updated_at DESC, t.id ASC
        `
        )
        .all() as SchedulerTopicMetaRow[];

      const selectTopicBody = db.prepare(
        `
        SELECT summary, super_summary, oral_summary, oral_super_summary, high_yield_traps
        FROM topics
        WHERE id = ?
      `
      );

      const modelSig = [
        modelStatus.engine,
        modelStatus.modelName || 'default',
        this.config.ttsSpeakerId,
        modelStatus.ext,
        NORMALIZER_VERSION,
      ].join('|');

      const validKeys = new Set<string>();
      const MAX_INSPECT_PER_TICK = 4;
      let inspectedThisTick = 0;
      let hitCap = false;

      for (const topic of topics) {
        if (this.bgDisposed || this.activeJob || this.highQueue.length > 0 || this.bgQueue.length > 0) {
          return 'skipped';
        }
        const sections: TtsNoteSection[] =
          topic.term_kind === 'staj' ? ['ozet', 'super', 'sozlu'] : ['ozet', 'super'];
        let topicBody: SchedulerTopicBodyRow | undefined;

        for (const section of sections) {
          const sigKey = `${topic.id}:${section}`;
          validKeys.add(sigKey);
          const sig = `${topic.updated_at}|${modelSig}`;
          if (this.bgCheckedSignatures.get(sigKey) === sig) {
            continue;
          }
          if (inspectedThisTick >= MAX_INSPECT_PER_TICK) {
            hitCap = true;
            break;
          }

          if (!topicBody) {
            topicBody = selectTopicBody.get(topic.id) as SchedulerTopicBodyRow | undefined;
            if (!topicBody) {
              this.bgCheckedSignatures.set(sigKey, sig);
              continue;
            }
          }

          const md = extractTopicSectionMarkdown(topicBody, section);
          const blocks = splitMarkdownIntoBlocks(md);
          inspectedThisTick += 1;
          this.bgScanCount += 1;

          if (blocks.length === 0) {
            this.bgCheckedSignatures.set(sigKey, sig);
            await new Promise<void>((r) => setImmediate(r));
            continue;
          }

          const cacheKey = this.buildCacheKey(blocks, modelStatus);
          if (this.hasCachedFiles(cacheKey, modelStatus.ext)) {
            this.bgCheckedSignatures.set(sigKey, sig);
            await new Promise<void>((r) => setImmediate(r));
            continue;
          }

          const existing = this.jobsByKey.get(cacheKey);
          if (existing && (existing.status === 'queued' || existing.status === 'generating')) {
            continue;
          }

          this.bgAllCachedFingerprint = null;
          this.enqueueSynthesis(cacheKey, blocks, 'background', modelStatus);
          return 'enqueued';
        }
        if (hitCap) break;
      }

      if (!hitCap) {
        for (const key of this.bgCheckedSignatures.keys()) {
          if (!validKeys.has(key)) {
            this.bgCheckedSignatures.delete(key);
          }
        }
        this.bgAllCachedFingerprint = this.getCorpusFingerprint(db, modelStatus);
        return 'idle_cached';
      }

      return 'scanned_partial';
    } catch {
      // DB kapanmış veya erişilemiyorsa sessizce atla
      return 'skipped';
    } finally {
      this.bgTickRunning = false;
    }
  }

  dispose(): void {
    this.bgDisposed = true;
    if (this.bgSchedulerTimer) {
      clearTimeout(this.bgSchedulerTimer);
      this.bgSchedulerTimer = null;
    }
    this.stopWorker();
    this.highQueue = [];
    this.bgQueue = [];
    for (const [, cb] of this.activeWorkerCallbacks) {
      cb.reject(new Error('TTS servisi kapatıldı.'));
    }
    this.activeWorkerCallbacks.clear();
  }

  private ensureWorkerReady(): Promise<void> {
    this.clearIdleTimer();
    if (this.worker && this.workerReadyPromise) {
      return this.workerReadyPromise;
    }

    const child = spawn(process.execPath, [WORKER_SCRIPT_PATH], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        TTS_MODEL_DIR: this.config.ttsModelDir,
        TTS_ENGINE: this.config.ttsEngine,
        TTS_NUM_THREADS: String(this.config.ttsNumThreads),
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.worker = child;

    let stderrTail = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-1500);
    });

    this.workerReadyPromise = new Promise<void>((resolve, reject) => {
      let settled = false;
      const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });

      rl.on('line', (line) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        let msg: {
          type?: string;
          id?: string;
          done?: number;
          total?: number;
          durationSec?: number;
          blockTimings?: WorkerTimingItem[];
          error?: string;
        };
        try {
          msg = JSON.parse(trimmed);
        } catch {
          return;
        }

        if (msg.type === 'ready') {
          if (!settled) {
            settled = true;
            resolve();
          }
          return;
        }

        if (msg.type === 'fatal') {
          const err = new Error(msg.error || 'TTS worker başlatılamadı.');
          if (!settled) {
            settled = true;
            reject(err);
          }
          return;
        }

        if (msg.id) {
          const cb = this.activeWorkerCallbacks.get(msg.id);
          if (!cb) return;
          if (msg.type === 'progress') {
            cb.onProgress(msg.done ?? 0, msg.total ?? 0);
          } else if (msg.type === 'done') {
            this.activeWorkerCallbacks.delete(msg.id);
            cb.resolve({
              durationSec: Number(msg.durationSec || 0),
              blockTimings: Array.isArray(msg.blockTimings) ? msg.blockTimings : [],
            });
          } else if (msg.type === 'cancelled') {
            this.activeWorkerCallbacks.delete(msg.id);
            cb.onCancelled();
          } else if (msg.type === 'error') {
            this.activeWorkerCallbacks.delete(msg.id);
            cb.reject(new Error(msg.error || 'TTS sentez hatası.'));
          }
        }
      });

      child.on('exit', (code) => {
        this.worker = null;
        this.workerReadyPromise = null;
        const exitErr = new Error(
          stderrTail.trim() || `TTS worker beklenmedik şekilde kapandı (kod: ${code ?? 'null'}).`
        );
        if (!settled) {
          settled = true;
          reject(exitErr);
        }
        for (const [jobId, cb] of this.activeWorkerCallbacks.entries()) {
          this.activeWorkerCallbacks.delete(jobId);
          cb.reject(exitErr);
        }
      });
    });

    return this.workerReadyPromise;
  }

  private async runWorkerJob(
    jobId: string,
    chunks: WorkerChunkItem[],
    outWavPath: string,
    onProgress: (done: number, total: number) => void
  ): Promise<{ cancelled: boolean; result?: WorkerDoneResult }> {
    await this.ensureWorkerReady();
    if (!this.worker || !this.worker.stdin.writable) {
      throw new Error('TTS worker iletişim kanalı hazır değil.');
    }

    return await new Promise<{ cancelled: boolean; result?: WorkerDoneResult }>((resolve, reject) => {
      this.activeWorkerCallbacks.set(jobId, {
        onProgress,
        resolve: (result) => resolve({ cancelled: false, result }),
        reject,
        onCancelled: () => resolve({ cancelled: true }),
      });
      this.worker!.stdin.write(
        `${JSON.stringify({
          id: jobId,
          chunks,
          outWavPath,
          sid: this.config.ttsSpeakerId,
          speed: 1.0,
        })}\n`
      );
    });
  }

  private async transcodeAudio(wavPath: string, outPath: string, ext: TtsAudioExt): Promise<void> {
    if (ext === 'wav') {
      fs.renameSync(wavPath, outPath);
      return;
    }

    const args = ['-y', '-i', wavPath, '-vn', '-ac', '1'];
    if (ext === 'ogg') {
      args.push('-c:a', 'libopus', '-b:a', '32k', '-vbr', 'on', '-application', 'voip');
    } else if (ext === 'mp3') {
      args.push('-c:a', 'libmp3lame', '-b:a', '48k');
    } else if (ext === 'm4a') {
      args.push('-c:a', 'aac', '-b:a', '48k', '-movflags', '+faststart');
    }
    args.push(outPath);

    await execFileAsync('ffmpeg', args);
  }

  private writeManifestAtomic(manifestPath: string, manifest: TtsCachedManifest): void {
    const tmpManifest = `${manifestPath}.tmp-${Date.now()}`;
    fs.writeFileSync(tmpManifest, JSON.stringify(manifest), 'utf8');
    fs.renameSync(tmpManifest, manifestPath);
  }

  private async pumpQueue(): Promise<void> {
    if (this.activeJob) return;
    const next = this.highQueue.shift() ?? this.bgQueue.shift();
    if (!next) {
      if (this.config.ttsEngine !== 'mock') {
        this.scheduleIdleShutdown();
      }
      return;
    }

    this.activeJob = next;
    next.status = 'generating';
    next.updatedAt = Date.now();

    const tempId = `${next.cacheKey}-${Date.now()}`;
    const tmpWav = path.join(this.config.ttsCacheDir, `.tmp-${tempId}.wav`);
    const tmpOut = path.join(this.config.ttsCacheDir, `.tmp-${tempId}.${next.ext}`);

    try {
      const status = this.detectModelStatus();
      let durationSec = 0;
      let blockTimings: TtsBlockTiming[] = [];

      if (status.engine === 'mock') {
        await new Promise((r) => setTimeout(r, 15));
        if (next.cancelRequested && next.priority === 'background') {
          this.jobsByKey.delete(next.cacheKey);
          return;
        }
        durationSec = writeMockWav(tmpWav, next.chunks.length);
        blockTimings = buildMockBlockTimings(next.blocks, durationSec);
        next.doneChunks = next.totalChunks;
      } else {
        const workerOut = await this.runWorkerJob(
          next.cacheKey,
          next.chunks,
          tmpWav,
          (done, total) => {
            next.doneChunks = done;
            if (total > 0) next.totalChunks = total;
            next.updatedAt = Date.now();
          }
        );
        if (workerOut.cancelled) {
          this.jobsByKey.delete(next.cacheKey);
          return;
        }

        const timingMap = new Map(
          (workerOut.result?.blockTimings || []).map((t) => [t.index, t])
        );
        durationSec = workerOut.result?.durationSec || 0;
        let lastEnd = 0;
        blockTimings = next.blocks.map((b) => {
          const hit = timingMap.get(b.index);
          if (hit) {
            lastEnd = hit.endSec;
            return {
              index: b.index,
              startSec: hit.startSec,
              endSec: hit.endSec,
              markdown: b.markdown,
            };
          }
          return {
            index: b.index,
            startSec: lastEnd,
            endSec: lastEnd,
            markdown: b.markdown,
          };
        });
      }

      if (next.ext === 'wav') {
        fs.renameSync(tmpWav, tmpOut);
      } else {
        await this.transcodeAudio(tmpWav, tmpOut, next.ext);
      }

      const manifest: TtsCachedManifest = {
        version: 1,
        durationSec,
        blocks: blockTimings,
      };
      this.writeManifestAtomic(next.manifestPath, manifest);
      fs.renameSync(tmpOut, next.targetPath);

      next.status = 'ready';
      next.doneChunks = next.totalChunks;
      next.updatedAt = Date.now();
    } catch (err) {
      next.status = 'failed';
      next.error = err instanceof Error ? err.message : 'Ses sentezi başarısız oldu.';
      next.updatedAt = Date.now();
    } finally {
      for (const f of [tmpWav, tmpOut]) {
        try {
          if (fs.existsSync(f)) fs.unlinkSync(f);
        } catch {
          // ignore
        }
      }
      this.activeJob = null;
      void this.pumpQueue();
    }
  }
}

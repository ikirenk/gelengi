import { execFile, execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { AppConfig } from '../../config.js';
import { NORMALIZER_VERSION } from './textNormalizer.js';

const execFileAsync = promisify(execFile);

const CURRENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(CURRENT_DIR, '../../../..');
export const WORKER_SCRIPT_PATH = path.join(REPO_ROOT, 'scripts', 'tts-worker.mjs');

export type TtsAudioExt = 'ogg' | 'mp3' | 'm4a' | 'wav';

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

export interface TtsJobSnapshot {
  cacheKey: string;
  status: 'queued' | 'generating' | 'ready' | 'failed';
  doneChunks: number;
  totalChunks: number;
  filename?: string;
  error?: string;
}

interface PendingJob extends TtsJobSnapshot {
  chunks: string[];
  ext: TtsAudioExt;
  targetPath: string;
  updatedAt: number;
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

function writeMockWav(filePath: string, chunkCount: number): void {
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

  // Çok düşük genlikli yumuşak test sinyali
  for (let i = 0; i < numSamples; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * 220 * i) / sampleRate) * 400);
    buffer.writeInt16LE(sample, 44 + i * 2);
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, buffer);
}

export class TtsService {
  private ffmpegEncoders: string | null | undefined = undefined;
  private queue: PendingJob[] = [];
  private activeJob: PendingJob | null = null;
  private jobsByKey = new Map<string, PendingJob>();
  private worker: ChildProcessWithoutNullStreams | null = null;
  private workerReadyPromise: Promise<void> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private activeWorkerCallbacks = new Map<
    string,
    {
      onProgress: (done: number, total: number) => void;
      resolve: () => void;
      reject: (err: Error) => void;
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

  detectModelStatus(): TtsStatusInfo {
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

    const pkgInstalled = isSherpaPackageInstalled();
    const dirs = collectCandidateDirs(this.config.ttsModelDir);
    const supertonicModel =
      this.config.ttsEngine === 'piper' ? null : detectSupertonicModel(dirs);
    const piperModel = this.config.ttsEngine === 'supertonic' ? null : detectPiperModel(dirs);

    if (!pkgInstalled) {
      return {
        enabled: true,
        ready: false,
        engine: 'unconfigured',
        modelName: supertonicModel || piperModel || '',
        format: effectiveFormat,
        ext,
        message: 'Sunucuda sherpa-onnx-node paketi kurulu değil.',
        setupHint: './scripts/setup-tts-model.sh',
      };
    }

    if (this.config.ttsEngine === 'supertonic' || (this.config.ttsEngine === 'auto' && supertonicModel)) {
      if (supertonicModel) {
        return {
          enabled: true,
          ready: true,
          engine: 'supertonic',
          modelName: supertonicModel,
          format: effectiveFormat,
          ext,
          message: `Supertonic 3 (${supertonicModel}) hazır.`,
        };
      }
    }

    if (this.config.ttsEngine === 'piper' || (this.config.ttsEngine === 'auto' && piperModel)) {
      if (piperModel) {
        return {
          enabled: true,
          ready: true,
          engine: 'piper',
          modelName: piperModel,
          format: effectiveFormat,
          ext,
          message: `Piper (${piperModel}) hazır.`,
        };
      }
    }

    return {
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

  buildCacheKey(normalizedText: string, status = this.detectModelStatus()): string {
    const raw = [
      status.engine,
      status.modelName || 'default',
      String(this.config.ttsSpeakerId),
      status.ext,
      NORMALIZER_VERSION,
      normalizedText,
    ].join('|');
    return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 32);
  }

  getCachedFile(
    cacheKey: string,
    ext: TtsAudioExt
  ): { filename: string; fullPath: string; sizeBytes: number } | null {
    const filename = `${cacheKey}.${ext}`;
    const fullPath = path.join(this.config.ttsCacheDir, filename);
    if (!fs.existsSync(fullPath)) return null;
    try {
      const stat = fs.statSync(fullPath);
      if (!stat.isFile() || stat.size < 44) return null;
      return { filename, fullPath, sizeBytes: stat.size };
    } catch {
      return null;
    }
  }

  getJobSnapshot(cacheKey: string): TtsJobSnapshot | null {
    const job = this.jobsByKey.get(cacheKey);
    if (!job) return null;
    return {
      cacheKey: job.cacheKey,
      status: job.status,
      doneChunks: job.doneChunks,
      totalChunks: job.totalChunks,
      filename: job.filename,
      error: job.error,
    };
  }

  enqueueSynthesis(cacheKey: string, chunks: string[], status = this.detectModelStatus()): TtsJobSnapshot {
    const cached = this.getCachedFile(cacheKey, status.ext);
    if (cached) {
      return {
        cacheKey,
        status: 'ready',
        doneChunks: chunks.length,
        totalChunks: chunks.length,
        filename: cached.filename,
      };
    }

    const existing = this.jobsByKey.get(cacheKey);
    if (existing && (existing.status === 'queued' || existing.status === 'generating')) {
      return {
        cacheKey: existing.cacheKey,
        status: existing.status,
        doneChunks: existing.doneChunks,
        totalChunks: existing.totalChunks,
        filename: existing.filename,
      };
    }

    const filename = `${cacheKey}.${status.ext}`;
    const targetPath = path.join(this.config.ttsCacheDir, filename);
    const job: PendingJob = {
      cacheKey,
      status: 'queued',
      doneChunks: 0,
      totalChunks: chunks.length,
      chunks,
      ext: status.ext,
      targetPath,
      filename,
      updatedAt: Date.now(),
    };

    this.pruneOldJobRecords();
    this.jobsByKey.set(cacheKey, job);
    this.queue.push(job);
    void this.pumpQueue();

    return {
      cacheKey: job.cacheKey,
      status: job.status,
      doneChunks: job.doneChunks,
      totalChunks: job.totalChunks,
      filename: job.filename,
    };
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

  dispose(): void {
    this.stopWorker();
    this.queue = [];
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
            cb.resolve();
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
    chunks: string[],
    outWavPath: string,
    onProgress: (done: number, total: number) => void
  ): Promise<void> {
    await this.ensureWorkerReady();
    if (!this.worker || !this.worker.stdin.writable) {
      throw new Error('TTS worker iletişim kanalı hazır değil.');
    }

    await new Promise<void>((resolve, reject) => {
      this.activeWorkerCallbacks.set(jobId, { onProgress, resolve, reject });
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

  private async pumpQueue(): Promise<void> {
    if (this.activeJob) return;
    const next = this.queue.shift();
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
      if (status.engine === 'mock') {
        writeMockWav(tmpWav, next.chunks.length);
        next.doneChunks = next.totalChunks;
      } else {
        await this.runWorkerJob(next.cacheKey, next.chunks, tmpWav, (done, total) => {
          next.doneChunks = done;
          if (total > 0) next.totalChunks = total;
          next.updatedAt = Date.now();
        });
      }

      if (next.ext === 'wav') {
        fs.renameSync(tmpWav, tmpOut);
      } else {
        await this.transcodeAudio(tmpWav, tmpOut, next.ext);
      }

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

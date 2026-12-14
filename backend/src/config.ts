import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../data');

export interface AppConfig {
  port: number;
  dataDir: string;
  dbPath: string;
  audioDir: string;
  sessionSecret: string;
  logRetentionDays: number;
  seedDemoData: boolean;
  transcriptionProvider: 'mock' | 'openai' | 'local_whisper';
  openAiApiKey: string;
  localWhisperUrl: string;
  corsOrigin: string;
  nodeEnv: string;
  adminUsername?: string;
  adminPassword?: string;
  ttsCacheDir: string;
  ttsModelDir: string;
  ttsEngine: 'auto' | 'supertonic' | 'piper' | 'mock' | 'disabled';
  ttsAudioFormat: 'opus' | 'mp3' | 'm4a' | 'wav';
  ttsNumThreads: number;
  ttsSpeakerId: number;
  ttsWorkerIdleMs: number;
  ttsBgEnabled: boolean;
  ttsBgCpuThreshold: number;
  ttsBgIntervalMs: number;
}

function resolvePersistentSecret(dataDir: string): string {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16) {
    return process.env.SESSION_SECRET.trim();
  }
  const secretFile = path.join(dataDir, '.session_secret');
  try {
    if (fs.existsSync(secretFile)) {
      const existing = fs.readFileSync(secretFile, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    fs.mkdirSync(dataDir, { recursive: true });
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(secretFile, generated, { mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

export function loadConfig(): AppConfig {
  const dataDir = path.resolve(process.env.DATA_DIR || DEFAULT_DATA_DIR);
  const providerRaw = process.env.TRANSCRIPTION_PROVIDER || 'mock';
  const transcriptionProvider =
    providerRaw === 'openai' || providerRaw === 'local_whisper' ? providerRaw : 'mock';

  const ttsEngineRaw = process.env.TTS_ENGINE || 'auto';
  const ttsEngine =
    ttsEngineRaw === 'supertonic' ||
    ttsEngineRaw === 'piper' ||
    ttsEngineRaw === 'mock' ||
    ttsEngineRaw === 'disabled'
      ? ttsEngineRaw
      : 'auto';

  const ttsFormatRaw = process.env.TTS_AUDIO_FORMAT || 'opus';
  const ttsAudioFormat =
    ttsFormatRaw === 'mp3' || ttsFormatRaw === 'm4a' || ttsFormatRaw === 'wav' ? ttsFormatRaw : 'opus';

  return {
    port: Number(process.env.PORT || 3001),
    dataDir,
    dbPath: path.join(dataDir, 'gelengi.sqlite'),
    audioDir: path.join(dataDir, 'uploads', 'audio'),
    sessionSecret: resolvePersistentSecret(dataDir),
    logRetentionDays: Math.max(1, Number(process.env.LOG_RETENTION_DAYS || 90)),
    seedDemoData: process.env.SEED_DEMO_DATA !== 'false',
    transcriptionProvider,
    openAiApiKey: process.env.OPENAI_API_KEY || '',
    localWhisperUrl: process.env.LOCAL_WHISPER_URL || '',
    corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
    nodeEnv: process.env.NODE_ENV || 'development',
    adminUsername: process.env.ADMIN_USERNAME?.trim() || '',
    adminPassword: process.env.ADMIN_PASSWORD || '',
    ttsCacheDir: path.join(dataDir, 'tts-cache'),
    ttsModelDir: path.resolve(process.env.TTS_MODEL_DIR || path.join(dataDir, 'tts-models')),
    ttsEngine,
    ttsAudioFormat,
    ttsNumThreads: Math.max(1, Number(process.env.TTS_NUM_THREADS || 2)),
    ttsSpeakerId: Math.max(0, Number(process.env.TTS_SPEAKER_ID || 0)),
    ttsWorkerIdleMs: Math.max(10_000, Number(process.env.TTS_WORKER_IDLE_MS || 300_000)),
    ttsBgEnabled: process.env.TTS_BG_ENABLED !== 'false' && (process.env.NODE_ENV || 'development') !== 'test',
    ttsBgCpuThreshold: Math.max(5, Math.min(95, Number(process.env.TTS_BG_CPU_THRESHOLD || 50))),
    ttsBgIntervalMs: Math.max(5_000, Number(process.env.TTS_BG_INTERVAL_MS || 15_000)),
  };
}

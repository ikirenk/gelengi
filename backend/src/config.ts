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
  };
}

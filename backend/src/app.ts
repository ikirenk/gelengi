import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import type Database from 'better-sqlite3';
import type { AppConfig } from './config.js';
import { openDatabase } from './db/connection.js';
import { ensureBootstrapAdmin, seedDatabaseIfEmpty } from './db/seed.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { mountModules } from './modules/registry.js';
import { pruneOldAuditLogs } from './utils/audit.js';

export interface AppInstance {
  app: express.Express;
  db: Database.Database;
}

export function createApp(config: AppConfig, customDb?: Database.Database): AppInstance {
  const db = customDb ?? openDatabase(config.dbPath);

  if (config.seedDemoData) {
    seedDatabaseIfEmpty(db);
  }
  ensureBootstrapAdmin(db, config);
  pruneOldAuditLogs(db, config.logRetentionDays);

  const app = express();

  app.use(
    cors({
      origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(',').map((s) => s.trim()),
      credentials: true,
    })
  );
  app.use(express.json({ limit: '4mb' }));
  app.use(cookieParser());
  app.use(createAuthMiddleware(db, config));

  app.get('/api/health', (_req, res) => {
    const row = db.prepare('SELECT 1 AS ok').get() as { ok: number };
    res.json({ status: row.ok === 1 ? 'ok' : 'error', app: 'Gelengi' });
  });

  mountModules(app, { db, config });

  // Production modunda derlenmiş frontend/dist statik dosyalarını servis et
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const frontendDist = path.resolve(currentDir, '../../frontend/dist');
  if (config.nodeEnv === 'production' && fs.existsSync(frontendDist)) {
    app.use(
      express.static(frontendDist, {
        setHeaders(res, filePath) {
          if (filePath.endsWith('sw.js') || filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(frontendDist, 'index.html'));
    });
  }

  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const message = err instanceof Error ? err.message : 'Beklenmeyen sunucu hatası.';
    res.status(400).json({ error: message });
  });

  return { app, db };
}

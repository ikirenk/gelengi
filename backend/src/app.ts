import { execSync } from 'node:child_process';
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
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=(self)');
    next();
  });

  app.use(
    cors({
      origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(',').map((s) => s.trim()),
      credentials: true,
    })
  );
  app.use(express.json({ limit: '8mb' }));
  app.use(cookieParser());
  app.use(createAuthMiddleware(db, config));

  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  let appVersion = '0.1.0';
  let gitCommit = process.env.GIT_COMMIT || '';
  try {
    const pkgPath = path.resolve(currentDir, '../package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
      if (pkg.version) appVersion = pkg.version;
    }
  } catch {
    // Varsayılan sürümü koru
  }
  if (!gitCommit) {
    try {
      gitCommit = execSync('git rev-parse --short HEAD', {
        cwd: path.resolve(currentDir, '../..'),
        stdio: ['ignore', 'pipe', 'ignore'],
      })
        .toString()
        .trim();
    } catch {
      const markerPath = path.resolve(currentDir, '../../.deploy-commit');
      if (fs.existsSync(markerPath)) {
        gitCommit = fs.readFileSync(markerPath, 'utf8').trim();
      }
    }
  }

  app.get('/api/health', (_req, res) => {
    const row = db.prepare('SELECT 1 AS ok').get() as { ok: number };
    res.json({
      status: row.ok === 1 ? 'ok' : 'error',
      app: 'Gelengi',
      version: appVersion,
      commit: gitCommit || 'unknown',
    });
  });

  app.use('/api', (req, res, next) => {
    if (req.path === '/health' || req.path.startsWith('/auth/') || req.path === '/notes/reports') {
      return next();
    }
    const settings = db
      .prepare(
        "SELECT key, value FROM app_settings WHERE key IN ('test_mode_invite_only', 'anon_access_disabled', 'maintenance_admin_only')"
      )
      .all() as Array<{ key: string; value: string }>;
    const settingMap = new Map(settings.map((r) => [r.key, r.value]));
    if (settingMap.get('maintenance_admin_only') === '1' && !req.user?.isAdmin) {
      return res.status(503).json({
        error: 'Site şu anda yalnızca yönetici erişimine açıktır.',
        maintenance_admin_only: true,
      });
    }
    if (settingMap.get('test_mode_invite_only') === '1' && !req.user) {
      return res.status(401).json({
        error: 'Test modu aktif: Uygulamayı kullanmak için hesabınızla giriş yapmalısınız.',
        test_mode: true,
      });
    }
    if (settingMap.get('anon_access_disabled') === '1' && !req.user) {
      if (req.method === 'GET' && req.path === '/curriculum/terms') {
        return next();
      }
      return res.status(401).json({
        error: 'Anonim erişim kapalıdır: Devam etmek için giriş yapın veya kayıt olun.',
        anon_disabled: true,
      });
    }
    return next();
  });

  mountModules(app, { db, config });

  // Production modunda derlenmiş frontend/dist statik dosyalarını servis et
  const frontendDist = path.resolve(currentDir, '../../frontend/dist');
  if (config.nodeEnv === 'production' && fs.existsSync(frontendDist)) {
    app.use(
      express.static(frontendDist, {
        setHeaders(res, filePath) {
          if (filePath.endsWith('sw.js') || filePath.endsWith('index.html') || filePath.endsWith('manifest.webmanifest')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(frontendDist, 'index.html'), (err) => {
        if (!err || res.headersSent) return;
        res
          .status(503)
          .type('text/plain; charset=utf-8')
          .send('Uygulama güncelleniyor, lütfen birkaç saniye sonra sayfayı yenileyin.');
      });
    });
  }

  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (res.headersSent) return;
    if (config.nodeEnv !== 'test') {
      console.error(err);
    }

    const errObj = (typeof err === 'object' && err !== null ? err : {}) as {
      name?: string;
      code?: string;
      status?: number;
      statusCode?: number;
      message?: string;
    };

    if (err instanceof SyntaxError && (errObj.status === 400 || errObj.statusCode === 400)) {
      return res.status(400).json({ error: 'Geçersiz JSON isteği.' });
    }

    if (
      errObj.name === 'MulterError' ||
      errObj.code === 'LIMIT_FILE_SIZE' ||
      (typeof errObj.message === 'string' && errObj.message.startsWith('Yalnızca ses dosyaları'))
    ) {
      return res.status(400).json({ error: 'Yüklenen dosya boyutu veya türü geçersiz.' });
    }

    return res.status(500).json({ error: 'Beklenmeyen sunucu hatası.' });
  });

  return { app, db };
}

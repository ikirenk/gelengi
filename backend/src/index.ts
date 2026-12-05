import { loadConfig } from './config.js';
import { createApp } from './app.js';
import { pruneOldAuditLogs } from './utils/audit.js';

const config = loadConfig();
const { app, db } = createApp(config);

// Günlük log temizleme zamanlayıcısı (kişisel veri barındırmayan basit olay logları için)
const pruneTimer = setInterval(() => {
  pruneOldAuditLogs(db, config.logRetentionDays);
}, 24 * 60 * 60 * 1000);
pruneTimer.unref();

const server = app.listen(config.port, () => {
  console.log(`Gelengi API çalışıyor: http://localhost:${config.port}`);
});

function shutdown() {
  clearInterval(pruneTimer);
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

import type Database from 'better-sqlite3';

export interface AuditInput {
  action: string;
  actorId?: number | null;
  actorRole?: string;
  targetType: string;
  targetId?: number | null;
  status?: string;
  meta?: Record<string, string | number | boolean | null>;
}

/**
 * Yasal sınırlar içinde minimal olay kaydı yazar.
 * IP adresi, e-posta veya kullanıcı parolası gibi kişisel/hassas veri kaydetmez.
 */
export function logAudit(db: Database.Database, entry: AuditInput): void {
  const stmt = db.prepare(`
    INSERT INTO audit_logs (action, actor_id, actor_role, target_type, target_id, status, meta_json)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  stmt.run(
    entry.action,
    entry.actorId ?? null,
    entry.actorRole ?? 'anonim',
    entry.targetType,
    entry.targetId ?? null,
    entry.status ?? 'ok',
    JSON.stringify(entry.meta ?? {})
  );
}

export function pruneOldAuditLogs(db: Database.Database, retentionDays: number): number {
  const stmt = db.prepare(`
    DELETE FROM audit_logs
    WHERE timestamp < datetime('now', ?)
  `);
  const info = stmt.run(`-${retentionDays} days`);
  return info.changes;
}

import type { Db } from '../db/client.ts';

export interface AuditEntry {
  actorId?: number | null;
  action: string;
  targetType?: string;
  targetId?: string | number | null;
  details?: Record<string, unknown>;
  ip?: string;
}

/**
 * Journal des actions d'administration. La table n'accepte que des ajouts :
 * un déclencheur en base refuse toute modification ou suppression depuis l'application.
 */
export async function logAudit(db: Db, entry: AuditEntry): Promise<void> {
  await db.execute(
    `INSERT INTO audit_logs (actor_id, action, target_type, target_id, details_json, ip_address, created_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, now())`,
    [
      entry.actorId ?? null,
      entry.action,
      entry.targetType ?? '',
      entry.targetId === undefined || entry.targetId === null ? '' : String(entry.targetId),
      JSON.stringify(entry.details ?? {}),
      entry.ip ?? '',
    ],
  );
}

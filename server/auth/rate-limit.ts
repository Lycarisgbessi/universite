import type { Db } from '../db/client.ts';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Limiteur de débit persistant. Les compteurs vivent dans la base, donc la limite
 * s'applique de la même façon quel que soit le nombre d'instances du serveur.
 */
export async function consumeRateLimit(db: Db, key: string, max: number, windowMs: number): Promise<RateLimitResult> {
  const row = await db.one<{ count: number; reset_at: Date }>(
    `INSERT INTO rate_limits (key, count, reset_at)
     VALUES ($1, 1, now() + ($2::bigint * interval '1 millisecond'))
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.reset_at <= now() THEN 1 ELSE rate_limits.count + 1 END,
       reset_at = CASE WHEN rate_limits.reset_at <= now() THEN EXCLUDED.reset_at ELSE rate_limits.reset_at END
     RETURNING count, reset_at`,
    [key, windowMs],
  );
  if (!row) return { allowed: false, remaining: 0, retryAfterSeconds: 60 };
  const allowed = row.count <= max;
  return {
    allowed,
    remaining: Math.max(0, max - row.count),
    retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((row.reset_at.getTime() - Date.now()) / 1000)),
  };
}

/** Consomme sans compter (vérification seule), utile pour lire l'état d'un compteur. */
export async function peekRateLimit(db: Db, key: string): Promise<RateLimitResult | null> {
  const row = await db.one<{ count: number; reset_at: Date }>(
    'SELECT count, reset_at FROM rate_limits WHERE key = $1 AND reset_at > now()',
    [key],
  );
  if (!row) return null;
  return {
    allowed: true,
    remaining: row.count,
    retryAfterSeconds: Math.max(0, Math.ceil((row.reset_at.getTime() - Date.now()) / 1000)),
  };
}

export async function purgeRateLimits(db: Db): Promise<number> {
  const result = await db.execute('DELETE FROM rate_limits WHERE reset_at < now()');
  return result.rowCount ?? 0;
}

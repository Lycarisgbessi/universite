import type { Db } from '../db/client.ts';
import { getSettings } from '../db/settings.ts';
import { logger } from '../logger.ts';
import { runBackup } from './backup.ts';
import { autoBlockLateEnrollments, expireStaleOrders, purgeExpiredData } from '../services/maintenance.ts';
import { sendAuditConversionReminders, sendInstallmentReminders, sendWebinarReminders } from '../services/reminders.ts';
import { sendExamReminders } from '../services/exam-mails.ts';
import { purgeAttendanceCaptures, sweepStaleAttendanceSessions } from '../services/attendance.ts';

/**
 * Tâches planifiées de la plateforme. Chacune est idempotente, et le registre des passages
 * (recurring_runs) fait qu'une tâche ne tourne qu'une fois par fenêtre, même si plusieurs
 * processus servent la même base. Chaque passage est journalisé, échec compris.
 */

/** Fenêtres minimales entre deux passages : les relances n'attendent pas plus que besoin. */
const WINDOWS_MS: Record<string, number> = {
  'attendance-sweep': 5 * 60_000,
  'exam-reminders': 15 * 60_000,
  'webinar-reminders': 15 * 60_000,
  'installment-reminders': 60 * 60_000,
  'audit-reminders': 60 * 60_000,
  'auto-block': 60 * 60_000,
  purge: 60 * 60_000,
  backup: 20 * 60 * 60_000,
};

const TASK_ORDER = [
  'attendance-sweep',
  'exam-reminders',
  'webinar-reminders',
  'installment-reminders',
  'audit-reminders',
  'auto-block',
  'purge',
  'backup',
] as const;

export type TaskKind = (typeof TASK_ORDER)[number];

export interface TaskRun {
  kind: TaskKind;
  result: Record<string, unknown>;
}

async function runTask(db: Db, kind: TaskKind, now: Date): Promise<Record<string, unknown>> {
  const settings = await getSettings(db);
  switch (kind) {
    case 'attendance-sweep': {
      const sweep = await sweepStaleAttendanceSessions(db);
      const captures = await purgeAttendanceCaptures(db, settings.captureRetentionDays, now);
      return { ...sweep, capturesPurged: captures };
    }
    case 'exam-reminders':
      return { sent: await sendExamReminders(db, settings, now) };
    case 'webinar-reminders':
      return { sent: await sendWebinarReminders(db, now) };
    case 'installment-reminders':
      return { sent: await sendInstallmentReminders(db, settings, now) };
    case 'audit-reminders':
      return { sent: await sendAuditConversionReminders(db, settings, now) };
    case 'auto-block':
      return {
        blocked: await autoBlockLateEnrollments(db, settings, now),
        expiredOrders: await expireStaleOrders(db, now),
      };
    case 'purge':
      return { ...purgeShape(await purgeExpiredData(db, settings, now)) };
    case 'backup': {
      const backup = await runBackup(db, now);
      return { file: backup.file, bytes: backup.bytes, tables: backup.tables };
    }
  }
}

const purgeShape = (result: Awaited<ReturnType<typeof purgeExpiredData>>): Record<string, unknown> => ({
  logsPurged: result.logs,
  otpPurged: result.otp,
  jobsPurged: result.jobs,
  emailsPurged: result.emails,
  rateLimitsPurged: result.rateLimits,
});

/** Passage de toutes les tâches arrivées à échéance ; renvoie ce qui a réellement tourné. */
export async function runDueTasks(db: Db, now: Date = new Date()): Promise<TaskRun[]> {
  const runs: TaskRun[] = [];
  for (const kind of TASK_ORDER) {
    const windowMs = WINDOWS_MS[kind] ?? 60 * 60_000;
    let due = false;
    await db.tx(async (tx) => {
      const state = await tx.one<{ last_run_at: Date }>(
        'SELECT last_run_at FROM recurring_runs WHERE kind = $1 FOR UPDATE',
        [kind],
      );
      if (state && now.getTime() - state.last_run_at.getTime() < windowMs) return;
      await tx.execute(
        `INSERT INTO recurring_runs (kind, last_run_at) VALUES ($1, $2)
         ON CONFLICT (kind) DO UPDATE SET last_run_at = EXCLUDED.last_run_at`,
        [kind, now],
      );
      due = true;
    });
    if (!due) continue;
    try {
      const result = await runTask(db, kind, now);
      await db.execute(
        `INSERT INTO jobs (kind, status, attempts, result_json, created_at, started_at, completed_at)
         VALUES ($1, 'done', 1, $2::jsonb, $3, $3, $3)`,
        [kind, JSON.stringify(result), new Date()],
      );
      runs.push({ kind, result });
    } catch (error) {
      logger.error({ err: error, kind }, 'Tâche planifiée en échec');
      await db
        .execute(
          `INSERT INTO jobs (kind, status, attempts, error, created_at, started_at, completed_at)
           VALUES ($1, 'failed', 1, $2, $3, $3, $3)`,
          [kind, error instanceof Error ? error.message : String(error), new Date()],
        )
        .catch(() => undefined);
    }
  }
  return runs;
}

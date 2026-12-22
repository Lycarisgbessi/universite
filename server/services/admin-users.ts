import type {
  AdminUserCreatedDto,
  AdminUserDetailDto,
  AdminUserPageDto,
  AdminUserSummaryDto,
  AnonymizationReportDto,
} from '../../shared/api/admin.ts';
import { computeAttendancePercent } from '../../shared/academicRules.ts';
import { hasPermission } from '../../shared/permissions.ts';
import { ROLE_LABELS, type Role } from '../../shared/roles.ts';
import { invalidateActiveOtp } from '../auth/lockout.ts';
import { issueOtp } from '../auth/otp.ts';
import { revokeAllSessions } from '../auth/session.ts';
import { config, isDemo } from '../config.ts';
import { UniqueConstraintError, type Db } from '../db/client.ts';
import { listCertificatesOfUser } from '../db/repositories/certificates.ts';
import { attendanceTotals } from '../db/repositories/enrollments.ts';
import * as users from '../db/repositories/users.ts';
import type { AdminUserRow } from '../db/repositories/users.ts';
import { enqueueEmail } from '../email/queue.ts';
import { renderEmail } from '../email/templates.ts';
import { badRequest, conflict, forbidden, notFound } from '../errors.ts';
import { randomToken } from '../lib/ids.ts';
import { displayName } from '../lib/serializers.ts';
import { forgetMedia, removeStoredFiles } from '../media/store.ts';
import type {
  AdminUserAcademicStatusInput,
  AdminUserAnonymizeInput,
  AdminUserCreateInput,
  AdminUserListQuery,
  AdminUserPatchInput,
  AdminUserStatusInput,
} from '../schemas/admin-users.ts';
import { logAudit } from './audit-log.ts';
import { toCertificateDto } from './certificates.ts';
import type { RoomViewer } from './room.ts';
import { logSecurityEvent } from './security-log.ts';

/**
 * Comptes vus et gérés depuis le back-office. Qui les gère peut tout en faire, sauf
 * se supprimer seul le dernier administrateur ; l'anonymisation efface tout ce qui
 * identifiait un compte, à l'exception des écritures comptables que la loi impose de garder.
 */

export interface AdminActor extends RoomViewer {
  ip: string;
  userAgent: string;
  requestId: string;
  /** Session de l'auteur : une déconnexion forcée sur son propre compte épargne celle-ci. */
  sessionId?: number;
}

type UserRight = 'users:read' | 'users:manage';

const ANONYMIZED_EMAIL_DOMAIN = 'supprime.invalid';
const REMOVED_MESSAGE = '[Message retiré : son auteur a supprimé son compte]';
const REMOVED_THREAD_TITLE = 'Discussion (message initial retiré)';

/** Empreinte qui ne correspond à aucun mot de passe : le compte attend son invitation. */
const unsetPasswordHash = (): string => `!invitation:${randomToken(16)}`;

function requireUserRight(viewer: RoomViewer, permission: UserRight): void {
  if (!hasPermission(viewer.role, permission)) throw forbidden();
}

const mayManage = (viewer: RoomViewer): boolean => hasPermission(viewer.role, 'users:manage');

const anonymizedAddressOf = (userId: number): string => `compte-${userId}@${ANONYMIZED_EMAIL_DOMAIN}`;

function summaryOf(
  row: AdminUserRow,
  viewer: RoomViewer,
  seen: { lastSeenAt: Date | null; enrollmentsCount: number },
): AdminUserSummaryDto {
  const anonymized = row.anonymized_at !== null;
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    displayName: displayName(row),
    email: anonymized ? '' : row.email,
    phone: anonymized || !mayManage(viewer) ? null : row.phone,
    role: row.role,
    academicStatus: row.academic_status,
    emailVerified: row.email_verified,
    isActive: row.is_active,
    deactivationReason: row.deactivation_reason,
    anonymizedAt: row.anonymized_at ? row.anonymized_at.toISOString() : null,
    teacherTitle: row.teacher_title,
    createdAt: row.created_at.toISOString(),
    lastSeenAt: seen.lastSeenAt ? seen.lastSeenAt.toISOString() : null,
    enrollmentsCount: seen.enrollmentsCount,
    passwordSet: row.password_set,
    lockedUntil: row.locked_until ? row.locked_until.toISOString() : null,
  };
}

export async function listUsers(db: Db, viewer: RoomViewer, query: AdminUserListQuery): Promise<AdminUserPageDto> {
  requireUserRight(viewer, 'users:read');
  const rows = await users.searchUsers(db, {
    search: query.search,
    role: query.role,
    academicStatus: query.academicStatus,
    isActive: query.isActive === undefined ? undefined : query.isActive === 'true',
    programId: query.programId,
    limit: query.limit,
    offset: (query.page - 1) * query.limit,
  });
  return {
    users: rows.map((row) =>
      summaryOf(row, viewer, { lastSeenAt: row.last_seen_at, enrollmentsCount: row.enrollments_count }),
    ),
    total: rows[0]?.total ?? 0,
    page: query.page,
    limit: query.limit,
  };
}

export async function userDetail(db: Db, viewer: RoomViewer, userId: number): Promise<AdminUserDetailDto> {
  requireUserRight(viewer, 'users:read');
  const row = await users.findUser(db, userId);
  if (!row) throw notFound('Compte introuvable.');
  const withFinance = hasPermission(viewer.role, 'finance:read');
  const [enrollments, registrations, certificates, admission, activeSessions, totals, payments, seen] =
    await Promise.all([
      users.listUserEnrollments(db, userId),
      users.listUserExamRegistrations(db, userId),
      listCertificatesOfUser(db, userId),
      users.findUserAdmission(db, userId),
      users.countActiveSessions(db, userId),
      attendanceTotals(db, [userId]),
      withFinance
        ? users.userPaymentTotals(db, userId).then((paid) => ({ count: paid.count, totalGnf: paid.total_gnf }))
        : Promise.resolve(null),
      users.searchUserSeen(db, userId),
    ]);
  return {
    ...summaryOf(row, viewer, { lastSeenAt: seen.lastSeenAt, enrollmentsCount: seen.enrollmentsCount }),
    teacherBio: row.teacher_bio,
    activeSessions,
    enrollments: enrollments.map((enrollment) => ({
      id: enrollment.id,
      program: {
        id: enrollment.program_id,
        code: enrollment.program_code,
        title: enrollment.program_title,
        type: enrollment.program_type as AdminUserDetailDto['enrollments'][number]['program']['type'],
      },
      track: enrollment.track,
      status: enrollment.status,
      progressPercent: enrollment.progress_percent,
      attendancePercent: computeAttendancePercent(
        totals.get(`${userId}:${enrollment.program_id}`)?.verified_seconds ?? 0,
        totals.get(`${userId}:${enrollment.program_id}`)?.watched_seconds ?? 0,
      ),
      blockedReason: enrollment.blocked_reason,
      createdAt: enrollment.created_at.toISOString(),
      completedAt: enrollment.completed_at ? enrollment.completed_at.toISOString() : null,
      auditExpiresAt: enrollment.audit_expires_at ? enrollment.audit_expires_at.toISOString() : null,
    })),
    examRegistrations: registrations.map((registration) => ({
      id: registration.id,
      status: registration.status as AdminUserDetailDto['examRegistrations'][number]['status'],
      convocationNumber: registration.convocation_number,
      scoreOver20: registration.score_over_20,
      certificateId: registration.certificate_id,
      session: {
        id: registration.session_id,
        title: registration.session_title,
        sessionAt: registration.session_at.toISOString(),
        status: registration.session_status as AdminUserDetailDto['examRegistrations'][number]['session']['status'],
      },
      program: { id: registration.program_id, title: registration.program_title },
    })),
    certificates: certificates.map(toCertificateDto),
    admission: admission
      ? {
          id: admission.id,
          status: admission.status as NonNullable<AdminUserDetailDto['admission']>['status'],
          program: { id: admission.program_id, title: admission.program_title },
        }
      : null,
    payments,
  };
}

type Invitation = { invitation: { expiresAt: string; demoOtpCode?: string } | null; retryAfterSeconds: number | null };

async function invite(
  db: Db,
  row: Pick<AdminUserRow, 'id' | 'email' | 'first_name' | 'last_name' | 'role'>,
): Promise<Invitation> {
  const issued = await issueOtp(
    db,
    { id: row.id, email: row.email, first_name: row.first_name, last_name: row.last_name },
    'password_reset',
    { isDemo, appUrl: config.APP_URL, invitation: { roleName: ROLE_LABELS[row.role] } },
  );
  // En démonstration seulement, le code est rendu à l'écran, comme pour toute connexion.
  return issued.ok
    ? {
        invitation: {
          expiresAt: issued.expiresAt.toISOString(),
          ...(issued.demoCode ? { demoOtpCode: issued.demoCode } : {}),
        },
        retryAfterSeconds: null,
      }
    : { invitation: null, retryAfterSeconds: issued.retryAfterSeconds };
}

/** Ouvre un compte et convie son titulaire à en choisir le mot de passe : nul d'autre ne le peut. */
export async function createAccount(
  db: Db,
  actor: AdminActor,
  input: AdminUserCreateInput,
): Promise<AdminUserCreatedDto> {
  requireUserRight(actor, 'users:manage');
  const taken = 'Un compte existe déjà avec cette adresse e-mail.';
  if (await users.findUserByEmail(db, input.email)) throw conflict(taken);
  let userId: number;
  try {
    userId = await db.tx(async (tx) => {
      const inserted = await users.insertUser(tx, {
        first_name: input.firstName,
        last_name: input.lastName,
        phone: input.phone,
        email: input.email,
        password_hash: unsetPasswordHash(),
        role: input.role,
        academic_status: 'prospect',
        teacher_title: input.teacherTitle,
        teacher_bio: input.teacherBio,
      });
      if (!inserted) throw new Error('Compte non créé.');
      await logAudit(tx, {
        actorId: actor.id,
        action: 'user_created_by_staff',
        targetType: 'user',
        targetId: inserted.id,
        details: { role: input.role },
        ip: actor.ip,
      });
      return inserted.id;
    });
  } catch (error) {
    // Deux créations simultanées de la même adresse : la base tranche, le message reste le même.
    if (error instanceof UniqueConstraintError && error.constraint === 'users_email_unique_idx') {
      throw conflict(taken);
    }
    throw error;
  }
  const row = (await users.findUser(db, userId))!;
  const invited = await invite(db, row);
  return {
    user: summaryOf(row, actor, { lastSeenAt: null, enrollmentsCount: 0 }),
    invitation: invited.invitation,
    retryAfterSeconds: invited.retryAfterSeconds,
  };
}

type ChangedFields = Partial<
  Record<'firstName' | 'lastName' | 'phone' | 'role' | 'teacherTitle' | 'teacherBio', [string, string]>
>;

/** Ce qui change réellement, champ par champ, entre l'état du compte et le formulaire. */
function changesOf(row: AdminUserRow, input: AdminUserPatchInput): ChangedFields {
  const changes: ChangedFields = {};
  const compared: ReadonlyArray<readonly [keyof ChangedFields, string, string | undefined]> = [
    ['firstName', row.first_name, input.firstName],
    ['lastName', row.last_name, input.lastName],
    ['phone', row.phone, input.phone],
    ['role', row.role, input.role],
    ['teacherTitle', row.teacher_title, input.teacherTitle],
    ['teacherBio', row.teacher_bio, input.teacherBio],
  ];
  for (const [field, from, to] of compared) {
    if (to !== undefined && to !== from) Object.assign(changes, { [field]: [from, to] });
  }
  return changes;
}

/**
 * Il faut toujours un administrateur en état de fonctionner : ni le rôle, ni l'activation,
 * ni l'anonymatisation ne peuvent lui être retirés au dernier.
 */
async function assertAnotherAdministrator(tx: Db, row: AdminUserRow): Promise<void> {
  if (row.role !== 'admin' || !row.is_active || row.anonymized_at) return;
  if ((await users.countOtherAdministrators(tx, row.id)) === 0) {
    throw conflict(
      'Ce compte est le dernier administrateur actif : nommez un autre administrateur avant de modifier celui-ci.',
    );
  }
}

export async function updateAccount(
  db: Db,
  actor: AdminActor,
  userId: number,
  input: AdminUserPatchInput,
): Promise<AdminUserSummaryDto> {
  requireUserRight(actor, 'users:manage');
  const updated = await db.tx(async (tx) => {
    const row = await users.lockUser(tx, userId);
    if (!row) throw notFound('Compte introuvable.');
    if (row.anonymized_at) throw conflict('Ce compte a été anonymisé : plus rien ne s’y modifie.');
    const changes = changesOf(row, input);
    if (changes.role) await assertAnotherAdministrator(tx, row);
    if (Object.keys(changes).length === 0) return row;
    await tx.execute(
      `UPDATE users SET first_name = $2, last_name = $3, phone = $4, role = $5, teacher_title = $6, teacher_bio = $7,
         updated_at = now() WHERE id = $1`,
      [
        row.id,
        input.firstName ?? row.first_name,
        input.lastName ?? row.last_name,
        input.phone ?? row.phone,
        input.role ?? row.role,
        input.teacherTitle ?? row.teacher_title,
        input.teacherBio ?? row.teacher_bio,
      ],
    );
    // Le journal est append-only : il retient les champs touchés et le changement de rôle,
    // jamais un nom, un numéro ou une biographie.
    await logAudit(tx, {
      actorId: actor.id,
      action: 'user_updated_by_staff',
      targetType: 'user',
      targetId: row.id,
      details: {
        fields: Object.keys(changes),
        ...(changes.role ? { role: { from: changes.role[0], to: changes.role[1] } } : {}),
      },
      ip: actor.ip,
    });
    if (changes.role) {
      await logSecurityEvent(tx, {
        userId: row.id,
        eventType: 'role_changed_by_staff',
        severity: 'warning',
        ip: actor.ip,
        userAgent: actor.userAgent,
        requestId: actor.requestId,
        details: `Rôle passé de « ${ROLE_LABELS[changes.role[0] as Role]} » à « ${ROLE_LABELS[changes.role[1] as Role]} ».`,
      });
      await notifyAccount(tx, row, 'account_role_changed', {
        title: 'Le rôle de votre compte a changé',
        intro: `Votre compte est désormais celui d’un ${ROLE_LABELS[changes.role[1] as Role].toLowerCase()}.`,
        paragraphs: [
          'Vos accès ont changé en conséquence, dès maintenant. Si cette modification vous semble injustifiée, contactez l’administration sans attendre.',
        ],
        details: [
          { label: 'Ancien rôle', value: ROLE_LABELS[changes.role[0] as Role] },
          { label: 'Nouveau rôle', value: ROLE_LABELS[changes.role[1] as Role] },
        ],
      });
    }
    const fresh = await users.findUser(tx, row.id);
    if (!fresh) throw new Error('Compte modifié mais introuvable.');
    return fresh;
  });
  const seen = await users.searchUserSeen(db, userId);
  return summaryOf(updated, actor, seen);
}

export async function setAccountActive(
  db: Db,
  actor: AdminActor,
  userId: number,
  input: AdminUserStatusInput,
): Promise<AdminUserSummaryDto> {
  requireUserRight(actor, 'users:manage');
  const updated = await db.tx(async (tx) => {
    const row = await users.lockUser(tx, userId);
    if (!row) throw notFound('Compte introuvable.');
    if (row.anonymized_at) throw conflict('Ce compte a été anonymisé.');
    if (row.is_active === input.isActive) {
      throw conflict(input.isActive ? 'Ce compte est déjà actif.' : 'Ce compte est déjà désactivé.');
    }
    if (!input.isActive) {
      if (row.id === actor.id) throw badRequest('Vous ne pouvez pas désactiver votre propre compte.');
      await assertAnotherAdministrator(tx, row);
    }
    await tx.execute(
      `UPDATE users SET is_active = $2, deactivation_reason = $3, failed_attempts = 0, locked_until = NULL,
         updated_at = now() WHERE id = $1`,
      [row.id, input.isActive, input.isActive ? null : input.reason.trim()],
    );
    await logAudit(tx, {
      actorId: actor.id,
      action: input.isActive ? 'user_reactivated_by_staff' : 'user_deactivated_by_staff',
      targetType: 'user',
      targetId: row.id,
      details: input.isActive ? {} : { reason: input.reason.trim() },
      ip: actor.ip,
    });
    await logSecurityEvent(tx, {
      userId: row.id,
      eventType: input.isActive ? 'account_reactivated_by_staff' : 'account_deactivated_by_staff',
      severity: input.isActive ? 'info' : 'warning',
      ip: actor.ip,
      userAgent: actor.userAgent,
      requestId: actor.requestId,
      details: input.isActive
        ? 'Compte réactivé par l’administration.'
        : `Compte désactivé par l’administration. Motif : ${input.reason.trim()}`,
    });
    if (!input.isActive) {
      // Un compte désactivé ne garde aucune session ni aucun code en cours de validité.
      await revokeAllSessions(tx, row.id, 'admin_deactivated');
      await invalidateActiveOtp(tx, row.id);
    }
    await notifyAccount(tx, row, input.isActive ? 'account_reactivated' : 'account_deactivated', {
      title: input.isActive ? 'Votre compte est réactivé' : 'Votre compte a été désactivé',
      intro: input.isActive
        ? 'Votre compte est de nouveau actif : vous pouvez vous connecter.'
        : 'Votre compte vient d’être désactivé par l’administration. Vous ne pouvez plus vous connecter, et toutes vos sessions ouvertes ont été fermées.',
      paragraphs: input.isActive
        ? []
        : ['Pour toute question, contactez la scolarité en indiquant l’adresse e-mail de votre compte.'],
      details: input.isActive ? [] : [{ label: 'Motif', value: input.reason.trim() }],
    });
    const fresh = await users.findUser(tx, row.id);
    if (!fresh) throw new Error('Compte modifié mais introuvable.');
    return fresh;
  });
  return summaryOf(updated, actor, await users.searchUserSeen(db, userId));
}

/** Correction manuelle du statut académique ; les événements (admission, diplôme…) continuent de le faire évoluer. */
export async function setAcademicStatus(
  db: Db,
  actor: AdminActor,
  userId: number,
  input: AdminUserAcademicStatusInput,
): Promise<AdminUserSummaryDto> {
  requireUserRight(actor, 'users:manage');
  const updated = await db.tx(async (tx) => {
    const row = await users.lockUser(tx, userId);
    if (!row) throw notFound('Compte introuvable.');
    if (row.anonymized_at) throw conflict('Ce compte a été anonymisé.');
    if (row.academic_status === input.status) throw conflict('C’est déjà le statut de ce compte.');
    await tx.execute('UPDATE users SET academic_status = $2, updated_at = now() WHERE id = $1', [row.id, input.status]);
    await logAudit(tx, {
      actorId: actor.id,
      action: 'user_academic_status_set',
      targetType: 'user',
      targetId: row.id,
      details: { from: row.academic_status, to: input.status },
      ip: actor.ip,
    });
    const fresh = await users.findUser(tx, row.id);
    if (!fresh) throw new Error('Compte modifié mais introuvable.');
    return fresh;
  });
  return summaryOf(updated, actor, await users.searchUserSeen(db, userId));
}

/** Ferme toutes les sessions ouvertes d'un compte. */
export async function revokeUserSessions(db: Db, actor: AdminActor, userId: number): Promise<{ revoked: number }> {
  requireUserRight(actor, 'users:manage');
  const row = await users.findUser(db, userId);
  if (!row) throw notFound('Compte introuvable.');
  const own = row.id === actor.id;
  const revoked = await revokeAllSessions(db, row.id, 'admin_revoked', own ? actor.sessionId : undefined);
  await logAudit(db, {
    actorId: actor.id,
    action: 'user_sessions_revoked',
    targetType: 'user',
    targetId: row.id,
    details: { revoked, own },
    ip: actor.ip,
  });
  if (revoked > 0 && !own) {
    await logSecurityEvent(db, {
      userId: row.id,
      eventType: 'sessions_revoked_by_staff',
      severity: 'warning',
      ip: actor.ip,
      userAgent: actor.userAgent,
      requestId: actor.requestId,
      details: `${revoked} session(s) fermée(s) par l’administration.`,
    });
  }
  return { revoked };
}

export async function resendInvitation(db: Db, actor: AdminActor, userId: number): Promise<Invitation> {
  requireUserRight(actor, 'users:manage');
  const row = await users.findUser(db, userId);
  if (!row) throw notFound('Compte introuvable.');
  if (row.anonymized_at) throw conflict('Ce compte a été anonymisé.');
  if (row.password_set) throw conflict('Ce compte a déjà un mot de passe : aucune invitation n’est due.');
  if (!row.is_active) throw conflict('Ce compte est désactivé : réactivez-le avant de convier son titulaire.');
  const invited = await invite(db, row);
  if (invited.invitation) {
    await logAudit(db, {
      actorId: actor.id,
      action: 'user_invitation_resent',
      targetType: 'user',
      targetId: row.id,
      ip: actor.ip,
    });
  }
  return invited;
}

/**
 * Anonymise un compte à la demande de son titulaire : tout ce qui l'identifiait disparaît —
 * sessions, codes, pièces, images de contrôle, traces de suivi, résultats et documents
 * signés, messages. Restent, rattachés à un compte sans nom : les écritures comptables
 * (obligation légale), les consentements (preuve légale de la collecte) et les journaux
 * d'audit et de sécurité, dont l'adresse e-mail est effacée.
 */
export async function anonymizeAccount(
  db: Db,
  actor: AdminActor,
  userId: number,
  input: AdminUserAnonymizeInput,
): Promise<AnonymizationReportDto> {
  requireUserRight(actor, 'users:manage');
  if (userId === actor.id) throw badRequest('Vous ne pouvez pas anonymiser votre propre compte.');
  const outcome = await db.tx(async (tx) => {
    const row = await users.lockUser(tx, userId);
    if (!row) throw notFound('Compte introuvable.');
    if (row.anonymized_at) throw conflict('Ce compte a déjà été anonymisé.');
    if (input.confirmEmail.toLowerCase() !== row.email.toLowerCase()) {
      throw badRequest('Saisissez exactement l’adresse e-mail du compte pour confirmer l’anonymisation.');
    }
    await assertAnotherAdministrator(tx, row);

    const count = async (sql: string): Promise<number> => (await tx.one<{ count: number }>(sql, [userId]))?.count ?? 0;
    const paymentsKept = await count('SELECT COUNT(*)::int AS count FROM payments WHERE user_id = $1');
    const certificates = await count('SELECT COUNT(*)::int AS count FROM certificates WHERE user_id = $1');
    const registrations = await count('SELECT COUNT(*)::int AS count FROM exam_registrations WHERE user_id = $1');
    const attendance = await count('SELECT COUNT(*)::int AS count FROM attendance_sessions WHERE user_id = $1');
    const messages =
      (await count(
        'SELECT COUNT(*)::int AS count FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.student_id = $1',
      )) +
      (await count(
        'SELECT COUNT(*)::int AS count FROM messages WHERE sender_id = $1 AND conversation_id NOT IN (SELECT id FROM conversations WHERE student_id = $1)',
      ));

    // Pièces qui identifient : dossier d'admission, justificatifs de virement, images de contrôle, documents signés.
    const mediaIds = (
      await tx.many<{ media_id: number }>(
        `SELECT d.media_id FROM admission_documents d JOIN admissions a ON a.id = d.admission_id WHERE a.user_id = $1
         UNION SELECT t.media_id FROM transfer_proofs t JOIN payment_orders o ON o.id = t.order_id WHERE o.user_id = $1
         UNION SELECT c.capture_media_id FROM attendance_challenges c
           JOIN attendance_sessions s ON s.id = c.attendance_session_id
           WHERE s.user_id = $1 AND c.capture_media_id IS NOT NULL
         UNION SELECT pdf_media_id FROM certificates WHERE user_id = $1 AND pdf_media_id IS NOT NULL`,
        [userId],
      )
    ).map((line) => line.media_id);

    const sessionsClosed = await revokeAllSessions(tx, userId, 'account_anonymized');
    await tx.execute('DELETE FROM otp_codes WHERE user_id = $1', [userId]);
    await tx.execute(`UPDATE email_jobs SET status = 'cancelled' WHERE recipient_email = $1 AND status = 'queued'`, [
      row.email,
    ]);

    await tx.execute(
      `DELETE FROM admission_documents WHERE admission_id IN (SELECT id FROM admissions WHERE user_id = $1)`,
      [userId],
    );
    await tx.execute(
      'DELETE FROM transfer_proofs WHERE order_id IN (SELECT id FROM payment_orders WHERE user_id = $1)',
      [userId],
    );
    const forgotten = await forgetMedia(tx, mediaIds);

    await tx.execute('DELETE FROM exam_registrations WHERE user_id = $1', [userId]);
    await tx.execute('DELETE FROM certificates WHERE user_id = $1', [userId]);
    await tx.execute('DELETE FROM attendance_sessions WHERE user_id = $1', [userId]);
    await tx.execute('DELETE FROM quiz_attempts WHERE user_id = $1', [userId]);
    // Les essais SCORM portent le suivi personnel du contenu : ils partent avec le compte.
    await tx.execute('DELETE FROM scorm_attempts WHERE user_id = $1', [userId]);
    await tx.execute(
      'DELETE FROM lesson_completions WHERE enrollment_id IN (SELECT id FROM enrollments WHERE user_id = $1)',
      [userId],
    );
    await tx.execute(
      `UPDATE enrollments SET progress_percent = 0, watched_seconds = 0, verified_seconds = 0, blocked_reason = NULL,
         audit_reminder_stage = 0, updated_at = now() WHERE user_id = $1`,
      [userId],
    );
    await tx.execute(`UPDATE admissions SET motivation_note = '', updated_at = now() WHERE user_id = $1`, [userId]);
    await tx.execute('DELETE FROM program_teachers WHERE user_id = $1', [userId]);

    // Forum : ses messages sont retirés ; ses discussions sans autre auteur disparaissent.
    await tx.execute(`UPDATE forum_posts SET body = $2, edited_at = now() WHERE author_id = $1`, [
      userId,
      REMOVED_MESSAGE,
    ]);
    await tx.execute(
      `DELETE FROM forum_threads t WHERE t.author_id = $1
         AND NOT EXISTS (SELECT 1 FROM forum_posts p WHERE p.thread_id = t.id AND p.author_id <> $1)`,
      [userId],
    );
    await tx.execute(`UPDATE forum_threads SET title = $2, updated_at = now() WHERE author_id = $1`, [
      userId,
      REMOVED_THREAD_TITLE,
    ]);
    await tx.execute('DELETE FROM conversations WHERE student_id = $1', [userId]);
    await tx.execute('DELETE FROM messages WHERE sender_id = $1', [userId]);

    // Journaux : les lignes restent (trace légale), l'adresse disparaît.
    await tx.execute('UPDATE security_logs SET email = NULL WHERE lower(email) = lower($1)', [row.email]);
    const address = anonymizedAddressOf(userId);
    await tx.execute(
      `UPDATE email_jobs SET recipient_email = $2, recipient_name = '', html_body = NULL, text_body = NULL
       WHERE recipient_email = $1`,
      [row.email, address],
    );
    // Les événements du prestataire d'e-mails gardent leur trace, sans l'adresse qu'ils citaient.
    await tx.execute(
      'UPDATE webhook_events SET payload_json = replace(payload_json::text, $1, $2)::jsonb WHERE payload_json::text LIKE $3',
      [row.email, address, `%${row.email}%`],
    );

    await tx.execute(
      `UPDATE users SET first_name = 'Compte', last_name = 'supprimé', phone = '', email = $2, password_hash = $3,
         email_verified = FALSE, is_active = FALSE, failed_attempts = 0, locked_until = NULL, deactivation_reason = NULL,
         anonymized_at = now(), teacher_title = '', teacher_bio = '', updated_at = now()
       WHERE id = $1`,
      [userId, address, unsetPasswordHash()],
    );
    await logAudit(tx, {
      actorId: actor.id,
      action: 'user_anonymized',
      targetType: 'user',
      targetId: userId,
      details: {
        sessionsClosed,
        certificatesRemoved: certificates,
        examRegistrationsRemoved: registrations,
        documentsRemoved: forgotten.length,
        attendanceSessionsRemoved: attendance,
        messagesRemoved: messages,
        paymentsKept,
      },
      ip: actor.ip,
    });
    await logSecurityEvent(tx, {
      userId,
      eventType: 'account_anonymized',
      severity: 'critical',
      ip: actor.ip,
      userAgent: actor.userAgent,
      requestId: actor.requestId,
      details:
        'Compte anonymisé par l’administration : données personnelles effacées, écritures comptables conservées.',
    });
    const fresh = await users.findUser(tx, userId);
    if (!fresh) throw new Error('Compte anonymisé mais introuvable.');
    return {
      row: fresh,
      report: {
        sessionsClosed,
        certificatesRemoved: certificates,
        examRegistrationsRemoved: registrations,
        documentsRemoved: forgotten.length,
        attendanceSessionsRemoved: attendance,
        messagesRemoved: messages,
        paymentsKept,
      },
      paths: forgotten,
    };
  });
  // L'engagement est pris en base : les fichiers peuvent disparaître du disque.
  await removeStoredFiles(outcome.paths);
  const { paths: _paths, ...kept } = outcome;
  return { ...kept.report, user: summaryOf(kept.row, actor, { lastSeenAt: null, enrollmentsCount: 0 }) };
}

type AccountMailKey = 'account_role_changed' | 'account_deactivated' | 'account_reactivated';

/** Message de sécurité adressé au titulaire du compte : chaque modification sensible lui est notifiée. */
async function notifyAccount(
  tx: Db,
  row: Pick<AdminUserRow, 'email' | 'first_name' | 'anonymized_at'>,
  key: AccountMailKey,
  content: { title: string; intro: string; paragraphs: string[]; details: Array<{ label: string; value: string }> },
): Promise<void> {
  if (row.anonymized_at) return;
  const rendered = renderEmail({
    title: content.title,
    greetingName: row.first_name,
    intro: content.intro,
    paragraphs: content.paragraphs,
    details: content.details,
    note: 'Si vous n’êtes pas à l’origine de cette modification, contactez immédiatement l’administration.',
  });
  await enqueueEmail(tx, {
    recipientEmail: row.email,
    recipientName: row.first_name,
    templateKey: key,
    subject: rendered.subject,
    htmlBody: rendered.htmlBody,
    textBody: rendered.textBody,
  });
}

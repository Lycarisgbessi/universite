import type { Request, Response, Router } from 'express';
import { z } from 'zod';
import { ROLE_PERMISSIONS } from '../../shared/permissions.ts';
import { dummyVerify, hashPassword, verifyPassword } from '../auth/password.ts';
import { issueOtp, isPendingProfile, verifyOtp, type OtpPurpose, type OtpUser } from '../auth/otp.ts';
import {
  clearFailures,
  invalidateActiveOtp,
  isAccountLocked,
  registerFailure,
  remainingLockMinutes,
} from '../auth/lockout.ts';
import { consumeRateLimit } from '../auth/rate-limit.ts';
import { createSession, listActiveSessions, revokeAllSessions, revokeSession, type UserRow } from '../auth/session.ts';
import { authUser, getDb, sessionMeta } from '../auth/middleware.ts';
import { renderEmail } from '../email/templates.ts';
import { emailDeliveryMode, enqueueEmail, listDemoInbox } from '../email/queue.ts';
import { notFound, tooManyRequests, unauthorized } from '../errors.ts';
import { clearSessionCookie, setSessionCookie } from '../http/cookies.ts';
import { registerRoutes, validated, type RouteRecord, type RouteSpec } from '../http/router.ts';
import { logSecurityEvent } from '../services/security-log.ts';
import {
  ForgotPasswordSchema,
  LoginSchema,
  RegisterSchema,
  ResetPasswordSchema,
  ResendOtpSchema,
  VerifyOtpSchema,
  type RegisterInput,
  type ResetPasswordInput,
  type UserDto,
} from '../schemas/auth.ts';
import { config, isDemo } from '../config.ts';
import type { Db } from '../db/client.ts';

const CONSENT_VERSION = '2026-12';

type Handler = (req: Request, res: Response) => Promise<void>;

interface AccountRow extends UserRow {
  password_hash: string;
  failed_attempts: number;
  locked_until: Date | null;
}

const ACCOUNT_COLUMNS = `id, first_name, last_name, phone, email, role, academic_status, email_verified, is_active,
  anonymized_at, password_hash, failed_attempts, locked_until`;

async function findAccount(db: Db, email: string): Promise<AccountRow | null> {
  return db.one<AccountRow>(`SELECT ${ACCOUNT_COLUMNS} FROM users WHERE lower(email) = $1`, [email]);
}

function toUserDto(row: UserRow): UserDto {
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    phone: row.phone,
    email: row.email,
    role: row.role,
    academicStatus: row.academic_status,
    emailVerified: row.email_verified,
    isActive: row.is_active,
  };
}

function toOtpUser(row: AccountRow): OtpUser {
  return { id: row.id, email: row.email, first_name: row.first_name, last_name: row.last_name };
}

function requestContext(req: Request, res: Response) {
  const meta = sessionMeta(req);
  return { ip: meta.ip, userAgent: meta.userAgent, requestId: res.locals.requestId as string };
}

const GENERIC_OTP_SENT = 'Si un code peut être envoyé à cette adresse, il vient de l’être.';
const GENERIC_REGISTERED = 'Si cette adresse peut être utilisée, un code d’activation vient de lui être envoyé.';
const GENERIC_RESET = 'Si ce compte existe et si le code est valide, le mot de passe a été modifié.';

/**
 * Sans fournisseur d'e-mails configuré (hors démonstration), aucun code ne peut partir :
 * on le dit franchement plutôt que de faire attendre un message qui n'arrivera jamais.
 */
function refuserSansEmail(res: Response): boolean {
  if (isDemo || emailDeliveryMode() !== 'unavailable') return false;
  res.status(503).json({
    error: {
      message:
        'L’envoi des e-mails n’est pas encore configuré sur cette installation : le code de double facteur ne peut pas partir. Contactez la scolarité.',
      code: 'EMAIL_UNAVAILABLE',
    },
  });
  return true;
}

const register: Handler = async (req, res) => {
  if (refuserSansEmail(res)) return;
  const db = getDb(req);
  const input = validated<RegisterInput>(req, 'body');
  const ctx = requestContext(req, res);

  const existing = await findAccount(db, input.email);
  let demoCode: string | undefined;

  if (existing && (existing.email_verified || !existing.is_active)) {
    // Compte déjà actif : même réponse que pour une création, pour ne rien révéler.
    // Le titulaire est prévenu de la tentative.
    const content = renderEmail({
      title: 'Tentative de création de compte avec votre adresse',
      greetingName: existing.first_name,
      intro: 'Quelqu’un vient de demander la création d’un compte avec votre adresse e-mail.',
      paragraphs: [
        'Votre compte existe déjà : aucune modification n’a été apportée. Si vous êtes à l’origine de cette demande, connectez-vous simplement avec vos identifiants habituels.',
      ],
      buttonLabel: 'Accéder à mon espace',
      buttonUrl: '/connexion',
      note: 'Si vous n’êtes pas à l’origine de cette demande, vous pouvez ignorer ce message.',
    });
    await enqueueEmail(db, {
      recipientEmail: existing.email,
      recipientName: existing.first_name,
      templateKey: 'security_alert',
      subject: content.subject,
      htmlBody: content.htmlBody,
      textBody: content.textBody,
    });
  } else if (existing) {
    // Compte jamais activé : le nouveau profil reste en attente et ne sera appliqué
    // qu’après validation du code envoyé à l’adresse.
    const pendingProfile = {
      firstName: input.firstName,
      lastName: input.lastName,
      phone: input.phone,
      passwordHash: await hashPassword(input.password),
      role: input.accountIntent === 'auditor' ? ('auditor' as const) : ('student' as const),
    };
    const otp = await issueOtp(db, toOtpUser(existing), 'register', {
      isDemo,
      appUrl: config.APP_URL,
      pendingProfile,
    });
    if (!otp.ok) throw tooManyRequests('Limite de demandes atteinte. Réessayez plus tard.', otp.retryAfterSeconds);
    demoCode = otp.demoCode;
  } else {
    const passwordHash = await hashPassword(input.password);
    const created = await db.one<AccountRow>(
      `INSERT INTO users (first_name, last_name, phone, email, password_hash, role, academic_status, email_verified)
       VALUES ($1, $2, $3, $4, $5, $6, $7, FALSE)
       RETURNING ${ACCOUNT_COLUMNS}`,
      [
        input.firstName,
        input.lastName,
        input.phone.replace(/[\s\-().]/g, ''),
        input.email,
        passwordHash,
        input.accountIntent,
        input.accountIntent === 'auditor' ? 'auditeur' : 'prospect',
      ],
    );
    if (!created) throw new Error('Création de compte impossible.');

    await db.execute(
      `INSERT INTO consents (user_id, consent_key, version, granted, ip_address, user_agent)
       VALUES ($1, 'webcam_attendance', $2, TRUE, $3, $4)`,
      [created.id, CONSENT_VERSION, ctx.ip, ctx.userAgent],
    );
    await logSecurityEvent(db, {
      userId: created.id,
      email: created.email,
      eventType: 'account_registered_pending_verification',
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      details: 'Compte créé, en attente de validation de l’adresse e-mail. Consentement webcam enregistré.',
      requestId: ctx.requestId,
    });

    const otp = await issueOtp(db, toOtpUser(created), 'register', { isDemo, appUrl: config.APP_URL });
    if (!otp.ok) throw tooManyRequests('Limite de demandes atteinte. Réessayez plus tard.', otp.retryAfterSeconds);
    demoCode = otp.demoCode;
  }

  res.status(201).json({
    requiresVerification: true,
    email: input.email,
    purpose: 'register',
    deliveryMode: emailDeliveryMode(),
    ...(demoCode ? { demoOtpCode: demoCode } : {}),
    message: GENERIC_REGISTERED,
  });
};

const login: Handler = async (req, res) => {
  const db = getDb(req);
  const input = validated<z.infer<typeof LoginSchema>>(req, 'body');
  const ctx = requestContext(req, res);

  const account = await findAccount(db, input.email);
  if (!account || !account.is_active || account.anonymized_at) {
    // Coût de calcul identique à un vrai compte : le temps de réponse ne révèle rien.
    await dummyVerify(input.password);
    await logSecurityEvent(db, {
      email: input.email,
      eventType: 'login_failed',
      severity: 'warning',
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      details: 'Échec de connexion.',
      requestId: ctx.requestId,
    });
    res.status(401).json({ error: { message: 'Identifiants incorrects.', code: 'UNAUTHORIZED' } });
    return;
  }

  if (isAccountLocked(account.locked_until)) {
    const minutes = remainingLockMinutes(account.locked_until as Date);
    await logSecurityEvent(db, {
      userId: account.id,
      email: account.email,
      eventType: 'login_refused_account_locked',
      severity: 'warning',
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      details: `Connexion refusée : compte verrouillé encore ${minutes} minute(s).`,
      requestId: ctx.requestId,
    });
    res.status(423).json({
      error: {
        message: `Compte temporairement verrouillé après plusieurs échecs. Réessayez dans ${minutes} minute(s).`,
        code: 'LOCKED',
      },
    });
    return;
  }

  const accountLimit = await consumeRateLimit(db, `login:${account.id}`, 20, 15 * 60_000);
  if (!accountLimit.allowed) {
    throw tooManyRequests('Trop de tentatives sur ce compte. Réessayez plus tard.', accountLimit.retryAfterSeconds);
  }

  const { valid, needsRehash } = await verifyPassword(input.password, account.password_hash);
  if (!valid) {
    const state = await registerFailure(db, account.id);
    if (state.lockoutJustTriggered) await invalidateActiveOtp(db, account.id);
    await logSecurityEvent(db, {
      userId: account.id,
      email: account.email,
      eventType: state.lockoutJustTriggered ? 'brute_force_lockout_triggered' : 'login_failed_bad_password',
      severity: state.lockoutJustTriggered ? 'critical' : 'warning',
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      details: `Mot de passe erroné (${state.failedAttempts} échec(s) consécutif(s)).`,
      requestId: ctx.requestId,
    });
    if (state.lockoutJustTriggered) {
      res.status(423).json({
        error: { message: 'Cinq échecs consécutifs : compte temporairement bloqué par sécurité.', code: 'LOCKED' },
      });
      return;
    }
    res.status(401).json({ error: { message: 'Identifiants incorrects.', code: 'UNAUTHORIZED' } });
    return;
  }

  if (needsRehash) {
    await db.execute('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1', [
      account.id,
      await hashPassword(input.password),
    ]);
  }
  await clearFailures(db, account.id);

  if (refuserSansEmail(res)) return;

  const purpose: OtpPurpose = account.email_verified ? 'login_2fa' : 'register';
  const otp = await issueOtp(db, toOtpUser(account), purpose, { isDemo, appUrl: config.APP_URL });
  if (!otp.ok) {
    throw tooManyRequests('Limite de régénération atteinte (3 demandes par 15 minutes).', otp.retryAfterSeconds);
  }

  await logSecurityEvent(db, {
    userId: account.id,
    email: account.email,
    eventType: '2fa_challenge_sent',
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    details: 'Mot de passe validé ; code de double facteur envoyé par e-mail.',
    requestId: ctx.requestId,
  });

  res.json({
    requires2FA: true,
    email: account.email,
    purpose,
    deliveryMode: emailDeliveryMode(),
    ...(otp.demoCode ? { demoOtpCode: otp.demoCode } : {}),
    message: 'Saisissez le code à 6 chiffres envoyé par e-mail pour ouvrir votre session.',
  });
};

const verifyCode: Handler = async (req, res) => {
  const db = getDb(req);
  const input = validated<z.infer<typeof VerifyOtpSchema>>(req, 'body');
  const meta = sessionMeta(req);
  const ctx = requestContext(req, res);

  const account = await findAccount(db, input.email);
  if (!account || !account.is_active || account.anonymized_at) {
    res.status(401).json({ error: { message: 'Code invalide ou expiré.', code: 'UNAUTHORIZED' } });
    return;
  }

  const result = await verifyOtp(db, { userId: account.id, purpose: input.purpose, code: input.code });
  if (!result.ok) {
    await logSecurityEvent(db, {
      userId: account.id,
      email: account.email,
      eventType: result.eventType,
      severity: result.lockoutTriggered ? 'critical' : 'warning',
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      details: 'Code de vérification rejeté.',
      requestId: ctx.requestId,
    });
    res.status(result.error.status).json({ error: { message: result.error.message, code: result.error.code } });
    return;
  }

  let updated = account;
  if (input.purpose === 'register') {
    const profile = result.pendingProfile;
    await db.tx(async (tx) => {
      if (profile && isPendingProfile(profile)) {
        await tx.execute(
          `UPDATE users SET first_name = $2, last_name = $3, phone = $4, password_hash = $5, role = $6,
             academic_status = $7, updated_at = now() WHERE id = $1`,
          [
            account.id,
            profile.firstName,
            profile.lastName,
            profile.phone,
            profile.passwordHash,
            profile.role,
            profile.role === 'auditor' ? 'auditeur' : 'prospect',
          ],
        );
        await tx.execute(
          `INSERT INTO consents (user_id, consent_key, version, granted, ip_address, user_agent)
           VALUES ($1, 'webcam_attendance', $2, TRUE, $3, $4)`,
          [account.id, CONSENT_VERSION, ctx.ip, ctx.userAgent],
        );
      }
      await tx.execute('UPDATE users SET email_verified = TRUE, updated_at = now() WHERE id = $1', [account.id]);
    });
    const refreshed = await findAccount(db, account.email);
    if (refreshed) updated = refreshed;
    await logSecurityEvent(db, {
      userId: account.id,
      email: account.email,
      eventType: 'account_email_verified',
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      details: 'Adresse e-mail validée : compte activé.',
      requestId: ctx.requestId,
    });
  }

  const session = await createSession(db, account.id, meta, ctx);
  setSessionCookie(res, session.token, session.absoluteExpiresAt);
  await logSecurityEvent(db, {
    userId: account.id,
    email: account.email,
    eventType: 'session_opened_2fa_verified',
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    details: 'Session ouverte après validation du code à usage unique.',
    requestId: ctx.requestId,
  });

  res.json({
    user: toUserDto(updated),
    csrfToken: session.csrfToken,
    permissions: ROLE_PERMISSIONS[updated.role],
  });
};

const resendOtp: Handler = async (req, res) => {
  if (refuserSansEmail(res)) return;
  const db = getDb(req);
  const input = validated<z.infer<typeof ResendOtpSchema>>(req, 'body');
  const ctx = requestContext(req, res);
  const generic = { ok: true, deliveryMode: emailDeliveryMode(), message: GENERIC_OTP_SENT };

  const account = await findAccount(db, input.email);
  if (!account || !account.is_active || account.anonymized_at) {
    res.json(generic);
    return;
  }

  const limit = await consumeRateLimit(db, `otp-request:${account.id}`, 6, 15 * 60_000);
  if (!limit.allowed) {
    throw tooManyRequests('Trop de demandes pour ce compte. Réessayez plus tard.', limit.retryAfterSeconds);
  }

  const purpose: OtpPurpose = !account.email_verified && input.purpose === 'login_2fa' ? 'register' : input.purpose;
  const otp = await issueOtp(db, toOtpUser(account), purpose, { isDemo, appUrl: config.APP_URL });
  if (!otp.ok) {
    throw tooManyRequests('Limite de régénération atteinte (3 demandes par 15 minutes).', otp.retryAfterSeconds);
  }
  await logSecurityEvent(db, {
    userId: account.id,
    email: account.email,
    eventType: 'otp_resent',
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    details: `Nouveau code demandé (${purpose}).`,
    requestId: ctx.requestId,
  });
  res.json({ ...generic, ...(otp.demoCode ? { demoOtpCode: otp.demoCode } : {}) });
};

const forgotPassword: Handler = async (req, res) => {
  if (refuserSansEmail(res)) return;
  const db = getDb(req);
  const input = validated<z.infer<typeof ForgotPasswordSchema>>(req, 'body');
  const ctx = requestContext(req, res);
  const generic = { ok: true, deliveryMode: emailDeliveryMode(), message: GENERIC_OTP_SENT };

  const account = await findAccount(db, input.email);
  if (!account || !account.is_active || account.anonymized_at) {
    res.json(generic);
    return;
  }

  const limit = await consumeRateLimit(db, `otp-request:${account.id}`, 6, 15 * 60_000);
  if (!limit.allowed) {
    throw tooManyRequests('Trop de demandes pour ce compte. Réessayez plus tard.', limit.retryAfterSeconds);
  }

  const otp = await issueOtp(db, toOtpUser(account), 'password_reset', { isDemo, appUrl: config.APP_URL });
  if (!otp.ok) {
    throw tooManyRequests('Limite de régénération atteinte (3 demandes par 15 minutes).', otp.retryAfterSeconds);
  }
  await logSecurityEvent(db, {
    userId: account.id,
    email: account.email,
    eventType: 'password_reset_requested',
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    details: 'Code de récupération demandé.',
    requestId: ctx.requestId,
  });
  res.json({ ...generic, ...(otp.demoCode ? { demoOtpCode: otp.demoCode } : {}) });
};

const resetPassword: Handler = async (req, res) => {
  const db = getDb(req);
  const input = validated<ResetPasswordInput>(req, 'body');
  const ctx = requestContext(req, res);
  const generic = { ok: true, message: GENERIC_RESET };

  const account = await findAccount(db, input.email);
  if (!account || !account.is_active || account.anonymized_at) {
    res.json(generic);
    return;
  }

  const limit = await consumeRateLimit(db, `password-reset:${account.id}`, 10, 15 * 60_000);
  if (!limit.allowed) {
    throw tooManyRequests('Trop de tentatives pour ce compte. Réessayez plus tard.', limit.retryAfterSeconds);
  }

  const result = await verifyOtp(db, { userId: account.id, purpose: 'password_reset', code: input.code });
  if (!result.ok) {
    await logSecurityEvent(db, {
      userId: account.id,
      email: account.email,
      eventType: result.eventType,
      severity: result.lockoutTriggered ? 'critical' : 'warning',
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      details: 'Code de récupération rejeté.',
      requestId: ctx.requestId,
    });
    res.status(result.error.status).json({
      error: { message: 'Code invalide ou expiré.', code: result.error.code },
    });
    return;
  }

  const passwordHash = await hashPassword(input.newPassword);
  await db.tx(async (tx) => {
    // Un code reçu à cette adresse et accepté prouve qu'elle appartient bien à son titulaire :
    // c'est ce qui active un compte ouvert par l'administration sur simple invitation.
    await tx.execute(
      `UPDATE users SET password_hash = $2, email_verified = TRUE, failed_attempts = 0, locked_until = NULL,
         updated_at = now() WHERE id = $1`,
      [account.id, passwordHash],
    );
    // Un mot de passe récupéré ferme toutes les sessions ouvertes, y compris celle de la demande.
    await revokeAllSessions(tx, account.id, 'password_reset');
  });

  const content = renderEmail({
    title: 'Mot de passe modifié',
    greetingName: account.first_name,
    intro: 'Le mot de passe de votre compte vient d’être réinitialisé.',
    paragraphs: [
      'Par sécurité, toutes vos sessions ouvertes ont été fermées. Vous devez vous reconnecter avec votre nouveau mot de passe.',
    ],
    note: 'Si vous n’êtes pas à l’origine de cette modification, contactez immédiatement la scolarité.',
  });
  await enqueueEmail(db, {
    recipientEmail: account.email,
    recipientName: account.first_name,
    templateKey: 'security_alert',
    subject: content.subject,
    htmlBody: content.htmlBody,
    textBody: content.textBody,
  });
  await logSecurityEvent(db, {
    userId: account.id,
    email: account.email,
    eventType: 'password_reset_completed',
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    details: 'Mot de passe réinitialisé ; toutes les sessions précédentes révoquées.',
    requestId: ctx.requestId,
  });
  res.json(generic);
};

const me: Handler = async (req, res) => {
  const user = authUser(req);
  const db = getDb(req);
  const account = await db.one<UserRow>(
    `SELECT id, first_name, last_name, phone, email, role, academic_status, email_verified, is_active, anonymized_at
     FROM users WHERE id = $1`,
    [user.id],
  );
  if (!account) throw unauthorized();
  res.json({ user: toUserDto(account), csrfToken: user.csrfToken, permissions: ROLE_PERMISSIONS[account.role] });
};

const logout: Handler = async (req, res) => {
  const user = authUser(req);
  await revokeSession(getDb(req), user.sessionId, 'logout');
  clearSessionCookie(res);
  res.json({ ok: true });
};

const listSessions: Handler = async (req, res) => {
  const user = authUser(req);
  const rows = await listActiveSessions(getDb(req), user.id);
  res.json({
    sessions: rows.map((row) => ({
      id: row.id,
      deviceLabel: row.device_label,
      ipAddress: row.ip_address,
      lastActiveAt: row.last_active_at.toISOString(),
      expiresAt: row.expires_at.toISOString(),
      createdAt: row.created_at.toISOString(),
      isCurrent: row.id === user.sessionId,
    })),
  });
};

const revokeOwnSession: Handler = async (req, res) => {
  const user = authUser(req);
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw notFound('Session introuvable.');
  const revoked = await revokeSession(getDb(req), id, 'user_revoked', user.id);
  if (!revoked) throw notFound('Session introuvable ou déjà fermée.');
  res.json({ ok: true });
};

const demoInbox: Handler = async (req, res) => {
  if (!isDemo) throw notFound();
  const email = String(req.query.email ?? '')
    .trim()
    .toLowerCase();
  res.json({ messages: email ? await listDemoInbox(getDb(req), email) : [] });
};

export function authRouteSpecs(): RouteSpec[] {
  return [
    {
      method: 'post',
      path: '/api/auth/register',
      summary: 'Créer un compte ; un code d’activation est envoyé par e-mail',
      tags: ['Authentification'],
      auth: 'public',
      body: RegisterSchema,
      handler: register,
    },
    {
      method: 'post',
      path: '/api/auth/login',
      summary: 'Vérifier le mot de passe ; un code de double facteur est envoyé par e-mail',
      tags: ['Authentification'],
      auth: 'public',
      body: LoginSchema,
      handler: login,
    },
    {
      method: 'post',
      path: '/api/auth/verify-otp',
      summary: 'Valider le code et ouvrir la session',
      tags: ['Authentification'],
      auth: 'public',
      body: VerifyOtpSchema,
      handler: verifyCode,
    },
    {
      method: 'post',
      path: '/api/auth/resend-otp',
      summary: 'Demander un nouveau code',
      tags: ['Authentification'],
      auth: 'public',
      body: ResendOtpSchema,
      handler: resendOtp,
    },
    {
      method: 'post',
      path: '/api/auth/forgot-password',
      summary: 'Recevoir un code de récupération du mot de passe',
      tags: ['Authentification'],
      auth: 'public',
      body: ForgotPasswordSchema,
      handler: forgotPassword,
    },
    {
      method: 'post',
      path: '/api/auth/reset-password',
      summary: 'Définir un nouveau mot de passe avec le code de récupération',
      tags: ['Authentification'],
      auth: 'public',
      body: ResetPasswordSchema,
      handler: resetPassword,
    },
    {
      method: 'get',
      path: '/api/auth/me',
      summary: 'Profil courant, jeton CSRF et droits',
      tags: ['Authentification'],
      auth: 'session',
      handler: me,
    },
    {
      method: 'post',
      path: '/api/auth/logout',
      summary: 'Fermer la session en cours',
      tags: ['Authentification'],
      auth: 'session',
      handler: logout,
    },
    {
      method: 'get',
      path: '/api/auth/sessions',
      summary: 'Sessions actives du compte',
      tags: ['Authentification'],
      auth: 'session',
      handler: listSessions,
    },
    {
      method: 'delete',
      path: '/api/auth/sessions/:id',
      summary: 'Fermer une autre session de son compte',
      tags: ['Authentification'],
      auth: 'session',
      params: z.object({ id: z.coerce.number().int().positive() }),
      handler: revokeOwnSession,
    },
    {
      method: 'get',
      path: '/api/auth/demo-inbox',
      summary: 'Boîte d’essai des e-mails (mode démonstration uniquement)',
      tags: ['Authentification'],
      auth: 'public',
      query: z.object({ email: z.string().max(254).optional() }),
      handler: demoInbox,
    },
  ];
}

export function mountAuthRoutes(router: Router, records: RouteRecord[]): void {
  registerRoutes(router, authRouteSpecs(), records);
}

import type { Express, NextFunction, Request, Response } from 'express';
import crypto from 'node:crypto';
import { getDb } from './db.ts';
import {
  generateSessionToken,
  generateSixDigitOtp,
  hashOtpCode,
  hashPassword,
  hashSessionToken,
  signCertificatePayload,
  signStreamToken,
  verifyOtpCode,
  verifyPassword,
  verifyStreamToken,
} from './crypto.ts';
import { buildOtpEmailContent, sendTransactionalEmail } from './resend.ts';
import {
  calculateLockoutDurationMs,
  canRequestOtp,
  computeAuditStatus,
  computeInstallmentAccessBlocked,
  evaluateAcademicCompletion,
  formatCurrencyXof,
  formatPaymentMethodLabel,
  isOtpExpired,
  normalizePhone,
  validateInternationalPhone,
  validatePasswordPolicy,
  type PaymentMethod,
} from '../src/lib/academicRules.ts';

interface AuthUser {
  id: number;
  first_name: string;
  last_name: string;
  phone: string;
  email: string;
  role: string;
  academic_status: string;
  email_verified: number;
  consent_webcam_rgpd: number;
}

interface AuthedRequest extends Request {
  authUser?: AuthUser;
  authSessionId?: number;
}

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) return fwd.split(',')[0].trim();
  return req.ip || '127.0.0.1';
}

function logSecurityEvent(params: {
  userId?: number | null;
  email?: string | null;
  eventType: string;
  severity?: 'info' | 'warning' | 'critical';
  req: Request;
  details: string;
}): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO security_logs (user_id, email, event_type, severity, ip_address, device_info, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.userId ?? null,
    params.email ?? null,
    params.eventType,
    params.severity ?? 'info',
    getClientIp(params.req),
    String(params.req.headers['user-agent'] || 'Navigateur inconnu').slice(0, 120),
    params.details,
    new Date().toISOString()
  );
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentification requise.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    res.status(401).json({ error: 'Jeton de session manquant.' });
    return;
  }
  const db = getDb();
  const tokenHash = hashSessionToken(token);
  const session = db
    .prepare(
      `SELECT s.id as session_id, s.expires_at, s.revoked_at,
              u.id, u.first_name, u.last_name, u.phone, u.email, u.role, u.academic_status, u.email_verified, u.consent_webcam_rgpd
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as (AuthUser & { session_id: number; expires_at: string; revoked_at: string | null }) | undefined;

  if (!session || session.revoked_at) {
    res.status(401).json({ error: 'Session expirée ou révoquée.' });
    return;
  }
  if (Date.now() > Date.parse(session.expires_at)) {
    db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?').run(new Date().toISOString(), session.session_id);
    res.status(401).json({ error: 'Session expirée suite à une inactivité prolongée.' });
    return;
  }

  db.prepare('UPDATE sessions SET last_active_at = ? WHERE id = ?').run(new Date().toISOString(), session.session_id);
  req.authUser = {
    id: session.id,
    first_name: session.first_name,
    last_name: session.last_name,
    phone: session.phone,
    email: session.email,
    role: session.role,
    academic_status: session.academic_status,
    email_verified: session.email_verified,
    consent_webcam_rgpd: session.consent_webcam_rgpd,
  };
  req.authSessionId = session.session_id;
  next();
}

function requireRole(allowedRoles: string[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentification requise.' });
      return;
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      res.status(403).json({ error: 'Accès refusé : privilèges insuffisants pour cette ressource.' });
      return;
    }
    next();
  };
}

function formatProgramRow(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    code: String(row.code),
    slug: String(row.slug),
    title: String(row.title),
    type: String(row.type),
    domain: String(row.domain),
    level: String(row.level),
    formatLabel: String(row.format_label),
    durationLabel: String(row.duration_label),
    totalHours: Number(row.total_hours),
    priceXof: Number(row.price_xof),
    applicationFeeXof: Number(row.application_fee_xof),
    registrationFeeXof: Number(row.registration_fee_xof),
    auditEligible: Boolean(row.audit_eligible),
    auditDays: Number(row.audit_days),
    isPublished: Boolean(row.is_published),
    imageUrl: row.image_url ? String(row.image_url) : null,
    summary: String(row.summary),
    objectives: JSON.parse(String(row.objectives_json || '[]')),
    semesters: JSON.parse(String(row.semesters_json || '[]')),
    internships: JSON.parse(String(row.internships_json || '[]')),
    practicals: JSON.parse(String(row.practicals_json || '[]')),
    prerequisites: String(row.prerequisites),
    scheduleLabel: String(row.schedule_label),
    teacherId: row.teacher_id ? Number(row.teacher_id) : null,
    teacherName: row.teacher_name ? String(row.teacher_name) : 'Corps professoral Valmont',
    minAttendancePercent: Number(row.min_attendance_percent),
  };
}

export function registerApiRoutes(app: Express): void {
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  // ---------------------------------------------------------------------------
  // PUBLIC CATALOG & VERIFICATION
  // ---------------------------------------------------------------------------
  app.get('/api/programs', (req, res) => {
    const db = getDb();
    const includeUnpublished = req.query.all === '1';
    const whereClause = includeUnpublished ? '' : 'WHERE p.is_published = 1';
    const rows = db
      .prepare(
        `SELECT p.*, (u.first_name || ' ' || u.last_name) as teacher_name
         FROM programs p
         LEFT JOIN users u ON u.id = p.teacher_id
         ${whereClause}
         ORDER BY p.type ASC, p.id ASC`
      )
      .all() as Record<string, unknown>[];
    res.json({ programs: rows.map(formatProgramRow) });
  });

  app.get('/api/programs/:slug', (req, res) => {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT p.*, (u.first_name || ' ' || u.last_name) as teacher_name
         FROM programs p
         LEFT JOIN users u ON u.id = p.teacher_id
         WHERE p.slug = ? OR p.id = ?`
      )
      .get(req.params.slug, Number(req.params.slug) || -1) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Formation introuvable.' });
      return;
    }
    const modules = db
      .prepare('SELECT id, order_index, title, description, sequential_unlock, scorm_manifest_ref FROM modules WHERE program_id = ? ORDER BY order_index ASC')
      .all(Number(row.id)) as Array<Record<string, unknown>>;
    const lessons = db
      .prepare(
        `SELECT l.id, l.module_id, l.order_index, l.title, l.kind, l.duration_minutes, l.audit_accessible, l.webinar_date
         FROM lessons l
         JOIN modules m ON m.id = l.module_id
         WHERE m.program_id = ?
         ORDER BY l.order_index ASC`
      )
      .all(Number(row.id)) as Array<Record<string, unknown>>;

    res.json({
      program: formatProgramRow(row),
      modules: modules.map((m) => ({
        id: Number(m.id),
        orderIndex: Number(m.order_index),
        title: String(m.title),
        description: String(m.description),
        sequentialUnlock: Boolean(m.sequential_unlock),
        scormManifestRef: m.scorm_manifest_ref ? String(m.scorm_manifest_ref) : null,
        lessons: lessons
          .filter((l) => Number(l.module_id) === Number(m.id))
          .map((l) => ({
            id: Number(l.id),
            title: String(l.title),
            kind: String(l.kind),
            durationMinutes: Number(l.duration_minutes),
            auditAccessible: Boolean(l.audit_accessible),
            webinarDate: l.webinar_date ? String(l.webinar_date) : null,
          })),
      })),
    });
  });

  app.get('/api/verify/:certificateNumber', (req, res) => {
    const db = getDb();
    const certNum = String(req.params.certificateNumber || '').trim().toUpperCase();
    if (!certNum) {
      res.status(400).json({ error: 'Numéro de certificat requis.' });
      return;
    }
    const cert = db
      .prepare(
        `SELECT c.*, u.first_name, u.last_name, u.email, p.title as program_title, p.code as program_code, p.level as program_level
         FROM certificates c
         JOIN users u ON u.id = c.user_id
         JOIN programs p ON p.id = c.program_id
         WHERE UPPER(c.certificate_number) = ?`
      )
      .get(certNum) as Record<string, unknown> | undefined;

    if (!cert) {
      res.status(404).json({ valid: false, error: 'Aucun certificat ou diplôme ne correspond à ce numéro.' });
      return;
    }

    res.json({
      valid: cert.status === 'valid',
      certificate: {
        certificateNumber: String(cert.certificate_number),
        holderName: `${cert.first_name} ${cert.last_name}`,
        programTitle: String(cert.program_title),
        programCode: String(cert.program_code),
        programLevel: String(cert.program_level),
        docType: String(cert.doc_type),
        issuedAt: String(cert.issued_at),
        mention: cert.mention ? String(cert.mention) : null,
        finalScore: cert.final_score !== null ? Number(cert.final_score) : null,
        totalHours: Number(cert.total_hours),
        attendanceRate: Number(cert.attendance_rate),
        signatureHmac: String(cert.signature_hmac),
        status: String(cert.status),
      },
    });
  });

  // ---------------------------------------------------------------------------
  // AUTHENTICATION (Email + Password + Mandatory 6-digit Email 2FA via Resend)
  // ---------------------------------------------------------------------------
  async function issueOtpForUser(params: {
    userId: number;
    email: string;
    fullName: string;
    purpose: 'register' | 'login_2fa' | 'password_reset';
  }) {
    const db = getDb();
    const nowMs = Date.now();
    const windowCutoff = new Date(nowMs - 15 * 60 * 1000).toISOString();
    const recentRows = db
      .prepare('SELECT created_at FROM otp_codes WHERE email = ? AND purpose = ? AND created_at >= ?')
      .all(params.email, params.purpose, windowCutoff) as Array<{ created_at: string }>;

    const rateCheck = canRequestOtp(
      recentRows.map((r) => Date.parse(r.created_at)),
      nowMs,
      3,
      15 * 60 * 1000
    );
    if (!rateCheck.allowed) {
      return { error: `Limite de régénération atteinte (3 demandes / 15 min). Réessayez dans ${rateCheck.retryAfterSeconds}s.` };
    }

    // Invalidate previous unused codes for the same purpose
    db.prepare('UPDATE otp_codes SET used_at = ? WHERE user_id = ? AND purpose = ? AND used_at IS NULL').run(
      new Date(nowMs).toISOString(),
      params.userId,
      params.purpose
    );

    const code = generateSixDigitOtp();
    const salt = crypto.randomBytes(8).toString('hex');
    const codeHash = hashOtpCode(code, salt);
    const expiresAt = new Date(nowMs + 10 * 60 * 1000).toISOString();

    db.prepare(
      `INSERT INTO otp_codes (user_id, email, purpose, code_hash, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(params.userId, params.email, params.purpose, codeHash, expiresAt, new Date(nowMs).toISOString());

    const emailContent = buildOtpEmailContent({
      recipientName: params.fullName,
      code,
      purpose: params.purpose,
    });
    const sendResult = await sendTransactionalEmail(db, {
      recipientEmail: params.email,
      recipientName: params.fullName,
      templateKey: params.purpose === 'register' ? 'verify_registration' : params.purpose,
      subject: emailContent.subject,
      htmlBody: emailContent.htmlBody,
      textBody: emailContent.textBody,
      previewCode: code,
    });

    return {
      ok: true,
      expiresAt,
      deliveryMode: sendResult.deliveryMode,
      sandboxCodePreview: sendResult.deliveryMode === 'sandbox' ? code : undefined,
    };
  }

  app.post('/api/auth/register', async (req, res) => {
    const db = getDb();
    const { firstName, lastName, phone, email, password, accountIntent, consentWebcamRgpd } = req.body || {};

    if (!firstName || !lastName || !email || !password || !phone) {
      res.status(400).json({ error: 'Tous les champs obligatoires doivent être renseignés.' });
      return;
    }
    const cleanEmail = String(email).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Adresse e-mail invalide.' });
      return;
    }
    if (!validateInternationalPhone(String(phone))) {
      res.status(400).json({ error: 'Numéro de téléphone invalide. Format international requis (ex: +224 622 45 18 90).' });
      return;
    }
    const pwdCheck = validatePasswordPolicy(String(password));
    if (!pwdCheck.valid) {
      res.status(400).json({ error: pwdCheck.errors.join(' ') });
      return;
    }
    if (!consentWebcamRgpd) {
      res.status(400).json({ error: 'Le consentement RGPD pour la vérification d’assiduité par webcam est obligatoire.' });
      return;
    }

    const existing = db.prepare('SELECT id, email_verified FROM users WHERE email = ?').get(cleanEmail) as
      | { id: number; email_verified: number }
      | undefined;
    if (existing && existing.email_verified === 1) {
      res.status(409).json({ error: 'Un compte vérifié existe déjà avec cette adresse e-mail.' });
      return;
    }

    const pwdHash = hashPassword(String(password));
    const nowIso = new Date().toISOString();
    const role = accountIntent === 'auditor' ? 'auditor' : 'student';
    const academicStatus = accountIntent === 'auditor' ? 'auditeur' : 'prospect';

    let userId: number;
    if (existing) {
      db.prepare(
        `UPDATE users SET first_name = ?, last_name = ?, phone = ?, password_hash = ?, role = ?, academic_status = ?, consent_webcam_rgpd = 1
         WHERE id = ?`
      ).run(String(firstName).trim(), String(lastName).trim(), normalizePhone(String(phone)), pwdHash, role, academicStatus, existing.id);
      userId = existing.id;
    } else {
      const info = db
        .prepare(
          `INSERT INTO users (first_name, last_name, phone, email, password_hash, role, academic_status, email_verified, consent_webcam_rgpd, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, ?)`
        )
        .run(String(firstName).trim(), String(lastName).trim(), normalizePhone(String(phone)), cleanEmail, pwdHash, role, academicStatus, nowIso);
      userId = Number(info.lastInsertRowid);
    }

    logSecurityEvent({
      userId,
      email: cleanEmail,
      eventType: 'account_registered_pending_verification',
      req,
      details: 'Création de compte enregistrée, code de vérification envoyé par e-mail.',
    });

    const otpResult = await issueOtpForUser({
      userId,
      email: cleanEmail,
      fullName: `${String(firstName).trim()} ${String(lastName).trim()}`,
      purpose: 'register',
    });

    if ('error' in otpResult) {
      res.status(429).json({ error: otpResult.error });
      return;
    }

    res.status(201).json({
      requiresVerification: true,
      email: cleanEmail,
      purpose: 'register',
      deliveryMode: otpResult.deliveryMode,
      sandboxCodePreview: otpResult.sandboxCodePreview,
      message: 'Un code de vérification à 6 chiffres vient d’être envoyé à votre adresse e-mail.',
    });
  });

  app.post('/api/auth/login', async (req, res) => {
    const db = getDb();
    const { email, password } = req.body || {};
    if (!email || !password) {
      res.status(400).json({ error: 'Adresse e-mail et mot de passe requis.' });
      return;
    }
    const cleanEmail = String(email).trim().toLowerCase();
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail) as Record<string, unknown> | undefined;

    if (!user) {
      logSecurityEvent({
        email: cleanEmail,
        eventType: 'login_failed_unknown_email',
        severity: 'warning',
        req,
        details: 'Tentative de connexion sur un compte inexistant.',
      });
      res.status(401).json({ error: 'Identifiants incorrects.' });
      return;
    }

    if (user.locked_until && Date.now() < Date.parse(String(user.locked_until))) {
      const waitMinutes = Math.ceil((Date.parse(String(user.locked_until)) - Date.now()) / 60000);
      res.status(423).json({
        error: `Compte temporairement verrouillé suite à plusieurs échecs. Réessayez dans ${waitMinutes} minute(s).`,
      });
      return;
    }

    const passwordValid = verifyPassword(String(password), String(user.password_hash));
    if (!passwordValid) {
      const nextFailures = Number(user.failed_attempts || 0) + 1;
      const lockMs = calculateLockoutDurationMs(nextFailures);
      const lockedUntil = lockMs > 0 ? new Date(Date.now() + lockMs).toISOString() : null;
      db.prepare('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?').run(
        nextFailures,
        lockedUntil,
        Number(user.id)
      );
      logSecurityEvent({
        userId: Number(user.id),
        email: cleanEmail,
        eventType: lockMs > 0 ? 'brute_force_lockout_triggered' : 'login_failed_bad_password',
        severity: lockMs > 0 ? 'critical' : 'warning',
        req,
        details: `Échec mot de passe (${nextFailures} tentative(s) consécutive(s)).`,
      });
      if (lockMs > 0) {
        // Invalidate active OTPs on security alert
        db.prepare('UPDATE otp_codes SET used_at = ? WHERE user_id = ? AND used_at IS NULL').run(
          new Date().toISOString(),
          Number(user.id)
        );
      }
      res.status(401).json({
        error:
          lockMs > 0
            ? 'Cinq échecs consécutifs détectés : compte temporairement bloqué par sécurité.'
            : 'Identifiants incorrects.',
      });
      return;
    }

    // Reset failure counter on valid password
    db.prepare('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?').run(Number(user.id));

    const purpose = Number(user.email_verified) === 1 ? 'login_2fa' : 'register';
    const otpResult = await issueOtpForUser({
      userId: Number(user.id),
      email: cleanEmail,
      fullName: `${user.first_name} ${user.last_name}`,
      purpose,
    });

    if ('error' in otpResult) {
      res.status(429).json({ error: otpResult.error });
      return;
    }

    logSecurityEvent({
      userId: Number(user.id),
      email: cleanEmail,
      eventType: '2fa_challenge_sent',
      req,
      details: 'Mot de passe validé ; code 2FA obligatoire à 6 chiffres envoyé via Resend.',
    });

    res.json({
      requires2FA: true,
      email: cleanEmail,
      purpose,
      deliveryMode: otpResult.deliveryMode,
      sandboxCodePreview: otpResult.sandboxCodePreview,
      message: 'Saisissez le code à 6 chiffres envoyé par e-mail pour ouvrir votre session.',
    });
  });

  app.post('/api/auth/verify-otp', async (req, res) => {
    const db = getDb();
    const { email, code, purpose } = req.body || {};
    if (!email || !code || !purpose) {
      res.status(400).json({ error: 'E-mail, code à 6 chiffres et motif requis.' });
      return;
    }
    const cleanEmail = String(email).trim().toLowerCase();
    const cleanCode = String(code).trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      res.status(400).json({ error: 'Le code doit comporter exactement 6 chiffres.' });
      return;
    }

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail) as Record<string, unknown> | undefined;
    if (!user) {
      res.status(401).json({ error: 'Compte introuvable.' });
      return;
    }

    if (user.locked_until && Date.now() < Date.parse(String(user.locked_until))) {
      res.status(423).json({ error: 'Compte temporairement verrouillé pour raisons de sécurité.' });
      return;
    }

    const otpRow = db
      .prepare(
        `SELECT * FROM otp_codes
         WHERE user_id = ? AND purpose = ? AND used_at IS NULL
         ORDER BY id DESC LIMIT 1`
      )
      .get(Number(user.id), String(purpose)) as Record<string, unknown> | undefined;

    if (!otpRow) {
      logSecurityEvent({
        userId: Number(user.id),
        email: cleanEmail,
        eventType: 'otp_rejected_missing_or_reused',
        severity: 'warning',
        req,
        details: 'Tentative de validation sans code actif (code inexistant ou déjà utilisé).',
      });
      res.status(401).json({ error: 'Aucun code valide en cours. Demandez un nouveau code.' });
      return;
    }

    if (isOtpExpired(String(otpRow.expires_at), Date.now())) {
      db.prepare('UPDATE otp_codes SET used_at = ? WHERE id = ?').run(new Date().toISOString(), Number(otpRow.id));
      logSecurityEvent({
        userId: Number(user.id),
        email: cleanEmail,
        eventType: 'otp_rejected_expired',
        severity: 'warning',
        req,
        details: 'Code à usage unique expiré (> 10 minutes).',
      });
      res.status(401).json({ error: 'Code expiré (validité 10 minutes). Veuillez en demander un nouveau.' });
      return;
    }

    const validCode = verifyOtpCode(cleanCode, String(otpRow.code_hash));
    if (!validCode) {
      const nextOtpAttempts = Number(otpRow.attempts || 0) + 1;
      const nextUserFailures = Number(user.failed_attempts || 0) + 1;
      const lockMs = calculateLockoutDurationMs(nextUserFailures);
      const lockedUntil = lockMs > 0 ? new Date(Date.now() + lockMs).toISOString() : null;
      db.prepare('UPDATE otp_codes SET attempts = ? WHERE id = ?').run(nextOtpAttempts, Number(otpRow.id));
      db.prepare('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?').run(
        nextUserFailures,
        lockedUntil,
        Number(user.id)
      );
      if (lockMs > 0) {
        db.prepare('UPDATE otp_codes SET used_at = ? WHERE user_id = ? AND used_at IS NULL').run(
          new Date().toISOString(),
          Number(user.id)
        );
      }
      logSecurityEvent({
        userId: Number(user.id),
        email: cleanEmail,
        eventType: lockMs > 0 ? 'otp_brute_force_lockout' : 'otp_rejected_wrong_code',
        severity: lockMs > 0 ? 'critical' : 'warning',
        req,
        details: `Code 2FA erroné (tentative ${nextUserFailures}).`,
      });
      res.status(401).json({
        error:
          lockMs > 0
            ? 'Cinq échecs consécutifs : compte temporairement bloqué et codes invalidés.'
            : 'Code incorrect. Vérifiez votre boîte e-mail.',
      });
      return;
    }

    const nowIso = new Date().toISOString();
    db.prepare('UPDATE otp_codes SET used_at = ? WHERE id = ?').run(nowIso, Number(otpRow.id));
    db.prepare('UPDATE users SET email_verified = 1, failed_attempts = 0, locked_until = NULL WHERE id = ?').run(
      Number(user.id)
    );

    const token = generateSessionToken();
    const tokenHash = hashSessionToken(token);
    const expiresAt = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString(); // 8h inactivity/session window
    const ua = String(req.headers['user-agent'] || 'Navigateur Web').slice(0, 100);
    const deviceLabel = ua.includes('Mobile') ? 'Mobile Web' : 'Poste de travail Web';

    db.prepare(
      `INSERT INTO sessions (user_id, token_hash, device_label, ip_address, user_agent, last_active_at, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(Number(user.id), tokenHash, deviceLabel, getClientIp(req), ua, nowIso, expiresAt, nowIso);

    logSecurityEvent({
      userId: Number(user.id),
      email: cleanEmail,
      eventType: 'session_opened_2fa_verified',
      req,
      details: 'Session ouverte après validation du code à usage unique.',
    });

    res.json({
      token,
      user: {
        id: Number(user.id),
        firstName: String(user.first_name),
        lastName: String(user.last_name),
        phone: String(user.phone),
        email: String(user.email),
        role: String(user.role),
        academicStatus: String(user.academic_status),
        emailVerified: true,
        consentWebcamRgpd: Boolean(user.consent_webcam_rgpd),
      },
    });
  });

  app.post('/api/auth/resend-otp', async (req, res) => {
    const db = getDb();
    const { email, purpose } = req.body || {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail) as Record<string, unknown> | undefined;
    if (!user) {
      res.status(404).json({ error: 'Compte introuvable.' });
      return;
    }
    const validPurpose = purpose === 'register' || purpose === 'password_reset' ? purpose : 'login_2fa';
    const result = await issueOtpForUser({
      userId: Number(user.id),
      email: cleanEmail,
      fullName: `${user.first_name} ${user.last_name}`,
      purpose: validPurpose,
    });
    if ('error' in result) {
      res.status(429).json({ error: result.error });
      return;
    }
    res.json({
      ok: true,
      deliveryMode: result.deliveryMode,
      sandboxCodePreview: result.sandboxCodePreview,
      message: 'Nouveau code envoyé par e-mail.',
    });
  });

  app.post('/api/auth/forgot-password', async (req, res) => {
    const db = getDb();
    const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail) as Record<string, unknown> | undefined;
    if (!user) {
      res.json({ ok: true, message: 'Si ce compte existe, un code de récupération a été envoyé.' });
      return;
    }
    const result = await issueOtpForUser({
      userId: Number(user.id),
      email: cleanEmail,
      fullName: `${user.first_name} ${user.last_name}`,
      purpose: 'password_reset',
    });
    if ('error' in result) {
      res.status(429).json({ error: result.error });
      return;
    }
    res.json({
      ok: true,
      deliveryMode: result.deliveryMode,
      sandboxCodePreview: result.sandboxCodePreview,
      message: 'Code de récupération envoyé par e-mail.',
    });
  });

  app.post('/api/auth/reset-password', async (req, res) => {
    const db = getDb();
    const { email, code, newPassword } = req.body || {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const pwdCheck = validatePasswordPolicy(String(newPassword || ''));
    if (!pwdCheck.valid) {
      res.status(400).json({ error: pwdCheck.errors.join(' ') });
      return;
    }
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail) as Record<string, unknown> | undefined;
    if (!user) {
      res.status(404).json({ error: 'Compte introuvable.' });
      return;
    }
    const otpRow = db
      .prepare('SELECT * FROM otp_codes WHERE user_id = ? AND purpose = ? AND used_at IS NULL ORDER BY id DESC LIMIT 1')
      .get(Number(user.id), 'password_reset') as Record<string, unknown> | undefined;
    if (!otpRow || isOtpExpired(String(otpRow.expires_at), Date.now()) || !verifyOtpCode(String(code || ''), String(otpRow.code_hash))) {
      res.status(401).json({ error: 'Code de récupération invalide ou expiré.' });
      return;
    }

    const nowIso = new Date().toISOString();
    db.prepare('UPDATE otp_codes SET used_at = ? WHERE id = ?').run(nowIso, Number(otpRow.id));
    db.prepare('UPDATE users SET password_hash = ?, failed_attempts = 0, locked_until = NULL WHERE id = ?').run(
      hashPassword(String(newPassword)),
      Number(user.id)
    );
    // Revoke all previous sessions on password reset
    db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(nowIso, Number(user.id));

    await sendTransactionalEmail(db, {
      recipientEmail: cleanEmail,
      recipientName: `${user.first_name} ${user.last_name}`,
      templateKey: 'security_alert',
      subject: 'Notification de sécurité — Mot de passe modifié',
      htmlBody: `<p>Bonjour ${user.first_name}, votre mot de passe Université Valmont vient d’être modifié et toutes vos sessions actives ont été révoquées par sécurité.</p>`,
      textBody: `Bonjour ${user.first_name}, votre mot de passe Université Valmont vient d'être modifié.`,
    });

    logSecurityEvent({
      userId: Number(user.id),
      email: cleanEmail,
      eventType: 'password_reset_completed',
      req,
      details: 'Mot de passe réinitialisé par OTP et sessions précédentes révoquées.',
    });

    res.json({ ok: true, message: 'Mot de passe mis à jour. Vous pouvez désormais vous connecter.' });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    if (req.authSessionId) {
      db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?').run(new Date().toISOString(), req.authSessionId);
    }
    res.json({ ok: true });
  });

  app.get('/api/auth/sessions', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT id, device_label, ip_address, last_active_at, expires_at, created_at
         FROM sessions WHERE user_id = ? AND revoked_at IS NULL ORDER BY last_active_at DESC`
      )
      .all(req.authUser!.id) as Array<Record<string, unknown>>;
    res.json({
      sessions: rows.map((r) => ({
        id: Number(r.id),
        deviceLabel: String(r.device_label),
        ipAddress: String(r.ip_address),
        lastActiveAt: String(r.last_active_at),
        expiresAt: String(r.expires_at),
        createdAt: String(r.created_at),
        isCurrent: Number(r.id) === req.authSessionId,
      })),
    });
  });

  app.delete('/api/auth/sessions/:id', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    const targetId = Number(req.params.id);
    db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ?').run(
      new Date().toISOString(),
      targetId,
      req.authUser!.id
    );
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------------------
  // PERSONAL SPACE (Student / Auditor Dashboard, Admissions, Audit, Payments)
  // ---------------------------------------------------------------------------
  app.get('/api/me/overview', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    const userId = req.authUser!.id;

    const admissions = db
      .prepare(
        `SELECT a.*, p.title as program_title, p.code as program_code, p.slug as program_slug, p.price_xof, p.application_fee_xof, p.registration_fee_xof
         FROM admissions a
         JOIN programs p ON p.id = a.program_id
         WHERE a.user_id = ? ORDER BY a.created_at DESC`
      )
      .all(userId) as Array<Record<string, unknown>>;

    const enrollments = db
      .prepare(
        `SELECT e.*, p.title as program_title, p.code as program_code, p.slug as program_slug, p.type as program_type,
                p.price_xof, p.total_hours, p.audit_days, p.min_attendance_percent
         FROM enrollments e
         JOIN programs p ON p.id = e.program_id
         WHERE e.user_id = ? ORDER BY e.created_at DESC`
      )
      .all(userId) as Array<Record<string, unknown>>;

    const installments = db
      .prepare('SELECT * FROM installments WHERE user_id = ? ORDER BY installment_index ASC')
      .all(userId) as Array<Record<string, unknown>>;

    const payments = db
      .prepare(
        `SELECT pay.*, p.title as program_title
         FROM payments pay
         JOIN programs p ON p.id = pay.program_id
         WHERE pay.user_id = ? ORDER BY pay.created_at DESC`
      )
      .all(userId) as Array<Record<string, unknown>>;

    const examRegistrations = db
      .prepare(
        `SELECT er.*, es.title as exam_title, es.session_date, es.location_campus, es.room_number, es.supervisor_name, p.title as program_title
         FROM exam_registrations er
         JOIN exam_sessions es ON es.id = er.exam_session_id
         JOIN programs p ON p.id = er.program_id
         WHERE er.user_id = ? ORDER BY es.session_date ASC`
      )
      .all(userId) as Array<Record<string, unknown>>;

    const certificates = db
      .prepare(
        `SELECT c.*, p.title as program_title, p.code as program_code
         FROM certificates c
         JOIN programs p ON p.id = c.program_id
         WHERE c.user_id = ? ORDER BY c.issued_at DESC`
      )
      .all(userId) as Array<Record<string, unknown>>;

    const mappedEnrollments = enrollments.map((e) => {
      const enrInstallments = installments
        .filter((i) => Number(i.enrollment_id) === Number(e.id))
        .map((i) => ({
          id: Number(i.id),
          index: Number(i.installment_index),
          label: String(i.label),
          amountXof: Number(i.amount_xof),
          dueDate: String(i.due_date),
          status: String(i.status),
          paidAt: i.paid_at ? String(i.paid_at) : null,
        }));

      const auditInfo =
        e.track === 'audit' && e.audit_started_at
          ? computeAuditStatus(String(e.audit_started_at), Number(e.audit_days || 14))
          : null;

      const blockCheck = computeInstallmentAccessBlocked(
        enrInstallments.map((i) => ({ status: i.status, dueDateIso: i.dueDate }))
      );

      return {
        id: Number(e.id),
        programId: Number(e.program_id),
        programTitle: String(e.program_title),
        programCode: String(e.program_code),
        programSlug: String(e.program_slug),
        programType: String(e.program_type),
        priceXof: Number(e.price_xof),
        totalHours: Number(e.total_hours),
        minAttendancePercent: Number(e.min_attendance_percent),
        track: String(e.track),
        status: auditInfo?.isExpired ? 'expired' : blockCheck.blocked ? 'blocked_payment' : String(e.status),
        auditInfo,
        paymentPlan: String(e.payment_plan),
        progressPercent: Number(e.progress_percent),
        webcamAttendancePercent: Number(e.webcam_attendance_percent),
        completedLessonIds: JSON.parse(String(e.completed_lesson_ids_json || '[]')),
        installments: enrInstallments,
      };
    });

    res.json({
      user: {
        id: req.authUser!.id,
        firstName: req.authUser!.first_name,
        lastName: req.authUser!.last_name,
        phone: req.authUser!.phone,
        email: req.authUser!.email,
        role: req.authUser!.role,
        academicStatus: req.authUser!.academic_status,
      },
      admissions: admissions.map((a) => ({
        id: Number(a.id),
        programId: Number(a.program_id),
        programTitle: String(a.program_title),
        programCode: String(a.program_code),
        programSlug: String(a.program_slug),
        status: String(a.status),
        documents: JSON.parse(String(a.documents_json || '[]')),
        applicationFeePaid: Boolean(a.application_fee_paid),
        registrationFeePaid: Boolean(a.registration_fee_paid),
        priceXof: Number(a.price_xof),
        applicationFeeXof: Number(a.application_fee_xof),
        registrationFeeXof: Number(a.registration_fee_xof),
        motivationNote: String(a.motivation_note),
        reviewerComment: a.reviewer_comment ? String(a.reviewer_comment) : null,
        createdAt: String(a.created_at),
      })),
      enrollments: mappedEnrollments,
      payments: payments.map((p) => ({
        id: Number(p.id),
        receiptNumber: String(p.receipt_number),
        programTitle: String(p.program_title),
        purpose: String(p.purpose),
        method: String(p.method),
        amountXof: Number(p.amount_xof),
        status: String(p.status),
        referenceCode: String(p.reference_code),
        payerAccount: String(p.payer_account),
        createdAt: String(p.created_at),
      })),
      examRegistrations: examRegistrations.map((er) => ({
        id: Number(er.id),
        examTitle: String(er.exam_title),
        programTitle: String(er.program_title),
        sessionDate: String(er.session_date),
        locationCampus: String(er.location_campus),
        roomNumber: String(er.room_number),
        supervisorName: String(er.supervisor_name),
        attendanceSigned: Boolean(er.attendance_signed),
        scoreOutOf20: er.score_out_of_20 !== null ? Number(er.score_out_of_20) : null,
        teacherComment: er.teacher_comment ? String(er.teacher_comment) : null,
        validatedByAdmin: Boolean(er.validated_by_admin),
      })),
      certificates: certificates.map((c) => ({
        id: Number(c.id),
        certificateNumber: String(c.certificate_number),
        programTitle: String(c.program_title),
        programCode: String(c.program_code),
        docType: String(c.doc_type),
        issuedAt: String(c.issued_at),
        mention: c.mention ? String(c.mention) : null,
        finalScore: c.final_score !== null ? Number(c.final_score) : null,
        totalHours: Number(c.total_hours),
        attendanceRate: Number(c.attendance_rate),
        signatureHmac: String(c.signature_hmac),
        status: String(c.status),
      })),
    });
  });

  // Start free 14-day audit track
  app.post('/api/enrollments/audit', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const programId = Number(req.body?.programId);
    const program = db.prepare('SELECT * FROM programs WHERE id = ? AND is_published = 1').get(programId) as
      | Record<string, unknown>
      | undefined;
    if (!program) {
      res.status(404).json({ error: 'Formation introuvable.' });
      return;
    }
    if (!program.audit_eligible) {
      res.status(400).json({ error: 'Cette formation n’ouvre pas la voie d’audit gratuite.' });
      return;
    }

    const existing = db
      .prepare('SELECT id FROM enrollments WHERE user_id = ? AND program_id = ?')
      .get(req.authUser!.id, programId);
    if (existing) {
      res.status(409).json({ error: 'Vous êtes déjà inscrit ou en voie d’audit sur ce programme.' });
      return;
    }

    const now = new Date();
    const auditDays = Number(program.audit_days || 14);
    const expires = new Date(now.getTime() + auditDays * 24 * 60 * 60 * 1000);
    const info = db
      .prepare(
        `INSERT INTO enrollments (user_id, program_id, track, status, audit_started_at, audit_expires_at, payment_plan, progress_percent, webcam_attendance_percent, completed_lesson_ids_json, created_at)
         VALUES (?, ?, 'audit', 'active', ?, ?, 'full', 0, 100, '[]', ?)`
      )
      .run(req.authUser!.id, programId, now.toISOString(), expires.toISOString(), now.toISOString());

    res.status(201).json({
      enrollmentId: Number(info.lastInsertRowid),
      auditExpiresAt: expires.toISOString(),
      message: `Voie d’audit gratuite activée pour ${auditDays} jours.`,
    });
  });

  // Submit admission application dossier (for cursus diplômant)
  app.post('/api/admissions', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const { programId, motivationNote, documents, paymentMethod, payerAccount } = req.body || {};
    const progId = Number(programId);
    const program = db.prepare('SELECT * FROM programs WHERE id = ?').get(progId) as Record<string, unknown> | undefined;
    if (!program || program.type !== 'cursus') {
      res.status(400).json({ error: 'Dossier d’admission réservé aux cursus diplômants.' });
      return;
    }
    if (!motivationNote || !Array.isArray(documents) || documents.length < 3) {
      res.status(400).json({ error: 'Veuillez joindre les 3 pièces justificatives (diplôme, relevés, identité) et une note de motivation.' });
      return;
    }

    const existingAdm = db
      .prepare('SELECT id FROM admissions WHERE user_id = ? AND program_id = ? AND status != ?')
      .get(req.authUser!.id, progId, 'rejected');
    if (existingAdm) {
      res.status(409).json({ error: 'Un dossier d’admission est déjà en cours ou validé pour ce cursus.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const admInfo = db
      .prepare(
        `INSERT INTO admissions (user_id, program_id, status, documents_json, application_fee_paid, registration_fee_paid, motivation_note, created_at)
         VALUES (?, ?, 'pending', ?, 1, 0, ?, ?)`
      )
      .run(req.authUser!.id, progId, JSON.stringify(documents), String(motivationNote).trim(), nowIso);

    const receiptNumber = `REC-2026-${String(Math.floor(10000 + Math.random() * 89999))}`;
    const fee = Number(program.application_fee_xof || 250000);
    const method: PaymentMethod = paymentMethod || 'orange_money';
    const refCode = `${method.slice(0, 3).toUpperCase()}-${Date.now().toString().slice(-6)}`;

    db.prepare(
      `INSERT INTO payments (user_id, program_id, enrollment_id, receipt_number, purpose, method, amount_xof, status, reference_code, payer_account, created_at)
       VALUES (?, ?, NULL, ?, 'application_fee', ?, ?, 'completed', ?, ?, ?)`
    ).run(req.authUser!.id, progId, receiptNumber, method, fee, refCode, String(payerAccount || req.authUser!.phone), nowIso);

    db.prepare('UPDATE users SET academic_status = ? WHERE id = ? AND academic_status = ?').run(
      'candidat',
      req.authUser!.id,
      'prospect'
    );

    await sendTransactionalEmail(db, {
      recipientEmail: req.authUser!.email,
      recipientName: `${req.authUser!.first_name} ${req.authUser!.last_name}`,
      templateKey: 'payment_receipt',
      subject: `Reçu ${receiptNumber} — Dépôt de dossier d’admission (${program.code})`,
      htmlBody: `<p>Bonjour ${req.authUser!.first_name}, votre dossier pour <strong>${program.title}</strong> et votre paiement de ${formatCurrencyXof(fee)} (${formatPaymentMethodLabel(method)}) ont été enregistrés.</p>`,
      textBody: `Reçu ${receiptNumber} : frais de dossier ${formatCurrencyXof(fee)} réglés par ${formatPaymentMethodLabel(method)}.`,
    });

    res.status(201).json({
      admissionId: Number(admInfo.lastInsertRowid),
      receiptNumber,
      message: 'Dossier d’admission transmis et frais de dossier acquittés.',
    });
  });

  // Checkout payment (ponctuelle direct purchase, registration fee, tuition full/installments, or installment payment)
  app.post('/api/payments/checkout', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const { programId, purpose, method, payerAccount, paymentPlan, installmentId } = req.body || {};
    const progId = Number(programId);
    const program = db.prepare('SELECT * FROM programs WHERE id = ?').get(progId) as Record<string, unknown> | undefined;
    if (!program) {
      res.status(404).json({ error: 'Formation introuvable.' });
      return;
    }

    const payMethod: PaymentMethod = method || 'orange_money';
    const accountLabel = String(payerAccount || req.authUser!.phone).trim();
    if (!accountLabel) {
      res.status(400).json({ error: 'Numéro de compte ou référence de paiement requise.' });
      return;
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const receiptNumber = `REC-2026-${String(Math.floor(10000 + Math.random() * 89999))}`;
    const refCode = `${payMethod.slice(0, 3).toUpperCase()}-${Date.now().toString().slice(-6)}`;

    let amountXof = 0;
    let enrollmentId: number | null = null;
    let finalPurpose = String(purpose || 'ponctuelle');

    if (finalPurpose === 'registration_fee') {
      const adm = db
        .prepare('SELECT * FROM admissions WHERE user_id = ? AND program_id = ? AND status = ?')
        .get(req.authUser!.id, progId, 'validated') as Record<string, unknown> | undefined;
      if (!adm) {
        res.status(400).json({ error: 'Votre admission doit être validée avant de régler les frais d’inscription.' });
        return;
      }
      amountXof = Number(program.registration_fee_xof || 600000);
      db.prepare('UPDATE admissions SET registration_fee_paid = 1 WHERE id = ?').run(Number(adm.id));
    } else if (finalPurpose === 'installment_pay' && installmentId) {
      const inst = db
        .prepare('SELECT * FROM installments WHERE id = ? AND user_id = ?')
        .get(Number(installmentId), req.authUser!.id) as Record<string, unknown> | undefined;
      if (!inst || inst.status === 'paid') {
        res.status(400).json({ error: 'Échéance introuvable ou déjà réglée.' });
        return;
      }
      amountXof = Number(inst.amount_xof);
      enrollmentId = Number(inst.enrollment_id);
      finalPurpose = `installment_${inst.installment_index}`;
      db.prepare('UPDATE installments SET status = ?, paid_at = ? WHERE id = ?').run('paid', nowIso, Number(inst.id));
      db.prepare('UPDATE enrollments SET status = ? WHERE id = ? AND status = ?').run(
        'active',
        enrollmentId,
        'blocked_payment'
      );
    } else {
      // Direct purchase (ponctuelle) OR cursus tuition (full or 3 installments) OR audit conversion
      if (program.type === 'cursus') {
        const adm = db
          .prepare('SELECT * FROM admissions WHERE user_id = ? AND program_id = ? AND status = ?')
          .get(req.authUser!.id, progId, 'validated') as Record<string, unknown> | undefined;
        if (!adm) {
          res.status(400).json({ error: 'Une admission validée est requise pour s’inscrire à un cursus diplômant.' });
          return;
        }
        if (!Number(adm.registration_fee_paid)) {
          res.status(400).json({
            error: 'Veuillez d’abord régler les frais d’inscription annuels avant de régler les frais de cursus.',
          });
          return;
        }
      }

      const plan = paymentPlan === 'installments' && program.type === 'cursus' ? 'installments' : 'full';
      const totalPrice = Number(program.price_xof);
      const firstCharge = plan === 'installments' ? Math.round(totalPrice / 3) : totalPrice;
      amountXof = firstCharge;
      finalPurpose = plan === 'installments' ? 'installment_1' : program.type === 'ponctuelle' ? 'ponctuelle' : 'tuition_full';

      const existingEnroll = db
        .prepare('SELECT * FROM enrollments WHERE user_id = ? AND program_id = ?')
        .get(req.authUser!.id, progId) as Record<string, unknown> | undefined;

      if (existingEnroll) {
        // Convert audit -> certified while preserving progress_percent & completed_lesson_ids_json!
        enrollmentId = Number(existingEnroll.id);
        db.prepare(
          `UPDATE enrollments SET track = 'certified', status = 'active', payment_plan = ? WHERE id = ?`
        ).run(plan, enrollmentId);
      } else {
        const info = db
          .prepare(
            `INSERT INTO enrollments (user_id, program_id, track, status, payment_plan, progress_percent, webcam_attendance_percent, completed_lesson_ids_json, created_at)
             VALUES (?, ?, 'certified', 'active', ?, 0, 100, '[]', ?)`
          )
          .run(req.authUser!.id, progId, plan, nowIso);
        enrollmentId = Number(info.lastInsertRowid);
      }

      if (plan === 'installments' && enrollmentId) {
        const tranche = Math.round(totalPrice / 3);
        const remainder = totalPrice - tranche * 2;
        const t2Due = new Date(now.getTime() + 45 * 24 * 60 * 60 * 1000).toISOString();
        const t3Due = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000).toISOString();
        const insStmt = db.prepare(
          `INSERT INTO installments (enrollment_id, user_id, program_id, installment_index, label, amount_xof, due_date, status, paid_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        insStmt.run(enrollmentId, req.authUser!.id, progId, 1, 'Échéance 1 / 3 — Scolarité annuelle', tranche, nowIso, 'paid', nowIso);
        insStmt.run(enrollmentId, req.authUser!.id, progId, 2, 'Échéance 2 / 3 — Scolarité annuelle', tranche, t2Due, 'pending', null);
        insStmt.run(enrollmentId, req.authUser!.id, progId, 3, 'Échéance 3 / 3 — Scolarité annuelle', remainder, t3Due, 'pending', null);
      }

      if (program.type === 'cursus') {
        db.prepare('UPDATE users SET academic_status = ? WHERE id = ?').run('etudiant_admis', req.authUser!.id);
      }
    }

    db.prepare(
      `INSERT INTO payments (user_id, program_id, enrollment_id, receipt_number, purpose, method, amount_xof, status, reference_code, payer_account, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?)`
    ).run(req.authUser!.id, progId, enrollmentId, receiptNumber, finalPurpose, payMethod, amountXof, refCode, accountLabel, nowIso);

    await sendTransactionalEmail(db, {
      recipientEmail: req.authUser!.email,
      recipientName: `${req.authUser!.first_name} ${req.authUser!.last_name}`,
      templateKey: 'payment_receipt',
      subject: `Reçu officiel ${receiptNumber} — ${program.title}`,
      htmlBody: `<p>Bonjour ${req.authUser!.first_name}, votre règlement de <strong>${formatCurrencyXof(amountXof)}</strong> par ${formatPaymentMethodLabel(payMethod)} (réf. ${refCode}) est confirmé.</p>`,
      textBody: `Reçu ${receiptNumber} : ${formatCurrencyXof(amountXof)} réglés via ${formatPaymentMethodLabel(payMethod)}.`,
    });

    res.status(201).json({
      ok: true,
      receiptNumber,
      referenceCode: refCode,
      amountXof,
      enrollmentId,
      message: `Paiement de ${formatCurrencyXof(amountXof)} validé. Reçu ${receiptNumber} disponible.`,
    });
  });

  // ---------------------------------------------------------------------------
  // LMS COURSE ROOM, SIGNED STREAM, WEBCAM ATTENDANCE, QUIZZES & FORUM
  // ---------------------------------------------------------------------------
  app.get('/api/lms/program/:programId', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    const programId = Number(req.params.programId);
    const program = db
      .prepare(
        `SELECT p.*, (u.first_name || ' ' || u.last_name) as teacher_name
         FROM programs p LEFT JOIN users u ON u.id = p.teacher_id WHERE p.id = ?`
      )
      .get(programId) as Record<string, unknown> | undefined;
    if (!program) {
      res.status(404).json({ error: 'Formation introuvable.' });
      return;
    }

    const isStaff = ['admin', 'pedagogical_lead', 'teacher'].includes(req.authUser!.role);
    const enrollment = db
      .prepare('SELECT * FROM enrollments WHERE user_id = ? AND program_id = ?')
      .get(req.authUser!.id, programId) as Record<string, unknown> | undefined;

    if (!enrollment && !isStaff) {
      res.status(403).json({ error: 'Vous devez être inscrit ou en voie d’audit pour accéder à la salle de cours.' });
      return;
    }

    let auditInfo = null;
    if (enrollment && enrollment.track === 'audit' && enrollment.audit_started_at) {
      auditInfo = computeAuditStatus(String(enrollment.audit_started_at), Number(program.audit_days || 14));
      if (auditInfo.isExpired && !isStaff) {
        res.status(403).json({
          error: 'Votre voie d’audit gratuite de 14 jours a expiré. Passez en voie certifiante pour conserver votre progression.',
          auditExpired: true,
        });
        return;
      }
    }

    if (enrollment && enrollment.status === 'blocked_payment' && !isStaff) {
      res.status(403).json({
        error: 'Accès temporairement suspendu suite à un retard d’échéancier. Régularisez votre solde depuis votre espace.',
      });
      return;
    }

    const modules = db
      .prepare('SELECT * FROM modules WHERE program_id = ? ORDER BY order_index ASC')
      .all(programId) as Array<Record<string, unknown>>;
    const lessons = db
      .prepare(
        `SELECT l.* FROM lessons l
         JOIN modules m ON m.id = l.module_id
         WHERE m.program_id = ? ORDER BY m.order_index ASC, l.order_index ASC`
      )
      .all(programId) as Array<Record<string, unknown>>;

    const completedIds: number[] = enrollment
      ? JSON.parse(String(enrollment.completed_lesson_ids_json || '[]'))
      : [];

    const forumRows = db
      .prepare(
        `SELECT f.*, (u.first_name || ' ' || u.last_name) as author_name, u.role as author_role
         FROM forum_posts f JOIN users u ON u.id = f.user_id
         WHERE f.program_id = ? ORDER BY f.is_pinned DESC, f.created_at DESC`
      )
      .all(programId) as Array<Record<string, unknown>>;

    const isAuditTrack = enrollment?.track === 'audit';

    res.json({
      program: formatProgramRow(program),
      enrollment: enrollment
        ? {
            id: Number(enrollment.id),
            track: String(enrollment.track),
            status: String(enrollment.status),
            progressPercent: Number(enrollment.progress_percent),
            webcamAttendancePercent: Number(enrollment.webcam_attendance_percent),
            completedLessonIds: completedIds,
            auditInfo,
          }
        : null,
      modules: modules.map((m) => ({
        id: Number(m.id),
        orderIndex: Number(m.order_index),
        title: String(m.title),
        description: String(m.description),
        sequentialUnlock: Boolean(m.sequential_unlock),
        scormManifestRef: m.scorm_manifest_ref ? String(m.scorm_manifest_ref) : null,
        lessons: lessons
          .filter((l) => Number(l.module_id) === Number(m.id))
          .map((l) => {
            const auditLocked = isAuditTrack && !l.audit_accessible;
            const quizLocked = isAuditTrack && l.kind === 'quiz';
            return {
              id: Number(l.id),
              moduleId: Number(l.module_id),
              orderIndex: Number(l.order_index),
              title: String(l.title),
              kind: String(l.kind),
              durationMinutes: Number(l.duration_minutes),
              auditAccessible: Boolean(l.audit_accessible),
              lockedReason: quizLocked
                ? 'Quiz non inclus en voie d’audit gratuite'
                : auditLocked
                ? 'Contenu réservé à la voie certifiante'
                : null,
              contentBody: auditLocked ? '' : String(l.content_body),
              documentTitle: l.document_title ? String(l.document_title) : null,
              webinarDate: l.webinar_date ? String(l.webinar_date) : null,
              quiz: !auditLocked && l.quiz_json ? JSON.parse(String(l.quiz_json)) : null,
            };
          }),
      })),
      forumPosts: forumRows.map((f) => ({
        id: Number(f.id),
        parentId: f.parent_id ? Number(f.parent_id) : null,
        authorName: String(f.author_name),
        authorRole: String(f.author_role),
        title: String(f.title),
        body: String(f.body),
        isPinned: Boolean(f.is_pinned),
        createdAt: String(f.created_at),
      })),
    });
  });

  // Short-lived signed stream URL (Anti-piracy DRM token)
  app.post('/api/lms/signed-stream/:lessonId', requireAuth, (req: AuthedRequest, res) => {
    const lessonId = Number(req.params.lessonId);
    const quality = ['480p', '720p', '1080p'].includes(String(req.body?.quality)) ? String(req.body.quality) : '720p';
    const exp = Date.now() + 10 * 60 * 1000; // 10 min TTL
    const token = signStreamToken({ userId: req.authUser!.id, lessonId, exp });
    res.json({
      signedUrl: `/api/lms/stream-verify?token=${encodeURIComponent(token)}&quality=${quality}`,
      expiresAt: new Date(exp).toISOString(),
      quality,
      watermarkIdentity: `${req.authUser!.first_name} ${req.authUser!.last_name} · ${req.authUser!.email}`,
      drmProtocol: 'Widevine / FairPlay Adaptive HLS (Téléchargement bloqué)',
    });
  });

  app.get('/api/lms/stream-verify', (req, res) => {
    const token = String(req.query.token || '');
    const decoded = verifyStreamToken(token);
    if (!decoded) {
      res.status(403).json({ valid: false, error: 'URL signée expirée ou invalide.' });
      return;
    }
    res.json({ valid: true, lessonId: decoded.lessonId, expiresAt: new Date(decoded.exp).toISOString() });
  });

  // Webcam attendance logging & security event logging
  app.post('/api/lms/attendance', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    const { programId, lessonId, durationSeconds, verifiedChecks, totalChecks, tabSwitches, inactivityEvents, webcamMode } =
      req.body || {};
    const progId = Number(programId);
    const lId = Number(lessonId);

    const status = Number(tabSwitches || 0) >= 3 || Number(inactivityEvents || 0) >= 2 ? 'flagged' : 'valid';
    db.prepare(
      `INSERT INTO attendance_sessions (user_id, program_id, lesson_id, started_at, duration_seconds, verified_checks, total_checks, tab_switches, inactivity_events, webcam_mode, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      req.authUser!.id,
      progId,
      lId,
      new Date().toISOString(),
      Number(durationSeconds || 30),
      Number(verifiedChecks || 1),
      Math.max(1, Number(totalChecks || 1)),
      Number(tabSwitches || 0),
      Number(inactivityEvents || 0),
      webcamMode === 'verification_stream' ? 'verification_stream' : 'camera',
      status
    );

    // Recompute consolidated webcam attendance rate for the enrollment
    const agg = db
      .prepare(
        `SELECT SUM(verified_checks) as v_sum, SUM(total_checks) as t_sum
         FROM attendance_sessions WHERE user_id = ? AND program_id = ?`
      )
      .get(req.authUser!.id, progId) as { v_sum: number | null; t_sum: number | null };

    const rate = agg && agg.t_sum ? Math.min(100, Math.round(((agg.v_sum || 0) / agg.t_sum) * 100)) : 100;
    db.prepare('UPDATE enrollments SET webcam_attendance_percent = ? WHERE user_id = ? AND program_id = ?').run(
      rate,
      req.authUser!.id,
      progId
    );

    res.json({ ok: true, webcamAttendancePercent: rate });
  });

  app.post('/api/lms/security-alert', requireAuth, (req: AuthedRequest, res) => {
    const { eventType, details } = req.body || {};
    logSecurityEvent({
      userId: req.authUser!.id,
      email: req.authUser!.email,
      eventType: String(eventType || 'piracy_attempt_blocked'),
      severity: 'warning',
      req,
      details: String(details || 'Tentative de capture ou extraction bloquée côté lecteur.'),
    });
    res.json({ logged: true });
  });

  app.post('/api/lms/complete-lesson', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    const { programId, lessonId } = req.body || {};
    const progId = Number(programId);
    const lId = Number(lessonId);

    const enrollment = db
      .prepare('SELECT * FROM enrollments WHERE user_id = ? AND program_id = ?')
      .get(req.authUser!.id, progId) as Record<string, unknown> | undefined;
    if (!enrollment) {
      res.status(404).json({ error: 'Inscription introuvable.' });
      return;
    }

    const completed: number[] = JSON.parse(String(enrollment.completed_lesson_ids_json || '[]'));
    if (!completed.includes(lId)) {
      completed.push(lId);
    }

    const totalRow = db
      .prepare(
        `SELECT COUNT(*) as cnt FROM lessons l
         JOIN modules m ON m.id = l.module_id
         WHERE m.program_id = ?`
      )
      .get(progId) as { cnt: number };

    const progress = totalRow.cnt > 0 ? Math.min(100, Math.round((completed.length / totalRow.cnt) * 100)) : 0;
    db.prepare('UPDATE enrollments SET completed_lesson_ids_json = ?, progress_percent = ? WHERE id = ?').run(
      JSON.stringify(completed),
      progress,
      Number(enrollment.id)
    );

    res.json({ ok: true, progressPercent: progress, completedLessonIds: completed });
  });

  app.post('/api/lms/quiz-attempt', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    const { programId, lessonId, answers } = req.body || {};
    const lesson = db.prepare('SELECT * FROM lessons WHERE id = ?').get(Number(lessonId)) as
      | Record<string, unknown>
      | undefined;
    if (!lesson || !lesson.quiz_json) {
      res.status(404).json({ error: 'Quiz introuvable.' });
      return;
    }
    const questions = JSON.parse(String(lesson.quiz_json)) as Array<{
      id: string;
      correctIndex: number;
      explanation: string;
    }>;
    let correctCount = 0;
    const feedback = questions.map((q) => {
      const selected = typeof answers?.[q.id] === 'number' ? answers[q.id] : -1;
      const isCorrect = selected === q.correctIndex;
      if (isCorrect) correctCount += 1;
      return {
        id: q.id,
        selected,
        correctIndex: q.correctIndex,
        isCorrect,
        explanation: q.explanation,
      };
    });
    const scorePercent = questions.length > 0 ? Math.round((correctCount / questions.length) * 100) : 0;

    db.prepare(
      `INSERT INTO quiz_attempts (user_id, lesson_id, program_id, score_percent, answers_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(req.authUser!.id, Number(lessonId), Number(programId), scorePercent, JSON.stringify(answers || {}), new Date().toISOString());

    res.json({
      scorePercent,
      correctCount,
      totalQuestions: questions.length,
      feedback,
      academicValidationConferred: false,
      notice: 'Auto-évaluation formative uniquement : aucune validation académique ni crédit ECTS conféré.',
    });
  });

  app.post('/api/lms/forum', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    const { programId, title, body, parentId } = req.body || {};
    if (!title || !body) {
      res.status(400).json({ error: 'Titre et message requis.' });
      return;
    }
    const info = db
      .prepare(
        `INSERT INTO forum_posts (program_id, user_id, parent_id, title, body, is_pinned, created_at)
         VALUES (?, ?, ?, ?, ?, 0, ?)`
      )
      .run(Number(programId), req.authUser!.id, parentId ? Number(parentId) : null, String(title).trim(), String(body).trim(), new Date().toISOString());

    res.status(201).json({ id: Number(info.lastInsertRowid) });
  });

  // Issue Attendance Attestation for ponctuelle auditors
  app.post('/api/certificates/issue-attendance', requireAuth, (req: AuthedRequest, res) => {
    const db = getDb();
    const programId = Number(req.body?.programId);
    const enrollment = db
      .prepare(
        `SELECT e.*, p.type, p.code, p.total_hours, p.min_attendance_percent
         FROM enrollments e JOIN programs p ON p.id = e.program_id
         WHERE e.user_id = ? AND e.program_id = ?`
      )
      .get(req.authUser!.id, programId) as Record<string, unknown> | undefined;
    if (!enrollment) {
      res.status(404).json({ error: 'Inscription introuvable.' });
      return;
    }
    if (enrollment.type !== 'ponctuelle') {
      res.status(400).json({ error: 'L’attestation d’assiduité concerne uniquement les formations ponctuelles.' });
      return;
    }
    if (Number(enrollment.webcam_attendance_percent) < Number(enrollment.min_attendance_percent)) {
      res.status(400).json({ error: 'Taux d’assiduité webcam insuffisant pour générer l’attestation.' });
      return;
    }

    const existing = db
      .prepare('SELECT certificate_number FROM certificates WHERE user_id = ? AND program_id = ? AND doc_type = ?')
      .get(req.authUser!.id, programId, 'attestation_assiduite') as { certificate_number: string } | undefined;
    if (existing) {
      res.json({ certificateNumber: existing.certificate_number });
      return;
    }

    const issuedAt = new Date().toISOString();
    const certNumber = `ATT-2026-${String(enrollment.code).split('-')[0]}-${String(Math.floor(10000 + Math.random() * 89999))}`;
    const sig = signCertificatePayload({
      certificateNumber: certNumber,
      userId: req.authUser!.id,
      programId,
      issuedAt,
    });
    const completedHours = Math.round((Number(enrollment.total_hours) * Math.max(10, Number(enrollment.progress_percent))) / 100);

    db.prepare(
      `INSERT INTO certificates (certificate_number, user_id, program_id, doc_type, issued_at, mention, final_score, total_hours, attendance_rate, signature_hmac, status)
       VALUES (?, ?, ?, 'attestation_assiduite', ?, 'Assiduité Vérifiée', NULL, ?, ?, ?, 'valid')`
    ).run(certNumber, req.authUser!.id, programId, issuedAt, completedHours, Number(enrollment.webcam_attendance_percent), sig);

    res.status(201).json({ certificateNumber: certNumber });
  });

  // ---------------------------------------------------------------------------
  // TEACHER PORTAL
  // ---------------------------------------------------------------------------
  app.get(
    '/api/teacher/dashboard',
    requireAuth,
    requireRole(['teacher', 'pedagogical_lead', 'admin']),
    (req: AuthedRequest, res) => {
      const db = getDb();
      const programs = db
        .prepare(
          req.authUser!.role === 'teacher'
            ? 'SELECT * FROM programs WHERE teacher_id = ? ORDER BY id ASC'
            : 'SELECT * FROM programs ORDER BY id ASC'
        )
        .all(...(req.authUser!.role === 'teacher' ? [req.authUser!.id] : [])) as Array<Record<string, unknown>>;

      const progIds = programs.map((p) => Number(p.id));
      const modules = db.prepare('SELECT * FROM modules ORDER BY order_index ASC').all() as Array<Record<string, unknown>>;
      const lessons = db.prepare('SELECT * FROM lessons ORDER BY order_index ASC').all() as Array<Record<string, unknown>>;

      const studentProgress = db
        .prepare(
          `SELECT e.*, u.first_name, u.last_name, u.email, p.title as program_title, p.code as program_code
           FROM enrollments e
           JOIN users u ON u.id = e.user_id
           JOIN programs p ON p.id = e.program_id
           ORDER BY e.created_at DESC`
        )
        .all() as Array<Record<string, unknown>>;

      const examRegistrations = db
        .prepare(
          `SELECT er.*, u.first_name, u.last_name, u.email, es.title as exam_title, es.session_date, p.title as program_title
           FROM exam_registrations er
           JOIN users u ON u.id = er.user_id
           JOIN exam_sessions es ON es.id = er.exam_session_id
           JOIN programs p ON p.id = er.program_id
           ORDER BY es.session_date DESC`
        )
        .all() as Array<Record<string, unknown>>;

      res.json({
        programs: programs.map((p) => ({
          ...formatProgramRow(p),
          modules: modules
            .filter((m) => Number(m.program_id) === Number(p.id))
            .map((m) => ({
              id: Number(m.id),
              orderIndex: Number(m.order_index),
              title: String(m.title),
              description: String(m.description),
              sequentialUnlock: Boolean(m.sequential_unlock),
              scormManifestRef: m.scorm_manifest_ref ? String(m.scorm_manifest_ref) : null,
              lessons: lessons
                .filter((l) => Number(l.module_id) === Number(m.id))
                .map((l) => ({
                  id: Number(l.id),
                  title: String(l.title),
                  kind: String(l.kind),
                  durationMinutes: Number(l.duration_minutes),
                  auditAccessible: Boolean(l.audit_accessible),
                })),
            })),
        })),
        studentFollowUp: studentProgress
          .filter((s) => req.authUser!.role !== 'teacher' || progIds.includes(Number(s.program_id)))
          .map((s) => ({
            enrollmentId: Number(s.id),
            userId: Number(s.user_id),
            studentName: `${s.first_name} ${s.last_name}`,
            email: String(s.email),
            programId: Number(s.program_id),
            programTitle: String(s.program_title),
            programCode: String(s.program_code),
            track: String(s.track),
            progressPercent: Number(s.progress_percent),
            webcamAttendancePercent: Number(s.webcam_attendance_percent),
          })),
        examRegistrations: examRegistrations.map((er) => ({
          id: Number(er.id),
          studentName: `${er.first_name} ${er.last_name}`,
          email: String(er.email),
          examTitle: String(er.exam_title),
          programTitle: String(er.program_title),
          sessionDate: String(er.session_date),
          attendanceSigned: Boolean(er.attendance_signed),
          scoreOutOf20: er.score_out_of_20 !== null ? Number(er.score_out_of_20) : null,
          teacherComment: er.teacher_comment ? String(er.teacher_comment) : '',
          validatedByAdmin: Boolean(er.validated_by_admin),
        })),
      });
    }
  );

  app.post(
    '/api/teacher/modules',
    requireAuth,
    requireRole(['teacher', 'pedagogical_lead', 'admin']),
    (req, res) => {
      const db = getDb();
      const { programId, title, description, sequentialUnlock, scormManifestRef } = req.body || {};
      if (!programId || !title) {
        res.status(400).json({ error: 'Formation et titre du module requis.' });
        return;
      }
      const maxRow = db
        .prepare('SELECT COALESCE(MAX(order_index), 0) as max_idx FROM modules WHERE program_id = ?')
        .get(Number(programId)) as { max_idx: number };
      const info = db
        .prepare(
          `INSERT INTO modules (program_id, order_index, title, description, sequential_unlock, scorm_manifest_ref)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          Number(programId),
          maxRow.max_idx + 1,
          String(title).trim(),
          String(description || '').trim(),
          sequentialUnlock ? 1 : 0,
          scormManifestRef ? String(scormManifestRef).trim() : null
        );
      res.status(201).json({ id: Number(info.lastInsertRowid) });
    }
  );

  app.post(
    '/api/teacher/lessons',
    requireAuth,
    requireRole(['teacher', 'pedagogical_lead', 'admin']),
    (req, res) => {
      const db = getDb();
      const { moduleId, title, kind, durationMinutes, auditAccessible, contentBody, documentTitle } = req.body || {};
      if (!moduleId || !title || !kind) {
        res.status(400).json({ error: 'Module, titre et type de ressource requis.' });
        return;
      }
      const maxRow = db
        .prepare('SELECT COALESCE(MAX(order_index), 0) as max_idx FROM lessons WHERE module_id = ?')
        .get(Number(moduleId)) as { max_idx: number };

      const defaultQuiz =
        kind === 'quiz'
          ? JSON.stringify([
              {
                id: `q_${Date.now()}`,
                question: 'Question d’auto-évaluation formative sur ce chapitre ?',
                options: ['Option A (exacte)', 'Option B (distracteur)'],
                correctIndex: 0,
                explanation: 'Correction immédiate à visée pédagogique uniquement.',
              },
            ])
          : null;

      const info = db
        .prepare(
          `INSERT INTO lessons (module_id, order_index, title, kind, duration_minutes, audit_accessible, content_body, document_title, quiz_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          Number(moduleId),
          maxRow.max_idx + 1,
          String(title).trim(),
          String(kind),
          Math.max(5, Number(durationMinutes || 30)),
          auditAccessible ? 1 : 0,
          String(contentBody || 'Contenu pédagogique structuré.').trim(),
          documentTitle ? String(documentTitle).trim() : null,
          defaultQuiz
        );
      res.status(201).json({ id: Number(info.lastInsertRowid) });
    }
  );

  app.post(
    '/api/teacher/grades',
    requireAuth,
    requireRole(['teacher', 'pedagogical_lead', 'admin']),
    (req, res) => {
      const db = getDb();
      const { registrationId, attendanceSigned, scoreOutOf20, teacherComment } = req.body || {};
      const score = Number(scoreOutOf20);
      if (Number.isNaN(score) || score < 0 || score > 20) {
        res.status(400).json({ error: 'La note doit être comprise entre 0 et 20.' });
        return;
      }
      db.prepare(
        `UPDATE exam_registrations SET attendance_signed = ?, score_out_of_20 = ?, teacher_comment = ? WHERE id = ?`
      ).run(attendanceSigned ? 1 : 0, score, String(teacherComment || '').trim(), Number(registrationId));
      res.json({ ok: true });
    }
  );

  // ---------------------------------------------------------------------------
  // BACK-OFFICE ADMINISTRATIF (Admissions, Finances, Exams, Certificats, Resend)
  // ---------------------------------------------------------------------------
  app.get(
    '/api/admin/dashboard',
    requireAuth,
    requireRole(['admin', 'pedagogical_lead', 'finance']),
    (_req, res) => {
      const db = getDb();
      const revenueRow = db.prepare("SELECT COALESCE(SUM(amount_xof), 0) as total FROM payments WHERE status = 'completed'").get() as {
        total: number;
      };
      const revenueByMethod = db
        .prepare("SELECT method, SUM(amount_xof) as total, COUNT(*) as count FROM payments WHERE status = 'completed' GROUP BY method")
        .all() as Array<{ method: string; total: number; count: number }>;

      const enrollStats = db
        .prepare(
          `SELECT COUNT(*) as total,
                  COALESCE(AVG(progress_percent), 0) as avg_progress,
                  COALESCE(AVG(webcam_attendance_percent), 0) as avg_attendance
           FROM enrollments`
        )
        .get() as { total: number; avg_progress: number; avg_attendance: number };

      const programBreakdown = db
        .prepare(
          `SELECT p.id, p.code, p.title, p.type, p.is_published, p.audit_eligible, p.price_xof,
                  COUNT(e.id) as enrolled_count,
                  COALESCE(AVG(e.progress_percent), 0) as avg_progress,
                  COALESCE(AVG(e.webcam_attendance_percent), 0) as avg_attendance
           FROM programs p
           LEFT JOIN enrollments e ON e.program_id = p.id
           GROUP BY p.id ORDER BY p.id ASC`
        )
        .all() as Array<Record<string, unknown>>;

      const admissions = db
        .prepare(
          `SELECT a.*, u.first_name, u.last_name, u.email, u.phone, p.title as program_title, p.code as program_code
           FROM admissions a
           JOIN users u ON u.id = a.user_id
           JOIN programs p ON p.id = a.program_id
           ORDER BY CASE WHEN a.status = 'pending' THEN 0 ELSE 1 END, a.created_at DESC`
        )
        .all() as Array<Record<string, unknown>>;

      const users = db
        .prepare('SELECT id, first_name, last_name, email, phone, role, academic_status, email_verified, created_at FROM users ORDER BY id ASC')
        .all() as Array<Record<string, unknown>>;

      const installments = db
        .prepare(
          `SELECT i.*, u.first_name, u.last_name, u.email, p.title as program_title, e.status as enrollment_status
           FROM installments i
           JOIN users u ON u.id = i.user_id
           JOIN programs p ON p.id = i.program_id
           JOIN enrollments e ON e.id = i.enrollment_id
           ORDER BY i.due_date ASC`
        )
        .all() as Array<Record<string, unknown>>;

      const payments = db
        .prepare(
          `SELECT pay.*, u.first_name, u.last_name, u.email, p.title as program_title
           FROM payments pay
           JOIN users u ON u.id = pay.user_id
           JOIN programs p ON p.id = pay.program_id
           ORDER BY pay.created_at DESC LIMIT 40`
        )
        .all() as Array<Record<string, unknown>>;

      const examRegistrations = db
        .prepare(
          `SELECT er.*, u.first_name, u.last_name, u.email, es.title as exam_title, es.session_date, p.title as program_title,
                  e.progress_percent, e.webcam_attendance_percent, p.min_attendance_percent
           FROM exam_registrations er
           JOIN users u ON u.id = er.user_id
           JOIN exam_sessions es ON es.id = er.exam_session_id
           JOIN programs p ON p.id = er.program_id
           LEFT JOIN enrollments e ON e.user_id = er.user_id AND e.program_id = er.program_id
           ORDER BY es.session_date DESC`
        )
        .all() as Array<Record<string, unknown>>;

      const certificates = db
        .prepare(
          `SELECT c.*, u.first_name, u.last_name, p.title as program_title
           FROM certificates c
           JOIN users u ON u.id = c.user_id
           JOIN programs p ON p.id = c.program_id
           ORDER BY c.issued_at DESC`
        )
        .all() as Array<Record<string, unknown>>;

      const securityLogs = db
        .prepare('SELECT * FROM security_logs ORDER BY id DESC LIMIT 30')
        .all() as Array<Record<string, unknown>>;

      const emailLogs = db
        .prepare('SELECT * FROM email_logs ORDER BY id DESC LIMIT 30')
        .all() as Array<Record<string, unknown>>;

      res.json({
        kpis: {
          totalRevenueXof: Number(revenueRow.total),
          totalEnrollments: Number(enrollStats.total),
          avgProgressPercent: Math.round(Number(enrollStats.avg_progress)),
          avgWebcamAttendancePercent: Math.round(Number(enrollStats.avg_attendance)),
          pendingAdmissionsCount: admissions.filter((a) => a.status === 'pending').length,
        },
        revenueByMethod,
        programBreakdown: programBreakdown.map((pb) => ({
          id: Number(pb.id),
          code: String(pb.code),
          title: String(pb.title),
          type: String(pb.type),
          isPublished: Boolean(pb.is_published),
          auditEligible: Boolean(pb.audit_eligible),
          priceXof: Number(pb.price_xof),
          enrolledCount: Number(pb.enrolled_count),
          avgProgress: Math.round(Number(pb.avg_progress)),
          avgAttendance: Math.round(Number(pb.avg_attendance)),
        })),
        admissions: admissions.map((a) => ({
          id: Number(a.id),
          userId: Number(a.user_id),
          studentName: `${a.first_name} ${a.last_name}`,
          email: String(a.email),
          phone: String(a.phone),
          programId: Number(a.program_id),
          programTitle: String(a.program_title),
          programCode: String(a.program_code),
          status: String(a.status),
          documents: JSON.parse(String(a.documents_json || '[]')),
          motivationNote: String(a.motivation_note),
          reviewerComment: a.reviewer_comment ? String(a.reviewer_comment) : null,
          createdAt: String(a.created_at),
        })),
        users: users.map((u) => ({
          id: Number(u.id),
          fullName: `${u.first_name} ${u.last_name}`,
          email: String(u.email),
          phone: String(u.phone),
          role: String(u.role),
          academicStatus: String(u.academic_status),
          emailVerified: Boolean(u.email_verified),
          createdAt: String(u.created_at),
        })),
        installments: installments.map((i) => ({
          id: Number(i.id),
          enrollmentId: Number(i.enrollment_id),
          studentName: `${i.first_name} ${i.last_name}`,
          email: String(i.email),
          programTitle: String(i.program_title),
          label: String(i.label),
          amountXof: Number(i.amount_xof),
          dueDate: String(i.due_date),
          status: String(i.status),
          reminderSentCount: Number(i.reminder_sent_count),
          enrollmentStatus: String(i.enrollment_status),
        })),
        payments: payments.map((p) => ({
          id: Number(p.id),
          receiptNumber: String(p.receipt_number),
          studentName: `${p.first_name} ${p.last_name}`,
          programTitle: String(p.program_title),
          purpose: String(p.purpose),
          method: String(p.method),
          amountXof: Number(p.amount_xof),
          referenceCode: String(p.reference_code),
          createdAt: String(p.created_at),
        })),
        examRegistrations: examRegistrations.map((er) => {
          const evalRes = evaluateAcademicCompletion({
            moduleCompletionPercent: Number(er.progress_percent ?? 100),
            webcamAttendancePercent: Number(er.webcam_attendance_percent ?? 100),
            minAttendanceRequiredPercent: Number(er.min_attendance_percent ?? 75),
            onlineQuizAveragePercent: 0,
            presentialExamScoreOutOf20: er.score_out_of_20 !== null ? Number(er.score_out_of_20) : null,
            adminValidated: true,
          });
          return {
            id: Number(er.id),
            userId: Number(er.user_id),
            programId: Number(er.program_id),
            studentName: `${er.first_name} ${er.last_name}`,
            examTitle: String(er.exam_title),
            programTitle: String(er.program_title),
            sessionDate: String(er.session_date),
            attendanceSigned: Boolean(er.attendance_signed),
            scoreOutOf20: er.score_out_of_20 !== null ? Number(er.score_out_of_20) : null,
            validatedByAdmin: Boolean(er.validated_by_admin),
            canIssueCertificate: evalRes.eligible,
            suggestedMention: evalRes.mention,
          };
        }),
        certificates: certificates.map((c) => ({
          id: Number(c.id),
          certificateNumber: String(c.certificate_number),
          holderName: `${c.first_name} ${c.last_name}`,
          programTitle: String(c.program_title),
          docType: String(c.doc_type),
          issuedAt: String(c.issued_at),
          mention: c.mention ? String(c.mention) : null,
          status: String(c.status),
        })),
        securityLogs,
        emailLogs,
      });
    }
  );

  app.post(
    '/api/admin/admissions/:id/decision',
    requireAuth,
    requireRole(['admin', 'pedagogical_lead']),
    async (req: AuthedRequest, res) => {
      const db = getDb();
      const admissionId = Number(req.params.id);
      const { decision, comment } = req.body || {};
      if (decision !== 'validated' && decision !== 'rejected') {
        res.status(400).json({ error: 'Décision invalide (validated ou rejected).' });
        return;
      }
      if (decision === 'rejected' && !String(comment || '').trim()) {
        res.status(400).json({ error: 'Un motif de rejet est obligatoire.' });
        return;
      }

      const adm = db
        .prepare(
          `SELECT a.*, u.email, u.first_name, u.last_name, p.title as program_title
           FROM admissions a
           JOIN users u ON u.id = a.user_id
           JOIN programs p ON p.id = a.program_id
           WHERE a.id = ?`
        )
        .get(admissionId) as Record<string, unknown> | undefined;

      if (!adm) {
        res.status(404).json({ error: 'Dossier d’admission introuvable.' });
        return;
      }

      const nowIso = new Date().toISOString();
      db.prepare(
        'UPDATE admissions SET status = ?, reviewer_comment = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?'
      ).run(decision, String(comment || '').trim(), req.authUser!.id, nowIso, admissionId);

      if (decision === 'validated') {
        db.prepare('UPDATE users SET academic_status = ? WHERE id = ?').run('etudiant_admis', Number(adm.user_id));
      }

      await sendTransactionalEmail(db, {
        recipientEmail: String(adm.email),
        recipientName: `${adm.first_name} ${adm.last_name}`,
        templateKey: 'admission_decision',
        subject:
          decision === 'validated'
            ? `Admission validée — ${adm.program_title}`
            : `Décision sur votre candidature — ${adm.program_title}`,
        htmlBody: `<p>Bonjour ${adm.first_name}, votre dossier pour <strong>${adm.program_title}</strong> a reçu le statut : <strong>${decision === 'validated' ? 'ADMIS' : 'NON RETENU'}</strong>.</p><p>Commentaire : ${String(comment || 'Dossier conforme.')}</p>`,
        textBody: `Décision admission (${adm.program_title}) : ${decision}. ${String(comment || '')}`,
      });

      res.json({ ok: true });
    }
  );

  app.patch(
    '/api/admin/programs/:id/toggle',
    requireAuth,
    requireRole(['admin', 'pedagogical_lead']),
    (req, res) => {
      const db = getDb();
      const progId = Number(req.params.id);
      const row = db.prepare('SELECT is_published FROM programs WHERE id = ?').get(progId) as
        | { is_published: number }
        | undefined;
      if (!row) {
        res.status(404).json({ error: 'Programme introuvable.' });
        return;
      }
      const next = row.is_published ? 0 : 1;
      db.prepare('UPDATE programs SET is_published = ? WHERE id = ?').run(next, progId);
      res.json({ ok: true, isPublished: Boolean(next) });
    }
  );

  app.post(
    '/api/admin/programs',
    requireAuth,
    requireRole(['admin', 'pedagogical_lead']),
    (req, res) => {
      const db = getDb();
      const { code, title, type, domain, level, durationLabel, totalHours, priceXof, auditEligible, summary } =
        req.body || {};
      if (!code || !title || !domain || !priceXof) {
        res.status(400).json({ error: 'Code, titre, domaine et tarif requis.' });
        return;
      }
      const cleanCode = String(code).trim().toUpperCase();
      const slug = `${cleanCode.toLowerCase()}-${Date.now().toString().slice(-4)}`;
      const info = db
        .prepare(
          `INSERT INTO programs (
            code, slug, title, type, domain, level, format_label, duration_label, total_hours,
            price_xof, application_fee_xof, registration_fee_xof, audit_eligible, audit_days, is_published,
            image_url, summary, objectives_json, semesters_json, internships_json, practicals_json,
            prerequisites, schedule_label, teacher_id, min_attendance_percent, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 14, 1, NULL, ?, ?, ?, '[]', '[]', ?, ?, NULL, 75, ?)`
        )
        .run(
          cleanCode,
          slug,
          String(title).trim(),
          type === 'cursus' ? 'cursus' : 'ponctuelle',
          String(domain).trim(),
          String(level || 'Formation Certifiante').trim(),
          'Hybride · Cours en ligne & Évaluation présentielle',
          String(durationLabel || '8 semaines').trim(),
          Math.max(10, Number(totalHours || 40)),
          Math.max(0, Number(priceXof)),
          type === 'cursus' ? Math.max(0, Number(req.body.applicationFeeXof ?? 350000)) : 0,
          type === 'cursus' ? Math.max(0, Number(req.body.registrationFeeXof ?? 850000)) : 0,
          auditEligible ? 1 : 0,
          String(summary || 'Programme universitaire publié par la direction pédagogique.').trim(),
          JSON.stringify(['Maîtrise théorique en ligne et validation pratique en présentiel.']),
          JSON.stringify([{ semester: 'Module unique', focus: String(title).trim(), credits: 6 }]),
          'Niveau académique ou expérience équivalente.',
          'Prochaine cohorte ouverte immédiatement',
          new Date().toISOString()
        );
      res.status(201).json({ id: Number(info.lastInsertRowid), slug });
    }
  );

  app.post(
    '/api/admin/installments/:id/remind',
    requireAuth,
    requireRole(['admin', 'finance']),
    async (req, res) => {
      const db = getDb();
      const inst = db
        .prepare(
          `SELECT i.*, u.email, u.first_name, u.last_name, p.title as program_title
           FROM installments i
           JOIN users u ON u.id = i.user_id
           JOIN programs p ON p.id = i.program_id
           WHERE i.id = ?`
        )
        .get(Number(req.params.id)) as Record<string, unknown> | undefined;
      if (!inst) {
        res.status(404).json({ error: 'Échéance introuvable.' });
        return;
      }
      db.prepare('UPDATE installments SET reminder_sent_count = reminder_sent_count + 1 WHERE id = ?').run(Number(inst.id));
      await sendTransactionalEmail(db, {
        recipientEmail: String(inst.email),
        recipientName: `${inst.first_name} ${inst.last_name}`,
        templateKey: 'installment_reminder',
        subject: `Relance d’échéancier — ${inst.label}`,
        htmlBody: `<p>Bonjour ${inst.first_name}, nous vous rappelons l’échéance de <strong>${formatCurrencyXof(Number(inst.amount_xof))}</strong> pour <strong>${inst.program_title}</strong>.</p>`,
        textBody: `Relance échéance : ${formatCurrencyXof(Number(inst.amount_xof))} pour ${inst.program_title}.`,
      });
      res.json({ ok: true });
    }
  );

  app.post(
    '/api/admin/enrollments/:id/block-toggle',
    requireAuth,
    requireRole(['admin', 'finance']),
    (req, res) => {
      const db = getDb();
      const enr = db.prepare('SELECT status FROM enrollments WHERE id = ?').get(Number(req.params.id)) as
        | { status: string }
        | undefined;
      if (!enr) {
        res.status(404).json({ error: 'Inscription introuvable.' });
        return;
      }
      const next = enr.status === 'blocked_payment' ? 'active' : 'blocked_payment';
      db.prepare('UPDATE enrollments SET status = ? WHERE id = ?').run(next, Number(req.params.id));
      res.json({ ok: true, status: next });
    }
  );

  app.post(
    '/api/admin/certificates/issue',
    requireAuth,
    requireRole(['admin', 'pedagogical_lead']),
    (req, res) => {
      const db = getDb();
      const registrationId = Number(req.body?.registrationId);
      const reg = db
        .prepare(
          `SELECT er.*, u.id as uid, p.id as pid, p.code as program_code, p.type as program_type, p.total_hours, p.min_attendance_percent,
                  e.progress_percent, e.webcam_attendance_percent
           FROM exam_registrations er
           JOIN users u ON u.id = er.user_id
           JOIN programs p ON p.id = er.program_id
           LEFT JOIN enrollments e ON e.user_id = er.user_id AND e.program_id = er.program_id
           WHERE er.id = ?`
        )
        .get(registrationId) as Record<string, unknown> | undefined;

      if (!reg) {
        res.status(404).json({ error: 'Inscription à l’examen introuvable.' });
        return;
      }

      const evalResult = evaluateAcademicCompletion({
        moduleCompletionPercent: Number(reg.progress_percent ?? 100),
        webcamAttendancePercent: Number(reg.webcam_attendance_percent ?? 100),
        minAttendanceRequiredPercent: Number(reg.min_attendance_percent ?? 75),
        onlineQuizAveragePercent: 0,
        presentialExamScoreOutOf20: reg.score_out_of_20 !== null ? Number(reg.score_out_of_20) : null,
        adminValidated: true,
      });

      if (!evalResult.eligible) {
        res.status(400).json({ error: evalResult.reasons.join(' ') });
        return;
      }

      db.prepare('UPDATE exam_registrations SET validated_by_admin = 1 WHERE id = ?').run(registrationId);

      const existingCert = db
        .prepare('SELECT certificate_number FROM certificates WHERE user_id = ? AND program_id = ? AND doc_type != ?')
        .get(Number(reg.uid), Number(reg.pid), 'attestation_assiduite') as { certificate_number: string } | undefined;

      if (existingCert) {
        res.json({ certificateNumber: existingCert.certificate_number });
        return;
      }

      const issuedAt = new Date().toISOString();
      const codePrefix = String(reg.program_code).split('-')[0];
      const certNumber = `VAL-2026-${codePrefix}-${String(Math.floor(10000 + Math.random() * 89999))}`;
      const docType = reg.program_type === 'cursus' ? 'diplome' : 'certificat';
      const sig = signCertificatePayload({
        certificateNumber: certNumber,
        userId: Number(reg.uid),
        programId: Number(reg.pid),
        issuedAt,
      });

      db.prepare(
        `INSERT INTO certificates (certificate_number, user_id, program_id, doc_type, issued_at, mention, final_score, total_hours, attendance_rate, signature_hmac, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'valid')`
      ).run(
        certNumber,
        Number(reg.uid),
        Number(reg.pid),
        docType,
        issuedAt,
        evalResult.mention,
        Number(reg.score_out_of_20),
        Number(reg.total_hours),
        Number(reg.webcam_attendance_percent ?? 100),
        sig
      );

      if (reg.program_type === 'cursus') {
        db.prepare('UPDATE users SET academic_status = ? WHERE id = ?').run('diplome', Number(reg.uid));
      }

      res.status(201).json({ certificateNumber: certNumber, mention: evalResult.mention });
    }
  );

  app.get(
    '/api/admin/exports/finance.csv',
    requireAuth,
    requireRole(['admin', 'finance']),
    (_req, res) => {
      const db = getDb();
      const rows = db
        .prepare(
          `SELECT pay.receipt_number, pay.created_at, u.first_name, u.last_name, u.email, p.code, p.title, pay.purpose, pay.method, pay.amount_xof, pay.reference_code
           FROM payments pay
           JOIN users u ON u.id = pay.user_id
           JOIN programs p ON p.id = pay.program_id
           ORDER BY pay.created_at DESC`
        )
        .all() as Array<Record<string, unknown>>;

      const header = 'Numero_Recu,Date,Etudiant,Email,Code_Formation,Formation,Objet,Moyen_Paiement,Montant_GNF,Reference\n';
      const csvRows = rows
        .map((r) =>
          [
            r.receipt_number,
            r.created_at,
            `"${r.first_name} ${r.last_name}"`,
            r.email,
            r.code,
            `"${String(r.title).replace(/"/g, '""')}"`,
            r.purpose,
            r.method,
            r.amount_xof,
            r.reference_code,
          ].join(',')
        )
        .join('\n');

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="valmont-export-financier.csv"');
      res.send('\uFEFF' + header + csvRows);
    }
  );
}

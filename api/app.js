var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res, err) => function __init() {
  if (err) throw err[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err = [e], e;
  }
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// shared/settings.ts
import { z as z2 } from "zod";
function patchableOf(shape) {
  const entries = Object.keys(shape).map((key2) => {
    const field = shape[key2];
    return [key2, z2.optional(field instanceof z2.ZodDefault ? field.removeDefault() : field)];
  });
  return z2.strictObject(Object.fromEntries(entries));
}
var reminderDays, dueDays, contactEmail, SettingsFieldsSchema, SettingsSchema, DEFAULT_SETTINGS, SettingsPatchSchema, SETTING_GROUPS, CAPTURE_POLICY_LABELS, integer, SETTING_FIELD_TYPES, SETTING_FORM;
var init_settings = __esm({
  "shared/settings.ts"() {
    "use strict";
    reminderDays = (max) => z2.array(z2.number().int().min(0).max(max)).refine((days) => days.every((day, index) => index === 0 || day < (days[index - 1] ?? 0)), {
      message: "Les paliers de relance vont du plus lointain au plus proche, sans doublon (ex. : 14, 7)."
    });
    dueDays = z2.array(z2.number().int().min(0).max(365)).length(3, "Trois jalons d\u2019\xE9ch\xE9ance sont requis.").refine((days) => days.every((day, index) => index === 0 || day > (days[index - 1] ?? -1)), {
      message: "Les jalons d\u2019\xE9ch\xE9ance vont du plus proche au plus lointain, sans doublon (ex. : 0, 45, 90)."
    });
    contactEmail = z2.email("Adresse e-mail de contact invalide.").max(160).default("scolarite@universite-valmont.edu");
    SettingsFieldsSchema = z2.object({
      // Échéanciers
      installmentsDueDays: dueDays.default([0, 45, 90]),
      installmentGraceDays: z2.number().int().min(0).max(90).default(7),
      installmentReminderDays: reminderDays(60).default([7, 3, 0]),
      // Voie d'audit
      auditDefaultDays: z2.number().int().min(1).max(90).default(14),
      auditReminderDays: reminderDays(30).default([3, 1, 0]),
      // Examens
      examSummonDays: reminderDays(60).default([14, 7]),
      examRegistrationClosesHours: z2.number().int().min(1).max(336).default(48),
      // Assiduité
      heartbeatIntervalSec: z2.number().int().min(5).max(60).default(15),
      challengeIntervalMinSec: z2.number().int().min(30).max(600).default(60),
      challengeIntervalMaxSec: z2.number().int().min(30).max(900).default(180),
      attendanceCapturePolicy: z2.enum(["anomaly", "none", "all"]).default("anomaly"),
      captureRetentionDays: z2.number().int().min(1).max(365).default(90),
      lessonWatchRatioPercent: z2.number().int().min(50).max(100).default(80),
      // Sessions
      sessionIdleMinutes: z2.number().int().min(5).max(1440).default(60),
      sessionMaxHours: z2.number().int().min(1).max(168).default(12),
      sessionMaxActive: z2.number().int().min(1).max(10).default(3),
      // Rétention et paiements
      logRetentionMonths: z2.number().int().min(12).max(120).default(12),
      paymentOrderTtlMinutes: z2.number().int().min(5).max(1440).default(30),
      certificateAutoIssue: z2.boolean().default(true),
      // Établissement (en-têtes des documents, en-têtes et pieds de page des e-mails)
      organizationName: z2.string().trim().min(1).max(120).default("Universit\xE9 Valmont"),
      organizationTagline: z2.string().trim().max(120).default("Campus num\xE9rique Guin\xE9e"),
      contactEmail,
      contactPhone: z2.string().trim().max(40).default(""),
      contactAddress: z2.string().trim().max(300).default("Conakry, Guin\xE9e"),
      // Virement bancaire (instructions remises à l'étudiant)
      transferBeneficiary: z2.string().trim().max(120).default("Universit\xE9 Valmont"),
      transferBankName: z2.string().trim().max(120).default(""),
      transferBankAccount: z2.string().trim().max(120).default("")
    });
    SettingsSchema = SettingsFieldsSchema.refine(
      (s) => s.challengeIntervalMinSec < s.challengeIntervalMaxSec,
      {
        message: "L\u2019intervalle minimal de contr\xF4le doit \xEAtre inf\xE9rieur \xE0 l\u2019intervalle maximal.",
        path: ["challengeIntervalMaxSec"]
      }
    ).refine((s) => s.sessionIdleMinutes <= s.sessionMaxHours * 60, {
      message: "L\u2019expiration apr\xE8s inactivit\xE9 ne peut d\xE9passer la dur\xE9e maximale d\u2019une session.",
      path: ["sessionIdleMinutes"]
    });
    DEFAULT_SETTINGS = SettingsSchema.parse({});
    SettingsPatchSchema = patchableOf(SettingsFieldsSchema.shape);
    SETTING_GROUPS = [
      { key: "installmentsDueDays", label: "Jalons des \xE9ch\xE9ances (jours)", group: "\xC9ch\xE9anciers" },
      { key: "installmentGraceDays", label: "D\xE9lai de gr\xE2ce avant blocage", group: "\xC9ch\xE9anciers", unit: "jours" },
      { key: "installmentReminderDays", label: "Relances avant \xE9ch\xE9ance (jours)", group: "\xC9ch\xE9anciers" },
      { key: "auditDefaultDays", label: "Dur\xE9e de la voie d\u2019audit", group: "Voie d\u2019audit", unit: "jours" },
      { key: "auditReminderDays", label: "Relances avant expiration (jours)", group: "Voie d\u2019audit" },
      { key: "examSummonDays", label: "Convocations avant l\u2019examen (jours)", group: "Examens" },
      {
        key: "examRegistrationClosesHours",
        label: "Cl\xF4ture des inscriptions avant l\u2019examen",
        group: "Examens",
        unit: "h"
      },
      { key: "heartbeatIntervalSec", label: "Intervalle des signaux de pr\xE9sence", group: "Assiduit\xE9", unit: "s" },
      { key: "challengeIntervalMinSec", label: "Contr\xF4les al\xE9atoires : intervalle minimal", group: "Assiduit\xE9", unit: "s" },
      { key: "challengeIntervalMaxSec", label: "Contr\xF4les al\xE9atoires : intervalle maximal", group: "Assiduit\xE9", unit: "s" },
      {
        key: "attendanceCapturePolicy",
        label: "Conservation des images de contr\xF4le",
        group: "Assiduit\xE9"
      },
      { key: "captureRetentionDays", label: "Dur\xE9e de conservation des images", group: "Assiduit\xE9", unit: "jours" },
      { key: "lessonWatchRatioPercent", label: "Suivi minimum pour valider une le\xE7on", group: "Assiduit\xE9", unit: "%" },
      { key: "sessionIdleMinutes", label: "Expiration apr\xE8s inactivit\xE9", group: "Sessions", unit: "min" },
      { key: "sessionMaxHours", label: "Dur\xE9e maximale d\u2019une session", group: "Sessions", unit: "h" },
      { key: "sessionMaxActive", label: "Appareils connect\xE9s simultan\xE9ment", group: "Sessions", unit: "appareils" },
      { key: "logRetentionMonths", label: "Conservation des journaux", group: "S\xE9curit\xE9 et paiements", unit: "mois" },
      {
        key: "paymentOrderTtlMinutes",
        label: "Dur\xE9e de validit\xE9 d\u2019une commande",
        group: "S\xE9curit\xE9 et paiements",
        unit: "min"
      },
      { key: "certificateAutoIssue", label: "\xC9mission automatique des certificats", group: "S\xE9curit\xE9 et paiements" },
      { key: "organizationName", label: "Nom de l\u2019\xE9tablissement", group: "\xC9tablissement" },
      { key: "organizationTagline", label: "Mention sous le nom (pieds de page)", group: "\xC9tablissement" },
      { key: "contactEmail", label: "Adresse e-mail de contact", group: "\xC9tablissement" },
      { key: "contactPhone", label: "T\xE9l\xE9phone de contact", group: "\xC9tablissement" },
      { key: "contactAddress", label: "Adresse postale", group: "\xC9tablissement" },
      { key: "transferBeneficiary", label: "B\xE9n\xE9ficiaire du virement", group: "\xC9tablissement" },
      { key: "transferBankName", label: "Banque de l\u2019\xE9tablissement", group: "\xC9tablissement" },
      { key: "transferBankAccount", label: "RIB ou IBAN de l\u2019\xE9tablissement", group: "\xC9tablissement" }
    ];
    CAPTURE_POLICY_LABELS = {
      anomaly: "Uniquement en cas d\u2019anomalie",
      none: "Aucune image conserv\xE9e",
      all: "Toutes les images de contr\xF4le"
    };
    integer = (min, max) => ({ type: "integer", min, max });
    SETTING_FIELD_TYPES = {
      installmentsDueDays: { type: "integerList", min: 0, max: 365, length: 3 },
      installmentGraceDays: integer(0, 90),
      installmentReminderDays: { type: "integerList", min: 0, max: 60 },
      auditDefaultDays: integer(1, 90),
      auditReminderDays: { type: "integerList", min: 0, max: 30 },
      examSummonDays: { type: "integerList", min: 0, max: 60 },
      examRegistrationClosesHours: integer(1, 336),
      heartbeatIntervalSec: integer(5, 60),
      challengeIntervalMinSec: integer(30, 600),
      challengeIntervalMaxSec: integer(30, 900),
      attendanceCapturePolicy: {
        type: "enum",
        options: Object.keys(CAPTURE_POLICY_LABELS).map((value) => ({
          value,
          label: CAPTURE_POLICY_LABELS[value]
        }))
      },
      captureRetentionDays: integer(1, 365),
      lessonWatchRatioPercent: integer(50, 100),
      sessionIdleMinutes: integer(5, 1440),
      sessionMaxHours: integer(1, 168),
      sessionMaxActive: integer(1, 10),
      logRetentionMonths: integer(12, 120),
      paymentOrderTtlMinutes: integer(5, 1440),
      certificateAutoIssue: { type: "boolean" },
      organizationName: { type: "text", max: 120 },
      organizationTagline: { type: "text", max: 120 },
      contactEmail: { type: "email", max: 160 },
      contactPhone: { type: "text", max: 40 },
      contactAddress: { type: "text", max: 300 },
      transferBeneficiary: { type: "text", max: 120 },
      transferBankName: { type: "text", max: 120 },
      transferBankAccount: { type: "text", max: 120 }
    };
    SETTING_FORM = SETTING_GROUPS.map((entry) => ({ ...entry, value: SETTING_FIELD_TYPES[entry.key] }));
  }
});

// server/lib/brand.ts
function brand() {
  return current;
}
function applyBrand(settings) {
  current = brandOf(settings);
}
function brandSignature(value = current) {
  return value.tagline ? `${value.name} \u2014 ${value.tagline}` : value.name;
}
var brandOf, current;
var init_brand = __esm({
  "server/lib/brand.ts"() {
    "use strict";
    init_settings();
    brandOf = (settings) => ({
      name: settings.organizationName.trim(),
      tagline: settings.organizationTagline.trim(),
      contactEmail: settings.contactEmail.trim()
    });
    current = brandOf(DEFAULT_SETTINGS);
  }
});

// server/db/settings.ts
async function getSettings(db) {
  if (cache && Date.now() - cache.loadedAt < CACHE_TTL_MS) {
    return cache.value;
  }
  const row = await db.one("SELECT value_json FROM settings WHERE key = $1", [SETTINGS_KEY]);
  const value = row ? SettingsSchema.parse(row.value_json) : DEFAULT_SETTINGS;
  cache = { value, loadedAt: Date.now() };
  applyBrand(value);
  return value;
}
async function saveSettings(db, input, updatedBy) {
  const value = SettingsSchema.parse(input);
  await db.execute(
    `INSERT INTO settings (key, value_json, updated_by, updated_at)
     VALUES ($1, $2::jsonb, $3, now())
     ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [SETTINGS_KEY, JSON.stringify(value), updatedBy]
  );
  cache = { value, loadedAt: Date.now() };
  applyBrand(value);
  return value;
}
function findSettingsMeta(db) {
  return db.one(SETTINGS_META_SELECT, [SETTINGS_KEY]);
}
function lockSettingsMeta(tx) {
  return tx.one(`${SETTINGS_META_SELECT} FOR UPDATE OF s`, [SETTINGS_KEY]);
}
var SETTINGS_KEY, CACHE_TTL_MS, cache, SETTINGS_META_SELECT;
var init_settings2 = __esm({
  "server/db/settings.ts"() {
    "use strict";
    init_settings();
    init_brand();
    SETTINGS_KEY = "app";
    CACHE_TTL_MS = 3e4;
    cache = null;
    SETTINGS_META_SELECT = `SELECT s.value_json, s.updated_at, s.updated_by, u.first_name AS author_first_name,
  u.last_name AS author_last_name, u.anonymized_at AS author_anonymized_at
  FROM settings s LEFT JOIN users u ON u.id = s.updated_by WHERE s.key = $1`;
  }
});

// server/auth/rate-limit.ts
async function consumeRateLimit(db, key2, max, windowMs) {
  const row = await db.one(
    `INSERT INTO rate_limits (key, count, reset_at)
     VALUES ($1, 1, now() + ($2::bigint * interval '1 millisecond'))
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.reset_at <= now() THEN 1 ELSE rate_limits.count + 1 END,
       reset_at = CASE WHEN rate_limits.reset_at <= now() THEN EXCLUDED.reset_at ELSE rate_limits.reset_at END
     RETURNING count, reset_at`,
    [key2, windowMs]
  );
  if (!row) return { allowed: false, remaining: 0, retryAfterSeconds: 60 };
  const allowed = row.count <= max;
  return {
    allowed,
    remaining: Math.max(0, max - row.count),
    retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((row.reset_at.getTime() - Date.now()) / 1e3))
  };
}
var init_rate_limit = __esm({
  "server/auth/rate-limit.ts"() {
    "use strict";
  }
});

// shared/examRules.ts
function canTransitionExamSession(from, to) {
  return SESSION_TRANSITIONS[from].includes(to);
}
function certificateDocTypeOf(programType) {
  return programType === "cursus" ? "diplome" : "certificat";
}
function examRegistrationOpen(session2, closesHours, now = /* @__PURE__ */ new Date()) {
  return session2.status === "scheduled" && session2.session_at.getTime() - now.getTime() > closesHours * 36e5;
}
function nextExamReminderStage(daysBefore, sessionAt, now = /* @__PURE__ */ new Date()) {
  const timeLeft = sessionAt.getTime() - now.getTime();
  const index = daysBefore.findIndex((days) => timeLeft > days * 864e5);
  return index === -1 ? daysBefore.length : index;
}
function hoursFromSeconds(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.round(seconds / 360) / 10;
}
function parseVerificationCode(input) {
  const match = /^(CERT-\d{4}-\d{6})(?:-([A-Z0-9]+))?$/.exec(input.trim().toUpperCase());
  if (!match) return null;
  return { number: match[1], suffix: match[2] ?? null };
}
function verificationCodeOf(certificateNumber, suffix) {
  return `${certificateNumber}-${suffix}`;
}
function drawVerificationSuffix(random) {
  const bytes = random(VERIFICATION_SUFFIX_LENGTH);
  let suffix = "";
  for (const byte of bytes) suffix += VERIFICATION_ALPHABET[byte % VERIFICATION_ALPHABET.length];
  return suffix;
}
var EXAM_SESSION_STATUSES, EXAM_PASS_SCORE, EXAM_ARRIVAL_MINUTES, EXAM_MIN_DURATION_MINUTES, EXAM_MAX_DURATION_MINUTES, EXAM_MIN_CAPACITY, EXAM_MAX_CAPACITY, SESSION_TRANSITIONS, CERTIFICATE_TITLES, earliestExamStart, reminderDaysDescending, VERIFICATION_SUFFIX_LENGTH, VERIFICATION_ALPHABET;
var init_examRules = __esm({
  "shared/examRules.ts"() {
    "use strict";
    EXAM_SESSION_STATUSES = ["scheduled", "ongoing", "completed", "cancelled"];
    EXAM_PASS_SCORE = 10;
    EXAM_ARRIVAL_MINUTES = 30;
    EXAM_MIN_DURATION_MINUTES = 15;
    EXAM_MAX_DURATION_MINUTES = 480;
    EXAM_MIN_CAPACITY = 1;
    EXAM_MAX_CAPACITY = 2e3;
    SESSION_TRANSITIONS = {
      scheduled: ["ongoing", "cancelled"],
      ongoing: ["completed", "cancelled"],
      completed: [],
      cancelled: []
    };
    CERTIFICATE_TITLES = {
      diplome: "Dipl\xF4me universitaire",
      certificat: "Certificat universitaire de formation",
      attestation_assiduite: "Attestation d\u2019assiduit\xE9 v\xE9rifi\xE9e"
    };
    earliestExamStart = (closesHours, now = /* @__PURE__ */ new Date()) => new Date(now.getTime() + closesHours * 36e5);
    reminderDaysDescending = (days) => [...days].sort((a, b) => b - a);
    VERIFICATION_SUFFIX_LENGTH = 6;
    VERIFICATION_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  }
});

// shared/payments.ts
var PAYMENT_METHOD_LABELS, ACTIVE_PAYMENT_METHODS, PAYMENT_PURPOSES, PAYMENT_PURPOSE_LABELS, ORDER_STATUSES;
var init_payments = __esm({
  "shared/payments.ts"() {
    "use strict";
    PAYMENT_METHOD_LABELS = {
      orange_money: "Orange Money Guin\xE9e",
      mtn_momo: "MTN Mobile Money (Guin\xE9e)",
      moov_money: "Moov Money",
      wave: "Wave / PayCard",
      virement: "Virement bancaire",
      carte_bancaire: "Carte bancaire"
    };
    ACTIVE_PAYMENT_METHODS = ["virement", "carte_bancaire"];
    PAYMENT_PURPOSES = [
      "application_fee",
      "registration_fee",
      "tuition",
      "ponctuelle",
      "installment"
    ];
    PAYMENT_PURPOSE_LABELS = {
      application_fee: "Frais de dossier",
      registration_fee: "Frais d\u2019inscription annuels",
      tuition: "Frais de scolarit\xE9",
      ponctuelle: "R\xE8glement de la formation",
      installment: "\xC9ch\xE9ance de scolarit\xE9"
    };
    ORDER_STATUSES = [
      "pending",
      "processing",
      "awaiting_transfer",
      "paid",
      "failed",
      "cancelled",
      "expired",
      "refunded"
    ];
  }
});

// shared/academicRules.ts
function validatePasswordPolicy(password) {
  const errors = [];
  if (typeof password !== "string" || password.length < 12) {
    errors.push("Minimum 12 caract\xE8res requis.");
  }
  if (password.length > 128) {
    errors.push("Maximum 128 caract\xE8res autoris\xE9s.");
  }
  if (!/[A-Z]/.test(password)) {
    errors.push("Au moins une lettre majuscule requise.");
  }
  if (!/[a-z]/.test(password)) {
    errors.push("Au moins une lettre minuscule requise.");
  }
  if (!/[0-9]/.test(password)) {
    errors.push("Au moins un chiffre requis.");
  }
  if (!/[^A-Za-z0-9]/.test(password)) {
    errors.push("Au moins un caract\xE8re sp\xE9cial requis.");
  }
  if (COMMON_PASSWORDS.has(password.toLowerCase())) {
    errors.push("Ce mot de passe figure parmi les mots de passe les plus r\xE9pandus ; choisissez-en un autre.");
  }
  return { valid: errors.length === 0, errors };
}
function validateInternationalPhone(phone) {
  if (typeof phone !== "string") return false;
  const normalized = phone.replace(/[\s\-().]/g, "");
  return /^\+[1-9]\d{7,14}$/.test(normalized);
}
function calculateLockoutDurationMs(consecutiveFailures) {
  if (consecutiveFailures < 5) return 0;
  const tier = Math.min(consecutiveFailures - 5, 3);
  const minutesByTier = [5, 15, 30, 60];
  return minutesByTier[tier] * 60 * 1e3;
}
function canRequestOtp(recentRequestTimestampsMs, nowMs, maxPerWindow = 3, windowMs = 15 * 60 * 1e3) {
  const activeWindow = recentRequestTimestampsMs.filter((ts) => nowMs - ts < windowMs);
  if (activeWindow.length >= maxPerWindow) {
    const oldest = Math.min(...activeWindow);
    const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - (nowMs - oldest)) / 1e3));
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }
  return { allowed: true, remaining: maxPerWindow - activeWindow.length, retryAfterSeconds: 0 };
}
function isOtpExpired(expiresAtIso, nowMs) {
  const expiresMs = Date.parse(expiresAtIso);
  if (Number.isNaN(expiresMs)) return true;
  return nowMs > expiresMs;
}
function computeAuditStatus(startedAtIso, durationDays = 14, nowMs = Date.now()) {
  const startMs = Date.parse(startedAtIso);
  const safeStart = Number.isNaN(startMs) ? nowMs : startMs;
  const expiresMs = safeStart + durationDays * 24 * 60 * 60 * 1e3;
  const remainingMs = expiresMs - nowMs;
  const daysRemaining = Math.max(0, Math.ceil(remainingMs / (24 * 60 * 60 * 1e3)));
  const isExpired = remainingMs <= 0;
  return {
    isActive: !isExpired,
    isExpired,
    daysRemaining,
    expiresAtIso: new Date(expiresMs).toISOString()
  };
}
function buildInstallmentSchedule(totalGnf, startMs, dueDays2) {
  const count = dueDays2.length;
  if (!Number.isFinite(totalGnf) || totalGnf < 0 || count === 0) return [];
  const base = Math.floor(totalGnf / count);
  return dueDays2.map((days, i) => {
    const isLast = i === count - 1;
    const amount2 = isLast ? totalGnf - base * (count - 1) : base;
    return {
      index: i + 1,
      label: `\xC9ch\xE9ance ${i + 1} / ${count} \u2014 Scolarit\xE9`,
      amountGnf: amount2,
      dueDateIso: new Date(startMs + days * 24 * 60 * 60 * 1e3).toISOString()
    };
  });
}
function computeInstallmentAccessBlocked(installments, graceDays = 7, nowMs = Date.now()) {
  let overdueCount = 0;
  let maxDaysLate = 0;
  for (const item of installments) {
    if (item.status === "paid") continue;
    const dueMs = Date.parse(item.dueDateIso);
    if (!Number.isNaN(dueMs) && nowMs > dueMs) {
      const daysLate = Math.floor((nowMs - dueMs) / (24 * 60 * 60 * 1e3));
      if (daysLate > 0) {
        overdueCount += 1;
        if (daysLate > maxDaysLate) maxDaysLate = daysLate;
      }
    }
  }
  return {
    blocked: maxDaysLate > graceDays,
    overdueCount,
    maxDaysLate
  };
}
function followUpConditions(input) {
  const reasons = [];
  if (input.moduleCompletionPercent < 100) {
    reasons.push(`Progression des modules : ${input.moduleCompletionPercent} % sur 100 % requis.`);
  }
  if (input.webcamAttendancePercent < input.minAttendanceRequiredPercent) {
    reasons.push(
      `Assiduit\xE9 v\xE9rifi\xE9e : ${input.webcamAttendancePercent} % sur ${input.minAttendanceRequiredPercent} % requis.`
    );
  }
  return reasons;
}
function evaluateAcademicCompletion(input) {
  const reasons = followUpConditions(input);
  if (input.presentialExamScoreOutOf20 === null) {
    reasons.push("\xC9valuation pr\xE9sentielle non encore pass\xE9e.");
  } else if (input.presentialExamScoreOutOf20 < EXAM_PASS_SCORE) {
    reasons.push(
      `Note \xE0 l\u2019examen : ${formatScoreOutOf20(input.presentialExamScoreOutOf20)} ; ${formatScoreOutOf20(EXAM_PASS_SCORE)} requis pour valider.`
    );
  }
  if (!input.adminValidated) {
    reasons.push("Validation administrative finale en attente.");
  }
  const mention = reasons.length === 0 && input.presentialExamScoreOutOf20 !== null ? mentionForScore(input.presentialExamScoreOutOf20) : null;
  return {
    eligible: reasons.length === 0,
    mention,
    reasons
  };
}
function mentionForScore(scoreOutOf20) {
  if (scoreOutOf20 >= 16) return "Tr\xE8s Bien";
  if (scoreOutOf20 >= 14) return "Bien";
  if (scoreOutOf20 >= 12) return "Assez Bien";
  return "Passable";
}
function computeAttendancePercent(verifiedSeconds, watchedSeconds) {
  if (!Number.isFinite(watchedSeconds) || watchedSeconds <= 0) return 0;
  const safeVerified = Number.isFinite(verifiedSeconds) ? Math.max(0, verifiedSeconds) : 0;
  return Math.min(100, Math.max(0, Math.round(Math.min(safeVerified, watchedSeconds) / watchedSeconds * 100)));
}
function computeProgressPercent(completedLessonCount, totalLessonCount) {
  if (totalLessonCount <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round(completedLessonCount / totalLessonCount * 100)));
}
function isLessonUnlocked(orderedLessonIds, lessonId, completedLessonIds2, sequentialUnlock) {
  if (!sequentialUnlock) return true;
  const position = orderedLessonIds.indexOf(lessonId);
  if (position === -1) return false;
  if (position === 0) return true;
  for (let i = 0; i < position; i += 1) {
    const previous = orderedLessonIds[i];
    if (previous !== void 0 && !completedLessonIds2.has(previous)) return false;
  }
  return true;
}
function isLessonOpenToTrack(lesson2, track) {
  if ((lesson2.status ?? "published") !== "published") return false;
  if (track === "certified") return true;
  return lesson2.auditAccessible && lesson2.kind !== "quiz";
}
function lessonLockReason(input) {
  const { lesson: lesson2, track } = input;
  if (!isLessonOpenToTrack(lesson2, track)) {
    return track === "audit" && lesson2.status === "published" && lesson2.kind === "quiz" ? "quiz_in_audit" : "audit_locked";
  }
  const unlocked = isLessonUnlocked(
    input.openLessonIdsOfModule,
    lesson2.id,
    input.completedLessonIds,
    input.moduleSequentialUnlock
  );
  return unlocked ? null : "previous_incomplete";
}
function lessonCompletionRule(kind) {
  if (kind === "quiz") return "quiz";
  if (kind === "webinar") return "presence";
  return "watch";
}
function requiredWatchSeconds(durationMinutes, watchRatioPercent) {
  const ratio = Math.min(100, Math.max(0, Number.isFinite(watchRatioPercent) ? watchRatioPercent : 0));
  return Math.max(1, Math.ceil(durationMinutes * 60 * ratio / 100));
}
function gradeQuiz(questions, answers) {
  let correctCount = 0;
  const feedback = questions.map((question) => {
    const selected = Object.hasOwn(answers, question.id) ? answers[question.id] : void 0;
    const isCorrect = selected === question.correctIndex && selected !== void 0;
    if (isCorrect) correctCount += 1;
    return {
      id: question.id,
      selected: selected ?? -1,
      correctIndex: question.correctIndex,
      isCorrect,
      explanation: question.explanation
    };
  });
  return {
    scorePercent: computeProgressPercent(correctCount, questions.length),
    correctCount,
    totalQuestions: questions.length,
    feedback
  };
}
function formatCurrencyGnf(amount2) {
  const rounded = Math.round(Number.isFinite(amount2) ? amount2 : 0);
  return `${new Intl.NumberFormat("fr-FR", {
    maximumFractionDigits: 0
  }).format(rounded)} GNF`;
}
function formatDocumentNumber(prefix, year, value) {
  return `${prefix}-${year}-${String(value).padStart(6, "0")}`;
}
function formatScoreOutOf20(score) {
  return `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(score)}/20`;
}
var COMMON_PASSWORDS;
var init_academicRules = __esm({
  "shared/academicRules.ts"() {
    "use strict";
    init_examRules();
    init_payments();
    COMMON_PASSWORDS = /* @__PURE__ */ new Set([
      "password123!",
      "motdepasse123!",
      "azertyuiop123!",
      "qwertyuiop123!",
      "bienvenue123!",
      "valmont!2026#edu"
    ]);
  }
});

// server/db/query-builder.ts
function assertColumns(columns) {
  for (const column of columns) {
    if (!SAFE_COLUMN.test(column)) throw new Error(`Nom de colonne inattendu : ${column}`);
  }
}
function prepare(row, jsonColumns) {
  return Object.entries(row).map(
    ([column, value]) => jsonColumns.includes(column) ? JSON.stringify(value ?? null) : value
  );
}
function typedPlaceholders(row, jsonColumns, offset = 0) {
  return Object.keys(row).map(
    (column, index) => jsonColumns.includes(column) ? `$${index + 1 + offset}::jsonb` : `$${index + 1 + offset}`
  );
}
async function insertRow(db, table, row, options = {}) {
  const jsonColumns = options.jsonColumns ?? [];
  const columns = Object.keys(row);
  assertColumns(columns);
  const inserted = await db.one(
    `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${typedPlaceholders(row, jsonColumns).join(", ")})
     RETURNING ${options.returning ?? "*"}`,
    prepare(row, jsonColumns)
  );
  if (!inserted) throw new Error(`Insertion impossible dans ${table}.`);
  return inserted;
}
async function updateRow(db, table, id, row, options = {}) {
  const jsonColumns = options.jsonColumns ?? [];
  const columns = Object.keys(row);
  assertColumns(columns);
  const assignments = columns.map((column, index) => `"${column}" = ${typedPlaceholders(row, jsonColumns)[index]}`);
  if (options.touch !== false) assignments.push("updated_at = now()");
  const returning = options.returning ?? "*";
  const params = [...prepare(row, jsonColumns), id];
  const statement = assignments.length > 0 ? `UPDATE ${table} SET ${assignments.join(", ")} WHERE id = $${columns.length + 1} RETURNING ${returning}` : `SELECT ${returning} FROM ${table} WHERE id = $${columns.length + 1}`;
  return db.one(statement, params);
}
function likePattern(search) {
  return `%${search.trim().toLowerCase().replace(/[\\%_]/g, "\\$&")}%`;
}
var SAFE_COLUMN, SqlFilter;
var init_query_builder = __esm({
  "server/db/query-builder.ts"() {
    "use strict";
    SAFE_COLUMN = /^[a-z_]+$/;
    SqlFilter = class {
      conditions = [];
      params = [];
      /** Réserve une place pour une valeur et renvoie son paramètre lié ($1, $2…). */
      bind(value) {
        this.params.push(value);
        return `$${this.params.length}`;
      }
      where(sql) {
        this.conditions.push(sql);
      }
      get clause() {
        return this.conditions.length > 0 ? `WHERE ${this.conditions.join(" AND ")}` : "";
      }
    };
  }
});

// shared/attendanceRules.ts
function hasAttendanceAnomaly(session2) {
  return session2.tabSwitches >= FLAG_AFTER_TAB_SWITCHES || session2.inactivityEvents >= FLAG_AFTER_INACTIVITY_EVENTS || session2.challengesFailed > 0;
}
function sessionEndStatus(session2) {
  if (session2.watchedSeconds < MIN_VALID_SESSION_SECONDS) return "invalid";
  return hasAttendanceAnomaly(session2) ? "flagged" : "valid";
}
function verifiedAfterPass(watchedSeconds, verifiedSeconds, verifiedUptoSeconds) {
  return verifiedSeconds + Math.max(0, watchedSeconds - verifiedUptoSeconds);
}
function isCaptureRequired(policy, passed) {
  if (policy === "all") return true;
  return policy === "anomaly" && !passed;
}
function challengeDelaySeconds(minSec, maxSec, random = Math.random) {
  const low = Math.max(0, Math.ceil(minSec));
  const span = Math.max(0, Math.floor(maxSec) - low);
  const draw = Math.min(1 - Number.EPSILON, Math.max(0, random()));
  return low + Math.floor(draw * (span + 1));
}
function isPresent(signals) {
  return signals.visible && signals.active && signals.camera;
}
function signalChanges(previous, next) {
  const before = { ...PRESENT_SIGNALS, ...previous };
  const events = [];
  let tabSwitches = 0;
  let inactivityEvents = 0;
  if (before.visible && !next.visible) {
    events.push("tab_hidden");
    tabSwitches += 1;
  } else if (!before.visible && next.visible) events.push("tab_visible");
  if (before.active && !next.active) {
    events.push("inactive");
    inactivityEvents += 1;
  } else if (!before.active && next.active) events.push("active");
  if (before.camera && !next.camera) events.push("camera_off");
  else if (!before.camera && next.camera) events.push("camera_on");
  return { events, tabSwitches, inactivityEvents };
}
var MIN_VALID_SESSION_SECONDS, FLAG_AFTER_TAB_SWITCHES, FLAG_AFTER_INACTIVITY_EVENTS, CHALLENGE_RESPONSE_SECONDS, CAPTURE_WINDOW_SECONDS, ATTENDANCE_CONSENT_KEY, ATTENDANCE_CONSENT_VERSION, PRESENT_SIGNALS;
var init_attendanceRules = __esm({
  "shared/attendanceRules.ts"() {
    "use strict";
    MIN_VALID_SESSION_SECONDS = 30;
    FLAG_AFTER_TAB_SWITCHES = 3;
    FLAG_AFTER_INACTIVITY_EVENTS = 2;
    CHALLENGE_RESPONSE_SECONDS = 30;
    CAPTURE_WINDOW_SECONDS = 60;
    ATTENDANCE_CONSENT_KEY = "attendance_webcam";
    ATTENDANCE_CONSENT_VERSION = "2026-12";
    PRESENT_SIGNALS = { visible: true, active: true, camera: true };
  }
});

// server/db/repositories/lessons.ts
function listModules(db, programId) {
  return db.many("SELECT * FROM modules WHERE program_id = $1 ORDER BY order_index ASC, id ASC", [
    programId
  ]);
}
function listLessons(db, programId) {
  return db.many(
    `SELECT ${LESSON_COLUMNS}, m.order_index AS module_order_index
     FROM lessons l JOIN modules m ON m.id = l.module_id
     WHERE m.program_id = $1
     ORDER BY m.order_index ASC, m.id ASC, l.order_index ASC, l.id ASC`,
    [programId]
  );
}
function findLesson(db, id) {
  return db.one(
    `SELECT ${LESSON_COLUMNS}, m.program_id, m.title AS module_title, m.sequential_unlock AS module_sequential_unlock
     FROM lessons l
     JOIN modules m ON m.id = l.module_id
     WHERE l.id = $1`,
    [id]
  );
}
async function watchedSecondsByLesson(db, userId, lessonIds) {
  const map = /* @__PURE__ */ new Map();
  const wanted = [...new Set(lessonIds)];
  if (wanted.length === 0) return map;
  const rows = await db.many(
    `SELECT lesson_id, SUM(watched_seconds)::int AS watched FROM attendance_sessions
     WHERE user_id = $1 AND lesson_id = ANY($2::bigint[]) AND status IN ('in_progress', 'valid', 'flagged')
     GROUP BY lesson_id`,
    [userId, wanted]
  );
  for (const row of rows) map.set(row.lesson_id, row.watched);
  return map;
}
function toRuleLesson(row) {
  return { id: row.id, kind: row.kind, auditAccessible: row.audit_accessible, status: row.status };
}
async function publishedLessonsByProgram(db, programIds) {
  const grouped = /* @__PURE__ */ new Map();
  const wanted = [...new Set(programIds)];
  if (wanted.length === 0) return grouped;
  const rows = await db.many(
    `SELECT m.program_id, l.id, l.audit_accessible AS "auditAccessible", l.kind
     FROM lessons l JOIN modules m ON m.id = l.module_id
     WHERE m.program_id = ANY($1::bigint[]) AND l.status = 'published'
     ORDER BY l.id ASC`,
    [wanted]
  );
  for (const { program_id, ...lesson2 } of rows) {
    grouped.set(program_id, [...grouped.get(program_id) ?? [], { ...lesson2, status: "published" }]);
  }
  return grouped;
}
async function trackingLessonsById(db, ids) {
  const lessons = /* @__PURE__ */ new Map();
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return lessons;
  const rows = await db.many(
    "SELECT id, kind, duration_minutes FROM lessons WHERE id = ANY($1::bigint[])",
    [wanted]
  );
  for (const row of rows) lessons.set(row.id, row);
  return lessons;
}
var LESSON_COLUMNS;
var init_lessons = __esm({
  "server/db/repositories/lessons.ts"() {
    "use strict";
    LESSON_COLUMNS = `l.id, l.module_id, l.order_index, l.title, l.kind, l.duration_minutes, l.audit_accessible,
  l.status, l.content_body, l.document_title, l.document_media_id, l.video_media_id, l.external_url,
  l.webinar_date, l.quiz_json, l.created_at, l.updated_at`;
  }
});

// server/errors.ts
var ApiError, badRequest, unauthorized, forbidden, notFound, conflict, conflictReason, locked, unprocessable, tooManyRequests, payloadTooLarge, providerUnavailable;
var init_errors = __esm({
  "server/errors.ts"() {
    "use strict";
    ApiError = class extends Error {
      status;
      code;
      details;
      constructor(status3, message, code = "ERROR", details) {
        super(message);
        this.name = "ApiError";
        this.status = status3;
        this.code = code;
        this.details = details;
      }
    };
    badRequest = (message, details) => new ApiError(400, message, "BAD_REQUEST", details);
    unauthorized = (message = "Authentification requise.") => new ApiError(401, message, "UNAUTHORIZED");
    forbidden = (message = "Acc\xE8s refus\xE9 : droits insuffisants pour cette action.") => new ApiError(403, message, "FORBIDDEN");
    notFound = (message = "Ressource introuvable.") => new ApiError(404, message, "NOT_FOUND");
    conflict = (message) => new ApiError(409, message, "CONFLICT");
    conflictReason = (message, reason) => new ApiError(409, message, "CONFLICT", { reason });
    locked = (message) => new ApiError(423, message, "LOCKED");
    unprocessable = (message, details) => new ApiError(422, message, "UNPROCESSABLE", details);
    tooManyRequests = (message, retryAfterSeconds) => new ApiError(429, message, "TOO_MANY_REQUESTS", retryAfterSeconds ? { retryAfterSeconds } : void 0);
    payloadTooLarge = (message = "Fichier trop volumineux.") => new ApiError(413, message, "PAYLOAD_TOO_LARGE");
    providerUnavailable = (message = "Un service ext\xE9rieur est indisponible. R\xE9essayez dans un instant.") => new ApiError(503, message, "PROVIDER_UNAVAILABLE");
  }
});

// server/services/attendance-consent.ts
async function hasAttendanceConsent(db, userId) {
  const row = await db.one(
    `SELECT granted FROM consents WHERE user_id = $1 AND consent_key = $2
     ORDER BY created_at DESC, id DESC LIMIT 1`,
    [userId, ATTENDANCE_CONSENT_KEY]
  );
  return row?.granted ?? false;
}
async function recordAttendanceConsent(db, user, accepted) {
  const recorded = await db.one(
    `INSERT INTO consents (user_id, consent_key, version, granted, ip_address, user_agent)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING created_at`,
    [user.id, ATTENDANCE_CONSENT_KEY, ATTENDANCE_CONSENT_VERSION, accepted, user.ip, user.userAgent]
  );
  if (!recorded) throw new Error("Enregistrement du consentement impossible.");
  return { given: accepted, recordedAt: recorded.created_at.toISOString() };
}
var init_attendance_consent = __esm({
  "server/services/attendance-consent.ts"() {
    "use strict";
    init_attendanceRules();
  }
});

// server/db/repositories/forum.ts
function forumStats(db, programId) {
  return db.one(
    `SELECT (SELECT COUNT(*)::int FROM forum_threads t WHERE t.program_id = $1 AND t.deleted_at IS NULL) AS threads,
              (SELECT COUNT(*)::int FROM forum_posts p JOIN forum_threads t ON t.id = p.thread_id
                WHERE t.program_id = $1 AND t.deleted_at IS NULL AND p.deleted_at IS NULL) AS posts`,
    [programId]
  ).then((row) => ({ threadCount: row?.threads ?? 0, postCount: row?.posts ?? 0 }));
}
function listThreads(db, programId, limit, offset) {
  return db.many(
    `SELECT t.id, t.program_id, t.author_id, t.title, t.is_pinned, t.is_locked, t.deleted_at, t.created_at,
            t.updated_at, ${AUTHOR_COLUMNS},
            (SELECT MAX(p.created_at) FROM forum_posts p WHERE p.thread_id = t.id AND p.deleted_at IS NULL) AS last_message_at,
            (SELECT COUNT(*)::int FROM forum_posts p WHERE p.thread_id = t.id AND p.deleted_at IS NULL) AS post_count
     FROM forum_threads t JOIN users a ON a.id = t.author_id
     WHERE t.program_id = $1 AND t.deleted_at IS NULL
     ORDER BY t.is_pinned DESC,
              COALESCE((SELECT MAX(p.created_at) FROM forum_posts p WHERE p.thread_id = t.id AND p.deleted_at IS NULL),
                       t.created_at) DESC,
              t.id DESC
     LIMIT $2 OFFSET $3`,
    [programId, limit, offset]
  );
}
function countThreads(db, programId) {
  return db.one(
    "SELECT COUNT(*)::int AS count FROM forum_threads WHERE program_id = $1 AND deleted_at IS NULL",
    [programId]
  ).then((row) => row?.count ?? 0);
}
function findThread(db, id) {
  return db.one("SELECT * FROM forum_threads WHERE id = $1", [id]);
}
function listPosts(db, threadId, limit, offset) {
  return db.many(
    `SELECT p.id, p.thread_id, p.author_id, p.parent_id, p.body, p.edited_at, p.deleted_at, p.created_at,
            ${REPLY_COUNT} AS reply_count, ${AUTHOR_COLUMNS}
     FROM forum_posts p JOIN users a ON a.id = p.author_id
     WHERE p.thread_id = $1
     ORDER BY p.created_at ASC, p.id ASC
     LIMIT $2 OFFSET $3`,
    [threadId, limit, offset]
  );
}
function countPosts(db, threadId) {
  return db.one("SELECT COUNT(*)::int AS count FROM forum_posts WHERE thread_id = $1", [threadId]).then((row) => row?.count ?? 0);
}
function findPost(db, id) {
  return db.one(
    `SELECT p.id, p.thread_id, p.author_id, p.parent_id, p.body, p.edited_at, p.deleted_at, p.deleted_by, p.created_at,
            ${REPLY_COUNT} AS reply_count, ${AUTHOR_COLUMNS}, t.program_id, t.deleted_at AS thread_deleted_at
     FROM forum_posts p
     JOIN forum_threads t ON t.id = p.thread_id
     JOIN users a ON a.id = p.author_id
     WHERE p.id = $1`,
    [id]
  );
}
async function programStaffIds(db, programId) {
  const rows = await db.many(
    `SELECT u.id FROM users u
     WHERE u.role IN ('admin', 'pedagogical_lead')
        OR u.id IN (SELECT pt.user_id FROM program_teachers pt WHERE pt.program_id = $1)`,
    [programId]
  );
  return new Set(rows.map((row) => row.id));
}
var AUTHOR_COLUMNS, REPLY_COUNT;
var init_forum = __esm({
  "server/db/repositories/forum.ts"() {
    "use strict";
    AUTHOR_COLUMNS = `a.id AS author_id, a.first_name AS author_first_name, a.last_name AS author_last_name,
  a.role AS author_role, a.teacher_title AS author_title, a.anonymized_at AS author_anonymized_at`;
    REPLY_COUNT = `(SELECT COUNT(*)::int FROM forum_posts r
  WHERE r.deleted_at IS NULL AND r.id <> p.id AND r.thread_id = p.thread_id
    AND (r.parent_id = p.id OR p.id = (SELECT MIN(f.id) FROM forum_posts f WHERE f.thread_id = p.thread_id)))`;
  }
});

// server/db/repositories/enrollments.ts
function findEnrollment(db, userId, programId) {
  return db.one("SELECT * FROM enrollments WHERE user_id = $1 AND program_id = $2", [userId, programId]);
}
function findEnrollmentById(db, id) {
  return db.one("SELECT * FROM enrollments WHERE id = $1", [id]);
}
function listEnrollments(db, userId) {
  return db.many("SELECT * FROM enrollments WHERE user_id = $1 ORDER BY created_at DESC, id DESC", [
    userId
  ]);
}
function searchEnrollments(db, filter) {
  const where = new SqlFilter();
  if (filter.programId) where.where(`e.program_id = ${where.bind(filter.programId)}`);
  if (filter.status) where.where(`e.status = ${where.bind(filter.status)}`);
  if (filter.search) {
    const like = where.bind(likePattern(filter.search));
    where.where(`(lower(u.first_name || ' ' || u.last_name) LIKE ${like} OR lower(u.email) LIKE ${like})`);
  }
  return db.many(
    `SELECT e.*, (u.first_name || ' ' || u.last_name) AS student_name, u.email AS student_email
     FROM enrollments e JOIN users u ON u.id = e.user_id
     ${where.clause}
     ORDER BY e.created_at DESC, e.id DESC
     LIMIT 500`,
    where.params
  );
}
async function completedLessonIds(db, enrollmentIds) {
  const map = /* @__PURE__ */ new Map();
  if (enrollmentIds.length === 0) return map;
  const rows = await db.many(
    `SELECT enrollment_id, lesson_id FROM lesson_completions
     WHERE enrollment_id = ANY($1::bigint[]) ORDER BY completed_at ASC, lesson_id ASC`,
    [enrollmentIds]
  );
  for (const row of rows) {
    const list2 = map.get(row.enrollment_id) ?? [];
    list2.push(row.lesson_id);
    map.set(row.enrollment_id, list2);
  }
  return map;
}
async function listInstallments(db, enrollmentIds) {
  const map = /* @__PURE__ */ new Map();
  if (enrollmentIds.length === 0) return map;
  const rows = await db.many(
    "SELECT * FROM installments WHERE enrollment_id = ANY($1::bigint[]) ORDER BY installment_index ASC",
    [enrollmentIds]
  );
  for (const row of rows) {
    const list2 = map.get(row.enrollment_id) ?? [];
    list2.push(row);
    map.set(row.enrollment_id, list2);
  }
  return map;
}
async function attendanceTotals(db, userIds) {
  const map = /* @__PURE__ */ new Map();
  const wanted = [...new Set(userIds)];
  if (wanted.length === 0) return map;
  const rows = await db.many(
    `SELECT user_id, program_id,
       COALESCE(SUM(watched_seconds), 0)::int AS watched_seconds,
       COALESCE(SUM(verified_seconds), 0)::int AS verified_seconds
     FROM attendance_sessions
     WHERE user_id = ANY($1::bigint[]) AND status IN ('in_progress', 'valid', 'flagged')
     GROUP BY user_id, program_id`,
    [wanted]
  );
  for (const row of rows) map.set(`${row.user_id}:${row.program_id}`, row);
  return map;
}
var init_enrollments = __esm({
  "server/db/repositories/enrollments.ts"() {
    "use strict";
    init_query_builder();
  }
});

// server/lib/slug.ts
function slugify(input) {
  return input.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80).replace(/-+$/g, "");
}
var init_slug = __esm({
  "server/lib/slug.ts"() {
    "use strict";
  }
});

// server/db/repositories/programs.ts
function searchTextOf(input) {
  return slugify(`${input.title} ${input.domain} ${input.level} ${input.summary.slice(0, 300)}`).replace(/-/g, " ");
}
async function teachersByProgram(db, programIds) {
  const map = /* @__PURE__ */ new Map();
  if (programIds.length === 0) return map;
  const rows = await db.many(
    `SELECT pt.program_id, u.id, u.first_name, u.last_name, u.teacher_title, pt.teaching_role, pt.is_main
     FROM program_teachers pt JOIN users u ON u.id = pt.user_id
     WHERE pt.program_id = ANY($1::bigint[])
     ORDER BY pt.is_main DESC, pt.sort_order ASC, u.last_name ASC`,
    [programIds]
  );
  for (const { program_id, ...teacher } of rows) {
    const list2 = map.get(program_id) ?? [];
    list2.push(teacher);
    map.set(program_id, list2);
  }
  return map;
}
async function nextCohortsByProgram(db, programIds) {
  const map = /* @__PURE__ */ new Map();
  if (programIds.length === 0) return map;
  const rows = await db.many(
    `SELECT DISTINCT ON (c.program_id) c.program_id, c.id, c.label, c.start_date, c.application_deadline
     FROM cohorts c
     WHERE c.program_id = ANY($1::bigint[]) AND c.start_date >= CURRENT_DATE
     ORDER BY c.program_id, c.start_date ASC`,
    [programIds]
  );
  for (const { program_id, ...cohort } of rows) map.set(program_id, cohort);
  return map;
}
async function imageUrlsByMedia(db, mediaIds) {
  const map = /* @__PURE__ */ new Map();
  const wanted = [...new Set(mediaIds.filter((id) => id !== null))];
  if (wanted.length === 0) return map;
  const rows = await db.many(
    "SELECT id, storage_path FROM media_assets WHERE id = ANY($1::bigint[])",
    [wanted]
  );
  for (const row of rows) {
    map.set(row.id, `/media/${row.storage_path.replace(/^public\//, "")}`);
  }
  return map;
}
async function withImageUrls(db, rows) {
  const urls = await imageUrlsByMedia(
    db,
    rows.map((row) => row.image_media_id).filter((id) => id !== null)
  );
  for (const row of rows) {
    row.image_url = row.image_media_id !== null && urls.get(row.image_media_id) || null;
  }
}
async function listPrograms(db, filter) {
  const sql = new SqlFilter();
  if (!filter.includeUnpublished) sql.where("p.is_published = TRUE");
  if (filter.type) sql.where(`p.type = ${sql.bind(filter.type)}`);
  if (filter.format) sql.where(`p.format = ${sql.bind(filter.format)}`);
  if (filter.domain) sql.where(`p.domain = ${sql.bind(filter.domain)}`);
  if (filter.level) sql.where(`p.level = ${sql.bind(filter.level)}`);
  if (filter.auditOnly) sql.where("p.audit_eligible = TRUE");
  if (filter.minPrice !== void 0) sql.where(`p.price_gnf >= ${sql.bind(filter.minPrice)}`);
  if (filter.maxPrice !== void 0) sql.where(`p.price_gnf <= ${sql.bind(filter.maxPrice)}`);
  if (filter.duration === "courte") sql.where("p.total_hours < 50");
  if (filter.duration === "moyenne") sql.where("p.total_hours >= 50 AND p.total_hours < 200");
  if (filter.duration === "longue") sql.where("p.total_hours >= 200");
  if (filter.q) {
    for (const word of searchTextOf({ title: filter.q, domain: "", level: "", summary: "" }).split(/\s+/).filter(Boolean).slice(0, 5)) {
      sql.where(`p.search_text LIKE ${sql.bind(likePattern(word))}`);
    }
  }
  const order = {
    relevance: "p.type ASC, p.id ASC",
    price_asc: "p.price_gnf ASC, p.title ASC",
    price_desc: "p.price_gnf DESC, p.title ASC",
    title: "p.title ASC"
  }[filter.sort];
  const rows = await db.many(
    `SELECT ${PROGRAM_COLUMNS}, COALESCE(s.lesson_count, 0) AS lesson_count
     FROM programs p
     LEFT JOIN (
       SELECT m.program_id, COUNT(*)::int AS lesson_count
       FROM lessons l JOIN modules m ON m.id = l.module_id
       WHERE l.status = 'published' GROUP BY m.program_id
     ) s ON s.program_id = p.id
     ${sql.clause}
     ORDER BY ${order}
     LIMIT ${sql.bind(filter.limit)} OFFSET ${sql.bind((filter.page - 1) * filter.limit)}`,
    sql.params
  );
  const total = await db.one(
    `SELECT COUNT(*)::int AS count FROM programs p ${sql.clause}`,
    sql.params.slice(0, -2)
  );
  return { rows, total: total?.count ?? 0 };
}
function findProgram(db, id) {
  return db.one(`SELECT ${PROGRAM_COLUMNS} FROM programs p WHERE p.id = $1`, [id]);
}
function findProgramBySlug(db, slug) {
  return db.one(
    `SELECT ${PROGRAM_COLUMNS} FROM programs p WHERE p.slug = $1 OR lower(p.code) = lower($1) LIMIT 1`,
    [slug]
  );
}
async function programsById(db, ids) {
  const map = /* @__PURE__ */ new Map();
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return map;
  const rows = await db.many(`SELECT ${PROGRAM_COLUMNS} FROM programs p WHERE p.id = ANY($1::bigint[])`, [
    wanted
  ]);
  for (const row of rows) map.set(row.id, row);
  return map;
}
async function uniqueSlug(db, title, code) {
  const base = slugify(title) || slugify(code) || "formation";
  let candidate = base;
  for (let suffix = 2; suffix < 100; suffix += 1) {
    const taken = await db.one("SELECT 1 FROM programs WHERE slug = $1", [candidate]);
    if (!taken) return candidate;
    candidate = `${base}-${suffix}`;
  }
  return `${base}-${slugify(code)}`;
}
function createProgramRow(db, values) {
  return insertRow(db, "programs", values, {
    jsonColumns: PROGRAM_JSON_COLUMNS,
    returning: PROGRAM_COLUMNS.replace(/\bp\./g, "")
  });
}
function updateProgramRow(db, id, values) {
  return updateRow(db, "programs", id, values, {
    jsonColumns: PROGRAM_JSON_COLUMNS,
    returning: PROGRAM_COLUMNS.replace(/\bp\./g, "")
  });
}
async function replaceProgramTeachers(db, programId, teacherIds) {
  await db.execute("DELETE FROM program_teachers WHERE program_id = $1", [programId]);
  for (const [index, userId] of [...new Set(teacherIds)].entries()) {
    await db.execute(
      `INSERT INTO program_teachers (program_id, user_id, is_main, sort_order, teaching_role)
       VALUES ($1, $2, $3, $4, '')`,
      [programId, userId, index === 0, index]
    );
  }
}
async function countValidTeachers(db, userIds) {
  if (userIds.length === 0) return 0;
  const row = await db.one(
    `SELECT COUNT(*)::int AS count FROM users
     WHERE id = ANY($1::bigint[]) AND role IN ('teacher', 'pedagogical_lead', 'admin') AND is_active`,
    [userIds]
  );
  return row?.count ?? 0;
}
async function countPublishedLessons(db, programId) {
  const row = await db.one(
    `SELECT COUNT(*)::int AS count FROM lessons l JOIN modules m ON m.id = l.module_id
     WHERE m.program_id = $1 AND l.status = 'published'`,
    [programId]
  );
  return row?.count ?? 0;
}
function listCohorts(db, programId) {
  return db.many(
    "SELECT id, label, start_date, application_deadline FROM cohorts WHERE program_id = $1 ORDER BY start_date ASC",
    [programId]
  );
}
function insertCohort(db, programId, input) {
  return insertRow(db, "cohorts", {
    program_id: programId,
    label: input.label,
    start_date: input.startDate,
    application_deadline: input.applicationDeadline ?? null
  });
}
async function deleteCohort(db, programId, cohortId) {
  const result = await db.execute("DELETE FROM cohorts WHERE id = $1 AND program_id = $2", [cohortId, programId]);
  return (result.rowCount ?? 0) > 0;
}
async function listAllPrograms(db) {
  const rows = await db.many(
    `SELECT ${PROGRAM_COLUMNS},
       (SELECT COUNT(*)::int FROM enrollments e WHERE e.program_id = p.id) AS enrolled_count,
       (SELECT COUNT(*)::int FROM lessons l JOIN modules m ON m.id = l.module_id
         WHERE m.program_id = p.id AND l.status = 'published') AS lesson_count
     FROM programs p ORDER BY p.is_published DESC, p.type ASC, p.id ASC`
  );
  await withImageUrls(db, rows);
  return rows;
}
async function listModuleOutlines(db, programId) {
  const modules = await db.many(
    `SELECT m.id, m.order_index, m.title, m.description, m.sequential_unlock
     FROM modules m WHERE m.program_id = $1 ORDER BY m.order_index ASC, m.id ASC`,
    [programId]
  );
  const lessons = await db.many(
    `SELECT l.id, l.module_id, l.order_index, l.title, l.kind, l.duration_minutes, l.audit_accessible, l.webinar_date
     FROM lessons l JOIN modules m ON m.id = l.module_id
     WHERE m.program_id = $1 AND l.status = 'published'
     ORDER BY l.order_index ASC, l.id ASC`,
    [programId]
  );
  const outline = [];
  for (const module of modules) {
    const moduleLessons = lessons.filter((lesson2) => lesson2.module_id === module.id);
    if (moduleLessons.length === 0) continue;
    outline.push({
      id: module.id,
      orderIndex: module.order_index,
      title: module.title,
      description: module.description,
      sequentialUnlock: module.sequential_unlock,
      lessons: moduleLessons.map((lesson2) => ({
        id: lesson2.id,
        moduleId: lesson2.module_id,
        orderIndex: lesson2.order_index,
        title: lesson2.title,
        kind: lesson2.kind,
        durationMinutes: lesson2.duration_minutes,
        auditAccessible: lesson2.audit_accessible,
        webinarDate: lesson2.webinar_date
      }))
    });
  }
  return outline;
}
async function catalogFacets(db) {
  const rows = await db.many(
    "SELECT domain, level, price_gnf FROM programs WHERE is_published"
  );
  const sort = (a, b) => a.localeCompare(b, "fr");
  return {
    domains: [...new Set(rows.map((row) => row.domain))].sort(sort),
    levels: [...new Set(rows.map((row) => row.level))].sort(sort),
    maxPriceGnf: rows.reduce((max, row) => Math.max(max, row.price_gnf), 0)
  };
}
var PROGRAM_JSON_COLUMNS, PROGRAM_COLUMNS;
var init_programs = __esm({
  "server/db/repositories/programs.ts"() {
    "use strict";
    init_query_builder();
    init_slug();
    PROGRAM_JSON_COLUMNS = ["objectives_json", "semesters_json", "internships_json", "practicals_json"];
    PROGRAM_COLUMNS = `p.id, p.code, p.slug, p.title, p.type, p.domain, p.level, p.format, p.format_label,
  p.duration_label, p.total_hours, p.price_gnf, p.application_fee_gnf, p.registration_fee_gnf,
  p.audit_eligible, p.audit_days, p.is_published, p.image_media_id, p.summary, p.objectives_json,
  p.semesters_json, p.internships_json, p.practicals_json, p.prerequisites, p.schedule_label,
  p.min_attendance_percent, p.created_at, p.updated_at`;
  }
});

// server/lib/serializers.ts
function asObjects(value, keys) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item !== "object" || item === null) return [];
    const record = item;
    const built = {};
    for (const key2 of keys) {
      const raw = record[key2];
      built[key2] = typeof raw === "number" ? String(raw) : asString(raw);
    }
    return [built];
  });
}
function toTeacherDto(row) {
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    title: row.teacher_title,
    teachingRole: row.teaching_role,
    isMain: row.is_main
  };
}
function toCohortDto(row) {
  return {
    id: row.id,
    label: row.label,
    startDate: isoDate(row.start_date) ?? "",
    applicationDeadline: isoDate(row.application_deadline)
  };
}
function toProgramDto(row, extras) {
  return {
    id: row.id,
    code: row.code,
    slug: row.slug,
    title: row.title,
    type: row.type,
    domain: row.domain,
    level: row.level,
    format: row.format,
    formatLabel: row.format_label,
    durationLabel: row.duration_label,
    totalHours: row.total_hours,
    priceGnf: row.price_gnf,
    applicationFeeGnf: row.application_fee_gnf,
    registrationFeeGnf: row.registration_fee_gnf,
    auditEligible: row.audit_eligible,
    auditDays: row.audit_days,
    imageUrl: row.image_url,
    summary: row.summary,
    objectives: asStringList(row.objectives_json),
    semesters: toSemesters(row.semesters_json),
    internships: toInternships(row.internships_json),
    practicals: toPracticals(row.practicals_json),
    prerequisites: row.prerequisites,
    scheduleLabel: row.schedule_label,
    minAttendancePercent: row.min_attendance_percent,
    teachers: extras.teachers.map(toTeacherDto),
    nextCohort: extras.nextCohort ? toCohortDto(extras.nextCohort) : null
  };
}
function toProgramAdminDto(row, extras) {
  return {
    ...toProgramDto(row, extras),
    isPublished: row.is_published,
    createdAt: isoDate(row.created_at) ?? "",
    updatedAt: isoDate(row.updated_at) ?? "",
    enrolledCount: row.enrolled_count ?? 0,
    lessonCount: row.lesson_count ?? 0
  };
}
function displayName(row) {
  if (row.anonymized_at) return "Compte supprim\xE9";
  return `${row.first_name} ${row.last_name}`.trim();
}
var isoDate, asString, asStringList, SEMESTER_KEYS, INTERNSHIP_KEYS, PRACTICAL_KEYS, toSemesters, toInternships, toPracticals;
var init_serializers = __esm({
  "server/lib/serializers.ts"() {
    "use strict";
    isoDate = (value) => value === null || value === void 0 ? null : new Date(value).toISOString();
    asString = (value, fallback = "") => typeof value === "string" ? value : fallback;
    asStringList = (value) => Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
    SEMESTER_KEYS = ["semester", "focus", "credits"];
    INTERNSHIP_KEYS = ["title", "duration", "requirement"];
    PRACTICAL_KEYS = ["title", "location", "dates", "supervisor"];
    toSemesters = (value) => asObjects(value, SEMESTER_KEYS).map((item) => ({
      semester: item.semester,
      focus: item.focus,
      credits: Number(item.credits) || 0
    }));
    toInternships = (value) => asObjects(value, INTERNSHIP_KEYS).map((item) => ({
      title: item.title,
      duration: item.duration,
      requirement: item.requirement
    }));
    toPracticals = (value) => asObjects(value, PRACTICAL_KEYS).map((item) => ({
      title: item.title,
      location: item.location,
      dates: item.dates,
      supervisor: item.supervisor
    }));
  }
});

// server/services/audit-log.ts
async function logAudit(db, entry) {
  await db.execute(
    `INSERT INTO audit_logs (actor_id, action, target_type, target_id, details_json, ip_address, created_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, now())`,
    [
      entry.actorId ?? null,
      entry.action,
      entry.targetType ?? "",
      entry.targetId === void 0 || entry.targetId === null ? "" : String(entry.targetId),
      JSON.stringify(entry.details ?? {}),
      entry.ip ?? ""
    ]
  );
}
var init_audit_log = __esm({
  "server/services/audit-log.ts"() {
    "use strict";
  }
});

// server/services/enrollments.ts
async function startAuditEnrollment(db, userId, program) {
  if (!program.is_published) throw notFound("Formation introuvable.");
  if (!program.audit_eligible) {
    throw badRequest("Cette formation n\u2019ouvre pas de voie d\u2019audit libre.");
  }
  if (await findEnrollment(db, userId, program.id)) {
    throw conflict("Vous \xEAtes d\xE9j\xE0 inscrit \xE0 cette formation.");
  }
  const now = Date.now();
  return db.tx(async (tx) => {
    await tx.execute("SELECT id FROM users WHERE id = $1 FOR UPDATE", [userId]);
    if (await findEnrollment(tx, userId, program.id)) {
      throw conflict("Vous \xEAtes d\xE9j\xE0 inscrit \xE0 cette formation.");
    }
    const enrollment = await insertRow(tx, "enrollments", {
      user_id: userId,
      program_id: program.id,
      track: "audit",
      status: "active",
      payment_plan: "full",
      audit_started_at: new Date(now),
      audit_expires_at: new Date(now + program.audit_days * 864e5),
      progress_percent: 0
    });
    await tx.execute(
      `UPDATE users SET academic_status = 'auditeur', updated_at = now()
       WHERE id = $1 AND academic_status IN ('prospect', 'candidat')`,
      [userId]
    );
    return enrollment;
  });
}
async function activateCertifiedEnrollment(tx, params) {
  const { userId, program, plan, paymentId, settings } = params;
  const existing = await findEnrollment(tx, userId, program.id);
  let enrollment;
  if (existing) {
    const updated = await updateRow(tx, "enrollments", existing.id, {
      track: "certified",
      status: existing.status === "completed" ? "completed" : "active",
      payment_plan: plan,
      audit_started_at: null,
      audit_expires_at: null,
      blocked_reason: null
    });
    if (!updated) throw notFound("Inscription introuvable.");
    enrollment = updated;
  } else {
    enrollment = await insertRow(tx, "enrollments", {
      user_id: userId,
      program_id: program.id,
      track: "certified",
      status: "active",
      payment_plan: plan,
      progress_percent: 0
    });
  }
  await tx.execute(
    `UPDATE users SET academic_status = 'etudiant_admis', updated_at = now()
     WHERE id = $1 AND academic_status IN ('prospect', 'candidat', 'auditeur')`,
    [userId]
  );
  await refreshProgress(tx, enrollment.id);
  if (plan === "installments") {
    await tx.execute("UPDATE installments SET status = 'cancelled' WHERE enrollment_id = $1 AND status = 'pending'", [
      enrollment.id
    ]);
    const schedule = buildInstallmentSchedule(program.price_gnf, Date.now(), settings.installmentsDueDays);
    for (const line of schedule) {
      const isFirst = line.index === 1;
      await insertRow(tx, "installments", {
        enrollment_id: enrollment.id,
        user_id: userId,
        program_id: program.id,
        installment_index: line.index,
        label: line.label,
        amount_gnf: line.amountGnf,
        due_at: new Date(line.dueDateIso),
        status: isFirst ? "paid" : "pending",
        paid_at: isFirst ? /* @__PURE__ */ new Date() : null,
        payment_id: isFirst ? paymentId : null
      });
    }
  }
  return { enrollment, created: !existing };
}
async function refreshEnrollmentBlocking(tx, enrollmentId, settings) {
  const row = await tx.one("SELECT * FROM enrollments WHERE id = $1 FOR UPDATE", [enrollmentId]);
  if (!row) throw notFound("Inscription introuvable.");
  if (row.track !== "certified") return row;
  const pending = await tx.many(
    "SELECT * FROM installments WHERE enrollment_id = $1 AND status = 'pending' ORDER BY installment_index",
    [enrollmentId]
  );
  const result = computeInstallmentAccessBlocked(
    pending.map((installment) => ({ status: installment.status, dueDateIso: installment.due_at.toISOString() })),
    settings.installmentGraceDays,
    Date.now()
  );
  const values = {};
  if (result.blocked && row.status === "active") {
    values.status = "blocked_payment";
    values.blocked_reason = "late_installment";
  } else if (!result.blocked && row.status === "blocked_payment" && row.blocked_reason === "late_installment") {
    values.status = "active";
    values.blocked_reason = null;
  }
  if (Object.keys(values).length === 0) return row;
  const updated = await updateRow(tx, "enrollments", enrollmentId, values);
  if (!updated) throw notFound("Inscription introuvable.");
  return updated;
}
async function setManualEnrollmentBlock(db, enrollmentId, input, actor2) {
  const comment = input.comment?.trim() || null;
  if (input.blocked && !comment) {
    throw badRequest("Le motif de la suspension est requis : il est consign\xE9 au journal.");
  }
  const settings = await getSettings(db);
  const result = await db.tx(async (tx) => {
    const row = await tx.one("SELECT * FROM enrollments WHERE id = $1 FOR UPDATE", [enrollmentId]);
    if (!row) throw notFound("Inscription introuvable.");
    if (row.track !== "certified") {
      throw badRequest("Seule une inscription certifiante peut \xEAtre suspendue pour motif financier.");
    }
    if (input.blocked) {
      if (row.status === "blocked_payment" && row.blocked_reason === "manual") {
        throw conflict("Cette inscription est d\xE9j\xE0 suspendue.");
      }
      if (row.status === "archived" || row.status === "completed") {
        throw conflict("Cette inscription est close : elle ne peut plus \xEAtre suspendue.");
      }
      const updated2 = await updateRow(tx, "enrollments", enrollmentId, {
        status: "blocked_payment",
        blocked_reason: "manual"
      });
      if (!updated2) throw notFound("Inscription introuvable.");
      return { enrollment: updated2, action: "enrollment.block", stillBlocked: true };
    }
    if (row.status !== "blocked_payment" || row.blocked_reason !== "manual") {
      throw conflict("Cette inscription n\u2019est pas suspendue manuellement.");
    }
    const pending = await tx.many(
      "SELECT * FROM installments WHERE enrollment_id = $1 AND status = 'pending'",
      [enrollmentId]
    );
    const late = computeInstallmentAccessBlocked(
      pending.map((installment) => ({ status: installment.status, dueDateIso: installment.due_at.toISOString() })),
      settings.installmentGraceDays,
      Date.now()
    );
    const updated = await updateRow(
      tx,
      "enrollments",
      enrollmentId,
      late.blocked ? { blocked_reason: "late_installment" } : { status: "active", blocked_reason: null }
    );
    if (!updated) throw notFound("Inscription introuvable.");
    return { enrollment: updated, action: "enrollment.unblock", stillBlocked: late.blocked };
  });
  await logAudit(db, {
    actorId: actor2.id,
    action: result.action,
    targetType: "enrollment",
    targetId: enrollmentId,
    details: { comment, stillBlocked: result.stillBlocked, status: result.enrollment.status },
    ip: actor2.ip
  });
  return result;
}
async function resolveEnrollmentAccess(db, userId, program) {
  const enrollment = await findEnrollment(db, userId, program.id);
  if (!enrollment) return { enrollment: null, granted: "none", blocked: null };
  if (enrollment.track === "audit" && enrollment.audit_started_at) {
    const audit = computeAuditStatus(enrollment.audit_started_at.toISOString(), program.audit_days, Date.now());
    if (audit.isExpired) return { enrollment, granted: "audit", blocked: "audit_expired" };
    return { enrollment, granted: "audit", blocked: null };
  }
  if (enrollment.status === "blocked_payment") {
    return { enrollment, granted: "certified", blocked: "payment" };
  }
  if (enrollment.status === "archived") {
    return { enrollment, granted: "certified", blocked: "archived" };
  }
  return { enrollment, granted: "certified", blocked: null };
}
function auditInfoOf(row, auditDays) {
  if (row.track !== "audit" || !row.audit_started_at) return null;
  const startedAt = row.audit_started_at.toISOString();
  const status3 = computeAuditStatus(startedAt, auditDays, Date.now());
  return {
    isActive: status3.isActive,
    isExpired: status3.isExpired,
    daysRemaining: status3.daysRemaining,
    startedAt,
    endsAt: status3.expiresAtIso
  };
}
function toInstallmentDto(row, graceDays) {
  const dueMs = row.due_at.getTime();
  const daysLate = Math.max(0, Math.floor((Date.now() - dueMs) / 864e5));
  return {
    id: row.id,
    index: row.installment_index,
    label: row.label,
    amountGnf: row.amount_gnf,
    dueAt: row.due_at.toISOString(),
    status: row.status,
    paidAt: row.paid_at ? row.paid_at.toISOString() : null,
    daysLate,
    beyondGrace: row.status === "pending" && Date.now() - dueMs > graceDays * 864e5
  };
}
async function toEnrollmentDtos(db, userId, rows, settings) {
  const programs = await programsById(
    db,
    rows.map((row) => row.program_id)
  );
  const ids = rows.map((row) => row.id);
  const [completed, installments, attendance2, published] = await Promise.all([
    completedLessonIds(db, ids),
    listInstallments(db, ids),
    attendanceTotals(db, [userId]),
    publishedLessonsByProgram(
      db,
      rows.map((row) => row.program_id)
    )
  ]);
  return rows.map((row) => {
    const program = programs.get(row.program_id);
    const audit = auditInfoOf(row, program?.audit_days ?? settings.auditDefaultDays);
    const status3 = audit?.isExpired ? "audit_expired" : row.status;
    const totals = attendance2.get(`${row.user_id}:${row.program_id}`);
    const completedLessonIds2 = completed.get(row.id) ?? [];
    return {
      id: row.id,
      programId: row.program_id,
      programTitle: program?.title ?? "Formation supprim\xE9e",
      programCode: program?.code ?? "\u2014",
      programSlug: program?.slug ?? "",
      programType: program?.type ?? "cursus",
      track: row.track,
      status: status3,
      blockedReason: status3 === "blocked_payment" ? LATE_REASONS[row.blocked_reason === "manual" ? 1 : 0] : status3 === "audit_expired" ? "Votre p\xE9riode d\u2019audit libre est termin\xE9e. Passez en voie certifiante pour conserver votre progression." : null,
      paymentPlan: row.payment_plan,
      // Toujours recalculée : l’ajout ou le retrait d’une leçon change la part terminée.
      progressPercent: progressOf(row, completedLessonIds2, published.get(row.program_id) ?? []),
      attendancePercent: computeAttendancePercent(totals?.verified_seconds ?? 0, totals?.watched_seconds ?? 0),
      completedLessonIds: completedLessonIds2,
      audit,
      installments: (installments.get(row.id) ?? []).map(
        (installment) => toInstallmentDto(installment, settings.installmentGraceDays)
      ),
      totalHours: program?.total_hours ?? 0,
      minAttendancePercent: program?.min_attendance_percent ?? 75,
      createdAt: row.created_at.toISOString(),
      completedAt: row.completed_at ? row.completed_at.toISOString() : null
    };
  });
}
function progressOf(enrollment, completedLessonIds2, publishedLessons) {
  const open = new Set(
    publishedLessons.filter((lesson2) => isLessonOpenToTrack(lesson2, enrollment.track)).map((lesson2) => lesson2.id)
  );
  return computeProgressPercent(completedLessonIds2.filter((id) => open.has(id)).length, open.size);
}
async function refreshProgress(tx, enrollmentId) {
  const row = await findEnrollmentById(tx, enrollmentId);
  if (!row) throw notFound("Inscription introuvable.");
  const [completed, published] = await Promise.all([
    completedLessonIds(tx, [enrollmentId]),
    publishedLessonsByProgram(tx, [row.program_id])
  ]);
  const percent = progressOf(row, completed.get(enrollmentId) ?? [], published.get(row.program_id) ?? []);
  if (percent !== row.progress_percent) {
    await tx.execute("UPDATE enrollments SET progress_percent = $2 WHERE id = $1", [enrollmentId, percent]);
  }
  return percent;
}
var LATE_REASONS;
var init_enrollments2 = __esm({
  "server/services/enrollments.ts"() {
    "use strict";
    init_academicRules();
    init_settings2();
    init_query_builder();
    init_enrollments();
    init_lessons();
    init_programs();
    init_errors();
    init_audit_log();
    LATE_REASONS = [
      "Votre acc\xE8s est suspendu : une \xE9ch\xE9ance de scolarit\xE9 d\xE9passe le d\xE9lai de gr\xE2ce. R\xE9gularisez votre situation pour retrouver vos cours.",
      "Acc\xE8s suspendu par le service financier. Contactez la scolarit\xE9 pour r\xE9gulariser votre situation."
    ];
  }
});

// server/services/room.ts
var room_exports = {};
__export(room_exports, {
  assertLessonUnlocked: () => assertLessonUnlocked,
  buildRoom: () => buildRoom,
  isProgramStaff: () => isProgramStaff,
  nextOpenLessonId: () => nextOpenLessonId,
  planOpenLessons: () => planOpenLessons,
  requireActiveEnrollment: () => requireActiveEnrollment,
  resolveLessonContext: () => resolveLessonContext,
  resolveRoomAccess: () => resolveRoomAccess,
  roomDenied: () => roomDenied,
  watchRequirementOf: () => watchRequirementOf
});
async function isProgramStaff(db, user, programId) {
  if (user.role === "admin" || user.role === "pedagogical_lead") return true;
  if (user.role !== "teacher") return false;
  const attached = await db.one("SELECT 1 FROM program_teachers WHERE program_id = $1 AND user_id = $2", [
    programId,
    user.id
  ]);
  return attached !== null;
}
function denialOf(access) {
  if (!access.enrollment) return "not_enrolled";
  if (access.blocked === "audit_expired") return "audit_expired";
  if (access.blocked === "payment") return "payment_blocked";
  if (access.blocked === "archived") return "archived";
  return null;
}
async function requireActiveEnrollment(db, user, program) {
  const access = await resolveEnrollmentAccess(db, user.id, program);
  const denial = denialOf(access);
  if (denial || !access.enrollment) throw roomDenied(denial ?? "not_enrolled");
  return access.enrollment;
}
async function resolveRoomAccess(db, user, program) {
  if (await isProgramStaff(db, user, program.id)) return { viewer: "staff" };
  if (!program.is_published && !await findEnrollment(db, user.id, program.id)) {
    throw notFound("Formation introuvable.");
  }
  return { viewer: "student", enrollment: await requireActiveEnrollment(db, user, program) };
}
function planOpenLessons(moduleRows, lessonRows, track, completedLessonIds2) {
  const plan = [];
  for (const module of moduleRows) {
    const open = lessonRows.filter(
      (lesson2) => lesson2.module_id === module.id && isLessonOpenToTrack(toRuleLesson(lesson2), track)
    );
    const openLessonIdsOfModule = open.map((lesson2) => lesson2.id);
    for (const lesson2 of open) {
      plan.push({
        module,
        lesson: lesson2,
        lockedReason: lessonLockReason({
          lesson: toRuleLesson(lesson2),
          track,
          moduleSequentialUnlock: module.sequential_unlock,
          openLessonIdsOfModule,
          completedLessonIds: completedLessonIds2
        })
      });
    }
  }
  return plan;
}
async function nextOpenLessonId(db, programId, track, completedLessonIds2) {
  const completed = new Set(completedLessonIds2);
  const plan = planOpenLessons(
    await listModules(db, programId),
    await listLessons(db, programId),
    track,
    completed
  );
  return plan.find((item) => !completed.has(item.lesson.id) && item.lockedReason === null)?.lesson.id ?? null;
}
function watchRequirementOf(rule, durationMinutes, settings) {
  return rule === "watch" ? requiredWatchSeconds(durationMinutes, settings.lessonWatchRatioPercent) : 0;
}
async function resolveLessonContext(db, user, lessonId) {
  const lesson2 = await findLesson(db, lessonId);
  if (!lesson2) throw notFound("Le\xE7on introuvable.");
  const program = await findProgram(db, lesson2.program_id);
  if (!program) throw notFound("Formation introuvable.");
  const access = await resolveRoomAccess(db, user, program);
  const track = access.viewer === "student" ? access.enrollment.track : "certified";
  if (lesson2.status !== "published" && access.viewer !== "staff") throw notFound("Le\xE7on introuvable.");
  const open = access.viewer === "staff" || lesson2.status === "published" && isLessonOpenToTrack(toRuleLesson(lesson2), track);
  const completed = new Set(
    access.viewer === "student" ? (await completedLessonIds(db, [access.enrollment.id])).get(access.enrollment.id) ?? [] : []
  );
  const settings = await getSettings(db);
  const rule = lessonCompletionRule(lesson2.kind);
  let lockedReason = null;
  if (open && access.viewer === "student") {
    const plan = planOpenLessons(
      await listModules(db, program.id),
      await listLessons(db, program.id),
      track,
      completed
    );
    lockedReason = plan.find((item) => item.lesson.id === lesson2.id)?.lockedReason ?? null;
  }
  return {
    user,
    program,
    lesson: lesson2,
    access,
    track,
    open,
    lockedReason,
    completed: completed.has(lesson2.id),
    completedLessonIds: completed,
    rule,
    watchedSeconds: open && access.viewer === "student" ? (await watchedSecondsByLesson(db, user.id, [lesson2.id])).get(lesson2.id) ?? 0 : 0,
    requiredSeconds: watchRequirementOf(rule, lesson2.duration_minutes, settings),
    heartbeatIntervalSec: settings.heartbeatIntervalSec
  };
}
function assertLessonUnlocked(context) {
  if (!context.open) throw notFound("Le\xE7on introuvable.");
  if (context.lockedReason) {
    throw new ApiError(423, LOCK_MESSAGES[context.lockedReason], "LESSON_LOCKED", { reason: context.lockedReason });
  }
}
async function buildRoom(db, user, program, access) {
  const [moduleRows, lessonRows, settings, teachers, stats] = await Promise.all([
    listModules(db, program.id),
    listLessons(db, program.id),
    getSettings(db),
    teachersByProgram(db, [program.id]),
    forumStats(db, program.id)
  ]);
  const enrollment = access.viewer === "student" ? access.enrollment : null;
  const track = enrollment?.track ?? "certified";
  const completed = new Set(
    enrollment ? (await completedLessonIds(db, [enrollment.id])).get(enrollment.id) ?? [] : []
  );
  const watched = await watchedSecondsByLesson(
    db,
    user.id,
    enrollment ? lessonRows.map((lesson2) => lesson2.id) : []
  );
  const plan = planOpenLessons(moduleRows, lessonRows, track, completed).map(
    (item) => access.viewer === "staff" ? { ...item, lockedReason: null } : item
  );
  const modules = [];
  for (const item of plan) {
    const last = modules.at(-1);
    if (!last || last.id !== item.module.id) {
      modules.push({
        id: item.module.id,
        orderIndex: item.module.order_index,
        title: item.module.title,
        description: item.module.description,
        sequentialUnlock: item.module.sequential_unlock,
        lessons: []
      });
    }
    const { lesson: lesson2 } = item;
    modules.at(-1).lessons.push({
      id: lesson2.id,
      moduleId: item.module.id,
      orderIndex: lesson2.order_index,
      title: lesson2.title,
      kind: lesson2.kind,
      durationMinutes: lesson2.duration_minutes,
      auditAccessible: lesson2.audit_accessible,
      completed: completed.has(lesson2.id),
      lockedReason: item.lockedReason,
      watchedSeconds: watched.get(lesson2.id) ?? 0,
      requiredSeconds: watchRequirementOf(lessonCompletionRule(lesson2.kind), lesson2.duration_minutes, settings),
      hasDocument: lesson2.document_media_id !== null,
      hasVideo: lesson2.video_media_id !== null,
      externalUrl: lesson2.external_url,
      webinarDate: lesson2.webinar_date
    });
  }
  const openLessons = modules.flatMap((module) => module.lessons);
  const enrollmentDtos = enrollment ? await toEnrollmentDtos(db, user.id, [enrollment], settings) : [];
  return {
    program: {
      id: program.id,
      code: program.code,
      slug: program.slug,
      title: program.title,
      type: program.type,
      totalHours: program.total_hours,
      minAttendancePercent: program.min_attendance_percent,
      teachers: (teachers.get(program.id) ?? []).map(toTeacherDto)
    },
    viewer: access.viewer,
    enrollment: enrollmentDtos[0] ?? null,
    modules,
    progressPercent: computeProgressPercent(
      openLessons.filter((lesson2) => lesson2.completed).length,
      openLessons.length
    ),
    nextLessonId: openLessons.find((lesson2) => !lesson2.completed && lesson2.lockedReason === null)?.id ?? null,
    settings: {
      heartbeatIntervalSec: settings.heartbeatIntervalSec,
      lessonWatchRatioPercent: settings.lessonWatchRatioPercent
    },
    // L'interface ne demande l'accord au contrôle d'assiduité qu'à qui ne l'a pas encore donné.
    attendanceConsent: enrollment ? await hasAttendanceConsent(db, user.id) : true,
    forum: { threadCount: stats.threadCount, postCount: stats.postCount }
  };
}
var DENIALS, roomDenied, LOCK_MESSAGES;
var init_room = __esm({
  "server/services/room.ts"() {
    "use strict";
    init_academicRules();
    init_forum();
    init_enrollments();
    init_lessons();
    init_lessons();
    init_programs();
    init_settings2();
    init_errors();
    init_serializers();
    init_attendance_consent();
    init_enrollments2();
    DENIALS = {
      not_enrolled: {
        status: 403,
        code: "ENROLLMENT_REQUIRED",
        message: "Vous devez \xEAtre inscrit \xE0 cette formation pour acc\xE9der \xE0 la salle de cours."
      },
      audit_expired: {
        status: 423,
        code: "ACCESS_SUSPENDED",
        message: "Votre p\xE9riode d\u2019audit libre est termin\xE9e. Passez en voie certifiante pour conserver votre progression."
      },
      payment_blocked: {
        status: 423,
        code: "ACCESS_SUSPENDED",
        message: "Votre acc\xE8s est suspendu : r\xE9gularisez votre situation depuis votre espace personnel."
      },
      archived: {
        status: 423,
        code: "ACCESS_SUSPENDED",
        message: "Cette inscription est archiv\xE9e : l\u2019acc\xE8s au cours est ferm\xE9."
      }
    };
    roomDenied = (reason) => {
      const denial = DENIALS[reason];
      return new ApiError(denial.status, denial.message, denial.code, { reason });
    };
    LOCK_MESSAGES = {
      previous_incomplete: "Terminez d\u2019abord les le\xE7ons pr\xE9c\xE9dentes de ce module.",
      audit_locked: "Cette le\xE7on est r\xE9serv\xE9e \xE0 la voie certifiante.",
      quiz_in_audit: "Les auto-\xE9valuations ne sont pas incluses dans la voie d\u2019audit libre."
    };
  }
});

// server/email/queue.ts
import { waitUntil } from "@vercel/functions";

// server/config.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
var projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const envFile of [".env.local", ".env"]) {
  const envPath = path.join(projectRoot, envFile);
  if (fs.existsSync(envPath)) {
    try {
      process.loadEnvFile(envPath);
    } catch {
    }
  }
}
var int = (fallback) => z.coerce.number().int().default(fallback);
var ConfigSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_MODE: z.enum(["demo", "production"]).default("production"),
  PORT: int(3e3).pipe(z.number().int().min(1).max(65535)),
  HOST: z.string().default("127.0.0.1"),
  APP_URL: z.string().url().optional(),
  APP_NAME: z.string().default("Universit\xE9 Valmont"),
  TRUST_PROXY: z.string().default("loopback"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  DATA_DIR: z.string().min(1).optional(),
  DATABASE_URL: z.string().min(1).optional(),
  EMBEDDED_PG_PORT: int(54329).pipe(z.number().int().min(1024).max(65535)),
  FFMPEG_PATH: z.string().min(1).optional(),
  AUTH_SESSION_SECRET: z.string().min(32).optional(),
  DATA_ENCRYPTION_KEY: z.string().min(32).optional(),
  CERTIFICATE_SIGNING_KEY: z.string().min(32).optional(),
  RESEND_API_KEY: z.string().min(1).optional(),
  RESEND_FROM_EMAIL: z.string().default("Universit\xE9 Valmont <scolarite@universite-valmont.edu>"),
  RESEND_WEBHOOK_SECRET: z.string().min(1).optional(),
  // Secret du endpoint de cron (Authorization: Bearer, envoyé par la plateforme Vercel).
  CRON_SECRET: z.string().min(16).optional(),
  // Connexions simultanées du pool par instance (2 conseillé en serverless).
  DB_POOL_MAX: int(10).pipe(z.number().int().min(1).max(50)),
  // Base publique du magasin Blob (images servies en CDN) ; ex. https://xxx.public.blob.vercel-storage.com
  BLOB_PUBLIC_BASE_URL: z.string().url().optional(),
  PAYMENT_PROVIDER: z.enum(["sandbox", "bank_only", "stripe"]).default("sandbox"),
  STRIPE_SECRET_KEY: z.string().min(1).optional(),
  STRIPE_WEBHOOK_SECRET: z.string().min(1).optional(),
  SANDBOX_WEBHOOK_SECRET: z.string().min(32).optional(),
  ENABLE_API_DOCS: z.enum(["true", "false"]).default("false").transform((value) => value === "true")
});
function systemDataHome() {
  return process.env.LOCALAPPDATA ?? path.join(os.homedir(), ".local", "share");
}
function defaultDataDir() {
  return path.join(systemDataHome(), "universite-valmont");
}
function load() {
  const env = { ...process.env, DATA_DIR: process.env.DATA_DIR ?? defaultDataDir() };
  const parsed = ConfigSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `${issue.path.join(".") || "configuration"} : ${issue.message}`);
    throw new Error(`Configuration invalide.
${details.join("\n")}`);
  }
  const config2 = parsed.data;
  if (config2.NODE_ENV === "production") {
    const problems = [];
    if (config2.APP_MODE === "demo") problems.push("APP_MODE=demo est interdit en production.");
    if (config2.PAYMENT_PROVIDER === "sandbox") {
      problems.push("PAYMENT_PROVIDER=sandbox est interdit en production (utiliser stripe ou bank_only).");
    }
    if (!config2.APP_URL) problems.push("APP_URL (adresse publique du site) est obligatoire en production.");
    if (!config2.DATABASE_URL) problems.push("DATABASE_URL est obligatoire en production (PostgreSQL).");
    if (!config2.AUTH_SESSION_SECRET) problems.push("AUTH_SESSION_SECRET est obligatoire en production.");
    if (!config2.DATA_ENCRYPTION_KEY) problems.push("DATA_ENCRYPTION_KEY est obligatoire en production.");
    if (!config2.CERTIFICATE_SIGNING_KEY) problems.push("CERTIFICATE_SIGNING_KEY est obligatoire en production.");
    if (problems.length > 0) {
      throw new Error(`D\xE9marrage refus\xE9 en production :
${problems.map((p) => `- ${p}`).join("\n")}`);
    }
  }
  if (config2.PAYMENT_PROVIDER === "stripe") {
    const problems = [];
    if (!config2.STRIPE_SECRET_KEY?.startsWith("sk_")) {
      problems.push("STRIPE_SECRET_KEY doit \xEAtre la clef secr\xE8te Stripe (d\xE9butant par sk_).");
    }
    if (!config2.STRIPE_WEBHOOK_SECRET?.startsWith("whsec_")) {
      problems.push("STRIPE_WEBHOOK_SECRET doit \xEAtre le secret de notification Stripe (d\xE9butant par whsec_).");
    }
    if (problems.length > 0) {
      throw new Error(`Configuration Stripe invalide :
${problems.map((p) => `- ${p}`).join("\n")}`);
    }
  }
  const resolved = Object.freeze({
    ...config2,
    DATA_DIR: path.resolve(config2.DATA_DIR),
    APP_URL: (config2.APP_URL ?? `http://localhost:${config2.PORT}`).replace(/\/+$/, "")
  });
  return resolved;
}
var config = load();
var isDemo = config.APP_MODE === "demo";
var isTest = config.NODE_ENV === "test";
var isProduction = config.NODE_ENV === "production";
var isVercel = process.env.VERCEL === "1";
function dataPath(...segments) {
  return path.join(config.DATA_DIR, ...segments);
}

// server/crypto/boxes.ts
import crypto from "node:crypto";
var MAGIC = Buffer.from("UVE1", "ascii");
var IV_LENGTH = 12;
var TAG_LENGTH = 16;
var HEADER_LENGTH = MAGIC.length + IV_LENGTH + TAG_LENGTH;
function encryptBuffer(plain, key2) {
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv("aes-256-gcm", key2, iv);
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  const file = Buffer.alloc(HEADER_LENGTH + ciphertext.length);
  MAGIC.copy(file, 0);
  iv.copy(file, MAGIC.length);
  cipher.getAuthTag().copy(file, MAGIC.length + IV_LENGTH);
  ciphertext.copy(file, HEADER_LENGTH);
  return file;
}
function isEncryptedFile(buffer) {
  return buffer.length >= HEADER_LENGTH && buffer.subarray(0, MAGIC.length).equals(MAGIC);
}
function decryptBuffer(file, key2) {
  if (!isEncryptedFile(file)) {
    throw new Error("Fichier chiffr\xE9 au format inattendu.");
  }
  const iv = file.subarray(MAGIC.length, MAGIC.length + IV_LENGTH);
  const tag = file.subarray(MAGIC.length + IV_LENGTH, HEADER_LENGTH);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key2, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(file.subarray(HEADER_LENGTH)), decipher.final()]);
}
function sha256Of(plain) {
  return crypto.createHash("sha256").update(plain).digest("hex");
}
function encryptText(plain, key2) {
  return `enc:v1:${encryptBuffer(Buffer.from(plain, "utf8"), key2).toString("base64")}`;
}
function isEncryptedText(value) {
  return typeof value === "string" && value.startsWith("enc:v1:");
}
function decryptText(value, key2) {
  return decryptBuffer(Buffer.from(value.slice("enc:v1:".length), "base64"), key2).toString("utf8");
}

// server/crypto/secrets.ts
import fs2 from "node:fs";
import path2 from "node:path";

// server/crypto/generate.ts
import crypto2 from "node:crypto";
var generateRandomSecret = (bytes = 32) => crypto2.randomBytes(bytes).toString("hex");
function generateCertificateSigningKey() {
  const { privateKey } = crypto2.generateKeyPairSync("ed25519");
  return privateKey.export({ type: "pkcs8", format: "pem" }).toString();
}

// server/crypto/secrets.ts
var cached = null;
function readStoredSecrets() {
  const file = path2.join(config.DATA_DIR, "secrets.json");
  if (!fs2.existsSync(file)) return {};
  try {
    return JSON.parse(fs2.readFileSync(file, "utf8"));
  } catch {
    throw new Error(`Le fichier ${file} est illisible. Corrigez-le ou supprimez-le pour en r\xE9g\xE9n\xE9rer un.`);
  }
}
function getSecrets() {
  if (cached) return cached;
  const stored = isProduction ? {} : readStoredSecrets();
  let mutated = false;
  const resolve = (definition) => {
    if (definition.envValue) return definition.envValue;
    if (isProduction) {
      if (definition.requiredInProduction) {
        throw new Error(`Secret manquant en production : ${definition.key}`);
      }
      return definition.generate();
    }
    if (!stored[definition.key]) {
      stored[definition.key] = definition.generate();
      mutated = true;
    }
    return stored[definition.key];
  };
  const useSandbox = config.PAYMENT_PROVIDER === "sandbox";
  const dataKeyRaw = resolve({
    envValue: config.DATA_ENCRYPTION_KEY,
    key: "dataEncryptionKey",
    generate: () => generateRandomSecret(),
    requiredInProduction: true
  });
  const dataEncryptionKey = /^[0-9a-f]{64}$/i.test(dataKeyRaw) ? Buffer.from(dataKeyRaw, "hex") : Buffer.from(dataKeyRaw, "base64");
  cached = {
    authSessionSecret: resolve({
      envValue: config.AUTH_SESSION_SECRET,
      key: "authSessionSecret",
      generate: () => generateRandomSecret(),
      requiredInProduction: true
    }),
    dataEncryptionKey,
    certificateSigningKey: resolve({
      envValue: config.CERTIFICATE_SIGNING_KEY,
      key: "certificateSigningKey",
      generate: generateCertificateSigningKey,
      requiredInProduction: true
    }),
    sandboxWebhookSecret: resolve({
      envValue: config.SANDBOX_WEBHOOK_SECRET,
      key: "sandboxWebhookSecret",
      generate: () => generateRandomSecret(),
      requiredInProduction: false
    }),
    embeddedDbPassword: resolve({
      envValue: process.env.EMBEDDED_DB_PASSWORD,
      key: "embeddedDbPassword",
      generate: () => generateRandomSecret(24),
      // Seule la base embarquée en a besoin ; en production, elle est toujours externe.
      requiredInProduction: false
    })
  };
  if (dataEncryptionKey.byteLength !== 32) {
    throw new Error("DATA_ENCRYPTION_KEY doit contenir exactement 32 octets (hexad\xE9cimal ou base64).");
  }
  if (cached.authSessionSecret.length < 32 || useSandbox && cached.sandboxWebhookSecret.length < 32) {
    throw new Error(
      "Les secrets AUTH_SESSION_SECRET et SANDBOX_WEBHOOK_SECRET doivent comporter 32 caract\xE8res au minimum."
    );
  }
  if (mutated) {
    fs2.mkdirSync(config.DATA_DIR, { recursive: true });
    fs2.writeFileSync(path2.join(config.DATA_DIR, "secrets.json"), JSON.stringify(stored, null, 2), { mode: 384 });
  }
  return cached;
}

// server/logger.ts
import pino from "pino";
var logger = pino({
  level: config.LOG_LEVEL,
  base: { service: "universite-valmont" },
  timestamp: () => `,"time":"${(/* @__PURE__ */ new Date()).toISOString()}"`,
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      'res.headers["set-cookie"]',
      "req.body.password",
      "req.body.newPassword",
      "req.body.code"
    ],
    censor: "[masqu\xE9]"
  }
});

// server/email/provider.ts
var RESEND_ENDPOINT = "https://api.resend.com/emails";
async function sendWithResend(input) {
  try {
    const response = await fetch(RESEND_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": input.idempotencyKey
      },
      body: JSON.stringify({
        from: input.from,
        to: [input.to],
        subject: input.subject,
        html: input.html,
        text: input.text
      }),
      signal: AbortSignal.timeout(15e3)
    });
    if (response.ok) {
      const data = await response.json().catch(() => ({}));
      return { ok: true, providerId: data.id };
    }
    const detail2 = (await response.text().catch(() => "")).slice(0, 300);
    return {
      ok: false,
      error: `Resend ${response.status} : ${detail2}`,
      // 400/401/403/422 : configuration ou destinataire invalide, inutile d'insister.
      permanent: response.status === 400 || response.status === 401 || response.status === 403 || response.status === 422
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Envoi impossible" };
  }
}

// server/email/templates.ts
init_brand();

// server/lib/html.ts
function escapeHtml(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function truncate(value, max) {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1)).trimEnd()}\u2026`;
}

// server/email/templates.ts
var SECRET_TEMPLATES = /* @__PURE__ */ new Set([
  "verify_registration",
  "login_2fa",
  "password_reset"
]);
var GREEN = "#114B36";
var TEXT = "#131B16";
var MUTED = "#5B6760";
var BORDER = "#E3E6E1";
function safeButtonUrl(url) {
  const value = url.trim();
  if (/^\/[^/\\]/.test(value) || value === "/") return `${config.APP_URL}${value}`;
  if (/^https?:\/\/[^\s<>"']+$/i.test(value)) return value;
  return null;
}
function renderEmail(content) {
  const e = escapeHtml;
  const org = brand();
  const footer = content.footer ?? `${brandSignature(org)}. Si vous n\u2019\xEAtes pas \xE0 l\u2019origine de ce message, contactez la scolarit\xE9.`;
  const bulletsSource = content.bullets ?? [];
  const paragraphs = (content.paragraphs ?? []).map((p) => `<p style="margin:0 0 12px">${e(p)}</p>`).join("");
  const bullets = bulletsSource.map((b) => `<li style="margin:0 0 6px">${e(b)}</li>`).join("");
  const detailsSource = content.details ?? [];
  const details = detailsSource.map(
    (row) => `<tr><td style="padding:6px 0;color:${MUTED}">${e(row.label)}</td><td style="padding:6px 0;text-align:right;font-weight:600">${e(row.value)}</td></tr>`
  ).join("");
  const codeBlock = content.code ? `<div style="font-family:'Courier New',monospace;font-size:28px;font-weight:700;letter-spacing:6px;padding:16px 24px;background:#FAF9F5;border:1px solid #CBD5E1;text-align:center;margin:20px 0;color:${GREEN}">${e(content.code)}</div>` : "";
  const buttonUrl = content.buttonUrl ? safeButtonUrl(content.buttonUrl) : null;
  const hasButton = !!content.buttonLabel && buttonUrl !== null;
  const button = hasButton ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:20px 0"><tr><td align="center"><a href="${e(buttonUrl)}" style="display:inline-block;background:${GREEN};color:#FFFFFF;text-decoration:none;font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:700;padding:12px 24px;border-radius:6px">${e(content.buttonLabel)}</a></td></tr></table>` : "";
  const textParts = [
    `Bonjour ${content.greetingName},`,
    "",
    content.intro,
    ...content.code ? [`Votre code : ${content.code}`] : [],
    ...content.paragraphs ?? [],
    ...bulletsSource.length > 0 ? bulletsSource.map((b) => `- ${b}`) : [],
    ...detailsSource.map((row) => `${row.label} : ${row.value}`),
    ...hasButton ? [`${content.buttonLabel} : ${buttonUrl}`] : [],
    ...content.note ? [content.note] : [],
    footer
  ];
  const htmlBody = `<div style="font-family:Georgia,'Times New Roman',serif;max-width:560px;margin:0 auto;padding:32px;color:${TEXT};border:1px solid ${BORDER}">
  <p style="font-family:Arial,Helvetica,sans-serif;font-size:12px;letter-spacing:0.06em;color:${GREEN};margin:0 0 16px">${e(org.name.toUpperCase())}</p>
  <h2 style="font-size:22px;margin:0 0 16px;color:${GREEN}">${e(content.title)}</h2>
  <p style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;margin:0 0 12px">Bonjour ${e(content.greetingName)},</p>
  <p style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;margin:0 0 12px">${e(content.intro)}</p>
  ${codeBlock}${paragraphs}${bullets.length > 0 ? `<ul style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;padding-left:20px">${bullets}</ul>` : ""}
  ${details.length > 0 ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="font-family:Arial,Helvetica,sans-serif;font-size:14px;margin:8px 0 16px;border-top:1px solid ${BORDER}">${details}</table>` : ""}
  ${button}
  ${content.note ? `<p style="font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.6;color:${MUTED};margin:16px 0 0">${e(content.note)}</p>` : ""}
  <p style="font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:1.6;color:${MUTED};margin:24px 0 0;border-top:1px solid ${BORDER};padding-top:16px">${e(footer)}</p>
</div>`;
  return { subject: content.title, htmlBody, textBody: textParts.join("\n") };
}
var OTP_TITLES = {
  register: {
    title: "Activation de votre compte",
    intro: "Voici votre code \xE0 usage unique pour valider votre adresse e-mail et activer votre compte."
  },
  login_2fa: {
    title: "Code de v\xE9rification \xE0 deux facteurs",
    intro: "Voici votre code \xE0 usage unique pour confirmer votre connexion."
  },
  password_reset: {
    title: "R\xE9cup\xE9ration de votre mot de passe",
    intro: "Voici votre code \xE0 usage unique pour r\xE9initialiser votre mot de passe."
  }
};
function buildOtpEmail(params) {
  const org = brand();
  const invitation = params.invitation;
  const copy = OTP_TITLES[params.purpose];
  const warning = "Ne le communiquez jamais, \xE0 personne : aucun membre de l'\xE9quipe ne vous le demandera.";
  return renderEmail({
    title: invitation ? `Votre compte ${invitation.roleName} est cr\xE9\xE9 : choisissez votre mot de passe` : copy.title,
    greetingName: params.recipientName,
    intro: invitation ? `L'administration vient d'ouvrir votre compte ${invitation.roleName}. Ce code \xE0 usage unique vous permet d'en choisir le mot de passe.` : copy.intro,
    code: params.code,
    note: invitation ? `Saisissez ce code sur la page \xAB Mot de passe oubli\xE9 \xBB de la plateforme pour d\xE9finir votre mot de passe. Il est valable 10 minutes et ne sert qu'une seule fois. ${warning}` : `Ce code est valable 10 minutes et ne sert qu'une seule fois. ${warning}`,
    footer: `${brandSignature(org)}. Si vous n\u2019\xEAtes pas \xE0 l\u2019origine de cette demande, vous pouvez ignorer ce message ; votre compte reste prot\xE9g\xE9.`,
    details: [
      { label: "\xC9tablissement", value: org.name },
      { label: "Plateforme", value: params.appUrl },
      ...invitation ? [{ label: "R\xF4le du compte", value: invitation.roleName }] : []
    ]
  });
}

// server/email/queue.ts
var BACKOFF_MINUTES = [1, 5, 15, 60, 180];
var MAX_ATTEMPTS = 5;
var BATCH_SIZE = 20;
var STUCK_AFTER_MINUTES = 15;
function carriesSecret(templateKey, flaggedSecret) {
  return flaggedSecret === true || SECRET_TEMPLATES.has(templateKey);
}
function decodeEmailBody(body) {
  if (body === null || body === "") return "";
  if (isEncryptedText(body)) return decryptText(body, getSecrets().dataEncryptionKey);
  return body;
}
async function enqueueEmail(db, input) {
  const secret = carriesSecret(input.templateKey, input.secret);
  const key2 = getSecrets().dataEncryptionKey;
  const suppressed = await db.one("SELECT reason FROM email_suppressions WHERE email = $1", [
    input.recipientEmail
  ]);
  const row = await db.one(
    `INSERT INTO email_jobs
       (recipient_email, recipient_name, template_key, subject, html_body, text_body, status, next_attempt_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id`,
    [
      input.recipientEmail,
      input.recipientName ?? "",
      input.templateKey,
      input.subject,
      secret ? encryptText(input.htmlBody, key2) : input.htmlBody,
      secret ? encryptText(input.textBody, key2) : input.textBody,
      suppressed ? "suppressed" : "queued",
      input.sendAt ?? /* @__PURE__ */ new Date()
    ]
  );
  kickEmailWorker();
  return row?.id ?? 0;
}
var workerContext = null;
var kickScheduled = false;
function configureEmailWorker(context) {
  workerContext = context;
}
function kickEmailWorker() {
  if (!workerContext || kickScheduled) return;
  kickScheduled = true;
  const context = workerContext;
  if (isVercel) {
    try {
      waitUntil(
        processEmailQueue(context).catch((error) => {
          logger.error({ err: error }, "Erreur du worker d\u2019e-mails");
        }).finally(() => {
          kickScheduled = false;
        })
      );
    } catch (error) {
      kickScheduled = false;
      logger.error({ err: error }, "Attente d\u2019arri\xE8re-plan indisponible : envoi report\xE9 au cron");
    }
    return;
  }
  setTimeout(() => {
    kickScheduled = false;
    processEmailQueue(context).catch((error) => {
      logger.error({ err: error }, "Erreur du worker d\u2019e-mails");
    });
  }, 150).unref();
}
async function attemptDelivery(ctx, job, html, text2) {
  if (isDemo) {
    return { outcome: "sent", providerId: "demo-inbox", error: null };
  }
  if (!ctx.resendApiKey) {
    return {
      outcome: "failed",
      providerId: null,
      error: "RESEND_API_KEY absente : envoi r\xE9el impossible. Configurez la cl\xE9 pour activer les e-mails."
    };
  }
  const result = await sendWithResend({
    apiKey: ctx.resendApiKey,
    from: ctx.fromEmail,
    to: job.recipient_email,
    subject: job.subject,
    html,
    text: text2,
    idempotencyKey: `valmont-email-${job.id}`
  });
  if (result.ok) return { outcome: "sent", providerId: result.providerId ?? null, error: null };
  if (result.permanent || job.attempts + 1 >= MAX_ATTEMPTS) {
    return { outcome: "failed", providerId: null, error: result.error ?? "Envoi refus\xE9 par le prestataire." };
  }
  return { outcome: "retry", providerId: null, error: result.error ?? "Envoi temporairement impossible." };
}
async function processEmailQueue(ctx) {
  const { db } = ctx;
  await db.execute(
    `UPDATE email_jobs SET status = 'queued', claimed_at = NULL
     WHERE status = 'sending' AND claimed_at < now() - ($1::int * interval '1 minute')`,
    [STUCK_AFTER_MINUTES]
  );
  const rows = await db.many(
    `WITH next AS (
       SELECT id FROM email_jobs
       WHERE status = 'queued' AND next_attempt_at <= now()
       ORDER BY next_attempt_at
       LIMIT $1
       FOR UPDATE SKIP LOCKED
     )
     UPDATE email_jobs e SET status = 'sending', claimed_at = now()
     FROM next WHERE e.id = next.id
     RETURNING e.id, e.recipient_email, e.recipient_name, e.template_key, e.subject, e.html_body,
               e.text_body, e.attempts, e.status, e.sent_at, e.created_at`,
    [BATCH_SIZE]
  );
  let processed = 0;
  for (const job of rows) {
    const secret = SECRET_TEMPLATES.has(job.template_key);
    const html = decodeEmailBody(job.html_body);
    const text2 = decodeEmailBody(job.text_body);
    const result = await attemptDelivery(ctx, job, html, text2);
    if (result.outcome === "sent") {
      const keepBody = isDemo;
      await db.execute(
        `UPDATE email_jobs
         SET status = 'sent', attempts = attempts + 1, provider_id = $2, sent_at = now(), error = NULL,
             html_body = $3, text_body = $4, claimed_at = NULL
         WHERE id = $1`,
        [job.id, result.providerId, secret && !keepBody ? null : html, secret && !keepBody ? null : text2]
      );
    } else if (result.outcome === "retry") {
      const waitMinutes = BACKOFF_MINUTES[Math.min(job.attempts, BACKOFF_MINUTES.length - 1)] ?? 60;
      await db.execute(
        `UPDATE email_jobs
         SET status = 'queued', attempts = attempts + 1, error = $2, claimed_at = NULL,
             next_attempt_at = now() + ($3::int * interval '1 minute')
         WHERE id = $1`,
        [job.id, result.error, waitMinutes]
      );
      logger.warn({ jobId: job.id, templateKey: job.template_key, error: result.error }, "Envoi d\u2019e-mail report\xE9");
    } else {
      await db.execute(
        `UPDATE email_jobs
         SET status = 'failed', attempts = attempts + 1, error = $2, html_body = NULL, text_body = NULL, claimed_at = NULL
         WHERE id = $1`,
        [job.id, result.error]
      );
      logger.error(
        { jobId: job.id, templateKey: job.template_key, error: result.error },
        "Envoi d\u2019e-mail en \xE9chec d\xE9finitif"
      );
    }
    processed += 1;
  }
  return processed;
}
async function listDemoInbox(db, recipientEmail) {
  if (!isDemo) return [];
  const rows = await db.many(
    `SELECT id, recipient_email, recipient_name, template_key, subject, html_body, text_body, attempts, status, sent_at, created_at
     FROM email_jobs WHERE recipient_email = $1 ORDER BY id DESC LIMIT 30`,
    [recipientEmail]
  );
  return rows.map((row) => ({
    id: row.id,
    recipientEmail: row.recipient_email,
    recipientName: row.recipient_name,
    templateKey: row.template_key,
    subject: row.subject,
    htmlBody: decodeEmailBody(row.html_body),
    textBody: decodeEmailBody(row.text_body),
    status: row.status,
    createdAt: row.created_at.toISOString()
  }));
}
async function suppressEmail(db, email, reason) {
  await db.execute(
    `INSERT INTO email_suppressions (email, reason) VALUES ($1, $2)
     ON CONFLICT (email) DO UPDATE SET reason = EXCLUDED.reason, created_at = now()`,
    [email, reason]
  );
  logger.warn({ domain: email.split("@")[1] ?? "", reason }, "Adresse e-mail retir\xE9e de la liste d\u2019envoi");
}
var emailDeliveryMode = () => {
  if (isDemo) return "demo";
  return config.RESEND_API_KEY ? "resend" : "unavailable";
};

// server/jobs/tasks.ts
init_settings2();

// server/storage/index.ts
import fs3 from "node:fs";
import path3 from "node:path";
import { Readable } from "node:stream";

// server/lib/ids.ts
import crypto3 from "node:crypto";
function randomToken(bytes = 32) {
  return crypto3.randomBytes(bytes).toString("base64url");
}
function generateSixDigitOtp() {
  return String(crypto3.randomInt(1e5, 1e6));
}
function sha256Hex(input) {
  return crypto3.createHash("sha256").update(input).digest("hex");
}

// server/storage/index.ts
function isBlobStorage() {
  return typeof process.env.BLOB_READ_WRITE_TOKEN === "string" && process.env.BLOB_READ_WRITE_TOKEN.length > 0;
}
async function putObject(key2, data) {
  if (isBlobStorage()) {
    const { put } = await import("@vercel/blob");
    await put(key2, data, { access: "public", addRandomSuffix: false, allowOverwrite: true });
    return;
  }
  const target = dataPath(key2);
  await fs3.promises.mkdir(path3.dirname(target), { recursive: true });
  const temporary = `${target}.${randomToken(6)}.tmp`;
  await fs3.promises.writeFile(temporary, data, { mode: 384 });
  await fs3.promises.rename(temporary, target);
}
async function getObject(key2) {
  if (isBlobStorage()) {
    const { get } = await import("@vercel/blob");
    const result = await get(key2, { access: "public" }).catch(() => null);
    if (!result || result.statusCode !== 200) return null;
    const chunks = [];
    for await (const chunk of result.stream) {
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }
  return fs3.promises.readFile(dataPath(key2)).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
}
async function getObjectStream(key2, range) {
  if (isBlobStorage()) {
    const { get } = await import("@vercel/blob");
    const headers = {};
    if (range) headers.Range = `bytes=${range.start}-${range.end}`;
    const result = await get(key2, { access: "public", headers }).catch(() => null);
    if (!result || result.statusCode === 304) return null;
    return { stream: result.stream, statusCode: result.statusCode };
  }
  const target = dataPath(key2);
  const stat = await fs3.promises.stat(target).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!stat) return null;
  const start = range?.start ?? 0;
  const end = Math.min(range?.end ?? stat.size - 1, stat.size - 1);
  const nodeStream = fs3.createReadStream(target, { start, end });
  return { stream: Readable.toWeb(nodeStream), statusCode: range ? 206 : 200 };
}
async function deleteObjects(keys) {
  if (keys.length === 0) return;
  if (isBlobStorage()) {
    const { del } = await import("@vercel/blob");
    await del(keys).catch(() => void 0);
    return;
  }
  await Promise.all(keys.map((key2) => fs3.promises.rm(dataPath(key2), { force: true })));
}
async function deleteObject(key2) {
  return deleteObjects([key2]);
}
async function blobDownloadUrl(key2) {
  if (!isBlobStorage()) return null;
  const { head } = await import("@vercel/blob");
  const meta = await head(key2).catch(() => null);
  return meta?.downloadUrl ?? null;
}

// server/services/security-log.ts
init_rate_limit();
async function logSecurityEvent(db, event) {
  await db.execute(
    `INSERT INTO security_logs (user_id, email, event_type, severity, ip_address, device_info, details, request_id, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())`,
    [
      event.userId ?? null,
      event.email ?? null,
      event.eventType,
      event.severity ?? "info",
      event.ip ?? "",
      (event.userAgent ?? "").slice(0, 200),
      event.details,
      event.requestId ?? null
    ]
  );
}
async function alertAdmins(db, alert) {
  const limit = await consumeRateLimit(db, `alert:${alert.key}`, 1, 15 * 60 * 1e3);
  if (!limit.allowed) return;
  const admins = await db.many(
    "SELECT id, first_name, last_name, email FROM users WHERE role = 'admin' AND is_active AND anonymized_at IS NULL"
  );
  if (admins.length === 0) return;
  const content = renderEmail({
    title: alert.title,
    greetingName: "Administration",
    intro: "Un \xE9v\xE9nement de s\xE9curit\xE9 n\xE9cessite votre attention.",
    paragraphs: [alert.text],
    buttonLabel: "Ouvrir le back-office",
    buttonUrl: "/administration/journaux",
    note: "Alerte envoy\xE9e automatiquement par la plateforme."
  });
  for (const admin of admins) {
    await enqueueEmail(db, {
      recipientEmail: admin.email,
      recipientName: admin.first_name,
      templateKey: "security_alert",
      subject: content.subject,
      htmlBody: content.htmlBody,
      textBody: content.textBody
    });
  }
}

// server/services/reminders.ts
init_academicRules();
init_examRules();
init_settings();

// server/services/exam-mails.ts
init_examRules();
init_academicRules();

// server/db/repositories/exams.ts
init_query_builder();
var SESSION_VIEW = `SELECT s.*,
    p.code AS program_code, p.title AS program_title, p.type AS program_type,
    COUNT(r.*) FILTER (WHERE r.status <> 'cancelled')::int AS seats_taken,
    COUNT(r.*) FILTER (WHERE r.attendance_signed AND r.status <> 'cancelled')::int AS present_count,
    COUNT(r.*) FILTER (WHERE r.status = 'graded')::int AS graded_count,
    COUNT(r.*) FILTER (WHERE r.status = 'validated')::int AS validated_count,
    COUNT(r.*) FILTER (WHERE r.status = 'absent')::int AS absent_count,
    COUNT(*) OVER ()::int AS total
  FROM exam_sessions s
  JOIN programs p ON p.id = s.program_id
  LEFT JOIN exam_registrations r ON r.exam_session_id = s.id`;
async function findExamSession(db, id) {
  return db.one("SELECT * FROM exam_sessions WHERE id = $1", [id]);
}
function lockExamSession(tx, id) {
  return tx.one("SELECT * FROM exam_sessions WHERE id = $1 FOR UPDATE", [id]);
}
async function findExamSessionView(db, id) {
  return db.one(`${SESSION_VIEW} WHERE s.id = $1 GROUP BY s.id, p.id`, [id]);
}
async function listExamSessions(db, filter) {
  const conditions = [];
  const params = [];
  if (filter.programId !== void 0) {
    params.push(filter.programId);
    conditions.push(`s.program_id = $${params.length}`);
  }
  if (filter.status) {
    params.push(filter.status);
    conditions.push(`s.status = $${params.length}`);
  }
  params.push(filter.limit, filter.offset);
  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  return db.many(
    `${SESSION_VIEW} ${where}
     GROUP BY s.id, p.id
     ORDER BY s.session_at DESC, s.id DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
}
function listUpcomingExamSessions(db, programIds, now) {
  return db.many(
    `${SESSION_VIEW}
     WHERE s.program_id = ANY($1::bigint[]) AND s.status = 'scheduled' AND s.session_at >= $2
     GROUP BY s.id, p.id
     ORDER BY s.session_at ASC, s.id ASC`,
    [programIds, now]
  );
}
var insertExamSession = (db, row, options = {}) => insertRow(db, "exam_sessions", row, options);
var actor = (alias, prefix) => `${alias}.id AS ${prefix}_id, ${alias}.first_name AS ${prefix}_first_name, ${alias}.last_name AS ${prefix}_last_name,
   ${alias}.anonymized_at AS ${prefix}_anonymized_at`;
var REGISTRATION_SELECT = `SELECT r.*,
    es.title AS session_title, es.session_at, es.duration_minutes, es.location_campus, es.room_number,
    es.supervisor_name, es.status AS session_status, es.results_published_at, es.capacity,
    p.code AS program_code, p.title AS program_title, p.type AS program_type,
    u.first_name AS student_first_name, u.last_name AS student_last_name, u.email AS student_email,
    u.anonymized_at AS student_anonymized_at,
    ${actor("sb", "signed_by")},
    ${actor("gb", "graded_by")},
    ${actor("vb", "validated_by")},
    e.track, e.progress_percent, p.min_attendance_percent, p.total_hours`;
var REGISTRATION_FROM = `FROM exam_registrations r
  JOIN exam_sessions es ON es.id = r.exam_session_id
  JOIN programs p ON p.id = r.program_id
  JOIN users u ON u.id = r.user_id
  JOIN enrollments e ON e.id = (SELECT id FROM enrollments WHERE user_id = r.user_id AND program_id = r.program_id
                                ORDER BY id DESC LIMIT 1)
  LEFT JOIN users sb ON sb.id = r.signed_by
  LEFT JOIN users gb ON gb.id = r.graded_by
  LEFT JOIN users vb ON vb.id = r.admin_validated_by`;
var REGISTRATION_VIEW = `${REGISTRATION_SELECT} ${REGISTRATION_FROM}`;
var REGISTRATION_PAGE_VIEW = `${REGISTRATION_SELECT}, COUNT(*) OVER ()::int AS total ${REGISTRATION_FROM}`;
async function findExamRegistration(db, id) {
  return db.one(`${REGISTRATION_VIEW} WHERE r.id = $1`, [id]);
}
function lockExamRegistration(tx, id) {
  return tx.one(`${REGISTRATION_VIEW} WHERE r.id = $1 FOR UPDATE OF r`, [id]);
}
async function listExamRegistrations(db, sessionId, filter) {
  return db.many(
    `${REGISTRATION_PAGE_VIEW}
     WHERE r.exam_session_id = $1
       AND ($2::text = '' OR lower(u.first_name || ' ' || u.last_name) LIKE $2 OR lower(u.email) LIKE $2
            OR lower(r.convocation_number) LIKE $2)
     ORDER BY lower(u.last_name), lower(u.first_name), u.id
     LIMIT $3 OFFSET $4`,
    [sessionId, filter.search.trim() ? likePattern(filter.search) : "", filter.limit, filter.offset]
  );
}
var listSummonedRegistrations = (db, sessionId) => db.many(
  `${REGISTRATION_VIEW}
    WHERE r.exam_session_id = $1 AND r.status <> 'cancelled'
    ORDER BY r.id`,
  [sessionId]
);
var listUngradedPresentRegistrations = (db, sessionId) => db.many(
  `${REGISTRATION_VIEW}
    WHERE r.exam_session_id = $1 AND r.status = 'registered' AND r.attendance_signed = TRUE
    ORDER BY r.id`,
  [sessionId]
);
var listUnrecordedRegistrations = (db, sessionId) => db.many(
  `${REGISTRATION_VIEW}
    WHERE r.exam_session_id = $1 AND r.status IN ('registered', 'absent')
    ORDER BY r.id`,
  [sessionId]
);
var listGradedRegistrations = (db, sessionId) => db.many(
  `${REGISTRATION_VIEW}
    WHERE r.exam_session_id = $1 AND r.status IN ('graded', 'validated')
    ORDER BY r.id`,
  [sessionId]
);
function listRegistrationsInSessions(db, userId, sessionIds) {
  if (sessionIds.length === 0) return Promise.resolve([]);
  return db.many(
    `${REGISTRATION_VIEW}
     WHERE r.user_id = $1 AND r.exam_session_id = ANY($2::bigint[]) AND r.status <> 'cancelled'
     ORDER BY r.id`,
    [userId, sessionIds]
  );
}
function listRegistrationsOfUser(db, userId, limit) {
  return db.many(
    `${REGISTRATION_VIEW} WHERE r.user_id = $1 ORDER BY es.session_at DESC, r.id DESC LIMIT $2`,
    [userId, limit]
  );
}
async function examCandidates(db, programId, sessionId, search, limit) {
  return db.many(
    `SELECT u.id, u.first_name, u.last_name, u.email, e.progress_percent, p.min_attendance_percent,
            COUNT(*) OVER ()::int AS total
     FROM enrollments e
     JOIN users u ON u.id = e.user_id
     JOIN programs p ON p.id = e.program_id
     WHERE e.program_id = $1 AND e.track = 'certified' AND e.status NOT IN ('blocked_payment', 'archived')
       AND u.is_active AND u.anonymized_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM exam_registrations r WHERE r.exam_session_id = $2 AND r.user_id = u.id
                         AND r.status <> 'cancelled')
       AND ($3::text = '' OR lower(u.first_name || ' ' || u.last_name) LIKE $3 OR lower(u.email) LIKE $3)
     ORDER BY lower(u.last_name), lower(u.first_name), u.id
     LIMIT $4`,
    [programId, sessionId, search.trim() ? likePattern(search) : "", limit]
  );
}
var insertExamRegistration = (db, row, options = {}) => insertRow(db, "exam_registrations", row, options);

// server/lib/pdf.ts
init_academicRules();
init_brand();
import PDFDocument from "pdfkit";
var GREEN2 = "#114B36";
var TEXT2 = "#131B16";
var MUTED2 = "#5B6760";
var BORDER2 = "#D9DED8";
var WIDTH = 595.28;
var MARGIN = 48;
var CONTENT_WIDTH = WIDTH - MARGIN * 2;
var LONG_DATE = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "Africa/Conakry" });
var LONG_TIME = new Intl.DateTimeFormat("fr-FR", { timeStyle: "short", timeZone: "Africa/Conakry" });
function formatLongDate(value) {
  return LONG_DATE.format(new Date(value));
}
function formatLongDateTime(value) {
  return `${formatLongDate(value)} \xE0 ${formatClockTime(value)}`;
}
function formatClockTime(value) {
  return LONG_TIME.format(new Date(value));
}
var PRINTABLE = /^[\u0020-\u007E\u00A0-\u00FF\u0152\u0153\u0160\u0161\u017D\u017E\u0192\u02C6\u02DC\u2013\u2014\u2018\u2019\u201C\u201D\u2020\u2021\u2022\u2026\u2030\u2039\u203A\u20AC]$/u;
function pdfText(value) {
  return Array.from(value.replace(/[\u202f\u00a0\u2009]/g, " ")).map((character) => character === "\n" || PRINTABLE.test(character) ? character : "?").join("");
}
var gnf = (amount2) => pdfText(formatCurrencyGnf(amount2));
function build(buildContent, title) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margin: MARGIN,
      info: { Title: pdfText(title), Creator: pdfText(brand().name), Producer: pdfText(brand().name) }
    });
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    buildContent(doc);
    doc.end();
  });
}
function header(doc, settings, documentTitle, reference) {
  doc.rect(0, 0, WIDTH, 96).fill(GREEN2);
  doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(11).text(settings.organizationName.toUpperCase(), MARGIN, 30, {
    width: CONTENT_WIDTH - 200,
    characterSpacing: 1.5
  });
  doc.font("Helvetica").fontSize(8.5).fillColor("#D5E3DB").text(pdfText(settings.contactAddress), MARGIN, 52, {
    width: CONTENT_WIDTH - 200
  });
  doc.text(pdfText([settings.contactEmail, settings.contactPhone].filter(Boolean).join(" \xB7 ")), MARGIN, 66, {
    width: CONTENT_WIDTH - 200
  });
  doc.font("Helvetica-Bold").fontSize(15).fillColor("#FFFFFF").text(pdfText(documentTitle), WIDTH - MARGIN - 200, 36, {
    width: 200,
    align: "right"
  });
  doc.font("Helvetica").fontSize(9.5).fillColor("#D5E3DB").text(reference, WIDTH - MARGIN - 200, 60, {
    width: 200,
    align: "right"
  });
  doc.fillColor(TEXT2);
}
function signOff(doc, lines) {
  const bottom = doc.page.height - MARGIN;
  let y = bottom - 14 * lines.length - 34;
  doc.rect(MARGIN, y - 14, CONTENT_WIDTH, 1).fill(BORDER2);
  doc.fillColor(MUTED2).font("Helvetica").fontSize(8.5);
  for (const line of lines) {
    doc.text(pdfText(line), MARGIN, y, { width: CONTENT_WIDTH });
    y += 12;
  }
}
function infoBlock(doc, rows, y, options = {}) {
  const x = options.x ?? MARGIN;
  const width = options.width ?? CONTENT_WIDTH;
  if (options.title) {
    doc.font("Helvetica-Bold").fontSize(10).fillColor(GREEN2).text(pdfText(options.title.toUpperCase()), x, y, { width });
    y += 18;
  }
  doc.font("Helvetica").fontSize(9.5);
  for (const [label, value] of rows) {
    doc.fillColor(MUTED2).text(pdfText(label), x, y, { width: width * 0.38 });
    doc.fillColor(TEXT2).font("Helvetica-Bold").text(pdfText(value), x + width * 0.38, y, { width: width * 0.62 });
    y += Math.max(14, doc.heightOfString(pdfText(value), { width: width * 0.62 }) + 4);
    doc.font("Helvetica");
  }
  return y;
}
function twoColumns(doc, left, right, titles, y) {
  const gap = 16;
  const width = (CONTENT_WIDTH - gap) / 2;
  const leftEnd = infoBlock(doc, left, y, { title: titles[0], x: MARGIN, width });
  const rightEnd = infoBlock(doc, right, y, { title: titles[1], x: MARGIN + width + gap, width });
  return Math.max(leftEnd, rightEnd);
}
function amountTable(doc, lines, y) {
  doc.rect(MARGIN, y, CONTENT_WIDTH, 24).fill("#F3F5F2");
  doc.font("Helvetica-Bold").fontSize(9).fillColor(MUTED2);
  doc.text("D\xC9SIGNATION", MARGIN + 12, y + 8, { width: CONTENT_WIDTH * 0.62 });
  doc.text("MONTANT (GNF)", MARGIN + CONTENT_WIDTH * 0.62, y + 8, { width: CONTENT_WIDTH * 0.38 - 12, align: "right" });
  y += 24;
  doc.font("Helvetica").fontSize(10);
  for (const line of lines) {
    doc.fillColor(TEXT2).text(pdfText(line.label), MARGIN + 12, y + 8, { width: CONTENT_WIDTH * 0.62 - 12 });
    doc.text(gnf(line.amountGnf), MARGIN + CONTENT_WIDTH * 0.62, y + 8, {
      width: CONTENT_WIDTH * 0.38 - 12,
      align: "right"
    });
    const height = Math.max(26, doc.heightOfString(pdfText(line.label), { width: CONTENT_WIDTH * 0.62 - 12 }) + 16);
    y += height;
    doc.rect(MARGIN, y, CONTENT_WIDTH, 0.5).fill(BORDER2);
  }
  return y;
}
function totalRow(doc, label, amountGnf, y) {
  doc.rect(MARGIN, y, CONTENT_WIDTH, 30).fill(GREEN2);
  doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(11);
  doc.text(pdfText(label).toUpperCase(), MARGIN + 12, y + 9, { width: CONTENT_WIDTH * 0.5 });
  doc.text(gnf(amountGnf), MARGIN + CONTENT_WIDTH * 0.5, y + 9, { width: CONTENT_WIDTH * 0.5 - 12, align: "right" });
  doc.fillColor(TEXT2);
  return y + 30;
}
function paragraph(doc, text2, y, options = {}) {
  doc.font("Helvetica").fontSize(options.size ?? 10).fillColor(options.color ?? TEXT2);
  const height = doc.heightOfString(pdfText(text2), { width: CONTENT_WIDTH, lineGap: 4 });
  doc.text(pdfText(text2), MARGIN, y, { width: CONTENT_WIDTH, lineGap: 4 });
  return y + height;
}
function renderReceiptPdf(input) {
  return build((doc) => {
    header(doc, input.settings, "Re\xE7u officiel de paiement", input.receiptNumber);
    let y = 124;
    y = twoColumns(
      doc,
      [
        ["Re\xE7u num\xE9ro", input.receiptNumber],
        ["Date d\u2019encaissement", formatLongDate(input.issuedAt)],
        ["Facture r\xE9f\xE9renc\xE9e", input.invoiceNumber],
        ["Mode de r\xE8glement", pdfText(input.methodLabel)]
      ],
      [
        ["Re\xE7u de", input.payer.name],
        ["Adresse e-mail", input.payer.email],
        ["T\xE9l\xE9phone", input.payer.phone ?? "\u2014"]
      ],
      ["R\xE8glement", "Payeur"],
      y
    );
    y += 24;
    y = amountTable(doc, [{ label: `${input.purposeLabel} \u2014 ${input.programTitle}`, amountGnf: input.amountGnf }], y);
    y = totalRow(doc, "Montant re\xE7u", input.amountGnf, y + 10);
    y = paragraph(
      doc,
      `La somme de ${formatCurrencyGnf(input.amountGnf)} a \xE9t\xE9 effectivement re\xE7ue par ${input.settings.organizationName} au titre du paiement mentionn\xE9 ci-dessus. Ce re\xE7u tient lieu de justificatif comptable.`,
      y + 28
    );
    paragraph(doc, `Encaiss\xE9 par : ${input.receivedBy}`, y + 18);
    signOff(doc, [
      `Document \xE9mis le ${formatLongDate(/* @__PURE__ */ new Date())} \u2014 r\xE9f\xE9rence ${input.receiptNumber}.`,
      `V\xE9rification : ${input.settings.contactEmail}`
    ]);
  }, `Re\xE7u ${input.receiptNumber}`);
}
function renderInvoicePdf(input) {
  const total = input.lines.reduce((sum, line) => sum + line.amountGnf, 0);
  return build((doc) => {
    header(doc, input.settings, "Facture", input.invoiceNumber);
    let y = 124;
    y = twoColumns(
      doc,
      [
        ["Facture num\xE9ro", input.invoiceNumber],
        ["Date d\u2019\xE9mission", formatLongDate(input.issuedAt)],
        ["\xC9ch\xE9ance", input.dueAt ? formatLongDate(input.dueAt) : "\u2014"],
        ["Statut", pdfText(input.statusLabel)]
      ],
      [
        ["Factur\xE9 \xE0", input.customer.name],
        ["Adresse e-mail", input.customer.email],
        ["T\xE9l\xE9phone", input.customer.phone ?? "\u2014"]
      ],
      ["Facture", "Client"],
      y
    );
    y += 24;
    y = amountTable(doc, input.lines, y);
    y = totalRow(doc, "Total \xE0 r\xE9gler", total, y + 8);
    y = infoBlock(
      doc,
      [
        ["D\xE9j\xE0 r\xE9gl\xE9", gnf(input.paidAmountGnf)],
        ["Reste \xE0 payer", gnf(Math.max(0, total - input.paidAmountGnf))]
      ],
      y + 16,
      { title: "Situation du r\xE8glement", width: CONTENT_WIDTH / 2 }
    );
    if (input.transfer) {
      y = infoBlock(
        doc,
        [
          ["B\xE9n\xE9ficiaire", input.transfer.beneficiary],
          ["Banque", input.transfer.bank || "\u2014"],
          ["Compte (RIB / IBAN)", input.transfer.account || "\u2014"],
          ["R\xE9f\xE9rence \xE0 indiquer", input.invoiceNumber]
        ],
        y + 8,
        { title: "Virement bancaire", width: CONTENT_WIDTH / 2 }
      );
    }
    paragraph(
      doc,
      `Facture relative \xE0 la formation \xAB ${input.programTitle} \xBB. Le r\xE8glement est consid\xE9r\xE9 comme effectu\xE9 \xE0 la date d'encaissement effectif. Toute question : ${input.settings.contactEmail}.`,
      Math.max(y, 470) + 20
    );
    signOff(doc, [
      `${input.settings.organizationName} \u2014 ${input.settings.contactAddress}`,
      `Facture ${input.invoiceNumber} \u2014 document \xE9mis le ${formatLongDate(input.issuedAt)}.`
    ]);
  }, `Facture ${input.invoiceNumber}`);
}

// server/services/exam-mails.ts
function queueExamMail(db, to, key2, content) {
  const rendered = renderEmail(content);
  return enqueueEmail(db, {
    recipientEmail: to.email,
    recipientName: to.firstName,
    templateKey: key2,
    subject: rendered.subject,
    htmlBody: rendered.htmlBody,
    textBody: rendered.textBody
  });
}
var EXAMS_PAGE = "/espace-personnel/examens";
var DOCUMENTS_PAGE = "/espace-personnel/documents";
var examDetails = (row) => [
  { label: "Formation", value: row.program_title },
  { label: "Examen", value: row.session_title },
  { label: "Date", value: formatLongDate(row.session_at) },
  { label: "Heure de d\xE9but", value: formatClockTime(row.session_at) },
  { label: "Dur\xE9e", value: `${row.duration_minutes} minutes` },
  { label: "Campus", value: row.location_campus },
  { label: "Salle", value: row.room_number || "\u2014" },
  { label: "Surveillant", value: row.supervisor_name },
  { label: "Convocation n\xB0", value: row.convocation_number },
  { label: "Pr\xE9sence exig\xE9e", value: `${EXAM_ARRIVAL_MINUTES} minutes avant le d\xE9but` }
];
var candidateOf = (row) => ({
  email: row.student_email,
  firstName: row.student_first_name
});
function sendConvocation(db, row, options) {
  const date = formatLongDate(row.session_at);
  return queueExamMail(db, candidateOf(row), "exam_summons", {
    title: options.updated ? `Convocation modifi\xE9e : examen du ${date}` : `Convocation \xE0 l\u2019examen du ${date}`,
    greetingName: row.student_first_name,
    intro: options.updated ? "La date ou le lieu de l\u2019examen auquel vous \xEAtes inscrit a chang\xE9. Voici votre convocation, \xE0 jour." : "Vous \xEAtes inscrit \xE0 l\u2019examen final en pr\xE9sentiel de votre formation. Voici votre convocation.",
    details: examDetails(row),
    paragraphs: [
      "Munissez-vous d\u2019une pi\xE8ce d\u2019identit\xE9 en cours de validit\xE9 et de cette convocation, imprim\xE9e ou sur votre t\xE9l\xE9phone."
    ],
    buttonLabel: "Voir ma convocation",
    buttonUrl: EXAMS_PAGE,
    note: "En cas d\u2019emp\xEAchement, pr\xE9venez la scolarit\xE9 avant l\u2019\xE9preuve."
  });
}
function sendExamCancellation(db, row, settings) {
  return queueExamMail(db, candidateOf(row), "exam_summons", {
    title: `Session d\u2019examen annul\xE9e : ${row.session_title}`,
    greetingName: row.student_first_name,
    intro: `La session d\u2019examen du ${formatLongDate(row.session_at)} \xE0 laquelle vous \xE9tiez inscrit est annul\xE9e.`,
    details: [
      { label: "Formation", value: row.program_title },
      { label: "Examen", value: row.session_title },
      { label: "Date annul\xE9e", value: formatLongDate(row.session_at) }
    ],
    paragraphs: ["Vous pourrez vous inscrire \xE0 une autre session d\xE8s qu\u2019elle est publi\xE9e dans votre espace personnel."],
    buttonLabel: "Voir les sessions",
    buttonUrl: EXAMS_PAGE,
    note: `La scolarit\xE9 peut vous renseigner : ${settings.contactEmail}.`
  });
}
function sendExamDeregistration(db, row, settings, options) {
  const date = formatLongDate(row.session_at);
  return queueExamMail(db, candidateOf(row), "exam_summons", {
    title: `Inscription annul\xE9e : examen du ${date}`,
    greetingName: row.student_first_name,
    intro: options.byStaff ? "La scolarit\xE9 a annul\xE9 votre inscription \xE0 l\u2019examen ci-dessous. Vous n\u2019\xEAtes plus attendu \xE0 cette session : la convocation que vous en avez re\xE7ue n\u2019a plus d\u2019effet." : "Vous avez annul\xE9 votre inscription \xE0 l\u2019examen ci-dessous. Vous n\u2019\xEAtes plus attendu \xE0 cette session : la convocation que vous en avez re\xE7ue n\u2019a plus d\u2019effet.",
    details: [
      { label: "Formation", value: row.program_title },
      { label: "Examen", value: row.session_title },
      { label: "Date", value: date },
      { label: "Convocation n\xB0", value: row.convocation_number }
    ],
    paragraphs: [
      options.byStaff ? "Pour vous inscrire \xE0 une autre session, ou si cette annulation vous semble injustifi\xE9e, contactez la scolarit\xE9." : "Vous pouvez vous inscrire \xE0 une autre session tant que ses inscriptions sont ouvertes."
    ],
    buttonLabel: "Voir les sessions",
    buttonUrl: EXAMS_PAGE,
    note: `La scolarit\xE9 peut vous renseigner : ${settings.contactEmail}.`
  });
}
function sendExamResults(db, row) {
  const { score_over_20: score } = row;
  if (score === null) throw new Error(`R\xE9sultat demand\xE9 pour une inscription non not\xE9e (${row.id}).`);
  return queueExamMail(db, candidateOf(row), "exam_results", {
    title: `R\xE9sultat de l\u2019examen : ${row.session_title}`,
    greetingName: row.student_first_name,
    intro: `Les r\xE9sultats de l\u2019examen du ${formatLongDate(row.session_at)} sont publi\xE9s.`,
    details: [
      { label: "Formation", value: row.program_title },
      { label: "Examen", value: row.session_title },
      { label: "Date", value: formatLongDate(row.session_at) },
      { label: "Note", value: formatScoreOutOf20(score) },
      ...row.teacher_comment ? [{ label: "Appr\xE9ciation", value: row.teacher_comment }] : []
    ],
    paragraphs: [
      score >= EXAM_PASS_SCORE ? "Vous \xEAtes re\xE7u \xE0 cette \xE9preuve. La validation finale, et la d\xE9livrance de votre document, sont faites par l\u2019administration." : "Vous n\u2019\xEAtes pas re\xE7u \xE0 cette \xE9preuve : la note minimale est de 10/20. Vous pouvez vous inscrire \xE0 une autre session."
    ],
    buttonLabel: "Voir mon r\xE9sultat",
    buttonUrl: EXAMS_PAGE
  });
}
var DOCUMENT_WORDS = {
  diplome: "dipl\xF4me",
  certificat: "certificat de formation",
  attestation_assiduite: "attestation d\u2019assiduit\xE9"
};
var holderOf = (row) => ({
  email: row.holder_email,
  firstName: row.holder_first_name
});
function sendCertificateIssued(db, row, settings) {
  const word = DOCUMENT_WORDS[row.doc_type];
  const { final_score: score } = row;
  return queueExamMail(db, holderOf(row), "certificate_issued", {
    title: `Votre ${word} est disponible`,
    greetingName: row.holder_first_name,
    intro: `${settings.organizationName} vous a d\xE9livr\xE9 votre ${word} pour la formation \xAB ${row.program_title} \xBB.`,
    details: [
      { label: "Document", value: CERTIFICATE_TITLES[row.doc_type] },
      { label: "Num\xE9ro du document", value: row.certificate_number },
      ...row.mention ? [{ label: "Mention", value: row.mention }] : [],
      ...score !== null ? [{ label: "Note finale", value: formatScoreOutOf20(score) }] : [],
      { label: "Taux d\u2019assiduit\xE9 v\xE9rifi\xE9", value: `${row.attendance_rate} %` },
      {
        label: "Code de v\xE9rification",
        value: verificationCodeOf(row.certificate_number, row.verification_suffix)
      }
    ],
    paragraphs: [
      "T\xE9l\xE9chargez-le depuis votre espace personnel, autant de fois que vous le souhaitez.",
      "Quiconque en conna\xEEt le code de v\xE9rification peut en contr\xF4ler l\u2019authenticit\xE9 aupr\xE8s de l\u2019\xE9tablissement."
    ],
    buttonLabel: "T\xE9l\xE9charger mon document",
    buttonUrl: DOCUMENTS_PAGE
  });
}
function sendCertificateRevoked(db, row, settings) {
  const word = DOCUMENT_WORDS[row.doc_type];
  return queueExamMail(db, holderOf(row), "certificate_revoked", {
    title: `Votre ${word} a \xE9t\xE9 retir\xE9`,
    greetingName: row.holder_first_name,
    intro: `Le ${word} d\xE9livr\xE9 pour la formation \xAB ${row.program_title} \xBB n\u2019est plus en vigueur.`,
    details: [
      { label: "Num\xE9ro du document", value: row.certificate_number },
      { label: "Retir\xE9 le", value: formatLongDate(row.revoked_at ?? /* @__PURE__ */ new Date()) },
      { label: "Motif", value: row.revocation_reason ?? "" }
    ],
    paragraphs: ["Pour toute question, contactez la scolarit\xE9."],
    note: `Scolarit\xE9 : ${settings.contactEmail}.`,
    buttonLabel: "Mes documents",
    buttonUrl: DOCUMENTS_PAGE
  });
}

// server/services/attendance.ts
init_academicRules();
init_attendanceRules();
import sharp2 from "sharp";

// server/db/repositories/attendance.ts
init_query_builder();
var COUNTED_STATUSES = "('in_progress', 'valid', 'flagged')";
function findSession(db, id) {
  return db.one("SELECT * FROM attendance_sessions WHERE id = $1", [id]);
}
function lockSession(db, id) {
  return db.one("SELECT * FROM attendance_sessions WHERE id = $1 FOR UPDATE", [id]);
}
var OPEN_SESSION_SQL = `SELECT * FROM attendance_sessions
  WHERE user_id = $1 AND lesson_id = $2 AND status = 'in_progress' ORDER BY id DESC LIMIT 1`;
function openSession(db, userId, lessonId) {
  return db.one(OPEN_SESSION_SQL, [userId, lessonId]);
}
function insertEvent(db, sessionId, kind, details = {}) {
  return db.execute(
    `INSERT INTO attendance_events (attendance_session_id, kind, at, payload_json)
     VALUES ($1, $2, clock_timestamp(), $3::jsonb)`,
    [sessionId, kind, JSON.stringify(details)]
  );
}
function pendingChallenge(db, sessionId) {
  return db.one(
    `SELECT * FROM attendance_challenges
     WHERE attendance_session_id = $1 AND responded_at IS NULL AND passed IS NULL AND deadline_at >= clock_timestamp()
     ORDER BY id DESC LIMIT 1`,
    [sessionId]
  );
}
function findChallenge(db, id) {
  return db.one("SELECT * FROM attendance_challenges WHERE id = $1", [id]);
}
function listEvents(db, sessionId) {
  return db.many(
    "SELECT * FROM attendance_events WHERE attendance_session_id = $1 ORDER BY at ASC, id ASC",
    [sessionId]
  );
}
function listChallenges(db, sessionId) {
  return db.many(
    "SELECT * FROM attendance_challenges WHERE attendance_session_id = $1 ORDER BY issued_at ASC, id ASC",
    [sessionId]
  );
}
function listSessionsOfEnrollment(db, userId, programId, limit, offset) {
  return db.many(
    `SELECT s.*, l.title AS lesson_title, l.kind AS lesson_kind, COUNT(*) OVER ()::int AS total
     FROM attendance_sessions s JOIN lessons l ON l.id = s.lesson_id
     WHERE s.user_id = $1 AND s.program_id = $2
     ORDER BY s.started_at DESC, s.id DESC
     LIMIT $3 OFFSET $4`,
    [userId, programId, limit, offset]
  );
}
function findSessionDetail(db, id) {
  return db.one(
    `SELECT s.*, l.title AS lesson_title, l.kind AS lesson_kind, l.duration_minutes AS lesson_duration_minutes,
            p.title AS program_title, u.first_name AS student_first_name, u.last_name AS student_last_name,
            u.anonymized_at AS student_anonymized_at
     FROM attendance_sessions s
     JOIN lessons l ON l.id = s.lesson_id
     JOIN programs p ON p.id = s.program_id
     JOIN users u ON u.id = s.user_id
     WHERE s.id = $1`,
    [id]
  );
}
function findStudentBrief(db, userId) {
  return db.one("SELECT id, first_name, last_name, email, anonymized_at FROM users WHERE id = $1", [
    userId
  ]);
}
function programAttendanceRows(db, programId, search, limit, offset) {
  return db.many(
    `SELECT e.id AS enrollment_id, e.track, u.id AS student_id, u.first_name, u.last_name, u.email,
            u.anonymized_at,
            COUNT(s.id) FILTER (WHERE s.status IN ${COUNTED_STATUSES})::int AS sessions,
            COALESCE(SUM(s.watched_seconds) FILTER (WHERE s.status IN ${COUNTED_STATUSES}), 0)::int AS watched_seconds,
            COALESCE(SUM(s.verified_seconds) FILTER (WHERE s.status IN ${COUNTED_STATUSES}), 0)::int AS verified_seconds,
            COUNT(s.id) FILTER (WHERE s.status = 'flagged')::int AS flagged_sessions,
            COALESCE(SUM(s.tab_switches), 0)::int AS tab_switches,
            COALESCE(SUM(s.inactivity_events), 0)::int AS inactivity_events,
            COALESCE(SUM(s.challenges_total), 0)::int AS challenges_total,
            COALESCE(SUM(s.challenges_failed), 0)::int AS challenges_failed,
            MAX(s.last_heartbeat_at) AS last_watched_at,
            COUNT(*) OVER ()::int AS total
     FROM enrollments e
     JOIN users u ON u.id = e.user_id
     LEFT JOIN attendance_sessions s ON s.user_id = e.user_id AND s.program_id = e.program_id
     WHERE e.program_id = $1
       AND ($2::text = '' OR lower(u.first_name || ' ' || u.last_name) LIKE $2 OR lower(u.email) LIKE $2)
     GROUP BY e.id, u.id
     ORDER BY lower(u.last_name), lower(u.first_name), u.id
     LIMIT $3 OFFSET $4`,
    [programId, search.trim() ? likePattern(search) : "", limit, offset]
  );
}
function programAttendanceTotals(db, programId) {
  return db.one(
    `SELECT COUNT(DISTINCT s.user_id) FILTER (WHERE s.status IN ${COUNTED_STATUSES} AND s.watched_seconds > 0)::int AS students,
              COALESCE(SUM(s.watched_seconds) FILTER (WHERE s.status IN ${COUNTED_STATUSES}), 0)::int AS watched_seconds,
              COALESCE(SUM(s.verified_seconds) FILTER (WHERE s.status IN ${COUNTED_STATUSES}), 0)::int AS verified_seconds,
              COUNT(*) FILTER (WHERE s.status = 'flagged')::int AS flagged_sessions
       FROM attendance_sessions s WHERE s.program_id = $1`,
    [programId]
  ).then((row) => row ?? { students: 0, watched_seconds: 0, verified_seconds: 0, flagged_sessions: 0 });
}
function findEnrollmentAttendance(db, id) {
  return db.one("SELECT id, user_id, program_id, track FROM enrollments WHERE id = $1", [id]);
}

// server/services/attendance.ts
init_lessons();
init_settings2();
init_errors();

// server/media/store.ts
import sharp from "sharp";
var MEDIA_KINDS = [
  "video",
  "document",
  "image",
  "scorm",
  "admission_document",
  "transfer_proof",
  "attendance_capture",
  "pdf"
];
async function storeEncrypted(db, input) {
  const storagePath = ["files", input.kind, randomToken(2), `${randomToken(16)}.bin`].join("/");
  await putObject(storagePath, encryptBuffer(input.buffer, getSecrets().dataEncryptionKey));
  const record = await db.one(
    `INSERT INTO media_assets (kind, owner_id, original_name, mime, size_bytes, storage_path, sha256, encryption_iv, status, metadata_json)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'UVE1', 'ready', $8::jsonb)
     RETURNING id, kind, owner_id, original_name, mime, size_bytes, storage_path, sha256, direct_key, status, metadata_json, created_at`,
    [
      input.kind,
      input.ownerId ?? null,
      input.originalName.slice(0, 255),
      input.mime,
      input.buffer.byteLength,
      storagePath,
      sha256Of(input.buffer),
      JSON.stringify(input.metadata ?? {})
    ]
  );
  if (!record) {
    await deleteObject(storagePath);
    throw new Error("Enregistrement du fichier impossible.");
  }
  return record;
}
async function readEncrypted(db, mediaId) {
  const record = await findMedia(db, mediaId);
  if (!record) return null;
  const file = await getObject(record.storage_path);
  if (!file) return null;
  if (!isEncryptedFile(file)) throw new Error(`Le fichier ${record.id} n'est pas au format chiffr\xE9 attendu.`);
  const key2 = record.direct_key ? Buffer.from(record.direct_key, "base64") : getSecrets().dataEncryptionKey;
  const plain = decryptBuffer(file, key2);
  if (!record.direct_key && sha256Of(plain) !== record.sha256) {
    throw new Error(`Int\xE9grit\xE9 du fichier ${record.id} non v\xE9rifi\xE9e : contenu modifi\xE9.`);
  }
  return { record, buffer: plain };
}
async function findMedia(db, mediaId) {
  return db.one(
    `SELECT id, kind, owner_id, original_name, mime, size_bytes, storage_path, sha256, direct_key, status, metadata_json, created_at
     FROM media_assets WHERE id = $1`,
    [mediaId]
  );
}
async function deleteMedia(db, mediaId) {
  const record = await findMedia(db, mediaId);
  if (!record) return false;
  await deleteObject(record.storage_path);
  const result = await db.execute("DELETE FROM media_assets WHERE id = $1", [mediaId]);
  return (result.rowCount ?? 0) > 0;
}
async function forgetMedia(tx, ids) {
  if (ids.length === 0) return [];
  const rows = await tx.many(
    "DELETE FROM media_assets WHERE id = ANY($1::bigint[]) RETURNING storage_path",
    [ids]
  );
  return rows.map((row) => row.storage_path);
}
async function removeStoredFiles(paths) {
  await deleteObjects(paths);
}
var PUBLIC_IMAGE_WIDTH = 1600;
async function storePublicImage(db, input) {
  const webp = await sharp(input.buffer, { failOn: "error", limitInputPixels: 6e7 }).rotate().resize({ width: PUBLIC_IMAGE_WIDTH, height: PUBLIC_IMAGE_WIDTH, fit: "inside", withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
  const digest = sha256Of(webp);
  const storagePath = `public/images/${digest.slice(0, 2)}/${digest.slice(0, 20)}.webp`;
  await putObject(storagePath, webp);
  const metadata = isBlobStorage() ? { blobUrl: await blobDownloadUrl(storagePath) } : {};
  const record = await db.one(
    `INSERT INTO media_assets (kind, owner_id, original_name, mime, size_bytes, storage_path, sha256, status, metadata_json)
     VALUES ('image', $1, $2, 'image/webp', $3, $4, $5, 'ready', $6::jsonb)
     RETURNING id, kind, owner_id, original_name, mime, size_bytes, storage_path, sha256, direct_key, status, metadata_json, created_at`,
    [input.ownerId, input.originalName.slice(0, 255), webp.byteLength, storagePath, digest, JSON.stringify(metadata)]
  );
  if (!record) {
    await deleteObject(storagePath);
    throw new Error("Enregistrement de l\u2019image impossible.");
  }
  return record;
}

// server/services/attendance.ts
init_attendance_consent();
init_room();
var MAX_SILENCE_MULTIPLIER = 3;
var MAX_WATCH_MULTIPLIER = 3;
var CAPTURE_MAX_DIMENSION = 480;
var ENDED = "Cette s\xE9ance de suivi est termin\xE9e. Ouvrez \xE0 nouveau la le\xE7on pour reprendre.";
var CONSENT_REQUIRED = "Le contr\xF4le d\u2019assiduit\xE9 par webcam n\xE9cessite votre accord explicite.";
function trackingOf(lesson2, settings) {
  return {
    requiredSeconds: watchRequirementOf(lessonCompletionRule(lesson2.kind), lesson2.duration_minutes, settings),
    heartbeatIntervalSec: settings.heartbeatIntervalSec,
    challengeIntervalMinSec: settings.challengeIntervalMinSec,
    challengeIntervalMaxSec: settings.challengeIntervalMaxSec,
    capturePolicy: settings.attendanceCapturePolicy,
    captureRetentionDays: settings.captureRetentionDays
  };
}
async function trackingOfSession(db, session2) {
  const [lesson2, settings] = await Promise.all([findLesson(db, session2.lesson_id), getSettings(db)]);
  return trackingOf(lesson2 ?? { kind: "text", duration_minutes: 0 }, settings);
}
var anomaliesOf = (row) => ({
  tabSwitches: row.tab_switches,
  inactivityEvents: row.inactivity_events,
  challengesFailed: row.challenges_failed
});
function toSessionDto(row, tracking) {
  return {
    id: row.id,
    lessonId: row.lesson_id,
    status: row.status,
    startedAt: row.started_at.toISOString(),
    endedAt: row.ended_at ? row.ended_at.toISOString() : null,
    watchedSeconds: row.watched_seconds,
    verifiedSeconds: row.verified_seconds,
    requiredSeconds: tracking.requiredSeconds,
    heartbeatIntervalSec: tracking.heartbeatIntervalSec,
    tabSwitches: row.tab_switches,
    inactivityEvents: row.inactivity_events,
    challengesTotal: row.challenges_total,
    challengesFailed: row.challenges_failed,
    initialCheckPassed: row.initial_check_passed,
    flagged: row.status === "flagged" || row.status === "in_progress" && hasAttendanceAnomaly(anomaliesOf(row))
  };
}
var toChallengeDto = (row) => ({
  id: row.id,
  nonce: row.nonce,
  issuedAt: row.issued_at.toISOString(),
  deadlineAt: row.deadline_at.toISOString()
});
var toTrackingDto = (tracking) => ({
  challengeIntervalMinSec: tracking.challengeIntervalMinSec,
  challengeIntervalMaxSec: tracking.challengeIntervalMaxSec,
  challengeResponseSec: CHALLENGE_RESPONSE_SECONDS,
  capturePolicy: tracking.capturePolicy,
  captureRetentionDays: tracking.captureRetentionDays
});
var nextChallengeDelay = (settings) => challengeDelaySeconds(settings.challengeIntervalMinSec, settings.challengeIntervalMaxSec);
function readSignals(row) {
  const stored = row.signals_json;
  return typeof stored === "object" && stored !== null ? stored : {};
}
async function failUnansweredChallenges(tx, sessionId, options) {
  const failed = await tx.many(
    `UPDATE attendance_challenges SET passed = false
     WHERE attendance_session_id = $1 AND responded_at IS NULL AND passed IS NULL
       AND ($2::boolean OR deadline_at < clock_timestamp())
     RETURNING id`,
    [sessionId, options.all ?? false]
  );
  if (failed.length === 0) return 0;
  await tx.execute(
    `UPDATE attendance_sessions
     SET challenges_failed = challenges_failed + $2::int, verified_upto_seconds = watched_seconds,
         next_challenge_at = CASE WHEN $3::int IS NULL THEN next_challenge_at
                                  ELSE clock_timestamp() + ($3::int * interval '1 second') END
     WHERE id = $1`,
    [sessionId, failed.length, options.rescheduleInSeconds ?? null]
  );
  for (const { id } of failed) await insertEvent(tx, sessionId, "challenge_expired", { challengeId: id });
  return failed.length;
}
async function issueChallengeIfDue(tx, sessionId) {
  const due = await tx.one(
    `UPDATE attendance_sessions SET next_challenge_at = NULL, challenges_total = challenges_total + 1
     WHERE id = $1 AND next_challenge_at IS NOT NULL AND next_challenge_at <= clock_timestamp()
       AND NOT EXISTS (SELECT 1 FROM attendance_challenges c
                       WHERE c.attendance_session_id = $1 AND c.responded_at IS NULL AND c.passed IS NULL
                         AND c.deadline_at >= clock_timestamp())
     RETURNING id`,
    [sessionId]
  );
  if (!due) return null;
  const challenge = await tx.one(
    `WITH clock AS (SELECT clock_timestamp() AS now)
     INSERT INTO attendance_challenges (attendance_session_id, nonce, issued_at, deadline_at)
     SELECT $1, $2, clock.now, clock.now + ($3::int * interval '1 second') FROM clock
     RETURNING *`,
    [sessionId, randomToken(16), CHALLENGE_RESPONSE_SECONDS]
  );
  if (!challenge) throw new Error("Lancement du contr\xF4le de pr\xE9sence impossible.");
  await insertEvent(tx, sessionId, "challenge_issued", { challengeId: challenge.id });
  return challenge;
}
var scheduleNextChallenge = (tx, sessionId, delaySeconds) => tx.execute(
  `UPDATE attendance_sessions SET next_challenge_at = clock_timestamp() + ($2::int * interval '1 second')
     WHERE id = $1`,
  [sessionId, delaySeconds]
);
async function closeSession(tx, sessionId, reason) {
  const row = await lockSession(tx, sessionId);
  if (!row || row.status !== "in_progress") return null;
  const failed = await failUnansweredChallenges(tx, sessionId, { all: true });
  const status3 = sessionEndStatus({
    watchedSeconds: row.watched_seconds,
    ...anomaliesOf({ ...row, challenges_failed: row.challenges_failed + failed })
  });
  const closed = await tx.one(
    `UPDATE attendance_sessions SET status = $2, ended_at = $3, next_challenge_at = NULL
     WHERE id = $1 AND status = 'in_progress' RETURNING *`,
    [sessionId, status3, row.last_heartbeat_at ?? row.started_at]
  );
  if (closed) await insertEvent(tx, sessionId, "ended", { reason, status: status3 });
  return closed;
}
async function startAttendanceSession(db, user, lessonId) {
  const context = await resolveLessonContext(db, user, lessonId);
  if (context.access.viewer !== "student") {
    throw forbidden("Le suivi de pr\xE9sence est r\xE9serv\xE9 aux personnes inscrites.");
  }
  assertLessonUnlocked(context);
  if (context.rule === "quiz") {
    throw badRequest("Une auto-\xE9valuation se valide en la soumettant : aucun suivi de pr\xE9sence n\u2019est n\xE9cessaire.");
  }
  if (!await hasAttendanceConsent(db, user.id)) {
    throw unprocessable(CONSENT_REQUIRED, { reason: "consent_required" });
  }
  const settings = await getSettings(db);
  const tracking = trackingOf(context.lesson, settings);
  const silenceLimitSec = tracking.heartbeatIntervalSec * MAX_SILENCE_MULTIPLIER;
  const started = await db.tx(async (tx) => {
    await tx.execute("SELECT id FROM users WHERE id = $1 FOR UPDATE", [user.id]);
    let session2 = await openSession(tx, user.id, lessonId);
    if (session2) {
      await tx.execute(
        `UPDATE attendance_sessions
         SET last_heartbeat_at = clock_timestamp(), last_credit_at = clock_timestamp(),
             signals_json = $3::jsonb, next_challenge_at = clock_timestamp()
         WHERE id = $1
           AND COALESCE(last_heartbeat_at, started_at) < clock_timestamp() - ($2::int * interval '1 second')`,
        [session2.id, silenceLimitSec, JSON.stringify(PRESENT_SIGNALS)]
      );
    } else {
      session2 = await tx.one(
        `INSERT INTO attendance_sessions (user_id, program_id, lesson_id, login_session_id, status,
           last_heartbeat_at, last_credit_at, next_challenge_at, signals_json)
         VALUES ($1, $2, $3, $4, 'in_progress', clock_timestamp(), clock_timestamp(), clock_timestamp(), $5::jsonb)
         RETURNING *`,
        [user.id, context.program.id, context.lesson.id, user.sessionId, JSON.stringify(PRESENT_SIGNALS)]
      );
      if (!session2) throw new Error("Ouverture de la s\xE9ance de suivi impossible.");
      await insertEvent(tx, session2.id, "started", {});
    }
    await failUnansweredChallenges(tx, session2.id, { rescheduleInSeconds: 0 });
    const challenge = await pendingChallenge(tx, session2.id) ?? await issueChallengeIfDue(tx, session2.id);
    const current2 = await lockSession(tx, session2.id);
    if (!current2) throw new Error("S\xE9ance de suivi introuvable apr\xE8s ouverture.");
    return { session: current2, challenge };
  });
  return {
    session: toSessionDto(started.session, tracking),
    challenge: started.challenge ? toChallengeDto(started.challenge) : null,
    tracking: toTrackingDto(tracking)
  };
}
async function heartbeatAttendance(db, user, sessionId, signals) {
  const session2 = await findSession(db, sessionId);
  if (!session2 || session2.user_id !== user.id) throw notFound("S\xE9ance de suivi introuvable.");
  if (session2.status !== "in_progress") throw conflict(ENDED);
  const context = await resolveLessonContext(db, user, session2.lesson_id);
  assertLessonUnlocked(context);
  const settings = await getSettings(db);
  const present = isPresent(signals);
  if (signals.camera && !await hasAttendanceConsent(db, user.id)) {
    throw unprocessable(CONSENT_REQUIRED, { reason: "consent_required" });
  }
  const beat = await db.tx(async (tx) => {
    await tx.execute("SELECT id FROM users WHERE id = $1 FOR UPDATE", [user.id]);
    const current2 = await lockSession(tx, sessionId);
    if (!current2 || current2.status !== "in_progress") return null;
    const changes = signalChanges(readSignals(current2), signals);
    for (const event of changes.events) await insertEvent(tx, sessionId, event);
    const updated = await tx.one(
      `UPDATE attendance_sessions s SET
          watched_seconds = LEAST(
            $2::int,
            watched_seconds + (CASE WHEN $5::boolean AND s.last_credit_at IS NOT NULL
              THEN GREATEST(0, FLOOR(LEAST(
                     EXTRACT(EPOCH FROM (clock_timestamp() - s.last_credit_at)),
                     EXTRACT(EPOCH FROM (clock_timestamp() - (SELECT MAX(o.last_credit_at) FROM attendance_sessions o
                       WHERE o.user_id = s.user_id AND o.id <> s.id AND o.status = 'in_progress'
                         AND o.last_credit_at IS NOT NULL))),
                     $3::double precision)))::int
              ELSE 0 END)
          ),
          last_credit_at = CASE WHEN $5::boolean THEN clock_timestamp() ELSE NULL END,
          last_heartbeat_at = clock_timestamp(),
          heartbeats_total = heartbeats_total + 1,
          tab_switches = tab_switches + $6::int,
          inactivity_events = inactivity_events + $7::int,
          signals_json = $4::jsonb
       WHERE s.id = $1
       RETURNING s.*`,
      [
        sessionId,
        context.lesson.duration_minutes * 60 * MAX_WATCH_MULTIPLIER,
        context.heartbeatIntervalSec * MAX_SILENCE_MULTIPLIER,
        JSON.stringify(signals),
        present,
        changes.tabSwitches,
        changes.inactivityEvents
      ]
    );
    if (!updated) throw new Error("Mise \xE0 jour de la s\xE9ance de suivi impossible.");
    await failUnansweredChallenges(tx, sessionId, { rescheduleInSeconds: nextChallengeDelay(settings) });
    const challenge = present ? await issueChallengeIfDue(tx, sessionId) : null;
    return { updated, challenge, credited: present && current2.last_credit_at !== null };
  });
  if (!beat) throw conflict(ENDED);
  const watched = await db.one(
    `SELECT COALESCE(SUM(watched_seconds), 0)::int AS watched FROM attendance_sessions
     WHERE user_id = $1 AND lesson_id = $2 AND status IN ('in_progress', 'valid', 'flagged')`,
    [user.id, session2.lesson_id]
  );
  return {
    sessionId,
    watchedSeconds: watched?.watched ?? 0,
    verifiedSeconds: beat.updated.verified_seconds,
    requiredSeconds: context.requiredSeconds,
    credited: beat.credited,
    challenge: beat.challenge ? toChallengeDto(beat.challenge) : null
  };
}
async function endAttendanceSession(db, user, sessionId) {
  const session2 = await findSession(db, sessionId);
  if (!session2 || session2.user_id !== user.id) throw notFound("S\xE9ance de suivi introuvable.");
  const tracking = await trackingOfSession(db, session2);
  const ended = await db.tx(async (tx) => {
    await tx.execute("SELECT id FROM users WHERE id = $1 FOR UPDATE", [user.id]);
    const current2 = await lockSession(tx, sessionId);
    if (!current2 || current2.status !== "in_progress") return null;
    return closeSession(tx, sessionId, "user");
  });
  if (!ended) throw conflict("Cette s\xE9ance de suivi est d\xE9j\xE0 termin\xE9e.");
  return toSessionDto(ended, tracking);
}
async function respondToChallenge(db, user, challengeId, answer) {
  const challenge = await findChallenge(db, challengeId);
  const session2 = challenge ? await findSession(db, challenge.attendance_session_id) : null;
  if (!challenge || !session2 || session2.user_id !== user.id) {
    throw notFound("Contr\xF4le de pr\xE9sence introuvable.");
  }
  if (session2.status !== "in_progress") throw conflict(ENDED);
  if (!await hasAttendanceConsent(db, user.id)) throw unprocessable(CONSENT_REQUIRED, { reason: "consent_required" });
  const settings = await getSettings(db);
  const outcome = await db.tx(async (tx) => {
    await tx.execute("SELECT id FROM users WHERE id = $1 FOR UPDATE", [user.id]);
    const current2 = await lockSession(tx, session2.id);
    if (!current2 || current2.status !== "in_progress") return { kind: "closed" };
    const locked2 = await tx.one(
      "SELECT * FROM attendance_challenges WHERE id = $1 FOR UPDATE",
      [challengeId]
    );
    if (!locked2 || locked2.attendance_session_id !== session2.id) throw notFound("Contr\xF4le de pr\xE9sence introuvable.");
    if (locked2.responded_at !== null || locked2.passed !== null) return { kind: "answered" };
    if (locked2.nonce !== answer.nonce) return { kind: "nonce" };
    const answered = await tx.one(
      `UPDATE attendance_challenges SET responded_at = clock_timestamp(), passed = $2, liveness_score = $3
       WHERE id = $1 AND responded_at IS NULL AND passed IS NULL AND deadline_at >= clock_timestamp()
       RETURNING *`,
      [challengeId, answer.passed, answer.livenessScore ?? null]
    );
    if (!answered) {
      await failUnansweredChallenges(tx, session2.id, { rescheduleInSeconds: nextChallengeDelay(settings) });
      return { kind: "expired" };
    }
    const passed2 = answered.passed === true;
    await tx.execute(
      `UPDATE attendance_sessions s SET verified_seconds = $2, verified_upto_seconds = watched_seconds,
         challenges_failed = challenges_failed + $3::int,
         initial_check_passed = initial_check_passed OR ($4::boolean AND NOT EXISTS (
           SELECT 1 FROM attendance_challenges c WHERE c.attendance_session_id = s.id AND c.id < $5))
       WHERE s.id = $1`,
      [
        session2.id,
        passed2 ? verifiedAfterPass(current2.watched_seconds, current2.verified_seconds, current2.verified_upto_seconds) : current2.verified_seconds,
        passed2 ? 0 : 1,
        passed2,
        challengeId
      ]
    );
    await scheduleNextChallenge(tx, session2.id, nextChallengeDelay(settings));
    await insertEvent(tx, session2.id, passed2 ? "challenge_passed" : "challenge_failed", {
      challengeId,
      livenessScore: answered.liveness_score
    });
    const updatedSession = await lockSession(tx, session2.id);
    if (!updatedSession) throw new Error("S\xE9ance de suivi introuvable apr\xE8s le contr\xF4le.");
    return { kind: "recorded", challenge: answered, session: updatedSession };
  });
  if (outcome.kind === "closed") throw conflict(ENDED);
  if (outcome.kind === "answered") throw conflict("Ce contr\xF4le de pr\xE9sence a d\xE9j\xE0 re\xE7u une r\xE9ponse.");
  if (outcome.kind === "nonce") throw badRequest("R\xE9ponse incoh\xE9rente avec le contr\xF4le de pr\xE9sence en cours.");
  if (outcome.kind === "expired") throw conflict("Le d\xE9lai de r\xE9ponse \xE0 ce contr\xF4le de pr\xE9sence est d\xE9pass\xE9.");
  const respondedAt = outcome.challenge.responded_at;
  if (!respondedAt) throw new Error("R\xE9ponse au contr\xF4le de pr\xE9sence non dat\xE9e.");
  const passed = outcome.challenge.passed === true;
  return {
    challenge: { id: outcome.challenge.id, passed, respondedAt: respondedAt.toISOString() },
    session: toSessionDto(outcome.session, await trackingOfSession(db, outcome.session)),
    captureRequired: isCaptureRequired(settings.attendanceCapturePolicy, passed),
    captureDeadlineAt: new Date(respondedAt.getTime() + CAPTURE_WINDOW_SECONDS * 1e3).toISOString()
  };
}
async function renderCapture(buffer) {
  try {
    return await sharp2(buffer, { failOn: "error", limitInputPixels: 24e6 }).rotate().resize({ width: CAPTURE_MAX_DIMENSION, height: CAPTURE_MAX_DIMENSION, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
  } catch {
    throw badRequest("Image de contr\xF4le illisible.");
  }
}
async function storeChallengeCapture(db, user, challengeId, image) {
  const challenge = await findChallenge(db, challengeId);
  const session2 = challenge ? await findSession(db, challenge.attendance_session_id) : null;
  if (!challenge || !session2 || session2.user_id !== user.id) {
    throw notFound("Contr\xF4le de pr\xE9sence introuvable.");
  }
  if (challenge.responded_at === null || challenge.passed === null) {
    throw badRequest("R\xE9pondez d\u2019abord au contr\xF4le de pr\xE9sence avant de transmettre son image.");
  }
  if (challenge.capture_media_id !== null) throw conflict("Une image a d\xE9j\xE0 \xE9t\xE9 transmise pour ce contr\xF4le.");
  const settings = await getSettings(db);
  if (!isCaptureRequired(settings.attendanceCapturePolicy, challenge.passed)) {
    throw badRequest("Aucune image de contr\xF4le n\u2019est attendue pour ce contr\xF4le.");
  }
  if (!await hasAttendanceConsent(db, user.id)) throw unprocessable(CONSENT_REQUIRED, { reason: "consent_required" });
  const media = await storeEncrypted(db, {
    kind: "attendance_capture",
    ownerId: user.id,
    originalName: `controle-${challengeId}.jpg`,
    mime: "image/jpeg",
    buffer: await renderCapture(image.buffer),
    metadata: { challengeId, sessionId: session2.id, programId: session2.program_id }
  });
  const linked = await db.tx(async (tx) => {
    await tx.execute("SELECT id FROM users WHERE id = $1 FOR UPDATE", [user.id]);
    const attached = await tx.one(
      `UPDATE attendance_challenges SET capture_media_id = $2
       WHERE id = $1 AND capture_media_id IS NULL AND responded_at IS NOT NULL
         AND clock_timestamp() <= responded_at + ($3::int * interval '1 second')
       RETURNING id`,
      [challengeId, media.id, CAPTURE_WINDOW_SECONDS]
    );
    if (!attached) return false;
    await insertEvent(tx, session2.id, "capture_stored", { challengeId, mediaId: media.id });
    return true;
  });
  if (!linked) {
    await deleteMedia(db, media.id);
    throw conflict("Le d\xE9lai de transmission de l\u2019image est d\xE9pass\xE9, ou une image a d\xE9j\xE0 \xE9t\xE9 transmise.");
  }
  return {
    challengeId,
    capturedAt: media.created_at.toISOString(),
    deletedAfter: new Date(media.created_at.getTime() + settings.captureRetentionDays * 864e5).toISOString()
  };
}

// server/jobs/tasks.ts
var WINDOWS_MS = {
  "attendance-sweep": 5 * 6e4,
  "exam-reminders": 15 * 6e4,
  "webinar-reminders": 15 * 6e4,
  "installment-reminders": 60 * 6e4,
  "audit-reminders": 60 * 6e4,
  "auto-block": 60 * 6e4,
  purge: 60 * 6e4,
  backup: 20 * 60 * 6e4
};

// server/jobs/runner.ts
function emailWorkerContext(db) {
  return { db, resendApiKey: config.RESEND_API_KEY, fromEmail: config.RESEND_FROM_EMAIL };
}

// server/app.ts
import crypto14 from "node:crypto";
import express2 from "express";
import compression from "compression";
import cookieParser from "cookie-parser";
import fs5 from "node:fs";
import path6 from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";

// server/db/client.ts
import pg from "pg";
pg.types.setTypeParser(20, (value) => value === null ? null : Number(value));
pg.types.setTypeParser(1700, (value) => value === null ? null : Number(value));
var SLOW_QUERY_MS = 1e3;
var Db = class _Db {
  inTransaction;
  executor;
  constructor(executor, inTransaction = false) {
    this.executor = executor;
    this.inTransaction = inTransaction;
  }
  async run(text2, params) {
    const startedAt = process.hrtime.bigint();
    try {
      return await this.executor.query(text2, params);
    } catch (error) {
      const dbError = error;
      if (dbError?.code === "23505") {
        throw new UniqueConstraintError(dbError.constraint ?? "inconnu", dbError.table ?? "");
      }
      throw error;
    } finally {
      const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      if (elapsedMs > SLOW_QUERY_MS) {
        logger.warn({ elapsedMs: Math.round(elapsedMs), query: text2.slice(0, 200) }, "Requ\xEAte lente");
      }
    }
  }
  async many(text2, params = []) {
    const result = await this.run(text2, params);
    return result.rows;
  }
  async one(text2, params = []) {
    const rows = await this.many(text2, params);
    return rows[0] ?? null;
  }
  /**
   * Exécute une écriture (INSERT/UPDATE/DELETE/DDL) sans lire de lignes.
   * Nommée « execute » et non « exec » : « exec » est le nom de child_process.exec,
   * et cette méthode ne lance aucun processus — elle envoie du SQL paramétré.
   */
  async execute(text2, params = []) {
    return this.run(text2, params);
  }
  /**
   * Exécute plusieurs écritures atomiquement. Imbriquée, elle devient un point de sauvegarde.
   */
  async tx(fn) {
    if (this.inTransaction) {
      await this.execute("SAVEPOINT tx_step");
      try {
        const result = await fn(this);
        await this.execute("RELEASE SAVEPOINT tx_step");
        return result;
      } catch (error) {
        await this.execute("ROLLBACK TO SAVEPOINT tx_step").catch(() => void 0);
        throw error;
      }
    }
    if (!(this.executor instanceof pg.Pool)) {
      throw new Error("Transaction hors pool non support\xE9e.");
    }
    const client = await this.executor.connect();
    try {
      await client.query("BEGIN");
      try {
        const result = await fn(new _Db(client, true));
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => void 0);
        throw error;
      }
    } finally {
      client.release();
    }
  }
};
var UniqueConstraintError = class extends Error {
  constraint;
  table;
  constructor(constraint, table) {
    super(`Violation de la contrainte d'unicit\xE9 \xAB ${constraint} \xBB sur \xAB ${table} \xBB.`);
    this.name = "UniqueConstraintError";
    this.constraint = constraint;
    this.table = table;
  }
};
function createPool(connectionString, options = {}) {
  const pool = new pg.Pool({
    connectionString,
    max: options.max ?? 10,
    idleTimeoutMillis: 3e4,
    connectionTimeoutMillis: 1e4,
    query_timeout: options.statementTimeoutMs ?? 3e4,
    application_name: "universite-valmont"
  });
  pool.on("error", (error) => {
    logger.error({ err: error }, "Connexion PostgreSQL perdue");
  });
  return pool;
}
function createDb(pool) {
  return new Db(pool);
}

// server/http/errors.ts
init_errors();
var apiNotFoundHandler = (req, res, next) => {
  if (req.path.startsWith("/api/")) {
    res.status(404).json({
      error: { message: "Point d\u2019API introuvable.", code: "NOT_FOUND", requestId: res.locals.requestId }
    });
    return;
  }
  next();
};
var errorHandler = (err, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const requestId = res.locals.requestId ?? "";
  const respond = (status3, message, code, details) => {
    res.status(status3).json({
      error: { message, code, ...details !== void 0 ? { details } : {}, requestId }
    });
  };
  if (err instanceof ApiError) {
    if (err.status === 429 && typeof err.details === "object" && err.details && "retryAfterSeconds" in err.details) {
      res.setHeader("Retry-After", String(err.details.retryAfterSeconds));
    }
    if (err.status >= 500) {
      req.log.error({ err, code: err.code }, "Erreur API");
    }
    respond(err.status, err.message, err.code, err.details);
    return;
  }
  const anyErr = err;
  if (err instanceof UniqueConstraintError) {
    respond(409, "Cette action a d\xE9j\xE0 \xE9t\xE9 effectu\xE9e : la donn\xE9e existe d\xE9j\xE0.", "CONFLICT");
    return;
  }
  if (anyErr?.type === "entity.too.large") {
    respond(413, "Requ\xEAte trop volumineuse.", "PAYLOAD_TOO_LARGE");
    return;
  }
  if (anyErr?.type === "entity.parse.failed") {
    respond(400, "Corps de requ\xEAte JSON invalide.", "INVALID_JSON");
    return;
  }
  if (anyErr?.code === "LIMIT_FILE_SIZE") {
    respond(413, "Fichier trop volumineux.", "PAYLOAD_TOO_LARGE");
    return;
  }
  if (anyErr?.code === "LIMIT_UNEXPECTED_FILE" || anyErr?.code === "LIMIT_FILE_COUNT") {
    respond(400, "Fichier inattendu ou trop nombreux.", "BAD_REQUEST");
    return;
  }
  if (typeof anyErr?.status === "number" && anyErr.status >= 400 && anyErr.status < 500) {
    const status3 = anyErr.status;
    const message = anyErr.expose ? anyErr.message ?? "Requ\xEAte invalide." : status3 === 404 ? "Ressource introuvable." : "Ressource non accessible.";
    const code = status3 === 404 ? "NOT_FOUND" : status3 === 403 ? "FORBIDDEN" : "BAD_REQUEST";
    respond(status3, message, code);
    return;
  }
  req.log.error({ err, requestId }, "Erreur interne");
  respond(500, "Erreur interne du serveur. R\xE9essayez dans un instant.", "INTERNAL_ERROR");
};

// server/http/security.ts
import crypto4 from "node:crypto";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
var SAFE_METHODS = /* @__PURE__ */ new Set(["GET", "HEAD", "OPTIONS"]);
function contentSecurityPolicy() {
  const isDev = !isProduction;
  return {
    defaultSrc: ["'self'"],
    // En développement, Vite a besoin de scripts inline et de eval pour le rechargement à chaud.
    scriptSrc: isDev ? ["'self'", "'unsafe-inline'", "'unsafe-eval'"] : ["'self'", "'wasm-unsafe-eval'"],
    styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", "data:", "blob:"],
    fontSrc: ["'self'"],
    // En développement, la connexion au serveur de rechargement passe par WebSocket.
    connectSrc: isDev ? ["'self'", "ws:", "wss:"] : ["'self'"],
    mediaSrc: ["'self'", "blob:"],
    frameSrc: ["'self'", "blob:"],
    objectSrc: ["'none'"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
    frameAncestors: ["'none'"],
    ...isProduction ? { upgradeInsecureRequests: [] } : {}
  };
}
var securityHeaders = helmet({
  contentSecurityPolicy: { directives: contentSecurityPolicy() },
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: "same-origin" },
  referrerPolicy: { policy: "strict-origin-when-cross-origin" },
  strictTransportSecurity: isProduction ? { maxAge: 31536e3, includeSubDomains: true } : false
});
var PRESENCE_HEARTBEAT = /\/api\/lms\/attendance\/sessions\/\d+\/heartbeat\/?(\?.*)?$/;
var fullPathOf = (req) => `${req.baseUrl}${req.url}`;
function isPresenceHeartbeat(req) {
  return PRESENCE_HEARTBEAT.test(fullPathOf(req));
}
var requestLogger = pinoHttp({
  logger,
  autoLogging: {
    ignore: (req) => {
      const url = (req.url ?? "").split("?")[0] ?? "";
      return url.startsWith("/api/health") || PRESENCE_HEARTBEAT.test(url) || /\.[a-z0-9]+$/i.test(url);
    }
  },
  customLogLevel: (_req, res, err) => {
    if (err || res.statusCode >= 500) return "silent";
    return res.statusCode >= 400 ? "info" : "debug";
  },
  genReqId: (req, res) => {
    const header3 = req.headers["x-request-id"];
    const id = typeof header3 === "string" && /^[A-Za-z0-9-]{8,64}$/.test(header3) ? header3 : crypto4.randomUUID();
    res.locals.requestId = id;
    res.setHeader("X-Request-Id", id);
    return id;
  }
});
function limiter(options) {
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    // La confiance accordée aux en-têtes de proxy est réglée explicitement par TRUST_PROXY.
    validate: { xForwardedForHeader: false, trustProxy: false },
    skip: options.skipSuccessful ? (_req, res) => res.statusCode < 400 : options.skip,
    handler: (req, res) => {
      const state = req.rateLimit;
      const secondsLeft = state?.resetTime ? Math.max(1, Math.ceil((state.resetTime.getTime() - Date.now()) / 1e3)) : 0;
      if (secondsLeft > 0) res.setHeader("Retry-After", String(secondsLeft));
      res.status(429).json({
        error: {
          message: options.message,
          code: "TOO_MANY_REQUESTS",
          ...secondsLeft > 0 ? { retryAfterSeconds: secondsLeft } : {},
          requestId: res.locals.requestId
        }
      });
    }
  });
}
function createApiLimiters() {
  return {
    global: limiter({
      windowMs: 6e4,
      limit: 900,
      message: "Trop de requ\xEAtes. Patientez un instant avant de r\xE9essayer.",
      skip: isPresenceHeartbeat
    }),
    presence: limiter({
      windowMs: 6e4,
      // Quatre signaux par minute et par spectateur : de quoi pour plus de deux mille derrière une même adresse.
      limit: 1e4,
      message: "Trop de signaux de pr\xE9sence. Patientez un instant avant de r\xE9essayer."
    }),
    auth: limiter({
      windowMs: 5 * 6e4,
      limit: 30,
      skipSuccessful: true,
      message: "Trop de tentatives. R\xE9essayez dans quelques minutes."
    }),
    publicVerify: limiter({
      windowMs: 6e4,
      limit: 60,
      message: "Trop de v\xE9rifications. R\xE9essayez dans un instant."
    }),
    upload: limiter({
      windowMs: 60 * 6e4,
      limit: 120,
      message: "Trop de fichiers transmis. R\xE9essayez plus tard."
    }),
    webhook: limiter({
      windowMs: 6e4,
      limit: 600,
      message: "Trop de notifications. R\xE9essayez dans un instant."
    })
  };
}
var isApiPath = (url) => url === "/api" || url.startsWith("/api/");
var sameOriginJsonOnly = (req, res, next) => {
  if (SAFE_METHODS.has(req.method) || !isApiPath(req.path) || req.path.startsWith("/api/webhooks/")) {
    next();
    return;
  }
  const fetchSite = req.headers["sec-fetch-site"];
  if (typeof fetchSite === "string" && fetchSite === "cross-site") {
    res.status(403).json({ error: { message: "Requ\xEAte venant d\u2019un autre site refus\xE9e.", code: "CSRF_REJECTED" } });
    return;
  }
  const origin = req.headers.origin;
  if (typeof origin === "string" && origin.length > 0) {
    const expected = `${req.protocol}://${req.get("host")}`;
    if (origin !== expected && origin !== config.APP_URL) {
      res.status(403).json({ error: { message: "Requ\xEAte venant d\u2019un autre site refus\xE9e.", code: "CSRF_REJECTED" } });
      return;
    }
  }
  const contentType = String(req.headers["content-type"] ?? "");
  if (!/^application\/json\b/i.test(contentType) && !/^multipart\/form-data\b/i.test(contentType)) {
    res.status(415).json({
      error: { message: "Format de requ\xEAte non pris en charge : JSON attendu.", code: "UNSUPPORTED_MEDIA_TYPE" }
    });
    return;
  }
  next();
};

// server/routes/account.ts
init_payments();
import path4 from "node:path";

// server/db/repositories/admissions.ts
function findAdmissionById(db, id) {
  return db.one("SELECT * FROM admissions WHERE id = $1", [id]);
}
function listAdmissionsForUser(db, userId) {
  return db.many("SELECT * FROM admissions WHERE user_id = $1 ORDER BY created_at DESC, id DESC", [
    userId
  ]);
}
async function listAdmissions(db, filter) {
  const conditions = [];
  const params = [];
  if (filter.status) {
    params.push(filter.status);
    conditions.push(`a.status = $${params.length}`);
  }
  if (filter.programId) {
    params.push(filter.programId);
    conditions.push(`a.program_id = $${params.length}`);
  }
  if (filter.search) {
    params.push(`%${filter.search.trim().toLowerCase()}%`);
    conditions.push(
      `(lower(u.first_name || ' ' || u.last_name) LIKE $${params.length}
        OR lower(u.email) LIKE $${params.length} OR lower(p.title) LIKE $${params.length})`
    );
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  return db.many(
    `SELECT a.*, (u.first_name || ' ' || u.last_name) AS student_name, u.email AS student_email
     FROM admissions a JOIN users u ON u.id = a.user_id JOIN programs p ON p.id = a.program_id
     ${where}
     ORDER BY CASE a.status WHEN 'pending' THEN 0 WHEN 'incomplete' THEN 1 ELSE 2 END, a.created_at DESC
     LIMIT 500`,
    params
  );
}
async function documentsByAdmission(db, admissionIds) {
  const map = /* @__PURE__ */ new Map();
  const wanted = [...new Set(admissionIds)];
  if (wanted.length === 0) return map;
  const rows = await db.many(
    "SELECT * FROM admission_documents WHERE admission_id = ANY($1::bigint[]) ORDER BY id ASC",
    [wanted]
  );
  for (const row of rows) {
    const list2 = map.get(row.admission_id) ?? [];
    list2.push(row);
    map.set(row.admission_id, list2);
  }
  return map;
}
async function admissionMedia(db, mediaIds) {
  const map = /* @__PURE__ */ new Map();
  const wanted = [...new Set(mediaIds)];
  if (wanted.length === 0) return map;
  const rows = await db.many(
    "SELECT id, owner_id, original_name, mime, size_bytes, kind FROM media_assets WHERE id = ANY($1::bigint[])",
    [wanted]
  );
  for (const row of rows) map.set(row.id, row);
  return map;
}

// server/routes/account.ts
init_enrollments();
init_settings2();
init_errors();

// shared/permissions.ts
var PERMISSIONS = [
  "catalog:manage",
  "courses:edit_own",
  "courses:edit_all",
  "students:read_own",
  "students:read_all",
  "attendance:read_own",
  "attendance:read_all",
  "grades:edit_own",
  "grades:edit_all",
  "exams:manage",
  "admissions:read",
  "admissions:decide",
  "finance:read",
  "finance:export",
  "finance:confirm_transfer",
  "enrollments:block",
  "certificates:issue",
  "certificates:revoke",
  "users:read",
  "users:manage",
  "settings:manage",
  "logs:security:read",
  "logs:email:read",
  "audit:read",
  "forum:moderate",
  "messaging:read_program"
];
var NONE = [];
var TEACHER = [
  "courses:edit_own",
  "students:read_own",
  "attendance:read_own",
  "grades:edit_own",
  "forum:moderate",
  "messaging:read_program"
];
var PEDAGOGICAL_LEAD = [
  "catalog:manage",
  "courses:edit_own",
  "courses:edit_all",
  "students:read_own",
  "students:read_all",
  "attendance:read_own",
  "attendance:read_all",
  "grades:edit_own",
  "grades:edit_all",
  "exams:manage",
  "admissions:read",
  "admissions:decide",
  "certificates:issue",
  "users:read",
  "forum:moderate",
  "messaging:read_program"
];
var FINANCE = [
  "finance:read",
  "finance:export",
  "finance:confirm_transfer",
  "enrollments:block"
];
var ROLE_PERMISSIONS = {
  student: NONE,
  auditor: NONE,
  teacher: TEACHER,
  pedagogical_lead: PEDAGOGICAL_LEAD,
  finance: FINANCE,
  admin: PERMISSIONS
};
function hasPermission(role, permission) {
  return ROLE_PERMISSIONS[role].includes(permission);
}

// server/crypto/tokens.ts
import crypto5 from "node:crypto";
function hashToken(token) {
  return crypto5.createHash("sha256").update(token).digest("hex");
}
function timingSafeEqualStrings(a, b) {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    crypto5.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto5.timingSafeEqual(bufA, bufB);
}

// server/auth/middleware.ts
init_errors();

// server/lib/constants.ts
var OTP_TTL_MINUTES = 10;
var OTP_MAX_ATTEMPTS_PER_CODE = 5;
var OTP_RATE_LIMIT_MAX = 3;
var OTP_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1e3;
var INLINE_UPLOAD_LIMIT = 4 * 1024 * 1024;
var inlineLimit = (n) => process.env.VERCEL === "1" ? Math.min(n, INLINE_UPLOAD_LIMIT) : n;
var UPLOAD_LIMITS = {
  admissionDocument: inlineLimit(5 * 1024 * 1024),
  programImage: inlineLimit(5 * 1024 * 1024),
  lessonDocument: 50 * 1024 * 1024,
  video: 2 * 1024 * 1024 * 1024,
  scormPackage: 200 * 1024 * 1024,
  transferProof: inlineLimit(5 * 1024 * 1024),
  attendanceCapture: inlineLimit(200 * 1024)
};
var SESSION_COOKIE_NAME = "valmont_session";
var CSRF_HEADER = "x-csrf-token";
var CSRF_EXEMPT_PREFIXES = ["/api/webhooks/"];

// server/http/cookies.ts
var SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "strict",
  secure: config.NODE_ENV === "production",
  path: "/"
};
function setSessionCookie(res, token, expiresAt) {
  res.cookie(SESSION_COOKIE_NAME, token, {
    ...SESSION_COOKIE_OPTIONS,
    expires: expiresAt
  });
}
function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE_NAME, { ...SESSION_COOKIE_OPTIONS, expires: /* @__PURE__ */ new Date(0), maxAge: 0 });
}

// server/auth/session.ts
init_settings2();
var USER_COLUMNS = `u.id AS user_id, u.first_name, u.last_name, u.phone, u.email, u.role, u.academic_status,
  u.email_verified, u.is_active, u.anonymized_at`;
var SESSION_COLUMNS = `s.id AS session_id, s.csrf_token, s.expires_at, s.absolute_expires_at, s.last_active_at,
  s.fingerprint, s.ip_address, s.revoked_at`;
var SLIDE_THRESHOLD_MS = 6e4;
function deviceLabel(userAgent) {
  if (/iPad|Tablet|Silk/i.test(userAgent)) return "Tablette";
  if (/Mobile|Android|iPhone|iPod/i.test(userAgent)) return "T\xE9l\xE9phone mobile";
  return "Ordinateur";
}
function deviceFingerprint(meta) {
  return sha256Hex(`${meta.userAgent}|${meta.acceptLanguage}`);
}
function toAuthUser(row) {
  return {
    id: row.user_id,
    firstName: row.first_name,
    lastName: row.last_name,
    phone: row.phone,
    email: row.email,
    role: row.role,
    academicStatus: row.academic_status,
    emailVerified: row.email_verified,
    sessionId: row.session_id,
    csrfToken: row.csrf_token
  };
}
async function listActiveSessions(db, userId) {
  return db.many(
    `SELECT id, csrf_token, expires_at, absolute_expires_at, last_active_at, fingerprint, ip_address, revoked_at,
            device_label, user_agent, created_at
     FROM sessions WHERE user_id = $1 AND revoked_at IS NULL ORDER BY last_active_at DESC, id DESC`,
    [userId]
  );
}
async function createSession(db, userId, meta, context) {
  const settings = await getSettings(db);
  const now = Date.now();
  const expiresAt = new Date(now + settings.sessionIdleMinutes * 6e4);
  const absoluteExpiresAt = new Date(now + settings.sessionMaxHours * 36e5);
  const token = randomToken(32);
  const csrfToken = randomToken(24);
  const fingerprint = deviceFingerprint(meta);
  const evicted = await db.execute(
    `UPDATE sessions SET revoked_at = now(), revoke_reason = 'device_limit'
     WHERE user_id = $1 AND revoked_at IS NULL AND id NOT IN (
       SELECT id FROM sessions WHERE user_id = $1 AND revoked_at IS NULL
       ORDER BY last_active_at DESC, id DESC LIMIT $2
     )`,
    [userId, Math.max(0, settings.sessionMaxActive - 1)]
  );
  await db.execute(
    `INSERT INTO sessions
       (user_id, token_hash, csrf_token, device_label, ip_address, user_agent, fingerprint,
        last_active_at, expires_at, absolute_expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now(), $8, $9)`,
    [
      userId,
      hashToken(token),
      csrfToken,
      deviceLabel(meta.userAgent),
      meta.ip,
      meta.userAgent.slice(0, 200),
      fingerprint,
      expiresAt,
      absoluteExpiresAt
    ]
  );
  if ((evicted.rowCount ?? 0) > 0) {
    await notifyEvictedSessions(db, userId, meta, context, evicted.rowCount ?? 0);
  }
  return { token, csrfToken, expiresAt, absoluteExpiresAt, evictedSessions: evicted.rowCount ?? 0 };
}
async function notifyEvictedSessions(db, userId, meta, context, count) {
  const owner = await db.one(
    "SELECT first_name, email FROM users WHERE id = $1",
    [userId]
  );
  if (!owner) return;
  const content = renderEmail({
    title: "Nouvelle connexion \xE0 votre compte",
    greetingName: owner.first_name,
    intro: "Votre compte vient d\u2019\xEAtre ouvert sur un nouvel appareil.",
    paragraphs: [
      "Le nombre d\u2019appareils connect\xE9s simultan\xE9ment est limit\xE9 : la session la plus ancienne a \xE9t\xE9 ferm\xE9e pour laisser place \xE0 la nouvelle."
    ],
    note: "Si vous \xEAtes \xE0 l\u2019origine de cette connexion, aucune action n\u2019est n\xE9cessaire. Sinon, modifiez imm\xE9diatement votre mot de passe."
  });
  await enqueueEmail(db, {
    recipientEmail: owner.email,
    recipientName: owner.first_name,
    templateKey: "session_revoked",
    subject: content.subject,
    htmlBody: content.htmlBody,
    textBody: content.textBody
  });
  await logSecurityEvent(db, {
    userId,
    eventType: "session_evicted_device_limit",
    severity: "warning",
    ip: meta.ip,
    userAgent: meta.userAgent,
    details: `${count} session(s) ferm\xE9e(s) : limite d\u2019appareils atteinte.`,
    requestId: context?.requestId
  });
}
async function authenticateSession(db, token, meta) {
  const row = await db.one(
    `SELECT ${SESSION_COLUMNS}, ${USER_COLUMNS}
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1`,
    [hashToken(token)]
  );
  if (!row || row.revoked_at) return { user: null, reason: "expired" };
  const now = Date.now();
  if (now >= row.expires_at.getTime() || now >= row.absolute_expires_at.getTime()) {
    await db.execute(
      "UPDATE sessions SET revoked_at = now(), revoke_reason = 'expired' WHERE id = $1 AND revoked_at IS NULL",
      [row.session_id]
    );
    return { user: null, reason: "expired" };
  }
  if (!row.is_active || row.anonymized_at) {
    await db.execute(
      "UPDATE sessions SET revoked_at = now(), revoke_reason = 'inactive' WHERE id = $1 AND revoked_at IS NULL",
      [row.session_id]
    );
    return { user: null, reason: "inactive" };
  }
  const fingerprint = deviceFingerprint(meta);
  if (fingerprint !== row.fingerprint) {
    await db.execute(
      "UPDATE sessions SET revoked_at = now(), revoke_reason = 'fingerprint_changed' WHERE id = $1 AND revoked_at IS NULL",
      [row.session_id]
    );
    return { user: null, reason: "fingerprint" };
  }
  if (now - row.last_active_at.getTime() >= SLIDE_THRESHOLD_MS) {
    const idle = row.expires_at.getTime() - row.last_active_at.getTime();
    const newExpiry = new Date(Math.min(now + idle, row.absolute_expires_at.getTime()));
    await db.execute("UPDATE sessions SET last_active_at = now(), expires_at = $2 WHERE id = $1", [
      row.session_id,
      newExpiry
    ]);
  }
  return { user: toAuthUser(row), revokedOthers: false };
}
async function revokeSession(db, sessionId, reason, ownedByUserId) {
  const result = await db.execute(
    `UPDATE sessions SET revoked_at = now(), revoke_reason = $3
     WHERE id = $1 AND revoked_at IS NULL AND ($2::bigint IS NULL OR user_id = $2)`,
    [sessionId, ownedByUserId ?? null, reason]
  );
  return (result.rowCount ?? 0) > 0;
}
async function revokeAllSessions(db, userId, reason, exceptSessionId) {
  const result = await db.execute(
    `UPDATE sessions SET revoked_at = now(), revoke_reason = $2
     WHERE user_id = $1 AND revoked_at IS NULL AND ($3::bigint IS NULL OR id <> $3)`,
    [userId, reason, exceptSessionId ?? null]
  );
  return result.rowCount ?? 0;
}

// server/auth/middleware.ts
var SAFE_METHODS2 = /* @__PURE__ */ new Set(["GET", "HEAD", "OPTIONS"]);
function getDb(req) {
  return req.app.locals.db;
}
function clientIp(req) {
  return req.ip ?? req.socket.remoteAddress ?? "inconnu";
}
function sessionMeta(req) {
  return {
    ip: clientIp(req),
    userAgent: truncate(String(req.get("user-agent") ?? "Navigateur inconnu"), 200),
    acceptLanguage: truncate(String(req.get("accept-language") ?? ""), 100)
  };
}
function readSessionToken(req) {
  const raw = req.headers.cookie;
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE_NAME) return decodeURIComponent(rest.join("="));
  }
  return null;
}
function authUser(req) {
  if (!req.authUser) throw unauthorized();
  return req.authUser;
}
var FAILURE_MESSAGES = {
  missing: "Authentification requise.",
  expired: "Session expir\xE9e apr\xE8s inactivit\xE9 ou r\xE9voqu\xE9e. Reconnectez-vous.",
  inactive: "Compte d\xE9sactiv\xE9.",
  fingerprint: "Session ferm\xE9e : elle a \xE9t\xE9 utilis\xE9e depuis un autre navigateur ou appareil. Reconnectez-vous."
};
var requireAuth = async (req, res, next) => {
  const token = readSessionToken(req);
  if (!token) {
    next(unauthorized());
    return;
  }
  const outcome = await authenticateSession(getDb(req), token, sessionMeta(req));
  if (!outcome.user) {
    clearSessionCookie(res);
    next(unauthorized(FAILURE_MESSAGES[outcome.reason]));
    return;
  }
  req.authUser = outcome.user;
  const needsCsrf = !SAFE_METHODS2.has(req.method) && !CSRF_EXEMPT_PREFIXES.some((prefix) => req.path.startsWith(prefix));
  if (needsCsrf) {
    const given = String(req.get(CSRF_HEADER) ?? "");
    if (!given || !timingSafeEqualStrings(given, outcome.user.csrfToken)) {
      next(forbidden("Jeton de s\xE9curit\xE9 manquant ou invalide. Rechargez la page puis r\xE9essayez."));
      return;
    }
  }
  next();
};
var optionalAuth = async (req, _res, next) => {
  const token = readSessionToken(req);
  if (token) {
    try {
      const outcome = await authenticateSession(getDb(req), token, sessionMeta(req));
      if (outcome.user) req.authUser = outcome.user;
    } catch {
    }
  }
  next();
};
function requirePermission(...permissions) {
  return [
    requireAuth,
    (req, _res, next) => {
      const user = authUser(req);
      if (!permissions.some((permission) => hasPermission(user.role, permission))) {
        next(forbidden());
        return;
      }
      next();
    }
  ];
}

// server/http/context.ts
function requestContext(req, res) {
  const user = authUser(req);
  const meta = sessionMeta(req);
  return {
    db: getDb(req),
    user,
    userId: user.id,
    ip: clientIp(req),
    userAgent: meta.userAgent,
    requestId: res.locals.requestId
  };
}
function publicContext(req, res) {
  return { db: getDb(req), ip: clientIp(req), requestId: res.locals.requestId };
}

// server/http/validate.ts
init_errors();
import { z as z3 } from "zod";
z3.config(z3.locales.fr());
function toValidationIssues(error, target) {
  return error.issues.map((issue) => ({
    field: issue.path.length > 0 ? issue.path.join(".") : target,
    message: issue.message
  }));
}
function toApiError(error, target) {
  const details = toValidationIssues(error, target);
  const summary = details.map((issue) => `${issue.field} : ${issue.message}`).join(" ; ");
  const first = details[0]?.message ?? "Requ\xEAte invalide.";
  return new ApiError(
    400,
    details.length === 1 ? first : `Requ\xEAte invalide (${summary}).`,
    "VALIDATION_ERROR",
    details
  );
}
function validate(target, schema) {
  return (req, _res, next) => {
    const result = schema.safeParse(req[target]);
    if (!result.success) {
      next(toApiError(result.error, target));
      return;
    }
    req.validated = { ...req.validated, [target]: result.data };
    next();
  };
}
var IdParams = z3.object({ id: z3.coerce.number().int().positive() });
var SlugParams = z3.object({ slug: z3.string().min(1).max(200) });
var PageQuery = z3.object({
  page: z3.coerce.number().int().min(1).max(1e5).default(1),
  limit: z3.coerce.number().int().min(1).max(200).default(20)
});

// server/http/router.ts
function defaultGuard(spec) {
  if (spec.guard) return spec.guard;
  if (spec.auth === "public") return [];
  if (spec.auth === "session") return [requireAuth];
  if (!spec.permission) {
    throw new Error(`Route ${spec.method.toUpperCase()} ${spec.path} : droit manquant pour auth = 'permission'.`);
  }
  return requirePermission(spec.permission);
}
function registerRoute(router, spec, records = []) {
  records.push({
    method: spec.method,
    path: spec.path,
    summary: spec.summary,
    tags: spec.tags,
    auth: spec.auth,
    permission: spec.permission,
    body: spec.body,
    query: spec.query,
    params: spec.params
  });
  const validators = [];
  if (spec.params) validators.push(validate("params", spec.params));
  if (spec.query) validators.push(validate("query", spec.query));
  if (spec.body) validators.push(validate("body", spec.body));
  router[spec.method](spec.path, ...defaultGuard(spec), ...spec.middleware ?? [], ...validators, spec.handler);
}
function registerRoutes(router, specs, records = []) {
  for (const spec of specs) registerRoute(router, spec, records);
}
function validated(req, target) {
  return req.validated[target];
}

// server/media/upload.ts
init_errors();
import multer from "multer";
import { fileTypeFromBuffer } from "file-type";
function uploadMiddleware(maxBytes, fieldName = "file") {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes, files: 1, fields: 20 }
  });
  return (req, res, next) => {
    upload.single(fieldName)(req, res, (error) => {
      if (!error) {
        next();
        return;
      }
      const failure = error;
      if (failure.code === "LIMIT_FILE_SIZE") {
        next(payloadTooLarge(`Fichier trop volumineux : ${Math.round(maxBytes / (1024 * 1024))} Mo au maximum.`));
        return;
      }
      if (failure.code === "LIMIT_UNEXPECTED_FILE" || failure.code === "LIMIT_FILE_COUNT") {
        next(badRequest(`Un seul fichier est attendu, dans le champ \xAB ${fieldName} \xBB.`));
        return;
      }
      next(badRequest("Versement de fichier impossible."));
    });
  };
}
function uploadedFile(req) {
  const file = req.file;
  if (!file || !file.buffer) throw badRequest("Aucun fichier re\xE7u.");
  return { originalName: file.originalname ?? "fichier", mime: file.mimetype ?? "", buffer: file.buffer };
}
async function sniffFileType(buffer) {
  const detected = await fileTypeFromBuffer(buffer.subarray(0, 4100));
  switch (detected?.mime) {
    case "application/pdf":
      return "pdf";
    case "image/jpeg":
      return "jpg";
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    case "application/zip":
      return "zip";
    case "video/mp4":
      return "mp4";
    default:
      return null;
  }
}

// shared/catalog.ts
var PROGRAM_TYPES = ["cursus", "ponctuelle"];
var LESSON_KINDS = ["video", "document", "webinar", "quiz", "text", "link"];
var ENROLLMENT_STATUSES = ["active", "blocked_payment", "completed", "archived"];
var ADMISSION_STATUSES = ["pending", "incomplete", "validated", "rejected"];
var DOCUMENT_TYPES = ["diplome", "releves", "identite", "autre"];
var ADMISSION_DOCUMENT_LABELS = {
  diplome: "Dernier dipl\xF4me obtenu",
  releves: "Relev\xE9s de notes certifi\xE9s",
  identite: "Pi\xE8ce d\u2019identit\xE9 en cours de validit\xE9",
  autre: "Document compl\xE9mentaire"
};
var REQUIRED_ADMISSION_DOCUMENTS = ["diplome", "releves", "identite"];

// server/services/admissions.ts
init_programs();
init_query_builder();
init_errors();
async function assertAttachableDocuments(db, userId, documents) {
  const seen = /* @__PURE__ */ new Set();
  for (const document of documents) {
    const label = ADMISSION_DOCUMENT_LABELS[document.docType];
    if (seen.has(document.mediaId)) {
      throw badRequest(`La pi\xE8ce \xAB ${label} \xBB figure deux fois dans la liste.`);
    }
    seen.add(document.mediaId);
    const media = await db.one(
      "SELECT kind, owner_id FROM media_assets WHERE id = $1",
      [document.mediaId]
    );
    if (!media || media.kind !== "admission_document" || media.owner_id !== userId) {
      throw badRequest(`La pi\xE8ce \xAB ${label} \xBB est inconnue : versez-la \xE0 nouveau.`);
    }
    const used = await db.one("SELECT 1 FROM admission_documents WHERE media_id = $1", [document.mediaId]);
    if (used) throw badRequest(`La pi\xE8ce \xAB ${label} \xBB est d\xE9j\xE0 utilis\xE9e dans un autre dossier.`);
  }
}
function missingDocumentTypes(documents) {
  return REQUIRED_ADMISSION_DOCUMENTS.filter(
    (type) => !documents.some((document) => document.doc_type === type && document.status !== "rejected")
  );
}
function allRequiredDocumentsValid(documents) {
  return REQUIRED_ADMISSION_DOCUMENTS.every(
    (type) => documents.some((document) => document.doc_type === type && document.status === "valid")
  );
}
async function refreshAdmissionStatus(db, admissionId) {
  const admission = await findAdmissionById(db, admissionId);
  if (!admission) throw notFound("Dossier d\u2019admission introuvable.");
  if (admission.status !== "pending" && admission.status !== "incomplete") return admission;
  const documents = (await documentsByAdmission(db, [admissionId])).get(admissionId) ?? [];
  const status3 = missingDocumentTypes(documents).length === 0 ? "pending" : "incomplete";
  if (status3 === admission.status) return admission;
  const updated = await updateRow(db, "admissions", admissionId, { status: status3 });
  if (!updated) throw notFound("Dossier d\u2019admission introuvable.");
  return updated;
}
async function createAdmission(db, userId, input) {
  const program = await findProgram(db, input.programId);
  if (!program || !program.is_published) throw notFound("Formation introuvable.");
  if (program.type !== "cursus") {
    throw badRequest("Le dossier d\u2019admission ne concerne que les cursus dipl\xF4mants.");
  }
  return db.tx(async (tx) => {
    await tx.execute("SELECT id FROM users WHERE id = $1 FOR UPDATE", [userId]);
    const open = await tx.one(
      `SELECT 1 FROM admissions WHERE user_id = $1 AND program_id = $2
       AND status IN ('pending', 'incomplete', 'validated') LIMIT 1`,
      [userId, program.id]
    );
    if (open) throw conflict("Un dossier d\u2019admission est d\xE9j\xE0 en cours (ou valid\xE9) pour ce cursus.");
    await assertAttachableDocuments(tx, userId, input.documents);
    const previous = await tx.one(
      `SELECT application_fee_paid FROM admissions
       WHERE user_id = $1 AND program_id = $2 AND status = 'rejected' ORDER BY id DESC LIMIT 1`,
      [userId, program.id]
    );
    const admission = await insertRow(tx, "admissions", {
      user_id: userId,
      program_id: program.id,
      status: "incomplete",
      motivation_note: input.motivationNote,
      application_fee_paid: previous?.application_fee_paid ?? false
    });
    for (const document of input.documents) {
      await insertRow(tx, "admission_documents", {
        admission_id: admission.id,
        doc_type: document.docType,
        media_id: document.mediaId,
        status: "pending"
      });
    }
    await tx.execute(
      "UPDATE users SET academic_status = 'candidat', updated_at = now() WHERE id = $1 AND academic_status = 'prospect'",
      [userId]
    );
    return refreshAdmissionStatus(tx, admission.id);
  });
}
async function addAdmissionDocuments(db, userId, admissionId, documents) {
  const admission = await admissionOwnedBy(db, admissionId, userId);
  if (admission.status !== "pending" && admission.status !== "incomplete") {
    throw conflict("Ce dossier a re\xE7u une d\xE9cision : il ne peut plus \xEAtre compl\xE9t\xE9.");
  }
  const count = await db.one(
    "SELECT COUNT(*)::int AS count FROM admission_documents WHERE admission_id = $1",
    [admissionId]
  );
  if ((count?.count ?? 0) + documents.length > 30) {
    throw badRequest("Un dossier ne peut comporter plus de 30 pi\xE8ces.");
  }
  await db.tx(async (tx) => {
    await assertAttachableDocuments(tx, userId, documents);
    for (const document of documents) {
      await insertRow(tx, "admission_documents", {
        admission_id: admissionId,
        doc_type: document.docType,
        media_id: document.mediaId,
        status: "pending"
      });
    }
  });
  return refreshAdmissionStatus(db, admissionId);
}
async function reviewAdmissionDocument(db, documentId, input, reviewer) {
  const document = await db.one(
    `SELECT d.*, a.user_id, p.title AS program_title FROM admission_documents d
     JOIN admissions a ON a.id = d.admission_id JOIN programs p ON p.id = a.program_id
     WHERE d.id = $1`,
    [documentId]
  );
  if (!document) throw notFound("Pi\xE8ce justificative introuvable.");
  const current2 = await findAdmissionById(db, document.admission_id);
  if (!current2 || current2.status !== "pending" && current2.status !== "incomplete") {
    throw conflict("Ce dossier a d\xE9j\xE0 re\xE7u une d\xE9cision.");
  }
  const saved = await updateRow(
    db,
    "admission_documents",
    documentId,
    {
      status: input.status,
      review_comment: input.comment?.trim() || null,
      reviewed_by: reviewer.id,
      reviewed_at: /* @__PURE__ */ new Date()
    },
    { touch: false }
  );
  if (input.status === "rejected") {
    await notifyDocumentRejected(db, document.user_id, document.program_title, document.doc_type, input.comment);
  }
  return { admission: await refreshAdmissionStatus(db, document.admission_id), document: saved };
}
async function notifyDocumentRejected(db, userId, programTitle, docType, comment) {
  const user = await db.one(
    "SELECT first_name, email FROM users WHERE id = $1",
    [userId]
  );
  if (!user) return;
  const content = renderEmail({
    title: `Pi\xE8ce \xE0 remplacer \u2014 ${programTitle}`,
    greetingName: user.first_name,
    intro: "Une des pi\xE8ces de votre dossier d\u2019admission n\u2019a pas pu \xEAtre accept\xE9e.",
    details: [
      { label: "Pi\xE8ce concern\xE9e", value: ADMISSION_DOCUMENT_LABELS[docType] ?? "Pi\xE8ce" },
      { label: "Motif", value: comment?.trim() || "Document illisible ou non conforme." }
    ],
    paragraphs: [
      "D\xE9posez une nouvelle version de cette pi\xE8ce depuis votre espace personnel : votre dossier sera r\xE9examin\xE9 d\xE8s sa r\xE9ception."
    ],
    buttonLabel: "Compl\xE9ter mon dossier",
    buttonUrl: "/espace-personnel",
    note: "Aucun frais suppl\xE9mentaire n\u2019est demand\xE9 pour compl\xE9ter un dossier."
  });
  await enqueueEmail(db, {
    recipientEmail: user.email,
    recipientName: user.first_name,
    templateKey: "admission_document_rejected",
    subject: content.subject,
    htmlBody: content.htmlBody,
    textBody: content.textBody
  });
}
async function decideAdmission(db, admissionId, input, reviewer) {
  const admission = await findAdmissionById(db, admissionId);
  if (!admission) throw notFound("Dossier d\u2019admission introuvable.");
  if (admission.status === "validated" || admission.status === "rejected") {
    throw conflict("Ce dossier a d\xE9j\xE0 re\xE7u une d\xE9cision.");
  }
  const program = await findProgram(db, admission.program_id);
  const documents = (await documentsByAdmission(db, [admissionId])).get(admissionId) ?? [];
  if (input.decision === "validated") {
    if (!allRequiredDocumentsValid(documents)) {
      throw badRequest("Impossible de valider : chaque pi\xE8ce requise doit avoir \xE9t\xE9 accept\xE9e.");
    }
    if (program && program.application_fee_gnf > 0 && !admission.application_fee_paid) {
      throw badRequest("Impossible de valider : les frais de dossier n\u2019ont pas \xE9t\xE9 acquitt\xE9s.");
    }
  }
  const decided = await db.tx(async (tx) => {
    const comment = input.comment?.trim() || null;
    const updated = await updateRow(tx, "admissions", admissionId, {
      status: input.decision,
      reviewer_comment: comment,
      reviewed_by: reviewer.id,
      reviewed_at: /* @__PURE__ */ new Date(),
      decision_notified_at: /* @__PURE__ */ new Date()
    });
    if (!updated) throw notFound("Dossier d\u2019admission introuvable.");
    if (input.decision === "validated") {
      await tx.execute(
        `UPDATE users SET academic_status = 'etudiant_admis', updated_at = now()
         WHERE id = $1 AND academic_status IN ('prospect', 'candidat')`,
        [admission.user_id]
      );
    }
    return updated;
  });
  const student = await db.one(
    "SELECT first_name, email FROM users WHERE id = $1",
    [admission.user_id]
  );
  if (student) {
    const accepted = input.decision === "validated";
    const content = renderEmail({
      title: `${accepted ? "Admission valid\xE9e" : "D\xE9cision sur votre candidature"} \u2014 ${program?.title ?? "Cursus"}`,
      greetingName: student.first_name,
      intro: accepted ? "Votre dossier d\u2019admission a \xE9t\xE9 examin\xE9 : vous \xEAtes admis dans ce cursus." : "Votre dossier d\u2019admission a \xE9t\xE9 examin\xE9 avec attention. Il ne peut malheureusement pas \xEAtre retenu en l\u2019\xE9tat.",
      details: [
        {
          label: "Commentaire de la commission",
          value: input.comment?.trim() || (accepted ? "Dossier conforme." : "\u2014")
        }
      ],
      paragraphs: accepted ? [
        "Pour confirmer votre inscription, r\xE9glez les frais d\u2019inscription annuels depuis votre espace personnel, puis vos frais de scolarit\xE9."
      ] : ["Vous pouvez d\xE9poser un nouveau dossier pour ce cursus, sans acquitter \xE0 nouveau les frais de dossier."],
      buttonLabel: accepted ? "Finaliser mon inscription" : "D\xE9poser un nouveau dossier",
      buttonUrl: "/espace-personnel",
      note: "Pour toute question, contactez la scolarit\xE9."
    });
    await enqueueEmail(db, {
      recipientEmail: student.email,
      recipientName: student.first_name,
      templateKey: "admission_decision",
      subject: content.subject,
      htmlBody: content.htmlBody,
      textBody: content.textBody
    });
  }
  return decided;
}
async function admissionOwnedBy(db, admissionId, userId) {
  const admission = await findAdmissionById(db, admissionId);
  if (!admission) throw notFound("Dossier d\u2019admission introuvable.");
  if (admission.user_id !== userId) throw forbidden();
  return admission;
}
async function toAdmissionDtos(db, rows) {
  const programs = new Map(
    (await db.many(
      "SELECT id, title, code, slug, application_fee_gnf, registration_fee_gnf FROM programs WHERE id = ANY($1::bigint[])",
      [rows.map((row) => row.program_id)]
    )).map((program) => [program.id, program])
  );
  const documents = await documentsByAdmission(
    db,
    rows.map((row) => row.id)
  );
  const media = await admissionMedia(
    db,
    [...documents.values()].flat().map((document) => document.media_id)
  );
  return rows.map((row) => {
    const program = programs.get(row.program_id);
    const rowDocuments = documents.get(row.id) ?? [];
    return {
      id: row.id,
      programId: row.program_id,
      programTitle: program?.title ?? "Formation supprim\xE9e",
      programCode: program?.code ?? "\u2014",
      programSlug: program?.slug ?? "",
      status: row.status,
      motivationNote: row.motivation_note,
      reviewerComment: row.reviewer_comment,
      applicationFeeGnf: program?.application_fee_gnf ?? 0,
      applicationFeePaid: row.application_fee_paid,
      registrationFeeGnf: program?.registration_fee_gnf ?? 0,
      registrationFeePaid: row.registration_fee_paid,
      documents: rowDocuments.map((document) => ({
        id: document.id,
        docType: document.doc_type,
        status: document.status,
        fileName: media.get(document.media_id)?.original_name ?? "pi\xE8ce",
        reviewComment: document.review_comment,
        uploadedAt: document.uploaded_at.toISOString(),
        reviewedAt: document.reviewed_at ? document.reviewed_at.toISOString() : null
      })),
      missingDocumentTypes: missingDocumentTypes(rowDocuments),
      createdAt: row.created_at.toISOString(),
      reviewedAt: row.reviewed_at ? row.reviewed_at.toISOString() : null
    };
  });
}

// server/routes/account.ts
init_enrollments2();

// server/services/payments.ts
init_payments();
init_academicRules();
init_settings2();
init_query_builder();
init_enrollments();
init_programs();
init_errors();

// server/lib/documents.ts
init_academicRules();
async function allocateDocumentNumber(tx, kind, year) {
  const row = await tx.one(
    `INSERT INTO document_counters (kind, year, next_value) VALUES ($1, $2, 2)
     ON CONFLICT (kind, year) DO UPDATE SET next_value = document_counters.next_value + 1
     RETURNING next_value - 1 AS value`,
    [kind, year]
  );
  if (!row) throw new Error(`Num\xE9rotation impossible pour le document ${kind}.`);
  return formatDocumentNumber(kind, year, row.value);
}

// server/payments/sandbox.ts
var sandboxEnabled = () => config.PAYMENT_PROVIDER === "sandbox";
var sandboxPaymentUrl = (order) => `${config.APP_URL}/paiement/essai/${order.public_id}`;
async function openSandboxSession(tx, order) {
  if (!sandboxEnabled()) throw new Error("Le prestataire de paiement simul\xE9 n\u2019est pas activ\xE9.");
  const ref = `sbx_${randomToken(15)}`;
  await tx.execute("INSERT INTO sandbox_payments (ref, order_id, status, amount_gnf) VALUES ($1, $2, 'pending', $3)", [
    ref,
    order.id,
    order.amount_gnf
  ]);
  await tx.execute(
    "UPDATE payment_orders SET provider_ref = $2, provider_session_url = $3, updated_at = now() WHERE id = $1",
    [order.id, ref, sandboxPaymentUrl(order)]
  );
  return ref;
}
function findSandboxSession(db, publicId) {
  return db.one(
    `SELECT s.ref, s.order_id, s.status, s.amount_gnf, s.updated_at
     FROM sandbox_payments s JOIN payment_orders o ON o.id = s.order_id
     WHERE o.public_id = $1`,
    [publicId]
  );
}

// server/payments/stripe.ts
import crypto6 from "node:crypto";
init_errors();
var STRIPE_API_VERSION = "2024-06-20";
var STRIPE_MIN_LIFETIME_MINUTES = 40;
var STRIPE_MAX_LIFETIME_MINUTES = 24 * 60;
var STRIPE_TOLERANCE_SECONDS = 5 * 60;
var CHECKOUT_ENDPOINT = "https://api.stripe.com/v1/checkout/sessions";
var REQUEST_TIMEOUT_MS = 15e3;
var UNAVAILABLE_MESSAGE = "Le r\xE8glement en ligne est momentan\xE9ment indisponible. R\xE9essayez dans un instant.";
function stripeLifetimeMinutes(requestedMinutes) {
  return Math.min(STRIPE_MAX_LIFETIME_MINUTES, Math.max(STRIPE_MIN_LIFETIME_MINUTES, Math.round(requestedMinutes)));
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function text(value) {
  return typeof value === "string" && value.length > 0 ? value : null;
}
function amount(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function buildCheckoutForm(input) {
  const { order } = input;
  return new URLSearchParams({
    mode: "payment",
    locale: "fr",
    customer_email: input.payerEmail,
    client_reference_id: order.public_id,
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": "gnf",
    "line_items[0][price_data][unit_amount]": String(order.amount_gnf),
    "line_items[0][price_data][product_data][name]": input.label,
    "line_items[0][price_data][product_data][description]": `Commande ${order.public_id}`,
    "metadata[order]": order.public_id,
    "metadata[idempotency_key]": order.idempotency_key,
    "payment_intent_data[metadata][order]": order.public_id,
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    expires_at: String(input.expiresAtSeconds)
  });
}
function parseCheckoutSession(payload) {
  if (!isRecord(payload) || payload.object !== "checkout.session") return null;
  const { id, url, expires_at: expiresAt } = payload;
  if (typeof id !== "string" || !id.startsWith("cs_")) return null;
  if (typeof url !== "string" || !/^https:\/\/[^\s<>"']+$/.test(url)) return null;
  if (typeof expiresAt !== "number" || !Number.isInteger(expiresAt) || expiresAt <= 0) return null;
  return { id, url, expiresAt };
}
function refusalOf(payload) {
  const error = isRecord(payload) && isRecord(payload.error) ? payload.error : {};
  return { type: String(error.type ?? ""), code: String(error.code ?? "") };
}
async function attachStripeSession(db, order, payerId, fetchImpl = fetch) {
  if (order.provider_session_url) return order;
  const apiKey = config.STRIPE_SECRET_KEY;
  if (!apiKey) throw providerUnavailable("Le r\xE8glement en ligne n\u2019est pas configur\xE9.");
  const [payer, invoice] = await Promise.all([
    db.one("SELECT email FROM users WHERE id = $1", [payerId]),
    db.one("SELECT label FROM invoices WHERE id = $1", [order.invoice_id])
  ]);
  if (!payer || !invoice) throw notFound("Commande introuvable.");
  const nowSeconds = Math.floor(Date.now() / 1e3);
  const expiresAtSeconds = Math.min(
    Math.floor(order.expires_at.getTime() / 1e3),
    nowSeconds + STRIPE_MAX_LIFETIME_MINUTES * 60
  );
  const form = buildCheckoutForm({
    order,
    label: invoice.label,
    payerEmail: payer.email,
    successUrl: `${config.APP_URL}/espace-personnel/paiements?commande=${order.public_id}&issue=success`,
    cancelUrl: `${config.APP_URL}/espace-personnel/paiements?commande=${order.public_id}&issue=cancel`,
    expiresAtSeconds
  });
  let response;
  try {
    response = await fetchImpl(CHECKOUT_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
        "Stripe-Version": STRIPE_API_VERSION,
        "Idempotency-Key": `valmont-order-${order.id}`
      },
      body: form,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
  } catch (error) {
    logger.error({ err: error, orderId: order.id }, "Prestataire de paiement injoignable");
    throw providerUnavailable(UNAVAILABLE_MESSAGE);
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const refusal = refusalOf(payload);
    logger.error(
      { orderId: order.id, status: response.status, type: refusal.type, code: refusal.code },
      "Prestataire de paiement : ouverture du r\xE8glement refus\xE9e"
    );
    throw providerUnavailable(UNAVAILABLE_MESSAGE);
  }
  const session2 = parseCheckoutSession(payload);
  if (!session2) {
    logger.error({ orderId: order.id }, "Prestataire de paiement : r\xE9ponse inattendue");
    throw providerUnavailable(UNAVAILABLE_MESSAGE);
  }
  const updated = await db.one(
    `UPDATE payment_orders SET provider_ref = $2, provider_session_url = $3, expires_at = $4, updated_at = now()
     WHERE id = $1 RETURNING *`,
    [order.id, session2.id, session2.url, new Date(session2.expiresAt * 1e3)]
  );
  return updated ?? order;
}
function keyOf(secret) {
  return secret.startsWith("whsec_") ? Buffer.from(secret.slice("whsec_".length), "base64") : Buffer.from(secret, "utf8");
}
function signatureOf(secret, signedPayload) {
  return crypto6.createHmac("sha256", keyOf(secret)).update(signedPayload).digest("hex");
}
function verifyStripeSignature(options) {
  const { payload, header: header3, secret } = options;
  if (header3 === void 0) return "en-t\xEAte de signature absent";
  let timestamp = "";
  const signatures = [];
  for (const part of header3.split(",")) {
    const separator = part.indexOf("=");
    const key2 = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (key2 === "t") timestamp = value;
    else if (key2 === "v1") signatures.push(value);
  }
  if (signatures.length === 0 || !/^\d{1,15}$/.test(timestamp)) return "en-t\xEAte de signature illisible";
  const nowSeconds = Math.floor((options.nowMs ?? Date.now()) / 1e3);
  const tolerance = options.toleranceSeconds ?? STRIPE_TOLERANCE_SECONDS;
  if (Math.abs(nowSeconds - Number(timestamp)) > tolerance) return "horodatage invalide ou trop ancien";
  const expected = signatureOf(secret, `${timestamp}.${payload}`);
  const valid = signatures.some((given) => /^[0-9a-f]{64}$/.test(given) && timingSafeEqualStrings(given, expected));
  return valid ? null : "signature invalide";
}
function stripeEventToNotification(payload) {
  if (!isRecord(payload)) return { eventId: null, eventType: null, notification: null };
  const eventId = text(payload.id);
  const eventType = text(payload.type) ?? "";
  const source = isRecord(payload.data) && isRecord(payload.data.object) ? payload.data.object : {};
  const metadata = isRecord(source.metadata) ? source.metadata : {};
  const orderRef = text(metadata.order) ?? text(source.client_reference_id);
  let content = null;
  switch (eventType) {
    case "checkout.session.completed": {
      if (source.payment_status === "paid") {
        content = {
          status: "paid",
          orderPublicId: orderRef,
          providerRef: text(source.id),
          amountGnf: amount(source.amount_total),
          transactionId: text(source.payment_intent)
        };
      }
      break;
    }
    case "checkout.session.expired": {
      content = {
        status: "expired",
        orderPublicId: orderRef,
        providerRef: text(source.id),
        amountGnf: null,
        transactionId: null
      };
      break;
    }
    case "payment_intent.succeeded": {
      content = {
        status: "paid",
        orderPublicId: text(metadata.order),
        providerRef: null,
        amountGnf: amount(source.amount),
        transactionId: text(source.id)
      };
      break;
    }
    case "charge.refunded": {
      content = {
        status: "refunded",
        orderPublicId: null,
        providerRef: null,
        amountGnf: amount(source.amount_refunded),
        transactionId: text(source.payment_intent)
      };
      break;
    }
    default:
      break;
  }
  if (!eventId || !content) return { eventId, eventType: eventType || null, notification: null };
  const provider = "stripe";
  return {
    eventId,
    eventType,
    notification: { eventId, provider, eventType, payload: JSON.stringify(payload), ...content }
  };
}

// server/services/payments.ts
init_enrollments2();
var DAY_MS = 864e5;
var TRANSFER_VALIDITY_DAYS = 30;
var OPEN_ORDER_STATUSES = ["pending", "processing", "awaiting_transfer"];
var isOpenStatus = (status3) => OPEN_ORDER_STATUSES.includes(status3);
function findOrderByPublicId(db, publicId) {
  return db.one("SELECT * FROM payment_orders WHERE public_id = $1", [publicId]);
}
function findOrderById(db, id) {
  return db.one("SELECT * FROM payment_orders WHERE id = $1", [id]);
}
function findOrderByProviderRef(db, providerRef) {
  return db.one("SELECT * FROM payment_orders WHERE provider_ref = $1", [providerRef]);
}
function listOrders(db, userId) {
  return db.many(
    "SELECT * FROM payment_orders WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 200",
    [userId]
  );
}
function listPayments(db, userId) {
  return db.many("SELECT * FROM payments WHERE user_id = $1 ORDER BY received_at DESC, id DESC LIMIT 200", [
    userId
  ]);
}
function searchOrders(db, filter) {
  const where = new SqlFilter();
  if (filter.status) where.where(`o.status = ${where.bind(filter.status)}`);
  if (filter.purpose) where.where(`o.purpose = ${where.bind(filter.purpose)}`);
  if (filter.search) {
    const term = filter.search.trim().toLowerCase();
    const like = where.bind(likePattern(term));
    const exact = where.bind(filter.search.trim());
    where.where(
      `(lower(u.first_name || ' ' || u.last_name) LIKE ${like} OR lower(u.email) LIKE ${like}
        OR lower(p.title) LIKE ${like} OR o.public_id = ${exact} OR i.invoice_number = ${exact})`
    );
  }
  return db.many(
    `SELECT o.*, (u.first_name || ' ' || u.last_name) AS student_name, u.email AS student_email
     FROM payment_orders o
     JOIN users u ON u.id = o.user_id
     JOIN programs p ON p.id = o.program_id
     JOIN invoices i ON i.id = o.invoice_id
     ${where.clause}
     ORDER BY o.created_at DESC, o.id DESC
     LIMIT 500`,
    where.params
  );
}
function findPaymentById(db, id) {
  return db.one("SELECT * FROM payments WHERE id = $1", [id]);
}
function findPaymentByProviderTxn(db, provider, txnId) {
  return db.one("SELECT * FROM payments WHERE provider = $1 AND provider_txn_id = $2", [provider, txnId]);
}
async function openAdmission(db, userId, programId) {
  return db.one(
    `SELECT * FROM admissions WHERE user_id = $1 AND program_id = $2
     AND status IN ('pending', 'incomplete', 'validated') ORDER BY id DESC LIMIT 1`,
    [userId, programId]
  );
}
async function findPayer(db, userId) {
  return db.one(
    `SELECT first_name AS "firstName", last_name AS "lastName", email, phone FROM users
     WHERE id = $1 AND anonymized_at IS NULL`,
    [userId]
  );
}
async function resolveOrderIntent(db, userId, input) {
  const program = await findProgram(db, input.programId);
  if (!program || !program.is_published) throw notFound("Formation introuvable.");
  const admission = await openAdmission(db, userId, program.id);
  const base = {
    program,
    admissionId: admission?.id ?? null,
    enrollment: await findEnrollment(db, userId, program.id),
    installment: null
  };
  switch (input.purpose) {
    case "application_fee": {
      if (!admission) {
        throw badRequest("D\xE9posez d\u2019abord votre dossier d\u2019admission : les frais de dossier lui sont rattach\xE9s.");
      }
      if (admission.application_fee_paid || program.application_fee_gnf === 0) {
        throw conflict("Les frais de dossier sont d\xE9j\xE0 acquitt\xE9s.");
      }
      return {
        ...base,
        purpose: "application_fee",
        amountGnf: program.application_fee_gnf,
        invoiceLabel: `Frais de dossier \u2014 ${program.title}`,
        plan: "full"
      };
    }
    case "registration_fee": {
      if (!admission || admission.status !== "validated") {
        throw badRequest("Votre admission doit \xEAtre valid\xE9e avant de r\xE9gler les frais d\u2019inscription.");
      }
      if (admission.registration_fee_paid) throw conflict("Les frais d\u2019inscription sont d\xE9j\xE0 acquitt\xE9s.");
      return {
        ...base,
        purpose: "registration_fee",
        amountGnf: program.registration_fee_gnf,
        invoiceLabel: `Frais d\u2019inscription annuels \u2014 ${program.title}`,
        plan: "full"
      };
    }
    case "ponctuelle": {
      if (program.type !== "ponctuelle") {
        throw badRequest(
          "Ce r\xE8glement concerne les formations ponctuelles. Pour un cursus, r\xE9glez les frais de scolarit\xE9."
        );
      }
      if (base.enrollment?.track === "certified") throw conflict("Vous \xEAtes d\xE9j\xE0 inscrit \xE0 cette formation.");
      return {
        ...base,
        purpose: "ponctuelle",
        amountGnf: program.price_gnf,
        invoiceLabel: `R\xE8glement de la formation \u2014 ${program.title}`,
        plan: "full"
      };
    }
    case "tuition": {
      if (program.type !== "cursus") {
        throw badRequest("Les frais de scolarit\xE9 concernent les cursus dipl\xF4mants.");
      }
      if (!admission || admission.status !== "validated") {
        throw badRequest("Une admission valid\xE9e est requise pour r\xE9gler les frais de scolarit\xE9 d\u2019un cursus.");
      }
      if (!admission.registration_fee_paid) {
        throw badRequest("R\xE9glez d\u2019abord les frais d\u2019inscription annuels avant les frais de scolarit\xE9.");
      }
      if (base.enrollment?.track === "certified") throw conflict("Vos frais de scolarit\xE9 sont d\xE9j\xE0 engag\xE9s.");
      const plan = input.paymentPlan === "installments" ? "installments" : "full";
      const schedule = buildInstallmentSchedule(
        program.price_gnf,
        Date.now(),
        (await getSettings(db)).installmentsDueDays
      );
      return {
        ...base,
        purpose: "tuition",
        amountGnf: plan === "installments" ? schedule[0]?.amountGnf ?? program.price_gnf : program.price_gnf,
        invoiceLabel: plan === "installments" ? `Frais de scolarit\xE9 \u2014 \xE9ch\xE9ance 1 / ${schedule.length} \u2014 ${program.title}` : `Frais de scolarit\xE9 (r\xE8glement complet) \u2014 ${program.title}`,
        plan
      };
    }
    case "installment": {
      if (!input.installmentId) throw badRequest("\xC9ch\xE9ance \xE0 r\xE9gler non pr\xE9cis\xE9e.");
      const installment = await db.one("SELECT * FROM installments WHERE id = $1 AND user_id = $2", [
        input.installmentId,
        userId
      ]);
      if (!installment || installment.program_id !== program.id) throw notFound("\xC9ch\xE9ance introuvable.");
      if (installment.status === "paid") throw conflict("Cette \xE9ch\xE9ance est d\xE9j\xE0 r\xE9gl\xE9e.");
      if (installment.status === "cancelled") throw conflict("Cette \xE9ch\xE9ance a \xE9t\xE9 annul\xE9e.");
      return {
        ...base,
        purpose: "installment",
        amountGnf: installment.amount_gnf,
        invoiceLabel: `${installment.label} \u2014 ${program.title}`,
        installment,
        plan: "installments"
      };
    }
  }
}
async function expireStaleOrders2(db) {
  const result = await db.execute(
    `UPDATE payment_orders SET status = 'expired', updated_at = now()
     WHERE status IN ('pending', 'processing', 'awaiting_transfer') AND expires_at < now()`
  );
  return result.rowCount ?? 0;
}
function orderLifetimeMs(settings, method, provider) {
  if (method === "virement") return TRANSFER_VALIDITY_DAYS * DAY_MS;
  const minutes = provider === "stripe" ? stripeLifetimeMinutes(settings.paymentOrderTtlMinutes) : settings.paymentOrderTtlMinutes;
  return minutes * 6e4;
}
async function findOpenOrder(db, userId, intent) {
  return db.one(
    `SELECT * FROM payment_orders
     WHERE user_id = $1 AND purpose = $2 AND program_id = $3
       AND installment_id IS NOT DISTINCT FROM $4::bigint
       AND status IN ('pending', 'processing', 'awaiting_transfer')
     ORDER BY id DESC LIMIT 1`,
    [userId, intent.purpose, intent.program.id, intent.installment?.id ?? null]
  );
}
async function createOrder(db, payerId, input) {
  const settings = await getSettings(db);
  await expireStaleOrders2(db);
  const isTransfer = input.method === "virement";
  const provider = isTransfer ? "virement" : config.PAYMENT_PROVIDER;
  if (!isTransfer && provider === "bank_only") {
    throw badRequest("Le r\xE8glement en ligne n\u2019est pas ouvert pour le moment : choisissez le virement bancaire.");
  }
  if (isTransfer && (!settings.transferBeneficiary || !settings.transferBankAccount)) {
    throw badRequest(
      "Le virement bancaire n\u2019est pas encore disponible : les coordonn\xE9es bancaires de l\u2019\xE9tablissement ne sont pas configur\xE9es."
    );
  }
  const created = await db.tx(async (tx) => {
    await tx.execute("SELECT id FROM users WHERE id = $1 FOR UPDATE", [payerId]);
    const intent = await resolveOrderIntent(tx, payerId, input);
    const open = await findOpenOrder(tx, payerId, intent);
    if (open) return { order: open, reused: true };
    const validUntil = new Date(Date.now() + orderLifetimeMs(settings, input.method, provider));
    const invoice = await insertRow(tx, "invoices", {
      invoice_number: await allocateDocumentNumber(tx, "FAC", (/* @__PURE__ */ new Date()).getUTCFullYear()),
      user_id: payerId,
      program_id: intent.program.id,
      label: intent.invoiceLabel,
      total_amount_gnf: intent.amountGnf,
      due_at: validUntil
    });
    const order = await insertRow(
      tx,
      "payment_orders",
      {
        public_id: randomToken(16),
        user_id: payerId,
        program_id: intent.program.id,
        purpose: intent.purpose,
        enrollment_id: intent.enrollment?.id ?? null,
        installment_id: intent.installment?.id ?? null,
        invoice_id: invoice.id,
        method: input.method,
        amount_gnf: intent.amountGnf,
        status: isTransfer ? "awaiting_transfer" : "pending",
        provider,
        idempotency_key: randomToken(24),
        expires_at: validUntil,
        metadata_json: {
          admissionId: intent.admissionId ?? void 0,
          plan: intent.plan,
          installmentIndex: intent.installment?.installment_index ?? void 0
        }
      },
      { jsonColumns: ["metadata_json"] }
    );
    if (intent.installment) {
      await tx.execute("UPDATE installments SET invoice_id = $2 WHERE id = $1", [intent.installment.id, invoice.id]);
    }
    if (!isTransfer && provider === "sandbox") await openSandboxSession(tx, order);
    return { order: await findOrderById(tx, order.id) ?? order, reused: false };
  });
  if (!isTransfer && created.order.provider === "stripe" && !created.order.provider_session_url) {
    created.order = await attachStripeSession(db, created.order, payerId);
  }
  if (!isTransfer && created.order.provider === "stripe" && !created.order.provider_session_url) {
    throw providerUnavailable(UNAVAILABLE_MESSAGE2);
  }
  if (!created.reused && isTransfer) await sendTransferInstructions(db, created.order);
  return created;
}
var UNAVAILABLE_MESSAGE2 = "Le r\xE8glement en ligne est momentan\xE9ment indisponible. R\xE9essayez dans un instant.";
async function sendTransferInstructions(db, order) {
  try {
    const [payer, invoice, settings] = await Promise.all([
      findPayer(db, order.user_id),
      db.one("SELECT * FROM invoices WHERE id = $1", [order.invoice_id]),
      getSettings(db)
    ]);
    if (!payer || !invoice) return;
    const instructions = transferInstructions(invoice.invoice_number, settings);
    const content = renderEmail({
      title: "Coordonn\xE9es du virement bancaire",
      greetingName: payer.firstName,
      intro: `Votre commande est enregistr\xE9e. Pour la r\xE9gler, effectuez un virement de ${formatCurrencyGnf(
        order.amount_gnf
      )} avec les coordonn\xE9es ci-dessous, puis transmettez le justificatif depuis votre espace personnel.`,
      details: [
        { label: "Montant", value: formatCurrencyGnf(order.amount_gnf) },
        { label: "B\xE9n\xE9ficiaire", value: instructions.beneficiary },
        { label: "Banque", value: instructions.bank || "\u2014" },
        { label: "Compte (RIB / IBAN)", value: instructions.account || "\u2014" },
        { label: "R\xE9f\xE9rence \xE0 indiquer", value: instructions.reference },
        { label: "Valable jusqu\u2019au", value: formatLongDate(order.expires_at) }
      ],
      buttonLabel: "Transmettre mon justificatif",
      buttonUrl: `/espace-personnel/paiements?commande=${order.public_id}`,
      note: "Votre r\xE8glement sera confirm\xE9 par notre service financier apr\xE8s r\xE9ception du virement."
    });
    await enqueueEmail(db, {
      recipientEmail: payer.email,
      recipientName: payer.firstName,
      templateKey: "transfer_instructions",
      subject: content.subject,
      htmlBody: content.htmlBody,
      textBody: content.textBody
    });
  } catch (error) {
    logger.error({ err: error, orderId: order.id }, "E-mail de coordonn\xE9es de virement non envoy\xE9");
  }
}
async function closeOrder(db, orderId, status3) {
  const result = await db.execute(
    `UPDATE payment_orders SET status = $2, updated_at = now()
     WHERE id = $1 AND status IN ('pending', 'processing', 'awaiting_transfer')`,
    [orderId, status3]
  );
  return (result.rowCount ?? 0) > 0;
}
async function cancelOrder(db, userId, publicId) {
  const order = await findOrderByPublicId(db, publicId);
  if (!order || order.user_id !== userId) throw notFound("Commande introuvable.");
  if (!isOpenStatus(order.status)) throw conflict("Cette commande ne peut plus \xEAtre annul\xE9e.");
  const updated = await db.one(
    "UPDATE payment_orders SET status = 'cancelled', updated_at = now() WHERE id = $1 AND status IN ('pending', 'processing', 'awaiting_transfer') RETURNING *",
    [order.id]
  );
  if (!updated) throw conflict("Cette commande ne peut plus \xEAtre annul\xE9e.");
  return updated;
}
async function applyPaymentEffect(tx, order, program, paymentId, settings) {
  const admissionId = order.metadata_json.admissionId ?? null;
  const admissionOf = () => admissionId ? findAdmissionById(tx, admissionId) : Promise.resolve(null);
  switch (order.purpose) {
    case "application_fee": {
      const admission = await admissionOf() ?? await openAdmission(tx, order.user_id, order.program_id);
      if (!admission || admission.user_id !== order.user_id) return "dossier d\u2019admission introuvable";
      if (admission.application_fee_paid) return "frais de dossier d\xE9j\xE0 acquitt\xE9s";
      await tx.execute("UPDATE admissions SET application_fee_paid = TRUE, updated_at = now() WHERE id = $1", [
        admission.id
      ]);
      return null;
    }
    case "registration_fee": {
      const admission = await admissionOf();
      if (!admission || admission.user_id !== order.user_id) return "dossier d\u2019admission introuvable";
      if (admission.status !== "validated") return "dossier d\u2019admission non valid\xE9";
      if (admission.registration_fee_paid) return "frais d\u2019inscription d\xE9j\xE0 acquitt\xE9s";
      await tx.execute("UPDATE admissions SET registration_fee_paid = TRUE, updated_at = now() WHERE id = $1", [
        admission.id
      ]);
      return null;
    }
    case "ponctuelle":
    case "tuition": {
      if (order.purpose === "tuition") {
        const admission = await admissionOf();
        if (!admission || admission.user_id !== order.user_id) return "dossier d\u2019admission introuvable";
        if (admission.status !== "validated") return "dossier d\u2019admission non valid\xE9";
      }
      const existing = await findEnrollment(tx, order.user_id, program.id);
      if (existing?.track === "certified") return "inscription d\xE9j\xE0 certifiante";
      await activateCertifiedEnrollment(tx, {
        userId: order.user_id,
        program,
        plan: order.metadata_json.plan === "installments" ? "installments" : "full",
        paymentId,
        settings
      });
      return null;
    }
    case "installment": {
      if (!order.installment_id) return "\xE9ch\xE9ance inconnue";
      const result = await tx.execute(
        "UPDATE installments SET status = 'paid', paid_at = now(), payment_id = $2 WHERE id = $1 AND status = 'pending'",
        [order.installment_id, paymentId]
      );
      if ((result.rowCount ?? 0) === 0) return "\xE9ch\xE9ance d\xE9j\xE0 r\xE9gl\xE9e ou annul\xE9e";
      if (order.enrollment_id) await refreshEnrollmentBlocking(tx, order.enrollment_id, settings);
      return null;
    }
  }
}
async function confirmOrder(db, orderId, input) {
  const settings = await getSettings(db);
  const result = await db.tx(async (tx) => {
    const order = await tx.one("SELECT * FROM payment_orders WHERE id = $1 FOR UPDATE", [orderId]);
    if (!order) throw notFound("Commande introuvable.");
    const existing = await tx.one("SELECT id FROM payments WHERE order_id = $1", [orderId]);
    if (existing) return { outcome: "already_paid", paymentId: existing.id, reviewReason: null };
    if (order.status === "refunded") return { outcome: "closed", paymentId: null, reviewReason: null };
    const program = await findProgram(tx, order.program_id);
    if (!program) throw notFound("Formation introuvable.");
    const payment = await insertRow(tx, "payments", {
      order_id: orderId,
      invoice_id: order.invoice_id,
      user_id: order.user_id,
      program_id: order.program_id,
      enrollment_id: order.enrollment_id,
      receipt_number: await allocateDocumentNumber(tx, "REC", (/* @__PURE__ */ new Date()).getUTCFullYear()),
      purpose: order.purpose,
      method: order.method,
      provider: input.provider,
      provider_txn_id: input.providerTxnId,
      amount_gnf: order.amount_gnf,
      status: "completed",
      payer_account: input.payerAccount ?? "",
      received_at: input.receivedAt ?? /* @__PURE__ */ new Date(),
      confirmed_by: input.confirmedBy ?? null
    });
    await tx.execute(
      `UPDATE payment_orders SET status = 'paid', paid_at = now(), provider_ref = COALESCE(provider_ref, $2),
         updated_at = now() WHERE id = $1`,
      [orderId, input.providerTxnId]
    );
    await tx.execute(
      `UPDATE invoices SET paid_amount_gnf = paid_amount_gnf + $2,
         status = CASE WHEN paid_amount_gnf + $2 >= total_amount_gnf THEN 'paid' ELSE status END
     WHERE id = $1`,
      [order.invoice_id, order.amount_gnf]
    );
    const reviewReason = await tx.tx((effect) => applyPaymentEffect(effect, order, program, payment.id, settings)).catch((error) => {
      logger.error({ err: error, orderId }, "Effet du r\xE8glement impossible \xE0 appliquer");
      return "erreur lors de l\u2019application du r\xE8glement";
    });
    if (reviewReason) {
      await tx.execute(
        "UPDATE payment_orders SET metadata_json = metadata_json || $2::jsonb, updated_at = now() WHERE id = $1",
        [orderId, JSON.stringify({ needsReview: true, reviewReason })]
      );
    }
    return { outcome: "confirmed", payment, reviewReason };
  });
  if (result.outcome === "confirmed") {
    if (result.reviewReason) await flagPaymentForReview(db, result.payment, result.reviewReason);
    await afterConfirmation(db, result.payment, result.reviewReason === null).catch((error) => {
      logger.error(
        { err: error, paymentId: result.payment.id },
        "Documents du paiement non produits apr\xE8s encaissement"
      );
    });
    return { outcome: "confirmed", payment: result.payment, effectApplied: result.reviewReason === null };
  }
  return result.outcome === "already_paid" ? { outcome: "already_paid", paymentId: result.paymentId } : { outcome: "closed", paymentId: null };
}
async function flagPaymentForReview(db, payment, reason) {
  const order = await findOrderById(db, payment.order_id);
  const text2 = `Le r\xE8glement ${payment.receipt_number} (${formatCurrencyGnf(payment.amount_gnf)}) de la commande ${order?.public_id ?? payment.order_id} a \xE9t\xE9 encaiss\xE9 mais n\u2019a pas pu \xEAtre appliqu\xE9 : ${reason}. V\xE9rifiez le compte de l\u2019\xE9tudiant et proc\xE9dez, si n\xE9cessaire, au remboursement.`;
  logger.error({ paymentId: payment.id, orderId: payment.order_id, reason }, "R\xE8glement encaiss\xE9 \xE0 examiner");
  await logSecurityEvent(db, {
    userId: payment.user_id,
    eventType: "payment_needs_review",
    severity: "critical",
    details: text2
  });
  await alertAdmins(db, { key: `payment-review:${payment.id}`, title: "R\xE8glement \xE0 examiner", text: text2 });
}
async function invalidateInvoicePdf(db, invoiceId) {
  const invoice = await db.one("SELECT pdf_media_id FROM invoices WHERE id = $1", [
    invoiceId
  ]);
  if (!invoice?.pdf_media_id) return;
  await deleteMedia(db, invoice.pdf_media_id);
  await db.execute("UPDATE invoices SET pdf_media_id = NULL WHERE id = $1", [invoiceId]);
}
async function afterConfirmation(db, payment, effectApplied) {
  await invalidateInvoicePdf(db, payment.invoice_id);
  await ensurePaymentDocuments(db, payment.id);
  const [payer, program] = await Promise.all([
    findPayer(db, payment.user_id),
    programsById(db, [payment.program_id]).then((map) => map.get(payment.program_id))
  ]);
  if (!payer) return;
  const content = renderEmail({
    title: `Re\xE7u ${payment.receipt_number} \u2014 paiement confirm\xE9`,
    greetingName: payer.firstName,
    intro: effectApplied ? "Nous avons bien re\xE7u votre r\xE8glement. Votre re\xE7u officiel est disponible." : "Nous avons bien re\xE7u votre r\xE8glement. Il est en cours de v\xE9rification par nos services : votre re\xE7u officiel est d\xE8s \xE0 pr\xE9sent disponible.",
    details: [
      { label: "Re\xE7u", value: payment.receipt_number },
      { label: "Objet", value: PAYMENT_PURPOSE_LABELS[payment.purpose] },
      { label: "Formation", value: program?.title ?? "\u2014" },
      { label: "Montant", value: formatCurrencyGnf(payment.amount_gnf) },
      { label: "Mode de r\xE8glement", value: PAYMENT_METHOD_LABELS[payment.method] }
    ],
    buttonLabel: "T\xE9l\xE9charger le re\xE7u (PDF)",
    buttonUrl: `/api/me/payments/${payment.id}/receipt.pdf`,
    note: "Conservez ce re\xE7u : il tient lieu de justificatif comptable."
  });
  await enqueueEmail(db, {
    recipientEmail: payer.email,
    recipientName: payer.firstName,
    templateKey: "payment_receipt",
    subject: content.subject,
    htmlBody: content.htmlBody,
    textBody: content.textBody
  });
}
function documentParty(payer) {
  return { name: `${payer.firstName} ${payer.lastName}`.trim(), email: payer.email, phone: payer.phone };
}
async function ensurePaymentDocuments(db, paymentId) {
  const payment = await findPaymentById(db, paymentId);
  if (!payment) throw notFound("Paiement introuvable.");
  const [order, invoice, payer, program, settings] = await Promise.all([
    findOrderById(db, payment.order_id),
    db.one("SELECT * FROM invoices WHERE id = $1", [payment.invoice_id]),
    findPayer(db, payment.user_id),
    programsById(db, [payment.program_id]).then((map) => map.get(payment.program_id) ?? null),
    getSettings(db)
  ]);
  if (!order || !invoice || !payer) throw notFound("Pi\xE8ces du paiement introuvables.");
  const programTitle = program?.title ?? "Formation";
  let receiptMediaId = payment.receipt_media_id;
  if (!receiptMediaId || !await findMedia(db, receiptMediaId)) {
    const pdf = await renderReceiptPdf({
      receiptNumber: payment.receipt_number,
      issuedAt: payment.received_at,
      purposeLabel: PAYMENT_PURPOSE_LABELS[payment.purpose],
      methodLabel: PAYMENT_METHOD_LABELS[payment.method],
      payer: documentParty(payer),
      programTitle,
      invoiceNumber: invoice.invoice_number,
      amountGnf: payment.amount_gnf,
      receivedBy: settings.organizationName,
      settings
    });
    const media = await storeEncrypted(db, {
      kind: "pdf",
      ownerId: payment.user_id,
      originalName: `recu-${payment.receipt_number}.pdf`,
      mime: "application/pdf",
      buffer: pdf,
      metadata: { document: "receipt", paymentId }
    });
    receiptMediaId = media.id;
    await db.execute("UPDATE payments SET receipt_media_id = $2 WHERE id = $1", [payment.id, media.id]);
  }
  let invoiceMediaId = invoice.pdf_media_id;
  if (!invoiceMediaId || !await findMedia(db, invoiceMediaId)) {
    invoiceMediaId = await renderAndStoreInvoice(db, {
      invoice,
      order,
      payer,
      programTitle,
      statusLabel: invoice.status === "paid" ? "Pay\xE9e" : invoice.status === "refunded" ? "Rembours\xE9e" : "En attente de r\xE8glement",
      settings
    });
  }
  return { receiptMediaId, invoiceMediaId };
}
async function renderAndStoreInvoice(db, input) {
  const { invoice, order, payer, settings } = input;
  const pdf = await renderInvoicePdf({
    invoiceNumber: invoice.invoice_number,
    issuedAt: invoice.issued_at,
    dueAt: invoice.due_at,
    statusLabel: input.statusLabel,
    customer: documentParty(payer),
    programTitle: input.programTitle,
    lines: [{ label: invoice.label, amountGnf: invoice.total_amount_gnf }],
    paidAmountGnf: invoice.paid_amount_gnf,
    settings,
    transfer: order.method === "virement" ? {
      beneficiary: settings.transferBeneficiary,
      bank: settings.transferBankName,
      account: settings.transferBankAccount
    } : null
  });
  const media = await storeEncrypted(db, {
    kind: "pdf",
    ownerId: invoice.user_id,
    originalName: `facture-${invoice.invoice_number}.pdf`,
    mime: "application/pdf",
    buffer: pdf,
    metadata: { document: "invoice", invoiceId: invoice.id }
  });
  await db.execute("UPDATE invoices SET pdf_media_id = $2 WHERE id = $1", [invoice.id, media.id]);
  return media.id;
}
async function ensureInvoiceDocument(db, invoiceId) {
  const invoice = await db.one("SELECT * FROM invoices WHERE id = $1", [invoiceId]);
  if (!invoice) throw notFound("Facture introuvable.");
  if (invoice.pdf_media_id && await findMedia(db, invoice.pdf_media_id)) return invoice.pdf_media_id;
  const payment = await db.one("SELECT * FROM payments WHERE invoice_id = $1 ORDER BY id DESC LIMIT 1", [
    invoiceId
  ]);
  if (payment) return (await ensurePaymentDocuments(db, payment.id)).invoiceMediaId;
  const [order, payer, program, settings] = await Promise.all([
    db.one("SELECT * FROM payment_orders WHERE invoice_id = $1 ORDER BY id DESC LIMIT 1", [invoiceId]),
    findPayer(db, invoice.user_id),
    programsById(db, [invoice.program_id]).then((map) => map.get(invoice.program_id) ?? null),
    getSettings(db)
  ]);
  if (!order || !payer) throw notFound("Facture introuvable.");
  return renderAndStoreInvoice(db, {
    invoice,
    order,
    payer,
    programTitle: program?.title ?? "Formation",
    statusLabel: "En attente de r\xE8glement",
    settings
  });
}
async function findInvoiceById(db, id) {
  return db.one("SELECT * FROM invoices WHERE id = $1", [id]);
}
async function readOfficialPdf(db, mediaId) {
  const media = await readEncrypted(db, mediaId);
  if (!media || media.record.mime !== "application/pdf") return null;
  return { buffer: media.buffer, fileName: media.record.original_name };
}
function transferInstructions(invoiceNumber, settings) {
  return {
    reference: invoiceNumber,
    beneficiary: settings.transferBeneficiary,
    bank: settings.transferBankName,
    account: settings.transferBankAccount
  };
}
async function toOrderDtos(db, rows) {
  if (rows.length === 0) return [];
  const programs = await programsById(
    db,
    rows.map((row) => row.program_id)
  );
  const invoices = new Map(
    (await db.many("SELECT * FROM invoices WHERE id = ANY($1::bigint[])", [
      rows.map((row) => row.invoice_id)
    ])).map((invoice) => [invoice.id, invoice])
  );
  const payments = new Map(
    (await db.many("SELECT * FROM payments WHERE order_id = ANY($1::bigint[]) ORDER BY id ASC", [
      rows.map((row) => row.id)
    ])).map((payment) => [payment.order_id, payment])
  );
  const proofs = new Map(
    (await db.many(
      "SELECT order_id, status, review_comment FROM transfer_proofs WHERE order_id = ANY($1::bigint[]) ORDER BY id DESC",
      [rows.map((row) => row.id)]
    )).map((proof) => [proof.order_id, proof])
  );
  const settings = await getSettings(db);
  const now = Date.now();
  return rows.map((order) => {
    const invoice = invoices.get(order.invoice_id);
    const payment = payments.get(order.id);
    const proof = proofs.get(order.id);
    const expired = isOpenStatus(order.status) && order.expires_at.getTime() < now;
    const awaitingPayment = (order.status === "pending" || order.status === "processing") && !expired;
    return {
      publicId: order.public_id,
      purpose: order.purpose,
      method: order.method,
      amountGnf: order.amount_gnf,
      status: expired ? "expired" : order.status,
      programId: order.program_id,
      programTitle: programs.get(order.program_id)?.title ?? "Formation supprim\xE9e",
      invoiceNumber: invoice?.invoice_number ?? "\u2014",
      createdAt: order.created_at.toISOString(),
      expiresAt: order.expires_at.toISOString(),
      paidAt: order.paid_at ? order.paid_at.toISOString() : null,
      provider: order.provider,
      paymentUrl: awaitingPayment ? order.provider_session_url : null,
      isSandbox: order.provider === "sandbox",
      transfer: order.method === "virement" && order.status === "awaiting_transfer" && !expired && invoice ? transferInstructions(invoice.invoice_number, settings) : null,
      transferProof: proof ? { status: proof.status, comment: proof.review_comment } : null,
      receiptNumber: payment?.receipt_number ?? null,
      receiptUrl: payment ? `/api/me/payments/${payment.id}/receipt.pdf` : null,
      invoiceUrl: invoice ? `/api/me/invoices/${invoice.id}.pdf` : null
    };
  });
}
async function toPaymentDtos(db, rows) {
  if (rows.length === 0) return [];
  const programs = await programsById(
    db,
    rows.map((row) => row.program_id)
  );
  return rows.map((payment) => ({
    id: payment.id,
    receiptNumber: payment.receipt_number,
    programId: payment.program_id,
    programTitle: programs.get(payment.program_id)?.title ?? "Formation supprim\xE9e",
    purpose: payment.purpose,
    method: payment.method,
    amountGnf: payment.amount_gnf,
    status: payment.status,
    receivedAt: payment.received_at.toISOString(),
    receiptUrl: `/api/me/payments/${payment.id}/receipt.pdf`,
    invoiceUrl: `/api/me/invoices/${payment.invoice_id}.pdf`
  }));
}

// server/routes/account.ts
var overview = async (req, res) => {
  const ctx = requestContext(req, res);
  const settings = await getSettings(ctx.db);
  const [admissionRows, enrollmentRows, orderRows, paymentRows] = await Promise.all([
    listAdmissionsForUser(ctx.db, ctx.userId),
    listEnrollments(ctx.db, ctx.userId),
    listOrders(ctx.db, ctx.userId),
    listPayments(ctx.db, ctx.userId)
  ]);
  const [admissionDtos, enrollmentDtos, orderDtos, paymentDtos] = await Promise.all([
    toAdmissionDtos(ctx.db, admissionRows),
    toEnrollmentDtos(ctx.db, ctx.userId, enrollmentRows, settings),
    toOrderDtos(ctx.db, orderRows),
    toPaymentDtos(ctx.db, paymentRows)
  ]);
  res.json({
    user: {
      id: ctx.user.id,
      firstName: ctx.user.firstName,
      lastName: ctx.user.lastName,
      phone: ctx.user.phone,
      email: ctx.user.email,
      role: ctx.user.role,
      academicStatus: ctx.user.academicStatus
    },
    admissions: admissionDtos,
    enrollments: enrollmentDtos,
    orders: orderDtos,
    payments: paymentDtos,
    paymentOptions: {
      methods: ACTIVE_PAYMENT_METHODS,
      onlineEnabled: config.PAYMENT_PROVIDER !== "bank_only",
      sandbox: config.PAYMENT_PROVIDER === "sandbox",
      transferEnabled: Boolean(settings.transferBeneficiary && settings.transferBankAccount)
    }
  });
};
var DOCUMENT_TYPES2 = { pdf: "application/pdf", jpg: "image/jpeg", png: "image/png" };
function downloadName(originalName, type) {
  const decoded = /[\u0080-\u00ff]/.test(originalName) ? Buffer.from(originalName, "latin1").toString("utf8") : originalName;
  const stem = path4.basename(decoded).split(".")[0] ?? "";
  const base = stem.replace(/[^\p{L}\p{N} _-]+/gu, "").trim().slice(0, 80);
  return `${base || "document"}.${type}`;
}
function userDocumentUpload(kind, label) {
  return async (req, res) => {
    const ctx = requestContext(req, res);
    const file = uploadedFile(req);
    const type = await sniffFileType(file.buffer);
    const mime = type && type in DOCUMENT_TYPES2 ? DOCUMENT_TYPES2[type] : null;
    if (!type || !mime) {
      throw badRequest(`Format non pris en charge pour ${label} : PDF, JPEG ou PNG attendu.`);
    }
    const media = await storeEncrypted(ctx.db, {
      kind,
      ownerId: ctx.userId,
      originalName: downloadName(file.originalName, type),
      mime,
      buffer: file.buffer
    });
    res.status(201).json({ mediaId: media.id, fileName: media.original_name, sizeBytes: media.size_bytes });
  };
}
function accountRouteSpecs() {
  return [
    {
      method: "get",
      path: "/api/me/overview",
      summary: "Espace personnel : dossiers d\u2019admission, inscriptions, commandes et re\xE7us",
      tags: ["Espace personnel"],
      auth: "session",
      handler: overview
    },
    {
      method: "post",
      path: "/api/uploads/admission-document",
      summary: "Verser une pi\xE8ce de dossier d\u2019admission (PDF, JPEG, PNG ; 5 Mo maximum)",
      tags: ["Espace personnel"],
      auth: "session",
      middleware: [uploadMiddleware(UPLOAD_LIMITS.admissionDocument, "file")],
      handler: userDocumentUpload("admission_document", "la pi\xE8ce du dossier d\u2019admission")
    },
    {
      method: "post",
      path: "/api/uploads/transfer-proof",
      summary: "Verser un justificatif de virement (PDF, JPEG, PNG ; 5 Mo maximum)",
      tags: ["Espace personnel"],
      auth: "session",
      middleware: [uploadMiddleware(UPLOAD_LIMITS.transferProof, "file")],
      handler: userDocumentUpload("transfer_proof", "le justificatif de virement")
    }
  ];
}
function mountAccountRoutes(router, records) {
  registerRoutes(router, accountRouteSpecs(), records);
}

// server/routes/admin-dashboard.ts
init_serializers();

// server/lib/send-file.ts
var SAFE_CONTENT_TYPES = /* @__PURE__ */ new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "text/csv",
  "text/csv; charset=utf-8"
]);
function sendStoredFile(res, file, disposition) {
  const clean = file.fileName.replace(/["\\\r\n]/g, "").trim().slice(0, 120) || "document";
  const asciiName = clean.normalize("NFKD").replace(/[^\x20-\x7e]/g, "").trim() || "document";
  res.setHeader("Content-Type", SAFE_CONTENT_TYPES.has(file.mime) ? file.mime : "application/octet-stream");
  res.setHeader(
    "Content-Disposition",
    `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(clean)}`
  );
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Content-Length", String(Buffer.byteLength(file.buffer)));
  if (disposition === "attachment") {
    res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'");
  }
  res.end(file.buffer);
}

// server/lib/csv.ts
var escapeCell = (value) => {
  const text2 = value === null || value === void 0 ? "" : typeof value === "number" || typeof value === "bigint" ? String(value) : String(value);
  const guarded = /^[=+@-]/.test(text2) ? `'${text2}` : text2;
  return /[",\r\n;]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
};
function toCsv(headers, rows) {
  const lines = [headers, ...rows].map((line) => line.map(escapeCell).join(","));
  return `\uFEFF${lines.join("\r\n")}\r
`;
}

// server/lib/dashboard-pdf.ts
init_academicRules();
var gnf2 = (amount2) => formatCurrencyGnf(amount2);
async function renderDashboardPdf(input) {
  const { dashboard: view, settings } = input;
  return build((doc) => {
    header(doc, settings, "Tableau de bord", formatLongDateTime(view.generatedAt));
    paragraph(
      doc,
      `Synth\xE8se de la plateforme, arr\xEAt\xE9e au ${formatLongDateTime(view.generatedAt)} \u2014 \xE9tablie pour ${input.viewerName}.`,
      122,
      { size: 9.5 }
    );
    let y = 160;
    const revenue = view.revenue.paymentsCount > 0 || view.revenue.totalGnf > 0 ? [
      ["Encaiss\xE9 au total", gnf2(view.revenue.totalGnf)],
      ["Encaiss\xE9 ce mois", gnf2(view.revenue.monthGnf)],
      ["Encaissements", `${view.revenue.paymentsCount}`],
      ["Commandes en attente", `${view.revenue.pendingOrders}`],
      ["Justificatifs \xE0 examiner", `${view.revenue.proofsToReview}`],
      ...view.revenue.byMethod.map(
        (line) => [`    ${line.method}`, `${line.count} \u2014 ${gnf2(line.totalGnf)}`]
      )
    ] : [["Encaissements", "Donn\xE9es r\xE9serv\xE9es au service financier."]];
    y = infoBlock(doc, revenue, y, { title: "Revenus" });
    const enrollments = view.enrollments.active > 0 || view.enrollments.byProgram.length > 0 ? [
      ["Inscriptions actives", `${view.enrollments.active}`],
      ["Termin\xE9es", `${view.enrollments.completed}`],
      ["Voie d\u2019audit", `${view.enrollments.auditors}`],
      ["Acc\xE8s suspendus (paiement)", `${view.enrollments.blockedPayment}`],
      ["Progression moyenne", `${view.enrollments.averageProgressPercent} %`],
      ...view.enrollments.byProgram.slice(0, 8).map(
        (line) => [`    ${line.code}`, `${line.students} inscrits \u2014 ${line.averageProgressPercent} %`]
      )
    ] : [["Inscriptions", "Donn\xE9es r\xE9serv\xE9es \xE0 la direction p\xE9dagogique."]];
    y = infoBlock(doc, enrollments, y, { title: "Inscriptions et progression" });
    y = infoBlock(
      doc,
      [
        ["Taux v\xE9rifi\xE9, tous suivis", `${view.attendance.averageVerifiedPercent} %`],
        ["S\xE9ances en cours", `${view.attendance.liveSessions}`],
        ["Contr\xF4les en attente", `${view.attendance.pendingChallenges}`],
        ["S\xE9ances suspectes", `${view.attendance.flaggedSessions}`]
      ],
      y,
      { title: "Assiduit\xE9 v\xE9rifi\xE9e" }
    );
    infoBlock(
      doc,
      [
        ["Comptes actifs", `${view.activity.users}`],
        ["Comptes d\u2019\xE9quipe", `${view.activity.staff}`],
        ["Nouveaux ce mois", `${view.activity.newThisMonth}`],
        ["Sessions d\u2019examen \xE0 venir", `${view.activity.upcomingExamSessions}`],
        ["Copies attendues", `${view.activity.registrationsAwaitingGrade}`],
        ["Documents en vigueur", `${view.activity.certificatesIssued}`],
        ["E-mails en attente", `${view.activity.emailsQueued}`],
        ["E-mails en \xE9chec", `${view.activity.emailsFailed}`]
      ],
      y,
      { title: "Activit\xE9" }
    );
    signOff(doc, [
      "Document interne \xE9tabli automatiquement par la plateforme.",
      "Les chiffres ci-dessus valent \xE0 la minute o\xF9 ils ont \xE9t\xE9 \xE9tablis."
    ]);
  }, "Tableau de bord");
}

// server/routes/admin-dashboard.ts
init_settings2();

// server/services/admin-dashboard.ts
init_academicRules();
init_errors();
var one = async (db, sql, params = []) => await db.one(sql, params) ?? {};
var int2 = (value) => typeof value === "number" ? value : 0;
async function dashboard(db, viewer) {
  const mayReadRevenue = hasPermission(viewer.role, "finance:read");
  const mayReadStudents = hasPermission(viewer.role, "students:read_all");
  const mayReadAttendance = hasPermission(viewer.role, "attendance:read_all");
  if (!mayReadRevenue && !mayReadStudents && !mayReadAttendance) throw forbidden();
  const monthStart = /* @__PURE__ */ new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const revenue = mayReadRevenue ? await dashboardRevenue(db, monthStart) : { totalGnf: 0, paymentsCount: 0, monthGnf: 0, pendingOrders: 0, proofsToReview: 0, byMethod: [] };
  const enrollments = mayReadStudents ? await dashboardEnrollments(db) : {
    active: 0,
    completed: 0,
    archived: 0,
    blockedPayment: 0,
    auditors: 0,
    averageProgressPercent: 0,
    byProgram: []
  };
  const attendance2 = mayReadAttendance ? await dashboardAttendance(db) : { averageVerifiedPercent: 0, liveSessions: 0, pendingChallenges: 0, flaggedSessions: 0 };
  const activity = await dashboardActivity(db, monthStart, {
    students: mayReadStudents,
    certificates: mayReadStudents,
    exams: mayReadStudents
  });
  return { generatedAt: (/* @__PURE__ */ new Date()).toISOString(), revenue, enrollments, attendance: attendance2, activity };
}
async function dashboardRevenue(db, monthStart) {
  const totals = await one(
    db,
    `SELECT COALESCE(SUM(amount_gnf), 0)::int AS total_gnf, COUNT(*)::int AS payments_count,
            COALESCE(SUM(amount_gnf) FILTER (WHERE received_at >= $1), 0)::int AS month_gnf
     FROM payments WHERE status = 'completed'`,
    [monthStart]
  );
  const byMethod = await db.many(
    `SELECT method, COUNT(*)::int AS count, COALESCE(SUM(amount_gnf), 0)::int AS total_gnf
     FROM payments WHERE status = 'completed' GROUP BY method ORDER BY total_gnf DESC`
  );
  const pending = await one(
    db,
    `SELECT
       (SELECT COUNT(*)::int FROM payment_orders WHERE status IN ('pending', 'awaiting_transfer', 'processing')) AS pending_orders,
       (SELECT COUNT(*)::int FROM transfer_proofs WHERE status = 'pending') AS proofs_to_review`
  );
  return {
    totalGnf: int2(totals.total_gnf),
    paymentsCount: int2(totals.payments_count),
    monthGnf: int2(totals.month_gnf),
    pendingOrders: int2(pending.pending_orders),
    proofsToReview: int2(pending.proofs_to_review),
    byMethod: byMethod.map((row) => ({
      method: row.method,
      count: row.count,
      totalGnf: row.total_gnf
    }))
  };
}
async function dashboardEnrollments(db) {
  const statuses = await db.many(
    "SELECT status, COUNT(*)::int AS count FROM enrollments GROUP BY status"
  );
  const byStatus = new Map(statuses.map((row) => [row.status, row.count]));
  const averages = await one(
    db,
    `SELECT COALESCE(ROUND(AVG(progress_percent)), 0)::int AS average_progress FROM enrollments WHERE status = 'active'`
  );
  const byProgram = await db.many(
    `SELECT p.id AS program_id, p.code, p.title, COUNT(*)::int AS students,
            COALESCE(ROUND(AVG(e.progress_percent)), 0)::int AS average_progress
     FROM enrollments e JOIN programs p ON p.id = e.program_id
     WHERE e.status <> 'archived'
     GROUP BY p.id, p.code, p.title
     ORDER BY students DESC, p.title ASC`
  );
  return {
    active: byStatus.get("active") ?? 0,
    completed: byStatus.get("completed") ?? 0,
    archived: byStatus.get("archived") ?? 0,
    blockedPayment: byStatus.get("blocked_payment") ?? 0,
    auditors: int2((await one(db, "SELECT COUNT(*)::int AS count FROM enrollments WHERE track = 'audit'")).count),
    averageProgressPercent: int2(averages.average_progress),
    byProgram: byProgram.map((row) => ({
      programId: row.program_id,
      code: row.code,
      title: row.title,
      students: row.students,
      averageProgressPercent: row.average_progress
    }))
  };
}
async function dashboardAttendance(db) {
  const totals = await one(
    db,
    `SELECT COALESCE(SUM(watched_seconds), 0)::int AS watched, COALESCE(SUM(verified_seconds), 0)::int AS verified
     FROM attendance_sessions WHERE status IN ('in_progress', 'valid', 'flagged')`
  );
  const counters = await one(
    db,
    `SELECT
       (SELECT COUNT(*)::int FROM attendance_sessions WHERE status = 'in_progress'
          AND last_heartbeat_at >= now() - interval '5 minutes') AS live_sessions,
       (SELECT COUNT(*)::int FROM attendance_challenges WHERE responded_at IS NULL AND deadline_at >= now()) AS pending_challenges,
       (SELECT COUNT(*)::int FROM attendance_sessions WHERE status = 'flagged') AS flagged_sessions`
  );
  return {
    averageVerifiedPercent: computeAttendancePercent(int2(totals.verified), int2(totals.watched)),
    liveSessions: int2(counters.live_sessions),
    pendingChallenges: int2(counters.pending_challenges),
    flaggedSessions: int2(counters.flagged_sessions)
  };
}
async function dashboardActivity(db, monthStart, visible) {
  const users = await one(
    db,
    `SELECT
       (SELECT COUNT(*)::int FROM users WHERE anonymized_at IS NULL) AS users,
       (SELECT COUNT(*)::int FROM users WHERE anonymized_at IS NULL AND role = 'student') AS students,
       (SELECT COUNT(*)::int FROM users WHERE anonymized_at IS NULL AND role = 'auditor') AS auditors,
       (SELECT COUNT(*)::int FROM users WHERE anonymized_at IS NULL AND role IN ('teacher', 'pedagogical_lead', 'finance', 'admin')) AS staff,
       (SELECT COUNT(*)::int FROM users WHERE created_at >= $1 AND anonymized_at IS NULL) AS new_this_month`,
    [monthStart]
  );
  const exams = visible.exams ? await one(
    db,
    `SELECT
           (SELECT COUNT(*)::int FROM exam_sessions WHERE status = 'scheduled' AND session_at >= now()) AS upcoming,
           (SELECT COUNT(*)::int FROM exam_registrations WHERE status = 'registered'
              AND exam_session_id IN (SELECT id FROM exam_sessions WHERE status = 'ongoing')) AS awaiting_grade`
  ) : { upcoming: 0, awaiting_grade: 0 };
  const certificates = visible.certificates ? int2((await one(db, "SELECT COUNT(*)::int AS count FROM certificates WHERE status = 'valid'")).count) : 0;
  const emails = await one(
    db,
    `SELECT
       (SELECT COUNT(*)::int FROM email_jobs WHERE status = 'queued') AS queued,
       (SELECT COUNT(*)::int FROM email_jobs WHERE status = 'failed') AS failed`
  );
  return {
    users: int2(users.users),
    students: visible.students ? int2(users.students) : 0,
    auditors: visible.students ? int2(users.auditors) : 0,
    staff: int2(users.staff),
    newThisMonth: int2(users.new_this_month),
    upcomingExamSessions: int2(exams.upcoming),
    registrationsAwaitingGrade: int2(exams.awaiting_grade),
    certificatesIssued: certificates,
    emailsQueued: int2(emails.queued),
    emailsFailed: int2(emails.failed)
  };
}
async function paymentExportRows(db, viewer) {
  if (!hasPermission(viewer.role, "finance:export")) throw forbidden();
  const rows = await db.many(
    `SELECT pay.receipt_number, pay.received_at, pay.purpose, pay.method, pay.provider, pay.amount_gnf,
            pay.status, pay.payer_account, p.code AS program_code, p.title AS program_title,
            (u.first_name || ' ' || u.last_name) AS student_name, u.email AS student_email
     FROM payments pay
     JOIN programs p ON p.id = pay.program_id
     JOIN users u ON u.id = pay.user_id
     ORDER BY pay.received_at DESC, pay.id DESC`
  );
  return rows.map((row) => ({
    receiptNumber: row.receipt_number,
    receivedAt: row.received_at.toISOString(),
    purpose: row.purpose,
    method: row.method,
    provider: row.provider,
    amountGnf: row.amount_gnf,
    status: row.status,
    payerAccount: row.payer_account,
    programCode: row.program_code,
    programTitle: row.program_title,
    studentName: row.student_name,
    studentEmail: row.student_email
  }));
}
async function enrollmentExportRows(db, viewer) {
  if (!hasPermission(viewer.role, "students:read_all")) throw forbidden();
  const rows = await db.many(
    `SELECT e.id, e.created_at, e.status, e.track, e.payment_plan, e.progress_percent, e.watched_seconds,
            e.verified_seconds, e.blocked_reason, p.code AS program_code, p.title AS program_title,
            (u.first_name || ' ' || u.last_name) AS student_name, u.email AS student_email
     FROM enrollments e
     JOIN programs p ON p.id = e.program_id
     JOIN users u ON u.id = e.user_id
     WHERE u.anonymized_at IS NULL
     ORDER BY e.created_at DESC, e.id DESC`
  );
  return rows.map((row) => ({
    enrollmentId: row.id,
    createdAt: row.created_at.toISOString(),
    status: row.status,
    track: row.track,
    paymentPlan: row.payment_plan,
    progressPercent: row.progress_percent,
    watchedSeconds: row.watched_seconds,
    verifiedSeconds: row.verified_seconds,
    blockedReason: row.blocked_reason ?? "",
    programCode: row.program_code,
    programTitle: row.program_title,
    studentName: row.student_name,
    studentEmail: row.student_email
  }));
}

// server/routes/admin-dashboard.ts
init_audit_log();
var TAG = "Administration \u2014 Tableau de bord et exports";
var DASHBOARD_RIGHTS = ["finance:read", "students:read_all", "attendance:read_all"];
var show = async (req, res) => {
  const ctx = requestContext(req, res);
  res.json(await dashboard(ctx.db, ctx.user));
};
var dashboardPdf = async (req, res) => {
  const ctx = requestContext(req, res);
  const view = await dashboard(ctx.db, ctx.user);
  const buffer = await renderDashboardPdf({
    dashboard: view,
    viewerName: displayName({ first_name: ctx.user.firstName, last_name: ctx.user.lastName }),
    settings: await getSettings(ctx.db)
  });
  await logAudit(ctx.db, {
    actorId: ctx.user.id,
    action: "dashboard_pdf_exported",
    targetType: "dashboard",
    targetId: "app",
    ip: ctx.ip
  });
  sendStoredFile(
    res,
    { buffer, mime: "application/pdf", fileName: `tableau-de-bord-${view.generatedAt.slice(0, 10)}.pdf` },
    "attachment"
  );
};
var paymentsCsv = async (req, res) => {
  const ctx = requestContext(req, res);
  const rows = await paymentExportRows(ctx.db, ctx.user);
  await logAudit(ctx.db, {
    actorId: ctx.user.id,
    action: "payments_csv_exported",
    targetType: "payments",
    targetId: `${rows.length}`,
    ip: ctx.ip
  });
  sendStoredFile(
    res,
    {
      buffer: Buffer.from(
        toCsv(
          [
            "Num\xE9ro de re\xE7u",
            "Re\xE7u le",
            "Objet",
            "Moyen",
            "Prestataire",
            "Montant (GNF)",
            "\xC9tat",
            "Compte du payeur",
            "Code formation",
            "Formation",
            "\xC9tudiant",
            "Adresse e-mail"
          ],
          rows.map((row) => [
            row.receiptNumber,
            row.receivedAt,
            row.purpose,
            row.method,
            row.provider,
            row.amountGnf,
            row.status,
            row.payerAccount,
            row.programCode,
            row.programTitle,
            row.studentName,
            row.studentEmail
          ])
        ),
        "utf8"
      ),
      mime: "text/csv; charset=utf-8",
      fileName: "encaissements.csv"
    },
    "attachment"
  );
};
var enrollmentsCsv = async (req, res) => {
  const ctx = requestContext(req, res);
  const rows = await enrollmentExportRows(ctx.db, ctx.user);
  await logAudit(ctx.db, {
    actorId: ctx.user.id,
    action: "enrollments_csv_exported",
    targetType: "enrollments",
    targetId: `${rows.length}`,
    ip: ctx.ip
  });
  sendStoredFile(
    res,
    {
      buffer: Buffer.from(
        toCsv(
          [
            "N\xB0 inscription",
            "Cr\xE9\xE9e le",
            "\xC9tat",
            "Voie",
            "\xC9ch\xE9ancier",
            "Progression (%)",
            "Temps suivi (s)",
            "Temps v\xE9rifi\xE9 (s)",
            "Motif de suspension",
            "Code formation",
            "Formation",
            "\xC9tudiant",
            "Adresse e-mail"
          ],
          rows.map((row) => [
            row.enrollmentId,
            row.createdAt,
            row.status,
            row.track,
            row.paymentPlan,
            row.progressPercent,
            row.watchedSeconds,
            row.verifiedSeconds,
            row.blockedReason,
            row.programCode,
            row.programTitle,
            row.studentName,
            row.studentEmail
          ])
        ),
        "utf8"
      ),
      mime: "text/csv; charset=utf-8",
      fileName: "inscriptions.csv"
    },
    "attachment"
  );
};
function adminDashboardRouteSpecs() {
  return [
    {
      method: "get",
      path: "/api/admin/dashboard",
      summary: "Tableau de bord : revenus, inscriptions, assiduit\xE9, activit\xE9 (temps r\xE9el)",
      tags: [TAG],
      auth: "session",
      guard: requirePermission(...DASHBOARD_RIGHTS),
      handler: show
    },
    {
      method: "get",
      path: "/api/admin/dashboard.pdf",
      summary: "Synth\xE8se du tableau de bord au format PDF",
      tags: [TAG],
      auth: "session",
      guard: requirePermission(...DASHBOARD_RIGHTS),
      handler: dashboardPdf
    },
    {
      method: "get",
      path: "/api/admin/exports/payments.csv",
      summary: "Export comptable des encaissements (CSV)",
      tags: [TAG],
      auth: "permission",
      permission: "finance:export",
      handler: paymentsCsv
    },
    {
      method: "get",
      path: "/api/admin/exports/enrollments.csv",
      summary: "Export des inscriptions et de leur suivi (CSV)",
      tags: [TAG],
      auth: "permission",
      permission: "students:read_all",
      handler: enrollmentsCsv
    }
  ];
}
function mountAdminDashboardRoutes(router, records) {
  registerRoutes(router, adminDashboardRouteSpecs(), records);
}

// server/schemas/admin-logs.ts
import { z as z4 } from "zod";
var isoDate2 = z4.string().datetime({ offset: true, error: "Date invalide (ISO 8601 attendu)." }).transform((value) => new Date(value));
var AuditLogQuerySchema = PageQuery.extend({
  action: z4.string().trim().max(80, "Action trop longue.").optional(),
  actorId: z4.coerce.number({ error: "Auteur invalide." }).int().positive().optional(),
  targetType: z4.string().trim().max(60).optional(),
  targetId: z4.string().trim().max(60).optional(),
  search: z4.string().trim().max(100, "Recherche trop longue.").default(""),
  since: isoDate2.optional(),
  until: isoDate2.optional()
});
var SecurityLogQuerySchema = PageQuery.extend({
  eventType: z4.string().trim().max(80, "\xC9v\xE9nement trop long.").optional(),
  userId: z4.coerce.number({ error: "Compte invalide." }).int().positive().optional(),
  severity: z4.enum(["info", "warning", "critical"], { error: "Gravit\xE9 invalide." }).optional(),
  search: z4.string().trim().max(100, "Recherche trop longue.").default(""),
  since: isoDate2.optional(),
  until: isoDate2.optional()
});
var EmailJobQuerySchema = PageQuery.extend({
  status: z4.enum(["queued", "sending", "sent", "failed", "cancelled", "bounced", "suppressed"], { error: "\xC9tat invalide." }).optional(),
  templateKey: z4.string().trim().max(60).optional(),
  recipient: z4.string().trim().max(160, "Destinataire trop long.").default(""),
  since: isoDate2.optional(),
  until: isoDate2.optional()
});
var EmailJobParams = z4.object({
  jobId: z4.coerce.number({ error: "Message invalide." }).int().positive()
});

// server/db/repositories/logs.ts
init_query_builder();
var AUDIT_COLUMNS = `l.id, l.created_at, l.actor_id, u.first_name AS actor_first_name, u.last_name AS actor_last_name,
  u.anonymized_at AS actor_anonymized_at, l.action, l.target_type, l.target_id, l.details_json, l.ip_address`;
var AUDIT_FROM = `FROM audit_logs l LEFT JOIN users u ON u.id = l.actor_id`;
function searchAuditLogs(db, filter) {
  return db.many(
    `SELECT * FROM (
       SELECT ${AUDIT_COLUMNS}, COUNT(*) OVER () AS total
       ${AUDIT_FROM}
       WHERE ($1::text = '' OR lower(l.action) LIKE $1)
         AND ($2::bigint IS NULL OR l.actor_id = $2)
         AND ($3::text = '' OR (l.target_type = $3 AND ($4::text = '' OR l.target_id = $4)))
         AND ($5::text = '' OR lower(l.action) LIKE $5 OR lower(l.target_type) LIKE $5
              OR lower(u.first_name || ' ' || u.last_name) LIKE $5)
         AND ($6::timestamptz IS NULL OR l.created_at >= $6)
         AND ($7::timestamptz IS NULL OR l.created_at < $7)
       ORDER BY l.created_at DESC, l.id DESC
     ) listed
     ORDER BY listed.created_at DESC, listed.id DESC
     LIMIT $8 OFFSET $9`,
    [
      filter.action ? likePattern(filter.action) : "",
      filter.actorId ?? null,
      filter.targetType ?? "",
      filter.targetId ?? "",
      likePattern(filter.search),
      filter.since,
      filter.until,
      filter.limit,
      filter.offset
    ]
  );
}
var SECURITY_COLUMNS = `l.id, l.created_at, l.user_id, u.first_name AS user_first_name, u.last_name AS user_last_name,
  u.anonymized_at AS user_anonymized_at, l.email, l.event_type, l.severity, l.ip_address, l.device_info, l.details,
  l.request_id`;
function searchSecurityLogs(db, filter) {
  return db.many(
    `SELECT * FROM (
       SELECT ${SECURITY_COLUMNS}, COUNT(*) OVER () AS total
       FROM security_logs l LEFT JOIN users u ON u.id = l.user_id
       WHERE ($1::text = '' OR l.event_type = $1)
         AND ($2::bigint IS NULL OR l.user_id = $2)
         AND ($3::text = '' OR l.severity = $3)
         AND ($4::text = '' OR lower(l.event_type) LIKE $4 OR lower(l.details) LIKE $4
              OR lower(l.email) LIKE $4 OR lower(u.first_name || ' ' || u.last_name) LIKE $4)
         AND ($5::timestamptz IS NULL OR l.created_at >= $5)
         AND ($6::timestamptz IS NULL OR l.created_at < $6)
       ORDER BY l.created_at DESC, l.id DESC
     ) listed
     ORDER BY listed.created_at DESC, listed.id DESC
     LIMIT $7 OFFSET $8`,
    [
      filter.eventType ?? "",
      filter.userId ?? null,
      filter.severity ?? "",
      likePattern(filter.search),
      filter.since,
      filter.until,
      filter.limit,
      filter.offset
    ]
  );
}
function searchEmailJobs(db, filter) {
  return db.many(
    `SELECT * FROM (
       SELECT l.id, l.created_at, l.recipient_email, l.recipient_name, l.template_key, l.subject, l.text_body,
              l.status, l.attempts, l.max_attempts, l.next_attempt_at, l.sent_at, l.error,
              COUNT(*) OVER () AS total
       FROM email_jobs l
       WHERE ($1::text = '' OR l.status = $1)
         AND ($2::text = '' OR l.template_key = $2)
         AND ($3::text = '' OR lower(l.recipient_email) LIKE $3 OR lower(l.recipient_name) LIKE $3
              OR lower(l.subject) LIKE $3)
         AND ($4::timestamptz IS NULL OR l.created_at >= $4)
         AND ($5::timestamptz IS NULL OR l.created_at < $5)
       ORDER BY l.created_at DESC, l.id DESC
     ) listed
     ORDER BY listed.created_at DESC, listed.id DESC
     LIMIT $6 OFFSET $7`,
    [
      filter.status ?? "",
      filter.templateKey ?? "",
      filter.recipient ? likePattern(filter.recipient) : "",
      filter.since,
      filter.until,
      filter.limit,
      filter.offset
    ]
  );
}
function requeueEmailJob(tx, id) {
  return tx.one(
    `UPDATE email_jobs SET status = 'queued', attempts = 0, error = NULL, claimed_at = NULL, next_attempt_at = now()
     WHERE id = $1 AND status IN ('failed', 'cancelled') RETURNING id, status, attempts, max_attempts, error, text_body`,
    [id]
  );
}
function findEmailJob(db, id) {
  return db.one(
    "SELECT id, status, attempts, max_attempts, error, text_body FROM email_jobs WHERE id = $1",
    [id]
  );
}
function findEmailJobRow(db, id) {
  return db.one(
    `SELECT id, created_at, recipient_email, recipient_name, template_key, subject, text_body, status,
            attempts, max_attempts, next_attempt_at, sent_at, error, 1 AS total
     FROM email_jobs WHERE id = $1`,
    [id]
  );
}

// server/services/admin-logs.ts
init_errors();
init_serializers();
init_audit_log();
var isoOrNull = (value) => value ? value.toISOString() : null;
var personOf = (row) => ({
  id: row.id,
  name: displayName({
    first_name: row.first_name ?? "",
    last_name: row.last_name ?? "",
    anonymized_at: row.anonymized_at
  })
});
function auditEntryOf(row) {
  return {
    id: row.id,
    at: row.created_at.toISOString(),
    actor: row.actor_id === null ? null : personOf({
      id: row.actor_id,
      first_name: row.actor_first_name,
      last_name: row.actor_last_name,
      anonymized_at: row.actor_anonymized_at
    }),
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id,
    details: row.details_json,
    ip: row.ip_address
  };
}
async function auditLogs(db, viewer, filter) {
  if (!hasPermission(viewer.role, "audit:read")) throw forbidden();
  const rows = await searchAuditLogs(db, filter);
  return { entries: rows.map(auditEntryOf), total: rows[0]?.total ?? 0, page: filter.page, limit: filter.limit };
}
function securityEntryOf(row) {
  return {
    id: row.id,
    at: row.created_at.toISOString(),
    user: row.user_id === null ? null : personOf({
      id: row.user_id,
      first_name: row.user_first_name,
      last_name: row.user_last_name,
      anonymized_at: row.user_anonymized_at
    }),
    email: row.email,
    eventType: row.event_type,
    severity: row.severity,
    ip: row.ip_address,
    device: row.device_info,
    details: row.details,
    requestId: row.request_id
  };
}
async function securityLogs(db, viewer, filter) {
  if (!hasPermission(viewer.role, "logs:security:read")) throw forbidden();
  const rows = await searchSecurityLogs(db, filter);
  return { entries: rows.map(securityEntryOf), total: rows[0]?.total ?? 0, page: filter.page, limit: filter.limit };
}
function emailJobOf(row) {
  return {
    id: row.id,
    at: row.created_at.toISOString(),
    recipientEmail: row.recipient_email,
    recipientName: row.recipient_name,
    templateKey: row.template_key,
    subject: row.subject,
    // Un message porteur d'un code ne livre jamais son corps, tant que le code peut servir ;
    // les autres corps sont déchiffrés, sauf s'ils ont été retirés après envoi ou échec.
    textBody: row.text_body === null || SECRET_TEMPLATES.has(row.template_key) ? null : decodeEmailBody(row.text_body),
    status: row.status,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    nextAttemptAt: isoOrNull(row.next_attempt_at),
    sentAt: isoOrNull(row.sent_at),
    error: row.error
  };
}
async function emailJobs(db, viewer, filter) {
  if (!hasPermission(viewer.role, "logs:email:read")) throw forbidden();
  const rows = await searchEmailJobs(db, filter);
  return { jobs: rows.map(emailJobOf), total: rows[0]?.total ?? 0, page: filter.page, limit: filter.limit };
}
async function retryEmailJob(db, actor2, jobId) {
  if (!hasPermission(actor2.role, "logs:email:read")) throw forbidden();
  const requeued = await db.tx(async (tx) => {
    const row = await findEmailJob(tx, jobId);
    if (!row) throw notFound("Message introuvable.");
    if (row.status === "sent") throw conflict("Ce message a \xE9t\xE9 envoy\xE9 : rien \xE0 relancer.");
    if (row.status === "queued" || row.status === "sending") {
      throw conflict("Ce message attend d\xE9j\xE0 son envoi : rien \xE0 relancer.");
    }
    const updated = await requeueEmailJob(tx, jobId);
    if (!updated) throw new Error(`Message ${jobId} non remis en file.`);
    await logAudit(tx, {
      actorId: actor2.id,
      action: "email_job_retried",
      targetType: "email_job",
      targetId: jobId,
      details: { previousStatus: row.status, previousError: row.error },
      ip: actor2.ip
    });
    return updated;
  });
  kickEmailWorker();
  const fresh = await findEmailJobRow(db, jobId);
  if (!fresh) throw new Error(`Message ${jobId} introuvable apr\xE8s relance.`);
  return { job: emailJobOf(fresh), requeued: requeued.status === "queued" };
}

// server/routes/admin-logs.ts
var TAG2 = "Administration \u2014 Journaux";
var actorOf = (req, res) => {
  const ctx = requestContext(req, res);
  return { id: ctx.user.id, role: ctx.user.role, ip: ctx.ip, userAgent: ctx.userAgent, requestId: ctx.requestId };
};
var listAudit = async (req, res) => {
  const ctx = requestContext(req, res);
  const query = validated(req, "query");
  res.json(
    await auditLogs(ctx.db, ctx.user, {
      action: query.action,
      actorId: query.actorId,
      targetType: query.targetType,
      targetId: query.targetId,
      search: query.search,
      since: query.since ?? null,
      until: query.until ?? null,
      limit: query.limit,
      offset: (query.page - 1) * query.limit,
      page: query.page
    })
  );
};
var listSecurity = async (req, res) => {
  const ctx = requestContext(req, res);
  const query = validated(req, "query");
  res.json(
    await securityLogs(ctx.db, ctx.user, {
      eventType: query.eventType,
      userId: query.userId,
      severity: query.severity,
      search: query.search,
      since: query.since ?? null,
      until: query.until ?? null,
      limit: query.limit,
      offset: (query.page - 1) * query.limit,
      page: query.page
    })
  );
};
var listEmails = async (req, res) => {
  const ctx = requestContext(req, res);
  const query = validated(req, "query");
  res.json(
    await emailJobs(ctx.db, ctx.user, {
      status: query.status,
      templateKey: query.templateKey,
      recipient: query.recipient,
      since: query.since ?? null,
      until: query.until ?? null,
      limit: query.limit,
      offset: (query.page - 1) * query.limit,
      page: query.page
    })
  );
};
var retryEmail = async (req, res) => {
  const ctx = requestContext(req, res);
  const { jobId } = validated(req, "params");
  res.json(await retryEmailJob(ctx.db, actorOf(req, res), jobId));
};
function adminLogRouteSpecs() {
  return [
    {
      method: "get",
      path: "/api/admin/audit-logs",
      summary: "Journal des actions d\u2019administration",
      tags: [TAG2],
      auth: "permission",
      permission: "audit:read",
      query: AuditLogQuerySchema,
      handler: listAudit
    },
    {
      method: "get",
      path: "/api/admin/security-logs",
      summary: "Journal des \xE9v\xE9nements de s\xE9curit\xE9",
      tags: [TAG2],
      auth: "permission",
      permission: "logs:security:read",
      query: SecurityLogQuerySchema,
      handler: listSecurity
    },
    {
      method: "get",
      path: "/api/admin/email-jobs",
      summary: "File d\u2019envoi des e-mails : \xE9tat de chaque message",
      tags: [TAG2],
      auth: "permission",
      permission: "logs:email:read",
      query: EmailJobQuerySchema,
      handler: listEmails
    },
    {
      method: "post",
      path: "/api/admin/email-jobs/:jobId/retry",
      summary: "Relancer l\u2019envoi d\u2019un message \xE9chou\xE9 ou annul\xE9",
      tags: [TAG2],
      auth: "permission",
      permission: "logs:email:read",
      params: EmailJobParams,
      handler: retryEmail
    }
  ];
}
function mountAdminLogRoutes(router, records) {
  registerRoutes(router, adminLogRouteSpecs(), records);
}

// server/schemas/admin-settings.ts
init_settings();
import { z as z5 } from "zod";
var AdminSettingsPatchSchema = z5.object({
  settings: SettingsPatchSchema,
  /** Version des réglages telle que lue ; nulle si aucun réglage n'a encore été modifié. */
  expectedUpdatedAt: z5.string().max(40, "Version des r\xE9glages invalide.").nullable()
}).strict();

// server/services/admin-settings.ts
init_settings();
init_settings2();
init_errors();
init_serializers();

// server/services/admin-users.ts
init_academicRules();

// shared/roles.ts
var ROLES = ["student", "auditor", "teacher", "pedagogical_lead", "finance", "admin"];
var ACADEMIC_STATUSES = ["prospect", "candidat", "etudiant_admis", "auditeur", "diplome"];
var ROLE_LABELS = {
  student: "\xC9tudiant",
  auditor: "Auditeur",
  teacher: "Enseignant",
  pedagogical_lead: "Responsable p\xE9dagogique",
  finance: "Service financier",
  admin: "Administrateur"
};

// server/auth/lockout.ts
init_academicRules();
function isAccountLocked(lockedUntil, now = /* @__PURE__ */ new Date()) {
  return lockedUntil !== null && lockedUntil.getTime() > now.getTime();
}
async function registerFailure(db, userId) {
  const row = await db.one(
    "UPDATE users SET failed_attempts = failed_attempts + 1, updated_at = now() WHERE id = $1 RETURNING failed_attempts, locked_until",
    [userId]
  );
  if (!row) {
    return { userId, failedAttempts: 0, lockedUntil: null, isLocked: false, lockoutJustTriggered: false };
  }
  const failedAttempts = row.failed_attempts;
  const lockMs = calculateLockoutDurationMs(failedAttempts);
  const lockedUntil = lockMs > 0 ? new Date(Date.now() + lockMs) : row.locked_until ?? null;
  if (lockMs > 0) {
    await db.execute("UPDATE users SET locked_until = $2, updated_at = now() WHERE id = $1", [userId, lockedUntil]);
  }
  return {
    userId,
    failedAttempts,
    lockedUntil,
    isLocked: isAccountLocked(lockedUntil),
    lockoutJustTriggered: lockMs > 0
  };
}
async function clearFailures(db, userId) {
  await db.execute("UPDATE users SET failed_attempts = 0, locked_until = NULL, updated_at = now() WHERE id = $1", [
    userId
  ]);
}
async function invalidateActiveOtp(db, userId) {
  const result = await db.execute(
    "UPDATE otp_codes SET used_at = now() WHERE user_id = $1 AND used_at IS NULL AND expires_at > now()",
    [userId]
  );
  return result.rowCount ?? 0;
}
function remainingLockMinutes(lockedUntil) {
  return Math.max(1, Math.ceil((lockedUntil.getTime() - Date.now()) / 6e4));
}

// server/auth/otp.ts
init_academicRules();
import crypto7 from "node:crypto";
init_errors();
function isPendingProfile(value) {
  if (typeof value !== "object" || value === null) return false;
  const record = value;
  return typeof record.firstName === "string" && typeof record.lastName === "string" && typeof record.phone === "string" && typeof record.passwordHash === "string" && (record.role === "student" || record.role === "auditor");
}
function hashCode(salt, code) {
  return crypto7.createHmac("sha256", getSecrets().authSessionSecret).update(`${salt}:${code}`).digest("hex");
}
async function issueOtp(db, user, purpose, options) {
  return db.tx(async (tx) => {
    await tx.execute("SELECT id FROM users WHERE id = $1 FOR UPDATE", [user.id]);
    const nowMs = Date.now();
    const windowStart = new Date(nowMs - OTP_RATE_LIMIT_WINDOW_MS).toISOString();
    const recent = await tx.many(
      "SELECT created_at FROM otp_codes WHERE user_id = $1 AND purpose = $2 AND created_at >= $3",
      [user.id, purpose, windowStart]
    );
    const rate = canRequestOtp(
      recent.map((row) => row.created_at.getTime()),
      nowMs,
      OTP_RATE_LIMIT_MAX,
      OTP_RATE_LIMIT_WINDOW_MS
    );
    if (!rate.allowed) {
      return { ok: false, retryAfterSeconds: rate.retryAfterSeconds };
    }
    await tx.execute("UPDATE otp_codes SET used_at = now() WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL", [
      user.id,
      purpose
    ]);
    const code = generateSixDigitOtp();
    const salt = randomToken(8);
    const expiresAt = new Date(nowMs + OTP_TTL_MINUTES * 60 * 1e3);
    await tx.execute(
      `INSERT INTO otp_codes (user_id, purpose, code_hash, attempts, expires_at, pending_profile_json, created_at)
       VALUES ($1, $2, $3, 0, $4, $5, now())`,
      [
        user.id,
        purpose,
        `${salt}:${hashCode(salt, code)}`,
        expiresAt,
        options.pendingProfile ? JSON.stringify(options.pendingProfile) : null
      ]
    );
    const email = buildOtpEmail({
      recipientName: `${user.first_name} ${user.last_name}`,
      code,
      purpose,
      appUrl: options.appUrl,
      invitation: options.invitation
    });
    await enqueueEmail(tx, {
      recipientEmail: user.email,
      recipientName: user.first_name,
      templateKey: purpose === "register" ? "verify_registration" : purpose,
      subject: email.subject,
      htmlBody: email.htmlBody,
      textBody: email.textBody,
      secret: true
    });
    return { ok: true, demoCode: options.isDemo ? code : void 0, expiresAt };
  });
}
async function verifyOtp(db, params) {
  const { userId, purpose, code } = params;
  const fail = (error, eventType, lockoutTriggered = false) => ({
    ok: false,
    error,
    eventType,
    lockoutTriggered
  });
  const user = await db.one("SELECT locked_until FROM users WHERE id = $1", [userId]);
  if (!user) return fail(unauthorized("Code invalide ou expir\xE9."), "otp_rejected_unknown_user");
  if (isAccountLocked(user.locked_until)) {
    return fail(locked("Compte temporairement verrouill\xE9 pour raisons de s\xE9curit\xE9."), "otp_rejected_account_locked");
  }
  const row = await db.one(
    `SELECT id, code_hash, attempts, expires_at, pending_profile_json FROM otp_codes
     WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL ORDER BY id DESC LIMIT 1`,
    [userId, purpose]
  );
  if (!row) {
    return fail(
      unauthorized("Aucun code valide en cours. Demandez un nouveau code."),
      "otp_rejected_missing_or_reused"
    );
  }
  const separator = row.code_hash.indexOf(":");
  const salt = row.code_hash.slice(0, separator);
  const expected = row.code_hash.slice(separator + 1);
  const codeMatches = timingSafeEqualStrings(hashCode(salt, code), expected);
  const expired = isOtpExpired(row.expires_at.toISOString(), Date.now());
  if (codeMatches && !expired) {
    const claimed = await db.one(
      "UPDATE otp_codes SET used_at = now() WHERE id = $1 AND used_at IS NULL RETURNING id",
      [row.id]
    );
    if (!claimed) {
      return fail(unauthorized("Ce code a d\xE9j\xE0 \xE9t\xE9 utilis\xE9. Demandez un nouveau code."), "otp_rejected_reused");
    }
    await db.execute("UPDATE users SET failed_attempts = 0, locked_until = NULL, updated_at = now() WHERE id = $1", [
      userId
    ]);
    return {
      ok: true,
      pendingProfile: isPendingProfile(row.pending_profile_json) ? row.pending_profile_json : null
    };
  }
  const state = await registerFailure(db, userId);
  if (state.lockoutJustTriggered) {
    await invalidateActiveOtp(db, userId);
  } else if (expired || row.attempts + 1 >= OTP_MAX_ATTEMPTS_PER_CODE) {
    await db.execute("UPDATE otp_codes SET used_at = now() WHERE id = $1", [row.id]);
  } else {
    await db.execute("UPDATE otp_codes SET attempts = attempts + 1 WHERE id = $1", [row.id]);
  }
  if (expired) {
    return fail(unauthorized("Code expir\xE9 (validit\xE9 10 minutes). Demandez un nouveau code."), "otp_rejected_expired");
  }
  return fail(
    state.lockoutJustTriggered ? locked("Cinq \xE9checs cons\xE9cutifs : compte temporairement bloqu\xE9 et codes invalid\xE9s.") : unauthorized("Code incorrect. V\xE9rifiez votre bo\xEEte e-mail."),
    state.lockoutJustTriggered ? "otp_brute_force_lockout" : "otp_rejected_wrong_code",
    state.lockoutJustTriggered
  );
}

// server/db/repositories/certificates.ts
init_query_builder();
var CERTIFICATE_VIEW = `SELECT c.*,
    p.code AS program_code, p.title AS program_title, p.level AS program_level, p.type AS program_type,
    u.first_name AS holder_first_name, u.last_name AS holder_last_name, u.email AS holder_email,
    u.anonymized_at AS holder_anonymized_at
  FROM certificates c
  JOIN programs p ON p.id = c.program_id
  JOIN users u ON u.id = c.user_id`;
function findCertificateView(db, id) {
  return db.one(`${CERTIFICATE_VIEW} WHERE c.id = $1`, [id]);
}
function lockCertificate(tx, id) {
  return tx.one(`${CERTIFICATE_VIEW} WHERE c.id = $1 FOR UPDATE OF c`, [id]);
}
function findCertificateByNumber(db, number) {
  return db.one(`${CERTIFICATE_VIEW} WHERE c.certificate_number = $1`, [number]);
}
function findValidCertificate(db, userId, programId, docType) {
  return db.one(
    `${CERTIFICATE_VIEW}
     WHERE c.user_id = $1 AND c.program_id = $2 AND c.doc_type = $3 AND c.status = 'valid'`,
    [userId, programId, docType]
  );
}
function listCertificatesOfUser(db, userId) {
  return db.many(`${CERTIFICATE_VIEW} WHERE c.user_id = $1 ORDER BY c.issued_at DESC, c.id DESC`, [
    userId
  ]);
}
async function listCertificates(db, filter) {
  return db.many(
    `SELECT listed.*, COUNT(*) OVER () AS total FROM (
       ${CERTIFICATE_VIEW}
       WHERE c.program_id = $1
         AND ($2::text = '' OR lower(u.first_name || ' ' || u.last_name) LIKE $2 OR lower(u.email) LIKE $2
              OR c.certificate_number LIKE $2)
     ) listed
     ORDER BY listed.issued_at DESC, listed.id DESC
     LIMIT $3 OFFSET $4`,
    [filter.programId ?? 0, filter.search.trim() ? likePattern(filter.search) : "", filter.limit, filter.offset]
  );
}
var insertCertificate = (db, row) => insertRow(db, "certificates", row, { jsonColumns: ["payload_json"] });

// server/services/admin-users.ts
init_enrollments();

// server/db/repositories/users.ts
init_query_builder();
var COLUMNS = `id, first_name, last_name, phone, email, role, academic_status, email_verified, is_active,
  deactivation_reason, anonymized_at, teacher_title, teacher_bio, failed_attempts, locked_until, created_at, updated_at,
  left(password_hash, 1) <> '!' AS password_set`;
function findUser(db, id) {
  return db.one(`SELECT ${COLUMNS} FROM users WHERE id = $1`, [id]);
}
function lockUser(tx, id) {
  return tx.one(`SELECT ${COLUMNS} FROM users WHERE id = $1 FOR UPDATE`, [id]);
}
function findUserByEmail(db, email) {
  return db.one(`SELECT ${COLUMNS} FROM users WHERE lower(email) = lower($1)`, [email]);
}
async function countOtherAdministrators(tx, exceptUserId) {
  const row = await tx.one(
    `SELECT COUNT(*)::int AS count FROM users
     WHERE role = 'admin' AND is_active AND anonymized_at IS NULL AND left(password_hash, 1) <> '!' AND id <> $1`,
    [exceptUserId]
  );
  return row?.count ?? 0;
}
function searchUsers(db, filter) {
  return db.many(
    `SELECT u.id, u.first_name, u.last_name, u.phone, u.email, u.role, u.academic_status, u.email_verified,
       u.is_active, u.deactivation_reason, u.anonymized_at, u.teacher_title, u.teacher_bio, u.failed_attempts,
       u.locked_until, u.created_at, u.updated_at, left(u.password_hash, 1) <> '!' AS password_set,
       (SELECT max(s.created_at) FROM sessions s WHERE s.user_id = u.id) AS last_seen_at,
       (SELECT COUNT(*)::int FROM enrollments e WHERE e.user_id = u.id) AS enrollments_count,
       COUNT(*) OVER () AS total
     FROM users u
     WHERE ($1::text = '' OR lower(u.first_name || ' ' || u.last_name) LIKE $1
            OR lower(u.email) LIKE $1 OR lower(u.phone) LIKE $1)
       AND ($2::text = '' OR u.role = $2::text)
       AND ($3::text = '' OR u.academic_status = $3::text)
       AND ($4::boolean IS NULL OR u.is_active = $4)
       AND ($5::bigint IS NULL OR EXISTS (SELECT 1 FROM enrollments e WHERE e.user_id = u.id AND e.program_id = $5))
     ORDER BY u.created_at DESC, u.id DESC
     LIMIT $6 OFFSET $7`,
    [
      likePattern(filter.search),
      filter.role ?? "",
      filter.academicStatus ?? "",
      filter.isActive ?? null,
      filter.programId ?? null,
      filter.limit,
      filter.offset
    ]
  );
}
function insertUser(tx, row) {
  return tx.one(
    `INSERT INTO users (first_name, last_name, phone, email, password_hash, role, academic_status,
       teacher_title, teacher_bio, email_verified, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, FALSE, TRUE) RETURNING id`,
    [
      row.first_name,
      row.last_name,
      row.phone,
      row.email,
      row.password_hash,
      row.role,
      row.academic_status,
      row.teacher_title,
      row.teacher_bio
    ]
  );
}
function listUserEnrollments(db, userId) {
  return db.many(
    `SELECT e.*, p.code AS program_code, p.title AS program_title, p.type AS program_type
     FROM enrollments e JOIN programs p ON p.id = e.program_id
     WHERE e.user_id = $1 ORDER BY e.created_at DESC, e.id DESC`,
    [userId]
  );
}
function listUserExamRegistrations(db, userId) {
  return db.many(
    `SELECT r.id, r.status, r.convocation_number, r.score_over_20, r.certificate_id,
       s.id AS session_id, s.title AS session_title, s.session_at, s.status AS session_status,
       r.program_id, p.title AS program_title
     FROM exam_registrations r
     JOIN exam_sessions s ON s.id = r.exam_session_id
     JOIN programs p ON p.id = r.program_id
     WHERE r.user_id = $1 AND r.status <> 'cancelled'
     ORDER BY s.session_at DESC, r.id DESC`,
    [userId]
  );
}
function findUserAdmission(db, userId) {
  return db.one(
    `SELECT a.id, a.status, a.program_id, p.title AS program_title
     FROM admissions a JOIN programs p ON p.id = a.program_id
     WHERE a.user_id = $1 ORDER BY a.created_at DESC, a.id DESC LIMIT 1`,
    [userId]
  );
}
async function userPaymentTotals(db, userId) {
  const row = await db.one(
    `SELECT COUNT(*)::int AS count, COALESCE(SUM(amount_gnf), 0)::int AS total_gnf
     FROM payments WHERE user_id = $1 AND status IN ('completed')`,
    [userId]
  );
  return { count: row?.count ?? 0, total_gnf: row?.total_gnf ?? 0 };
}
async function searchUserSeen(db, userId) {
  const row = await db.one(
    `SELECT (SELECT max(s.created_at) FROM sessions s WHERE s.user_id = u.id) AS last_seen_at,
            (SELECT COUNT(*)::int FROM enrollments e WHERE e.user_id = u.id) AS enrollments_count
     FROM users u WHERE u.id = $1`,
    [userId]
  );
  return { lastSeenAt: row?.last_seen_at ?? null, enrollmentsCount: row?.enrollments_count ?? 0 };
}
async function countActiveSessions(db, userId) {
  const row = await db.one(
    "SELECT COUNT(*)::int AS count FROM sessions WHERE user_id = $1 AND revoked_at IS NULL",
    [userId]
  );
  return row?.count ?? 0;
}

// server/services/admin-users.ts
init_errors();
init_serializers();
init_audit_log();

// server/services/certificates.ts
init_examRules();
init_academicRules();
import { randomBytes } from "node:crypto";

// server/crypto/signatures.ts
import crypto8 from "node:crypto";
function canonicalJson(value) {
  if (value === null || typeof value === "number" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  if (typeof value === "object") {
    const record = value;
    const keys = Object.keys(record).sort();
    return `{${keys.map((key2) => `${JSON.stringify(key2)}:${canonicalJson(record[key2])}`).join(",")}}`;
  }
  return "null";
}
function payloadHash(value) {
  return crypto8.createHash("sha256").update(canonicalJson(value)).digest("hex");
}
function signJson(payload, privateKeyPem) {
  const key2 = crypto8.createPrivateKey(privateKeyPem.replace(/\\n/g, "\n"));
  const signature = crypto8.sign(null, Buffer.from(canonicalJson(payload), "utf8"), key2);
  return signature.toString("base64");
}
function verifyJsonSignature(payload, signatureBase64, publicKeyPem2) {
  try {
    const key2 = crypto8.createPublicKey(publicKeyPem2.replace(/\\n/g, "\n"));
    return crypto8.verify(
      null,
      Buffer.from(canonicalJson(payload), "utf8"),
      key2,
      Buffer.from(signatureBase64, "base64")
    );
  } catch {
    return false;
  }
}
function derivePublicKeyPem(privateKeyPem) {
  const key2 = crypto8.createPrivateKey(privateKeyPem.replace(/\\n/g, "\n"));
  return crypto8.createPublicKey(key2).export({ type: "spki", format: "pem" }).toString();
}
function publicKeyFingerprint(publicKeyPem2) {
  const der = crypto8.createPublicKey(publicKeyPem2).export({ type: "spki", format: "der" });
  const hex = crypto8.createHash("sha256").update(der).digest("hex").toUpperCase();
  return hex.match(/.{1,4}/g)?.join(" ") ?? hex;
}

// server/services/certificates.ts
init_enrollments();
init_programs();
init_settings2();
init_errors();

// server/lib/academic-pdfs.ts
init_academicRules();
import { readFileSync } from "node:fs";
import QRCode from "qrcode";
var BRAND_FONT_URL = new URL(
  "../../node_modules/@fontsource/cormorant-garamond/files/cormorant-garamond-latin-600-normal.woff2",
  import.meta.url
);
var brandFont;
function brandFontBuffer() {
  if (brandFont !== void 0) return brandFont;
  try {
    brandFont = readFileSync(BRAND_FONT_URL);
  } catch {
    brandFont = null;
  }
  return brandFont;
}
var BRAND_PRINTABLE = /^[\u0020-\u00FF\u2018\u2019\u201C\u201D\u2013\u2014\u2026\u20AC]*$/;
function brandFontFor(doc, text2) {
  const buffer = brandFontBuffer();
  return buffer && BRAND_PRINTABLE.test(text2) ? doc.font(buffer) : doc.font("Helvetica-Bold");
}
function frenchHours(hours) {
  return new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 }).format(hours);
}
function certificateSentence(input) {
  const formation = `\xAB ${input.programTitle} \xBB`;
  const volume = `${frenchHours(input.totalHours)} heures`;
  if (input.docType === "attestation_assiduite") {
    const followed = frenchHours(input.hoursFollowed ?? 0);
    return `a suivi, en auditorat libre, ${followed} heures de la formation ${formation} (${input.programLevel}, ${volume} au total), avec un taux d\u2019assiduit\xE9 webcam v\xE9rifi\xE9 de ${input.attendanceRate} %.`;
  }
  const kind = input.docType === "diplome" ? "dipl\xF4mante" : "certifiante";
  const exam = input.examDate ? formatLongDate(input.examDate) : "date non constat\xE9e";
  return `a suivi avec assiduit\xE9 la formation ${kind} ${formation} (${input.programLevel}, ${volume}) et a obtenu, \xE0 l\u2019examen final pass\xE9 en pr\xE9sentiel le ${exam}, la note de ${formatScoreOutOf20(input.finalScore ?? 0)}, avec la mention ${pdfText(input.mention ?? "Passable")}.`;
}
var QR_SIZE = 104;
async function renderCertificatePdf(input) {
  const settings = input.settings;
  const organization = pdfText(settings.organizationName.toUpperCase());
  const sentence = certificateSentence(input);
  const qr = await QRCode.toBuffer(input.verificationUrl, {
    type: "png",
    width: QR_SIZE * 3,
    margin: 1,
    errorCorrectionLevel: "M",
    color: { dark: GREEN2, light: "#FFFFFF" }
  });
  return build((doc) => {
    doc.info.Subject = pdfText(`${input.docTitle} \u2014 ${input.holderName} \u2014 ${input.programTitle}`);
    doc.info.Author = pdfText(settings.organizationName);
    doc.info.Creator = doc.info.Producer = pdfText(settings.organizationName);
    doc.info.Keywords = pdfText(`${input.certificateNumber} ${input.docType} ${input.verificationCode}`);
    doc.lineWidth(1.6).strokeColor(GREEN2).rect(28, 28, WIDTH - 56, doc.page.height - 56).stroke();
    doc.lineWidth(0.5).rect(36, 36, WIDTH - 72, doc.page.height - 72).stroke();
    brandFontFor(doc, organization).fontSize(19).fillColor(GREEN2);
    doc.text(organization, 70, 84, { width: WIDTH - 140, align: "center", characterSpacing: 3 });
    doc.font("Helvetica").fontSize(8.5).fillColor(MUTED2);
    doc.text(pdfText([settings.contactAddress, settings.contactPhone].filter(Boolean).join(" \xB7 ")), 70, 112, {
      width: WIDTH - 140,
      align: "center"
    });
    doc.rect(WIDTH / 2 - 36, 138, 72, 1.6).fill(GREEN2);
    const title = pdfText(input.docTitle.toUpperCase());
    brandFontFor(doc, title).fontSize(31).fillColor(GREEN2);
    doc.text(title, 70, 166, { width: WIDTH - 140, align: "center", characterSpacing: 1.5 });
    doc.font("Helvetica-Oblique").fontSize(11).fillColor(MUTED2);
    doc.text("Le pr\xE9sent document atteste que", 70, 226, { width: WIDTH - 140, align: "center" });
    const holder = pdfText(input.holderName);
    brandFontFor(doc, holder).fontSize(30).fillColor(TEXT2);
    doc.text(holder, 70, 252, { width: WIDTH - 140, align: "center" });
    doc.font("Helvetica").fontSize(11.5).fillColor(TEXT2);
    doc.text(sentence, WIDTH / 2 - 220, 306, { width: 440, align: "center", lineGap: 5 });
    const facts = [
      `D\xE9livr\xE9 le ${formatLongDate(input.issuedAt)}`,
      `${frenchHours(input.totalHours)} heures`,
      `Assiduit\xE9 v\xE9rifi\xE9e ${input.attendanceRate} %`
    ];
    if (input.docType !== "attestation_assiduite" && input.finalScore !== null) {
      facts.push(`Note finale ${formatScoreOutOf20(input.finalScore)}`);
    }
    doc.font("Helvetica-Bold").fontSize(9).fillColor(GREEN2);
    doc.text(pdfText(facts.join("   \xB7   ")), 70, Math.max(430, doc.y + 30), { width: WIDTH - 140, align: "center" });
    doc.lineWidth(0.8).strokeColor(TEXT2).moveTo(70, 700).lineTo(250, 700).stroke();
    doc.font("Helvetica").fontSize(9.5).fillColor(TEXT2);
    doc.text(`Fait \xE0 ${pdfText(settings.contactAddress)}, le ${formatLongDate(input.issuedAt)}`, 70, 646, {
      width: 200
    });
    doc.font("Helvetica-Bold").text("Pour la direction p\xE9dagogique", 70, 708, { width: 180 });
    doc.font("Helvetica").fontSize(8).fillColor(MUTED2);
    doc.text("Signature \xE9lectronique Ed25519 appos\xE9e par la plateforme", 70, 722, { width: 200, lineGap: 2 });
    const qrX = WIDTH - MARGIN - QR_SIZE - 6;
    doc.image(qr, qrX, 612, { fit: [QR_SIZE, QR_SIZE] });
    doc.font("Helvetica-Bold").fontSize(8.5).fillColor(TEXT2);
    doc.text(pdfText(input.verificationCode), qrX - 30, 722, { width: QR_SIZE + 60, align: "center" });
    doc.font("Helvetica").fontSize(7.5).fillColor(MUTED2);
    doc.text(pdfText(`V\xE9rifiable sur ${input.verificationUrl}`), qrX - 46, 736, {
      width: QR_SIZE + 92,
      align: "center",
      lineGap: 2
    });
    doc.lineWidth(0.5).strokeColor(BORDER2).moveTo(70, 770).lineTo(WIDTH - 70, 770).stroke();
    doc.font("Helvetica").fontSize(7).fillColor(MUTED2);
    doc.text(
      pdfText(
        `N\xB0 ${input.certificateNumber} \xB7 Document sign\xE9 \xE9lectroniquement (Ed25519) \xB7 Cl\xE9 publique : ${input.keyFingerprint}`
      ),
      70,
      778,
      { width: WIDTH - 140, align: "center" }
    );
    doc.text(pdfText(`Empreinte du contenu sign\xE9 (SHA-256) : ${input.contentHash}`), 70, 790, {
      width: WIDTH - 140,
      align: "center"
    });
  }, `${input.docTitle} ${input.certificateNumber}`);
}
function renderConvocationPdf(input) {
  return build((doc) => {
    doc.info.Subject = pdfText(`Convocation \xE0 l\u2019examen \u2014 ${input.candidate.name}`);
    header(doc, input.settings, "Convocation \xE0 l\u2019examen", input.convocationNumber);
    let y = 124;
    y = twoColumns(
      doc,
      [
        ["Convocation num\xE9ro", input.convocationNumber],
        ["Examen", input.examTitle],
        ["Formation", input.programTitle]
      ],
      [
        ["Candidat", input.candidate.name],
        ["Adresse e-mail", input.candidate.email]
      ],
      ["\xC9preuve", "Candidat"],
      y
    );
    y += 24;
    y = infoBlock(
      doc,
      [
        ["Date", formatLongDate(input.sessionAt)],
        ["Heure de d\xE9but", formatClockTime(input.sessionAt)],
        ["Dur\xE9e", `${input.durationMinutes} minutes`],
        ["Campus", input.locationCampus],
        ["Salle", input.roomNumber || "\u2014"],
        ["Surveillant", input.supervisorName]
      ],
      y,
      { title: "Date et lieu" }
    );
    y += 22;
    doc.font("Helvetica-Bold").fontSize(10).fillColor(GREEN2);
    doc.text("CONSIGNES", MARGIN, y, { width: CONTENT_WIDTH });
    doc.font("Helvetica").fontSize(10).fillColor(TEXT2);
    const instructions = [
      `Pr\xE9sentez-vous ${input.arrivalMinutes} minutes avant le d\xE9but de l\u2019\xE9preuve.`,
      "Munissez-vous d\u2019une pi\xE8ce d\u2019identit\xE9 en cours de validit\xE9 et de cette convocation, imprim\xE9e ou sur votre t\xE9l\xE9phone.",
      "Cette convocation est nominative : elle ne peut \xEAtre c\xE9d\xE9e ni \xE9chang\xE9e.",
      "Les consignes de l\u2019\xE9tablissement sur les objets autoris\xE9s en salle s\u2019appliquent."
    ];
    y += 18;
    for (const instruction of instructions) {
      doc.text(`\u2022  ${pdfText(instruction)}`, MARGIN, y, { width: CONTENT_WIDTH, lineGap: 3 });
      y += doc.heightOfString(pdfText(instruction), { width: CONTENT_WIDTH - 12, lineGap: 3 }) + 6;
    }
    y += 10;
    const phone = input.settings.contactPhone ? ` ou au ${input.settings.contactPhone}` : "";
    doc.font("Helvetica").fontSize(9.5).fillColor(MUTED2);
    const help = `En cas d\u2019emp\xEAchement, pr\xE9venez la scolarit\xE9 avant l\u2019\xE9preuve : ${input.settings.contactEmail}${phone}.`;
    doc.text(pdfText(help), MARGIN, y, { width: CONTENT_WIDTH, lineGap: 3 });
    signOff(doc, [
      `Convocation ${input.convocationNumber} \u2014 \xE9mise le ${formatLongDate(/* @__PURE__ */ new Date())}.`,
      `Retrouvez-la dans votre espace personnel : ${pdfText(input.accountUrl)}`
    ]);
  }, `Convocation ${input.convocationNumber}`);
}
var SHEET_ROW_HEIGHT = 27;
var SHEET_COLUMNS = { number: 22, convocation: 92, name: 181, signature: 116 };
var SHEET_PRESENCE_WIDTH = CONTENT_WIDTH - Object.values(SHEET_COLUMNS).reduce((sum, width) => sum + width, 0);
var SHEET_HEADERS = ["N\xB0", "CONVOCATION", "NOM ET PR\xC9NOMS", "SIGNATURE", "PR\xC9SENT", "ABSENT"];
function sheetColumns() {
  const widths = [...Object.values(SHEET_COLUMNS), SHEET_PRESENCE_WIDTH / 2, SHEET_PRESENCE_WIDTH / 2];
  let x = MARGIN;
  return widths.map((width, index) => {
    const column = { x, width, label: SHEET_HEADERS[index] };
    x += width;
    return column;
  });
}
function checkBox(doc, x, y) {
  doc.lineWidth(0.7).strokeColor(TEXT2).rect(x, y, 9, 9).stroke();
}
function sheetTableHead(doc, y) {
  const columns = sheetColumns();
  doc.rect(MARGIN, y, CONTENT_WIDTH, 22).fill(GREEN2);
  doc.font("Helvetica-Bold").fontSize(7.5).fillColor("#FFFFFF");
  for (const column of columns) doc.text(column.label, column.x + 6, y + 7.5, { width: column.width - 12 });
  return y + 22;
}
function renderAttendanceSheetPdf(input) {
  return build((doc) => {
    doc.info.Subject = pdfText(`Feuille d\u2019\xE9margement \u2014 ${input.sessionTitle}`);
    const reference = `Session du ${formatLongDateTime(input.sessionAt)}`;
    const openPage = (first) => {
      if (!first) doc.addPage();
      header(doc, input.settings, "Feuille d\u2019\xE9margement", reference);
      return 124;
    };
    let y = openPage(true);
    y = twoColumns(
      doc,
      [
        ["Examen", input.sessionTitle],
        ["Formation", input.programTitle],
        ["D\xE9but", formatLongDateTime(input.sessionAt)],
        ["Dur\xE9e", `${input.durationMinutes} minutes`]
      ],
      [
        ["Campus", input.locationCampus],
        ["Salle", input.roomNumber || "\u2014"],
        ["Surveillant", input.supervisorName],
        ["Inscrits", String(input.rows.length)]
      ],
      ["\xC9preuve", "Lieu et encadrement"],
      y
    );
    y += 22;
    const pageBottom = doc.page.height - MARGIN - 96;
    const columns = sheetColumns();
    let index = 0;
    while (index < input.rows.length) {
      y = sheetTableHead(doc, y);
      while (index < input.rows.length && y + SHEET_ROW_HEIGHT <= pageBottom) {
        const row = input.rows[index];
        doc.lineWidth(0.5).strokeColor(BORDER2);
        doc.rect(MARGIN, y, CONTENT_WIDTH, SHEET_ROW_HEIGHT).stroke();
        for (const column of columns.slice(1)) {
          doc.moveTo(column.x, y).lineTo(column.x, y + SHEET_ROW_HEIGHT).stroke();
        }
        doc.font("Helvetica").fontSize(9).fillColor(TEXT2);
        const cells = [String(index + 1), row.convocationNumber, row.name];
        columns.slice(0, 3).forEach((column, cell) => {
          doc.text(pdfText(cells[cell] ?? ""), column.x + 6, y + 8, { width: column.width - 12, ellipsis: true });
        });
        checkBox(doc, columns[4].x + 9, y + 9);
        checkBox(doc, columns[5].x + 9, y + 9);
        y += SHEET_ROW_HEIGHT;
        index += 1;
      }
      if (index < input.rows.length) y = openPage(false);
    }
    if (input.rows.length === 0) {
      y = sheetTableHead(doc, y);
      doc.font("Helvetica-Oblique").fontSize(9.5).fillColor(MUTED2);
      doc.text("Aucun inscrit \xE0 cette session.", MARGIN + 6, y + 10, { width: CONTENT_WIDTH - 12 });
      y += SHEET_ROW_HEIGHT;
    }
    if (y > pageBottom - 86) y = openPage(false);
    y += 26;
    doc.lineWidth(0.8).strokeColor(TEXT2);
    doc.rect(MARGIN, y, 150, 24).stroke();
    doc.rect(MARGIN + 220, y, 150, 24).stroke();
    doc.font("Helvetica").fontSize(9).fillColor(MUTED2);
    doc.text("Nombre de pr\xE9sents", MARGIN, y + 30, { width: 150 });
    doc.text("Nombre d\u2019absents", MARGIN + 220, y + 30, { width: 150 });
    y += 66;
    doc.lineWidth(0.8).moveTo(MARGIN, y).lineTo(MARGIN + 260, y).stroke();
    doc.text("Nom, qualit\xE9 et signature du surveillant", MARGIN, y + 6, { width: 260 });
    signOff(doc, [
      `${input.settings.organizationName} \u2014 feuille d\u2019\xE9margement, session du ${formatLongDateTime(input.sessionAt)}.`,
      `\xC9dit\xE9e le ${formatLongDate(/* @__PURE__ */ new Date())} par ${pdfText(input.issuedBy)} \u2014 \xE0 conserver avec les copies.`
    ]);
  }, `Feuille d\u2019\xE9margement \u2014 ${input.sessionTitle}`);
}

// server/services/certificates.ts
init_serializers();
init_audit_log();
var publicKeyPem = () => derivePublicKeyPem(getSecrets().certificateSigningKey);
function verificationKey() {
  const publicKey = publicKeyPem();
  return {
    algorithm: "Ed25519",
    publicKeyPem: publicKey,
    fingerprint: publicKeyFingerprint(publicKey),
    canonicalization: "JSON canonique (cl\xE9s tri\xE9es, sans espacement), encod\xE9 en UTF-8 ; signature Ed25519 en base 64."
  };
}
async function issueCertificate(tx, facts) {
  const issuedAt = /* @__PURE__ */ new Date();
  const number = await allocateDocumentNumber(tx, "CERT", issuedAt.getUTCFullYear());
  const payload = {
    v: 1,
    number,
    docType: facts.docType,
    holder: displayName(facts.holder),
    program: {
      code: facts.program.code,
      title: facts.program.title,
      level: facts.program.level,
      type: facts.program.type
    },
    organization: facts.settings.organizationName,
    issuedAt: issuedAt.toISOString(),
    mention: facts.mention,
    finalScore: facts.finalScore,
    totalHours: facts.program.total_hours,
    attendanceRate: facts.attendanceRate,
    hoursFollowed: facts.hoursFollowed,
    examDate: facts.examDate ? facts.examDate.toISOString().slice(0, 10) : null
  };
  const row = await insertCertificate(tx, {
    certificate_number: number,
    user_id: facts.userId,
    program_id: facts.program.id,
    doc_type: facts.docType,
    issued_at: issuedAt,
    mention: facts.mention,
    final_score: facts.finalScore,
    total_hours: facts.program.total_hours,
    attendance_rate: facts.attendanceRate,
    hours_followed: facts.hoursFollowed,
    payload_json: payload,
    signature: signJson(payload, getSecrets().certificateSigningKey),
    verification_suffix: drawVerificationSuffix((count) => randomBytes(count))
  });
  const view = await findCertificateView(tx, row.id);
  if (!view) throw new Error("Certificat d\xE9livr\xE9 mais introuvable.");
  if (facts.docType !== "attestation_assiduite") {
    await tx.execute(
      `UPDATE users SET academic_status = 'diplome', updated_at = now()
       WHERE id = $1 AND academic_status <> 'diplome'`,
      [facts.userId]
    );
  }
  await logAudit(tx, {
    actorId: facts.actorId,
    action: "certificate_issued",
    targetType: "certificate",
    targetId: view.id,
    details: { number, docType: facts.docType, userId: facts.userId, programId: facts.program.id }
  });
  return view;
}
function signatureIsValid(row) {
  return verifyJsonSignature(row.payload_json, row.signature, publicKeyPem());
}
var contentHashOf = (row) => payloadHash(row.payload_json);
var verificationUrlOf = (row) => `${config.APP_URL}/verifier?code=${encodeURIComponent(verificationCodeOf(row.certificate_number, row.verification_suffix))}`;
async function ensureCertificatePdf(db, row) {
  if (row.pdf_media_id && await findMedia(db, row.pdf_media_id)) return row.pdf_media_id;
  const payload = row.payload_json;
  const pdf = await renderCertificatePdf({
    certificateNumber: row.certificate_number,
    verificationCode: verificationCodeOf(row.certificate_number, row.verification_suffix),
    verificationUrl: verificationUrlOf(row),
    docType: row.doc_type,
    docTitle: CERTIFICATE_TITLES[row.doc_type],
    holderName: payload.holder,
    programTitle: payload.program.title,
    programLevel: payload.program.level,
    issuedAt: row.issued_at,
    mention: row.mention,
    finalScore: row.final_score,
    totalHours: row.total_hours,
    attendanceRate: row.attendance_rate,
    hoursFollowed: row.hours_followed,
    examDate: payload.examDate ? /* @__PURE__ */ new Date(`${payload.examDate}T12:00:00Z`) : null,
    keyFingerprint: publicKeyFingerprint(publicKeyPem()),
    contentHash: contentHashOf(row),
    settings: await getSettings(db)
  });
  const media = await storeEncrypted(db, {
    kind: "pdf",
    ownerId: row.user_id,
    originalName: `${row.doc_type}-${row.certificate_number}.pdf`,
    mime: "application/pdf",
    buffer: pdf,
    metadata: { document: "certificate", certificateId: row.id, certificateNumber: row.certificate_number }
  });
  await db.execute("UPDATE certificates SET pdf_media_id = $2 WHERE id = $1", [row.id, media.id]);
  return media.id;
}
function toCertificateDto(row) {
  const payload = row.payload_json;
  return {
    id: row.id,
    certificateNumber: row.certificate_number,
    verificationCode: verificationCodeOf(row.certificate_number, row.verification_suffix),
    docType: row.doc_type,
    docTitle: CERTIFICATE_TITLES[row.doc_type],
    holderName: displayName({
      first_name: row.holder_first_name,
      last_name: row.holder_last_name,
      anonymized_at: row.holder_anonymized_at
    }),
    program: {
      id: row.program_id,
      code: row.program_code,
      title: row.program_title,
      level: row.program_level,
      type: row.program_type
    },
    issuedAt: row.issued_at.toISOString(),
    mention: row.mention,
    finalScore: row.final_score,
    totalHours: row.total_hours,
    attendanceRate: row.attendance_rate,
    hoursFollowed: row.hours_followed,
    examDate: payload.examDate,
    status: row.status,
    revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null,
    revocationReason: row.status === "revoked" ? row.revocation_reason : null
  };
}
async function myCertificates(db, userId) {
  return (await listCertificatesOfUser(db, userId)).map(toCertificateDto);
}
async function programCertificates(db, viewer, filter) {
  if (!hasPermission(viewer.role, "certificates:issue")) throw forbidden();
  const rows = await listCertificates(db, {
    programId: filter.programId,
    search: filter.search,
    limit: filter.limit,
    offset: (filter.page - 1) * filter.limit
  });
  return {
    certificates: rows.map(toCertificateDto),
    total: rows[0]?.total ?? 0,
    page: filter.page,
    limit: filter.limit
  };
}
async function certificatePdfFor(db, viewer, certificateId, trace) {
  const row = await findCertificateView(db, certificateId);
  if (!row) return null;
  const own = row.user_id === viewer.id;
  if (!own && !hasPermission(viewer.role, "certificates:issue")) return null;
  if (row.status === "revoked" && own) {
    throw conflict("Ce document a \xE9t\xE9 retir\xE9 : il n\u2019est plus en vigueur.");
  }
  const file = await readEncrypted(db, await ensureCertificatePdf(db, row));
  if (!file) throw new Error(`Document du certificat ${row.certificate_number} introuvable.`);
  await logSecurityEvent(db, {
    userId: viewer.id,
    eventType: own ? "certificate_downloaded" : "certificate_opened_by_staff",
    details: `Certificat ${row.certificate_number} (${row.doc_type}) : ${own ? "t\xE9l\xE9charg\xE9 par son porteur" : "ouvert par un membre de l\u2019\xE9quipe"}.`,
    ip: trace.ip,
    userAgent: trace.userAgent,
    requestId: trace.requestId
  });
  return { buffer: file.buffer, fileName: `${row.doc_type}-${row.certificate_number}.pdf`, mime: file.record.mime };
}
async function revokeCertificate(db, actor2, certificateId, reason) {
  const revoked = await db.tx(async (tx) => {
    const row = await lockCertificate(tx, certificateId);
    if (!row) throw notFound("Certificat introuvable.");
    if (row.status === "revoked") throw conflict("Ce certificat est d\xE9j\xE0 r\xE9voqu\xE9.");
    await tx.execute(
      `UPDATE certificates SET status = 'revoked', revocation_reason = $2, revoked_at = clock_timestamp(),
         revoked_by = $3 WHERE id = $1`,
      [certificateId, reason, actor2.id]
    );
    const stillGraduated = await tx.one(
      `SELECT 1 FROM certificates
       WHERE user_id = $1 AND status = 'valid' AND doc_type <> 'attestation_assiduite'`,
      [row.user_id]
    );
    if (!stillGraduated) {
      await tx.execute(
        `UPDATE users SET academic_status = CASE
             WHEN EXISTS (SELECT 1 FROM enrollments WHERE user_id = $1 AND track = 'certified' AND status <> 'archived')
               THEN 'etudiant_admis'
             WHEN EXISTS (SELECT 1 FROM enrollments WHERE user_id = $1 AND track = 'audit' AND status <> 'archived')
               THEN 'auditeur'
             ELSE 'prospect'
           END,
           updated_at = now()
         WHERE id = $1 AND academic_status = 'diplome'`,
        [row.user_id]
      );
    }
    await logAudit(tx, {
      actorId: actor2.id,
      action: "certificate_revoked",
      targetType: "certificate",
      targetId: certificateId,
      details: {
        number: row.certificate_number,
        docType: row.doc_type,
        userId: row.user_id,
        programId: row.program_id,
        reason
      },
      ip: actor2.ip
    });
    const updated = await findCertificateView(tx, certificateId);
    if (!updated) throw new Error("Certificat r\xE9voqu\xE9 mais introuvable.");
    return updated;
  });
  await logSecurityEvent(db, {
    userId: actor2.id,
    eventType: "certificate_revoked",
    severity: "warning",
    details: `Certificat ${revoked.certificate_number} r\xE9voqu\xE9 : ${reason}`,
    ip: actor2.ip,
    userAgent: actor2.userAgent,
    requestId: actor2.requestId
  });
  await sendCertificateRevoked(db, revoked, await getSettings(db));
  return toCertificateDto(revoked);
}
async function verifyCertificate(db, code, source) {
  const parsed = parseVerificationCode(code);
  const row = parsed ? await findCertificateByNumber(db, parsed.number) : null;
  if (!parsed || !row) throw notFound("Aucun document ne correspond \xE0 ce code de v\xE9rification.");
  const payload = row.payload_json;
  const holderName = displayName({
    first_name: row.holder_first_name,
    last_name: row.holder_last_name,
    anonymized_at: row.holder_anonymized_at
  });
  const brief = {
    certificateNumber: row.certificate_number,
    docType: row.doc_type,
    docTitle: CERTIFICATE_TITLES[row.doc_type],
    programTitle: row.program_title,
    issuedAt: row.issued_at.toISOString(),
    revokedAt: row.revoked_at ? row.revoked_at.toISOString() : null
  };
  const signed = signatureIsValid(row);
  if (!signed) {
    await alertAdmins(db, {
      key: "certificate-signature",
      title: "Signature de certificat non reconnue",
      text: `Le certificat ${row.certificate_number} ne v\xE9rifie plus contre la cl\xE9 de signature de la plateforme.`
    });
    return { valid: false, status: "invalid", payload, signature: row.signature, certificate: brief };
  }
  const suffixMatches = parsed.suffix !== null && parsed.suffix === row.verification_suffix;
  if (parsed.suffix !== null && !suffixMatches) {
    await logSecurityEvent(db, {
      eventType: "certificate_verification_mismatch",
      ip: source.ip,
      userAgent: source.userAgent,
      details: `Suffixe de v\xE9rification erron\xE9 pour le certificat ${row.certificate_number}.`
    });
  }
  const certificate = suffixMatches ? {
    ...brief,
    holderName,
    mention: row.mention,
    finalScore: row.final_score,
    totalHours: row.total_hours,
    attendanceRate: row.attendance_rate,
    hoursFollowed: row.hours_followed
  } : brief;
  if (row.status === "revoked") {
    return { valid: false, status: "revoked", payload, signature: row.signature, certificate };
  }
  return { valid: true, status: "valid", payload, signature: row.signature, certificate };
}
var ATTENDANCE_REFUSALS = {
  not_enrolled: "Vous n\u2019\xEAtes pas inscrit \xE0 cette formation.",
  not_auditor: "L\u2019attestation d\u2019assiduit\xE9 est r\xE9serv\xE9e \xE0 la voie d\u2019audit libre.",
  audit_not_ended: "Votre p\xE9riode d\u2019audit n\u2019est pas termin\xE9e : l\u2019attestation est d\xE9livr\xE9e \xE0 son issue.",
  no_attendance: "Aucun suivi v\xE9rifiable n\u2019est enregistr\xE9 pour cette formation."
};
async function attendanceCertificateConditions(db, userId, program) {
  const none = { granted: false, watchedSeconds: 0, verifiedSeconds: 0 };
  const enrollment = await findEnrollment(db, userId, program.id);
  if (!enrollment) return { ...none, refusal: "not_enrolled" };
  if (enrollment.track !== "audit") return { ...none, refusal: "not_auditor" };
  const totals = (await attendanceTotals(db, [userId])).get(`${userId}:${program.id}`);
  const watchedSeconds = totals?.watched_seconds ?? 0;
  const verifiedSeconds = totals?.verified_seconds ?? 0;
  const period = await db.one(
    "SELECT audit_expires_at <= clock_timestamp() AS ended FROM enrollments WHERE id = $1",
    [enrollment.id]
  );
  if (!period?.ended) return { granted: false, refusal: "audit_not_ended", watchedSeconds, verifiedSeconds };
  if (watchedSeconds <= 0) return { granted: false, refusal: "no_attendance", watchedSeconds, verifiedSeconds };
  return { granted: true, refusal: null, watchedSeconds, verifiedSeconds };
}
async function issueAttendanceCertificate(tx, userId, program, settings) {
  await tx.execute("SELECT id FROM enrollments WHERE user_id = $1 AND program_id = $2 FOR UPDATE", [
    userId,
    program.id
  ]);
  const conditions = await attendanceCertificateConditions(tx, userId, program);
  if (!conditions.granted) {
    const refusal = conditions.refusal ?? "not_enrolled";
    throw unprocessable(ATTENDANCE_REFUSALS[refusal], { reason: refusal });
  }
  const existing = await findValidCertificate(tx, userId, program.id, "attestation_assiduite");
  if (existing) return { row: existing, issued: false };
  const holder = await tx.one(
    "SELECT first_name, last_name FROM users WHERE id = $1",
    [userId]
  );
  if (!holder) throw notFound("Compte introuvable.");
  const row = await issueCertificate(tx, {
    docType: "attestation_assiduite",
    userId,
    holder,
    program,
    mention: null,
    finalScore: null,
    attendanceRate: computeAttendancePercent(conditions.verifiedSeconds, conditions.watchedSeconds),
    hoursFollowed: hoursFromSeconds(conditions.watchedSeconds),
    examDate: null,
    // Une attestation ne constate qu'un suivi : l'intéressé peut la demander lui-même.
    actorId: userId,
    settings
  });
  return { row, issued: true };
}
async function requestAttendanceCertificate(db, viewer, programId) {
  const program = await findProgram(db, programId);
  if (!program) throw notFound("Formation introuvable.");
  const settings = await getSettings(db);
  const outcome = await db.tx(async (tx) => {
    const result = await issueAttendanceCertificate(tx, viewer.id, program, settings);
    if (result.issued) {
      await logAudit(tx, {
        actorId: viewer.id,
        action: "attendance_certificate_requested",
        targetType: "certificate",
        targetId: result.row.id,
        details: { programId }
      });
    }
    return result;
  });
  return deliverAttendanceCertificate(db, outcome.row, outcome.issued, settings);
}
async function issueAttendanceCertificateFor(db, actor2, userId, programId) {
  if (!hasPermission(actor2.role, "certificates:issue")) throw forbidden();
  const program = await findProgram(db, programId);
  if (!program) throw notFound("Formation introuvable.");
  const settings = await getSettings(db);
  const outcome = await db.tx(async (tx) => {
    const result = await issueAttendanceCertificate(tx, userId, program, settings);
    if (result.issued) {
      await logAudit(tx, {
        actorId: actor2.id,
        action: "attendance_certificate_issued_by_staff",
        targetType: "certificate",
        targetId: result.row.id,
        details: { userId, programId },
        ip: actor2.ip
      });
    }
    return result;
  });
  return deliverAttendanceCertificate(db, outcome.row, outcome.issued, settings);
}
async function deliverAttendanceCertificate(db, row, issued, settings) {
  if (issued) {
    await ensureCertificatePdf(db, row);
    await sendCertificateIssued(db, row, settings);
  }
  const current2 = await findCertificateView(db, row.id);
  if (!current2) throw new Error("Attestation d\xE9livr\xE9e mais introuvable.");
  return { certificate: toCertificateDto(current2), issued };
}

// server/services/admin-users.ts
var ANONYMIZED_EMAIL_DOMAIN = "supprime.invalid";
var REMOVED_MESSAGE = "[Message retir\xE9 : son auteur a supprim\xE9 son compte]";
var REMOVED_THREAD_TITLE = "Discussion (message initial retir\xE9)";
var unsetPasswordHash = () => `!invitation:${randomToken(16)}`;
function requireUserRight(viewer, permission) {
  if (!hasPermission(viewer.role, permission)) throw forbidden();
}
var mayManage = (viewer) => hasPermission(viewer.role, "users:manage");
var anonymizedAddressOf = (userId) => `compte-${userId}@${ANONYMIZED_EMAIL_DOMAIN}`;
function summaryOf(row, viewer, seen) {
  const anonymized = row.anonymized_at !== null;
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    displayName: displayName(row),
    email: anonymized ? "" : row.email,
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
    lockedUntil: row.locked_until ? row.locked_until.toISOString() : null
  };
}
async function listUsers(db, viewer, query) {
  requireUserRight(viewer, "users:read");
  const rows = await searchUsers(db, {
    search: query.search,
    role: query.role,
    academicStatus: query.academicStatus,
    isActive: query.isActive === void 0 ? void 0 : query.isActive === "true",
    programId: query.programId,
    limit: query.limit,
    offset: (query.page - 1) * query.limit
  });
  return {
    users: rows.map(
      (row) => summaryOf(row, viewer, { lastSeenAt: row.last_seen_at, enrollmentsCount: row.enrollments_count })
    ),
    total: rows[0]?.total ?? 0,
    page: query.page,
    limit: query.limit
  };
}
async function userDetail(db, viewer, userId) {
  requireUserRight(viewer, "users:read");
  const row = await findUser(db, userId);
  if (!row) throw notFound("Compte introuvable.");
  const withFinance = hasPermission(viewer.role, "finance:read");
  const [enrollments, registrations2, certificates, admission, activeSessions, totals, payments, seen] = await Promise.all([
    listUserEnrollments(db, userId),
    listUserExamRegistrations(db, userId),
    listCertificatesOfUser(db, userId),
    findUserAdmission(db, userId),
    countActiveSessions(db, userId),
    attendanceTotals(db, [userId]),
    withFinance ? userPaymentTotals(db, userId).then((paid) => ({ count: paid.count, totalGnf: paid.total_gnf })) : Promise.resolve(null),
    searchUserSeen(db, userId)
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
        type: enrollment.program_type
      },
      track: enrollment.track,
      status: enrollment.status,
      progressPercent: enrollment.progress_percent,
      attendancePercent: computeAttendancePercent(
        totals.get(`${userId}:${enrollment.program_id}`)?.verified_seconds ?? 0,
        totals.get(`${userId}:${enrollment.program_id}`)?.watched_seconds ?? 0
      ),
      blockedReason: enrollment.blocked_reason,
      createdAt: enrollment.created_at.toISOString(),
      completedAt: enrollment.completed_at ? enrollment.completed_at.toISOString() : null,
      auditExpiresAt: enrollment.audit_expires_at ? enrollment.audit_expires_at.toISOString() : null
    })),
    examRegistrations: registrations2.map((registration) => ({
      id: registration.id,
      status: registration.status,
      convocationNumber: registration.convocation_number,
      scoreOver20: registration.score_over_20,
      certificateId: registration.certificate_id,
      session: {
        id: registration.session_id,
        title: registration.session_title,
        sessionAt: registration.session_at.toISOString(),
        status: registration.session_status
      },
      program: { id: registration.program_id, title: registration.program_title }
    })),
    certificates: certificates.map(toCertificateDto),
    admission: admission ? {
      id: admission.id,
      status: admission.status,
      program: { id: admission.program_id, title: admission.program_title }
    } : null,
    payments
  };
}
async function invite(db, row) {
  const issued = await issueOtp(
    db,
    { id: row.id, email: row.email, first_name: row.first_name, last_name: row.last_name },
    "password_reset",
    { isDemo, appUrl: config.APP_URL, invitation: { roleName: ROLE_LABELS[row.role] } }
  );
  return issued.ok ? {
    invitation: {
      expiresAt: issued.expiresAt.toISOString(),
      ...issued.demoCode ? { demoOtpCode: issued.demoCode } : {}
    },
    retryAfterSeconds: null
  } : { invitation: null, retryAfterSeconds: issued.retryAfterSeconds };
}
async function createAccount(db, actor2, input) {
  requireUserRight(actor2, "users:manage");
  const taken = "Un compte existe d\xE9j\xE0 avec cette adresse e-mail.";
  if (await findUserByEmail(db, input.email)) throw conflict(taken);
  let userId;
  try {
    userId = await db.tx(async (tx) => {
      const inserted = await insertUser(tx, {
        first_name: input.firstName,
        last_name: input.lastName,
        phone: input.phone,
        email: input.email,
        password_hash: unsetPasswordHash(),
        role: input.role,
        academic_status: "prospect",
        teacher_title: input.teacherTitle,
        teacher_bio: input.teacherBio
      });
      if (!inserted) throw new Error("Compte non cr\xE9\xE9.");
      await logAudit(tx, {
        actorId: actor2.id,
        action: "user_created_by_staff",
        targetType: "user",
        targetId: inserted.id,
        details: { role: input.role },
        ip: actor2.ip
      });
      return inserted.id;
    });
  } catch (error) {
    if (error instanceof UniqueConstraintError && error.constraint === "users_email_unique_idx") {
      throw conflict(taken);
    }
    throw error;
  }
  const row = await findUser(db, userId);
  const invited = await invite(db, row);
  return {
    user: summaryOf(row, actor2, { lastSeenAt: null, enrollmentsCount: 0 }),
    invitation: invited.invitation,
    retryAfterSeconds: invited.retryAfterSeconds
  };
}
function changesOf(row, input) {
  const changes = {};
  const compared = [
    ["firstName", row.first_name, input.firstName],
    ["lastName", row.last_name, input.lastName],
    ["phone", row.phone, input.phone],
    ["role", row.role, input.role],
    ["teacherTitle", row.teacher_title, input.teacherTitle],
    ["teacherBio", row.teacher_bio, input.teacherBio]
  ];
  for (const [field, from, to] of compared) {
    if (to !== void 0 && to !== from) Object.assign(changes, { [field]: [from, to] });
  }
  return changes;
}
async function assertAnotherAdministrator(tx, row) {
  if (row.role !== "admin" || !row.is_active || row.anonymized_at) return;
  if (await countOtherAdministrators(tx, row.id) === 0) {
    throw conflict(
      "Ce compte est le dernier administrateur actif : nommez un autre administrateur avant de modifier celui-ci."
    );
  }
}
async function updateAccount(db, actor2, userId, input) {
  requireUserRight(actor2, "users:manage");
  const updated = await db.tx(async (tx) => {
    const row = await lockUser(tx, userId);
    if (!row) throw notFound("Compte introuvable.");
    if (row.anonymized_at) throw conflict("Ce compte a \xE9t\xE9 anonymis\xE9 : plus rien ne s\u2019y modifie.");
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
        input.teacherBio ?? row.teacher_bio
      ]
    );
    await logAudit(tx, {
      actorId: actor2.id,
      action: "user_updated_by_staff",
      targetType: "user",
      targetId: row.id,
      details: {
        fields: Object.keys(changes),
        ...changes.role ? { role: { from: changes.role[0], to: changes.role[1] } } : {}
      },
      ip: actor2.ip
    });
    if (changes.role) {
      await logSecurityEvent(tx, {
        userId: row.id,
        eventType: "role_changed_by_staff",
        severity: "warning",
        ip: actor2.ip,
        userAgent: actor2.userAgent,
        requestId: actor2.requestId,
        details: `R\xF4le pass\xE9 de \xAB ${ROLE_LABELS[changes.role[0]]} \xBB \xE0 \xAB ${ROLE_LABELS[changes.role[1]]} \xBB.`
      });
      await notifyAccount(tx, row, "account_role_changed", {
        title: "Le r\xF4le de votre compte a chang\xE9",
        intro: `Votre compte est d\xE9sormais celui d\u2019un ${ROLE_LABELS[changes.role[1]].toLowerCase()}.`,
        paragraphs: [
          "Vos acc\xE8s ont chang\xE9 en cons\xE9quence, d\xE8s maintenant. Si cette modification vous semble injustifi\xE9e, contactez l\u2019administration sans attendre."
        ],
        details: [
          { label: "Ancien r\xF4le", value: ROLE_LABELS[changes.role[0]] },
          { label: "Nouveau r\xF4le", value: ROLE_LABELS[changes.role[1]] }
        ]
      });
    }
    const fresh = await findUser(tx, row.id);
    if (!fresh) throw new Error("Compte modifi\xE9 mais introuvable.");
    return fresh;
  });
  const seen = await searchUserSeen(db, userId);
  return summaryOf(updated, actor2, seen);
}
async function setAccountActive(db, actor2, userId, input) {
  requireUserRight(actor2, "users:manage");
  const updated = await db.tx(async (tx) => {
    const row = await lockUser(tx, userId);
    if (!row) throw notFound("Compte introuvable.");
    if (row.anonymized_at) throw conflict("Ce compte a \xE9t\xE9 anonymis\xE9.");
    if (row.is_active === input.isActive) {
      throw conflict(input.isActive ? "Ce compte est d\xE9j\xE0 actif." : "Ce compte est d\xE9j\xE0 d\xE9sactiv\xE9.");
    }
    if (!input.isActive) {
      if (row.id === actor2.id) throw badRequest("Vous ne pouvez pas d\xE9sactiver votre propre compte.");
      await assertAnotherAdministrator(tx, row);
    }
    await tx.execute(
      `UPDATE users SET is_active = $2, deactivation_reason = $3, failed_attempts = 0, locked_until = NULL,
         updated_at = now() WHERE id = $1`,
      [row.id, input.isActive, input.isActive ? null : input.reason.trim()]
    );
    await logAudit(tx, {
      actorId: actor2.id,
      action: input.isActive ? "user_reactivated_by_staff" : "user_deactivated_by_staff",
      targetType: "user",
      targetId: row.id,
      details: input.isActive ? {} : { reason: input.reason.trim() },
      ip: actor2.ip
    });
    await logSecurityEvent(tx, {
      userId: row.id,
      eventType: input.isActive ? "account_reactivated_by_staff" : "account_deactivated_by_staff",
      severity: input.isActive ? "info" : "warning",
      ip: actor2.ip,
      userAgent: actor2.userAgent,
      requestId: actor2.requestId,
      details: input.isActive ? "Compte r\xE9activ\xE9 par l\u2019administration." : `Compte d\xE9sactiv\xE9 par l\u2019administration. Motif : ${input.reason.trim()}`
    });
    if (!input.isActive) {
      await revokeAllSessions(tx, row.id, "admin_deactivated");
      await invalidateActiveOtp(tx, row.id);
    }
    await notifyAccount(tx, row, input.isActive ? "account_reactivated" : "account_deactivated", {
      title: input.isActive ? "Votre compte est r\xE9activ\xE9" : "Votre compte a \xE9t\xE9 d\xE9sactiv\xE9",
      intro: input.isActive ? "Votre compte est de nouveau actif : vous pouvez vous connecter." : "Votre compte vient d\u2019\xEAtre d\xE9sactiv\xE9 par l\u2019administration. Vous ne pouvez plus vous connecter, et toutes vos sessions ouvertes ont \xE9t\xE9 ferm\xE9es.",
      paragraphs: input.isActive ? [] : ["Pour toute question, contactez la scolarit\xE9 en indiquant l\u2019adresse e-mail de votre compte."],
      details: input.isActive ? [] : [{ label: "Motif", value: input.reason.trim() }]
    });
    const fresh = await findUser(tx, row.id);
    if (!fresh) throw new Error("Compte modifi\xE9 mais introuvable.");
    return fresh;
  });
  return summaryOf(updated, actor2, await searchUserSeen(db, userId));
}
async function setAcademicStatus(db, actor2, userId, input) {
  requireUserRight(actor2, "users:manage");
  const updated = await db.tx(async (tx) => {
    const row = await lockUser(tx, userId);
    if (!row) throw notFound("Compte introuvable.");
    if (row.anonymized_at) throw conflict("Ce compte a \xE9t\xE9 anonymis\xE9.");
    if (row.academic_status === input.status) throw conflict("C\u2019est d\xE9j\xE0 le statut de ce compte.");
    await tx.execute("UPDATE users SET academic_status = $2, updated_at = now() WHERE id = $1", [row.id, input.status]);
    await logAudit(tx, {
      actorId: actor2.id,
      action: "user_academic_status_set",
      targetType: "user",
      targetId: row.id,
      details: { from: row.academic_status, to: input.status },
      ip: actor2.ip
    });
    const fresh = await findUser(tx, row.id);
    if (!fresh) throw new Error("Compte modifi\xE9 mais introuvable.");
    return fresh;
  });
  return summaryOf(updated, actor2, await searchUserSeen(db, userId));
}
async function revokeUserSessions(db, actor2, userId) {
  requireUserRight(actor2, "users:manage");
  const row = await findUser(db, userId);
  if (!row) throw notFound("Compte introuvable.");
  const own = row.id === actor2.id;
  const revoked = await revokeAllSessions(db, row.id, "admin_revoked", own ? actor2.sessionId : void 0);
  await logAudit(db, {
    actorId: actor2.id,
    action: "user_sessions_revoked",
    targetType: "user",
    targetId: row.id,
    details: { revoked, own },
    ip: actor2.ip
  });
  if (revoked > 0 && !own) {
    await logSecurityEvent(db, {
      userId: row.id,
      eventType: "sessions_revoked_by_staff",
      severity: "warning",
      ip: actor2.ip,
      userAgent: actor2.userAgent,
      requestId: actor2.requestId,
      details: `${revoked} session(s) ferm\xE9e(s) par l\u2019administration.`
    });
  }
  return { revoked };
}
async function resendInvitation(db, actor2, userId) {
  requireUserRight(actor2, "users:manage");
  const row = await findUser(db, userId);
  if (!row) throw notFound("Compte introuvable.");
  if (row.anonymized_at) throw conflict("Ce compte a \xE9t\xE9 anonymis\xE9.");
  if (row.password_set) throw conflict("Ce compte a d\xE9j\xE0 un mot de passe : aucune invitation n\u2019est due.");
  if (!row.is_active) throw conflict("Ce compte est d\xE9sactiv\xE9 : r\xE9activez-le avant de convier son titulaire.");
  const invited = await invite(db, row);
  if (invited.invitation) {
    await logAudit(db, {
      actorId: actor2.id,
      action: "user_invitation_resent",
      targetType: "user",
      targetId: row.id,
      ip: actor2.ip
    });
  }
  return invited;
}
async function anonymizeAccount(db, actor2, userId, input) {
  requireUserRight(actor2, "users:manage");
  if (userId === actor2.id) throw badRequest("Vous ne pouvez pas anonymiser votre propre compte.");
  const outcome = await db.tx(async (tx) => {
    const row = await lockUser(tx, userId);
    if (!row) throw notFound("Compte introuvable.");
    if (row.anonymized_at) throw conflict("Ce compte a d\xE9j\xE0 \xE9t\xE9 anonymis\xE9.");
    if (input.confirmEmail.toLowerCase() !== row.email.toLowerCase()) {
      throw badRequest("Saisissez exactement l\u2019adresse e-mail du compte pour confirmer l\u2019anonymisation.");
    }
    await assertAnotherAdministrator(tx, row);
    const count = async (sql) => (await tx.one(sql, [userId]))?.count ?? 0;
    const paymentsKept = await count("SELECT COUNT(*)::int AS count FROM payments WHERE user_id = $1");
    const certificates = await count("SELECT COUNT(*)::int AS count FROM certificates WHERE user_id = $1");
    const registrations2 = await count("SELECT COUNT(*)::int AS count FROM exam_registrations WHERE user_id = $1");
    const attendance2 = await count("SELECT COUNT(*)::int AS count FROM attendance_sessions WHERE user_id = $1");
    const messages = await count(
      "SELECT COUNT(*)::int AS count FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.student_id = $1"
    ) + await count(
      "SELECT COUNT(*)::int AS count FROM messages WHERE sender_id = $1 AND conversation_id NOT IN (SELECT id FROM conversations WHERE student_id = $1)"
    );
    const mediaIds = (await tx.many(
      `SELECT d.media_id FROM admission_documents d JOIN admissions a ON a.id = d.admission_id WHERE a.user_id = $1
         UNION SELECT t.media_id FROM transfer_proofs t JOIN payment_orders o ON o.id = t.order_id WHERE o.user_id = $1
         UNION SELECT c.capture_media_id FROM attendance_challenges c
           JOIN attendance_sessions s ON s.id = c.attendance_session_id
           WHERE s.user_id = $1 AND c.capture_media_id IS NOT NULL
         UNION SELECT pdf_media_id FROM certificates WHERE user_id = $1 AND pdf_media_id IS NOT NULL`,
      [userId]
    )).map((line) => line.media_id);
    const sessionsClosed = await revokeAllSessions(tx, userId, "account_anonymized");
    await tx.execute("DELETE FROM otp_codes WHERE user_id = $1", [userId]);
    await tx.execute(`UPDATE email_jobs SET status = 'cancelled' WHERE recipient_email = $1 AND status = 'queued'`, [
      row.email
    ]);
    await tx.execute(
      `DELETE FROM admission_documents WHERE admission_id IN (SELECT id FROM admissions WHERE user_id = $1)`,
      [userId]
    );
    await tx.execute(
      "DELETE FROM transfer_proofs WHERE order_id IN (SELECT id FROM payment_orders WHERE user_id = $1)",
      [userId]
    );
    const forgotten = await forgetMedia(tx, mediaIds);
    await tx.execute("DELETE FROM exam_registrations WHERE user_id = $1", [userId]);
    await tx.execute("DELETE FROM certificates WHERE user_id = $1", [userId]);
    await tx.execute("DELETE FROM attendance_sessions WHERE user_id = $1", [userId]);
    await tx.execute("DELETE FROM quiz_attempts WHERE user_id = $1", [userId]);
    await tx.execute("DELETE FROM scorm_attempts WHERE user_id = $1", [userId]);
    await tx.execute(
      "DELETE FROM lesson_completions WHERE enrollment_id IN (SELECT id FROM enrollments WHERE user_id = $1)",
      [userId]
    );
    await tx.execute(
      `UPDATE enrollments SET progress_percent = 0, watched_seconds = 0, verified_seconds = 0, blocked_reason = NULL,
         audit_reminder_stage = 0, updated_at = now() WHERE user_id = $1`,
      [userId]
    );
    await tx.execute(`UPDATE admissions SET motivation_note = '', updated_at = now() WHERE user_id = $1`, [userId]);
    await tx.execute("DELETE FROM program_teachers WHERE user_id = $1", [userId]);
    await tx.execute(`UPDATE forum_posts SET body = $2, edited_at = now() WHERE author_id = $1`, [
      userId,
      REMOVED_MESSAGE
    ]);
    await tx.execute(
      `DELETE FROM forum_threads t WHERE t.author_id = $1
         AND NOT EXISTS (SELECT 1 FROM forum_posts p WHERE p.thread_id = t.id AND p.author_id <> $1)`,
      [userId]
    );
    await tx.execute(`UPDATE forum_threads SET title = $2, updated_at = now() WHERE author_id = $1`, [
      userId,
      REMOVED_THREAD_TITLE
    ]);
    await tx.execute("DELETE FROM conversations WHERE student_id = $1", [userId]);
    await tx.execute("DELETE FROM messages WHERE sender_id = $1", [userId]);
    await tx.execute("UPDATE security_logs SET email = NULL WHERE lower(email) = lower($1)", [row.email]);
    const address = anonymizedAddressOf(userId);
    await tx.execute(
      `UPDATE email_jobs SET recipient_email = $2, recipient_name = '', html_body = NULL, text_body = NULL
       WHERE recipient_email = $1`,
      [row.email, address]
    );
    await tx.execute(
      "UPDATE webhook_events SET payload_json = replace(payload_json::text, $1, $2)::jsonb WHERE payload_json::text LIKE $3",
      [row.email, address, `%${row.email}%`]
    );
    await tx.execute(
      `UPDATE users SET first_name = 'Compte', last_name = 'supprim\xE9', phone = '', email = $2, password_hash = $3,
         email_verified = FALSE, is_active = FALSE, failed_attempts = 0, locked_until = NULL, deactivation_reason = NULL,
         anonymized_at = now(), teacher_title = '', teacher_bio = '', updated_at = now()
       WHERE id = $1`,
      [userId, address, unsetPasswordHash()]
    );
    await logAudit(tx, {
      actorId: actor2.id,
      action: "user_anonymized",
      targetType: "user",
      targetId: userId,
      details: {
        sessionsClosed,
        certificatesRemoved: certificates,
        examRegistrationsRemoved: registrations2,
        documentsRemoved: forgotten.length,
        attendanceSessionsRemoved: attendance2,
        messagesRemoved: messages,
        paymentsKept
      },
      ip: actor2.ip
    });
    await logSecurityEvent(tx, {
      userId,
      eventType: "account_anonymized",
      severity: "critical",
      ip: actor2.ip,
      userAgent: actor2.userAgent,
      requestId: actor2.requestId,
      details: "Compte anonymis\xE9 par l\u2019administration : donn\xE9es personnelles effac\xE9es, \xE9critures comptables conserv\xE9es."
    });
    const fresh = await findUser(tx, userId);
    if (!fresh) throw new Error("Compte anonymis\xE9 mais introuvable.");
    return {
      row: fresh,
      report: {
        sessionsClosed,
        certificatesRemoved: certificates,
        examRegistrationsRemoved: registrations2,
        documentsRemoved: forgotten.length,
        attendanceSessionsRemoved: attendance2,
        messagesRemoved: messages,
        paymentsKept
      },
      paths: forgotten
    };
  });
  await removeStoredFiles(outcome.paths);
  const { paths: _paths, ...kept } = outcome;
  return { ...kept.report, user: summaryOf(kept.row, actor2, { lastSeenAt: null, enrollmentsCount: 0 }) };
}
async function notifyAccount(tx, row, key2, content) {
  if (row.anonymized_at) return;
  const rendered = renderEmail({
    title: content.title,
    greetingName: row.first_name,
    intro: content.intro,
    paragraphs: content.paragraphs,
    details: content.details,
    note: "Si vous n\u2019\xEAtes pas \xE0 l\u2019origine de cette modification, contactez imm\xE9diatement l\u2019administration."
  });
  await enqueueEmail(tx, {
    recipientEmail: row.email,
    recipientName: row.first_name,
    templateKey: key2,
    subject: rendered.subject,
    htmlBody: rendered.htmlBody,
    textBody: rendered.textBody
  });
}

// server/services/admin-settings.ts
init_audit_log();
function contextOf(meta) {
  if (!meta) return { updatedAt: null, updatedBy: null };
  return {
    updatedAt: meta.updated_at.toISOString(),
    updatedBy: meta.updated_by === null ? null : {
      id: meta.updated_by,
      name: displayName({
        first_name: meta.author_first_name ?? "",
        last_name: meta.author_last_name ?? "",
        anonymized_at: meta.author_anonymized_at
      })
    }
  };
}
async function readSettings(db, viewer) {
  if (!hasPermission(viewer.role, "settings:manage")) throw forbidden();
  const [settings, meta] = await Promise.all([getSettings(db), findSettingsMeta(db)]);
  return { settings, form: SETTING_FORM, ...contextOf(meta), changes: [] };
}
function submitted(patch2) {
  return Object.fromEntries(Object.entries(patch2).filter(([, value]) => value !== void 0));
}
async function updateSettings(db, actor2, input) {
  if (!hasPermission(actor2.role, "settings:manage")) throw forbidden();
  const changes = await db.tx(async (tx) => {
    const meta2 = await lockSettingsMeta(tx);
    const current2 = meta2 ? SettingsSchema.parse(meta2.value_json) : DEFAULT_SETTINGS;
    if ((input.expectedUpdatedAt ?? null) !== (meta2 ? meta2.updated_at.toISOString() : null)) {
      throw conflict("Ces r\xE9glages ont \xE9t\xE9 modifi\xE9s depuis votre lecture. Rechargez-les avant de les changer.");
    }
    const parsed = SettingsSchema.safeParse({ ...current2, ...submitted(input.settings) });
    if (!parsed.success) throw toApiError(parsed.error, "body");
    const next = parsed.data;
    const changed = Object.keys(next).filter(
      (key2) => JSON.stringify(next[key2]) !== JSON.stringify(current2[key2])
    );
    const noted = changed.map((key2) => ({ key: key2, from: current2[key2], to: next[key2] }));
    if (noted.length > 0) {
      await saveSettings(tx, next, actor2.id);
      await logAudit(tx, {
        actorId: actor2.id,
        action: "settings_updated",
        targetType: "settings",
        targetId: "app",
        details: { changes: noted },
        ip: actor2.ip
      });
    }
    return noted;
  });
  const [settings, meta] = await Promise.all([getSettings(db), findSettingsMeta(db)]);
  return { settings, form: SETTING_FORM, ...contextOf(meta), changes };
}

// server/routes/admin-settings.ts
var TAG3 = "Administration \u2014 R\xE9glages";
var read = async (req, res) => {
  const ctx = requestContext(req, res);
  res.json(await readSettings(ctx.db, ctx.user));
};
var update = async (req, res) => {
  const ctx = requestContext(req, res);
  const actor2 = {
    id: ctx.user.id,
    role: ctx.user.role,
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    requestId: ctx.requestId
  };
  res.json(await updateSettings(ctx.db, actor2, validated(req, "body")));
};
function adminSettingsRouteSpecs() {
  return [
    {
      method: "get",
      path: "/api/admin/settings",
      summary: "R\xE9glages de la plateforme, avec leur nature et la version lue",
      tags: [TAG3],
      auth: "permission",
      permission: "settings:manage",
      handler: read
    },
    {
      method: "patch",
      path: "/api/admin/settings",
      summary: "Modifier des r\xE9glages (modification partielle, version lue exig\xE9e)",
      tags: [TAG3],
      auth: "permission",
      permission: "settings:manage",
      body: AdminSettingsPatchSchema,
      handler: update
    }
  ];
}
function mountAdminSettingsRoutes(router, records) {
  registerRoutes(router, adminSettingsRouteSpecs(), records);
}

// server/schemas/admin-users.ts
init_academicRules();
import { z as z8 } from "zod";

// server/schemas/auth.ts
init_academicRules();
import { z as z6 } from "zod";
var EmailSchema = z6.email("Adresse e-mail invalide.").transform((value) => value.trim().toLowerCase());
var phoneMessage = "Num\xE9ro de t\xE9l\xE9phone invalide. Format international requis (ex. +224 622 45 18 90).";
var PhoneSchema = z6.string().trim().refine(validateInternationalPhone, phoneMessage);
var PasswordSchema = z6.string().min(1, "Mot de passe requis.").max(128).refine(
  (value) => validatePasswordPolicy(value).valid,
  "Le mot de passe doit comporter au moins 12 caract\xE8res, avec majuscule, minuscule, chiffre et caract\xE8re sp\xE9cial, et ne doit pas \xEAtre un mot de passe courant."
);
var RegisterSchema = z6.object({
  firstName: z6.string().trim().min(1, "Pr\xE9nom requis.").max(80),
  lastName: z6.string().trim().min(1, "Nom requis.").max(80),
  phone: PhoneSchema,
  email: EmailSchema,
  password: PasswordSchema,
  accountIntent: z6.enum(["student", "auditor"]).default("student"),
  consentWebcamRgpd: z6.literal(true, {
    error: "Le consentement au contr\xF4le d\u2019assiduit\xE9 par webcam est obligatoire pour s\u2019inscrire."
  })
});
var LoginSchema = z6.object({
  email: EmailSchema,
  password: z6.string().min(1, "Mot de passe requis.").max(128)
});
var VerifyOtpSchema = z6.object({
  email: EmailSchema,
  code: z6.string().trim().regex(/^\d{6}$/, "Le code doit comporter exactement 6 chiffres."),
  purpose: z6.enum(["register", "login_2fa"])
});
var ResendOtpSchema = z6.object({
  email: EmailSchema,
  purpose: z6.enum(["register", "login_2fa", "password_reset"])
});
var ForgotPasswordSchema = z6.object({ email: EmailSchema });
var ResetPasswordSchema = z6.object({
  email: EmailSchema,
  code: z6.string().trim().regex(/^\d{6}$/, "Le code doit comporter exactement 6 chiffres."),
  newPassword: PasswordSchema
});

// server/schemas/common.ts
import { z as z7 } from "zod";
var PositiveId = z7.number({ error: "Identifiant invalide." }).int().positive();
var PUBLIC_ID_PATTERN = /^[A-Za-z0-9_-]{16,32}$/;
var PublicIdParams = z7.object({
  publicId: z7.string().regex(PUBLIC_ID_PATTERN, "R\xE9f\xE9rence de commande invalide.")
});
var ProgramIdParams = z7.object({
  programId: z7.coerce.number().int().positive()
});
var required = (max) => z7.string().trim().min(1, "Ce champ est obligatoire.").max(max);
var optional = (max) => z7.string().trim().max(max);

// server/schemas/admin-users.ts
var staffPhone = z8.string().trim().max(30, "Num\xE9ro de t\xE9l\xE9phone trop long.").refine(
  (value) => value === "" || validateInternationalPhone(value),
  "Num\xE9ro de t\xE9l\xE9phone invalide (format international, \xAB +224\u2026 \xBB)."
);
var AdminUserListQuerySchema = PageQuery.extend({
  search: z8.string().trim().max(100, "Recherche trop longue.").default(""),
  role: z8.enum(ROLES, { error: "R\xF4le invalide." }).optional(),
  academicStatus: z8.enum(ACADEMIC_STATUSES, { error: "Statut invalide." }).optional(),
  isActive: z8.enum(["true", "false"], { error: "Filtre d\u2019\xE9tat invalide." }).optional(),
  programId: z8.coerce.number({ error: "Formation invalide." }).int().positive().optional()
});
var UserIdParams = z8.object({
  userId: z8.coerce.number({ error: "Compte invalide." }).int().positive()
});
var AdminUserCreateSchema = z8.object({
  firstName: required(80),
  lastName: required(80),
  email: EmailSchema,
  phone: staffPhone.default(""),
  role: z8.enum(ROLES, { error: "R\xF4le invalide." }),
  teacherTitle: optional(120).default(""),
  teacherBio: optional(2e3).default("")
}).strict();
var AdminUserPatchSchema = z8.object({
  firstName: required(80).optional(),
  lastName: required(80).optional(),
  phone: staffPhone.optional(),
  role: z8.enum(ROLES, { error: "R\xF4le invalide." }).optional(),
  teacherTitle: optional(120).optional(),
  teacherBio: optional(2e3).optional()
}).strict().refine((value) => Object.values(value).some((field) => field !== void 0), "Aucune modification.");
var AdminUserStatusSchema = z8.object({
  isActive: z8.boolean({ error: "\xC9tat invalide." }),
  reason: optional(500).default("")
}).strict().refine((value) => value.isActive || value.reason.trim() !== "", {
  message: "Un motif est requis pour d\xE9sactiver un compte.",
  path: ["reason"]
});
var AdminUserAcademicStatusSchema = z8.object({ status: z8.enum(ACADEMIC_STATUSES, { error: "Statut invalide." }) }).strict();
var AdminUserAnonymizeSchema = z8.object({ confirmEmail: z8.string().trim().min(1, "Saisissez l\u2019adresse e-mail du compte pour confirmer.").max(160) }).strict();

// server/routes/admin-users.ts
var TAG4 = "Administration \u2014 Comptes";
var actorOf2 = (req, res) => {
  const ctx = requestContext(req, res);
  return {
    id: ctx.user.id,
    role: ctx.user.role,
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    requestId: ctx.requestId,
    sessionId: ctx.user.sessionId
  };
};
var list = async (req, res) => {
  const ctx = requestContext(req, res);
  res.json(await listUsers(ctx.db, ctx.user, validated(req, "query")));
};
var create = async (req, res) => {
  const ctx = requestContext(req, res);
  const created = await createAccount(ctx.db, actorOf2(req, res), validated(req, "body"));
  res.status(201).json(created);
};
var detail = async (req, res) => {
  const ctx = requestContext(req, res);
  const { userId } = validated(req, "params");
  res.json(await userDetail(ctx.db, ctx.user, userId));
};
var patch = async (req, res) => {
  const ctx = requestContext(req, res);
  const { userId } = validated(req, "params");
  res.json(await updateAccount(ctx.db, actorOf2(req, res), userId, validated(req, "body")));
};
var status = async (req, res) => {
  const ctx = requestContext(req, res);
  const { userId } = validated(req, "params");
  res.json(await setAccountActive(ctx.db, actorOf2(req, res), userId, validated(req, "body")));
};
var academicStatus = async (req, res) => {
  const ctx = requestContext(req, res);
  const { userId } = validated(req, "params");
  res.json(
    await setAcademicStatus(ctx.db, actorOf2(req, res), userId, validated(req, "body"))
  );
};
var revokeSessions = async (req, res) => {
  const ctx = requestContext(req, res);
  const { userId } = validated(req, "params");
  res.json(await revokeUserSessions(ctx.db, actorOf2(req, res), userId));
};
var invite2 = async (req, res) => {
  const ctx = requestContext(req, res);
  const { userId } = validated(req, "params");
  res.json(await resendInvitation(ctx.db, actorOf2(req, res), userId));
};
var anonymize = async (req, res) => {
  const ctx = requestContext(req, res);
  const { userId } = validated(req, "params");
  res.json(await anonymizeAccount(ctx.db, actorOf2(req, res), userId, validated(req, "body")));
};
function adminUserRouteSpecs() {
  return [
    {
      method: "get",
      path: "/api/admin/users",
      summary: "Comptes : recherche, filtres, pagination",
      tags: [TAG4],
      auth: "permission",
      permission: "users:read",
      query: AdminUserListQuerySchema,
      handler: list
    },
    {
      method: "post",
      path: "/api/admin/users",
      summary: "Ouvrir un compte et convier son titulaire \xE0 choisir son mot de passe",
      tags: [TAG4],
      auth: "permission",
      permission: "users:manage",
      body: AdminUserCreateSchema,
      handler: create
    },
    {
      method: "get",
      path: "/api/admin/users/:userId",
      summary: "Fiche d\u2019un compte : inscriptions, r\xE9sultats, documents, dossier, encaissements",
      tags: [TAG4],
      auth: "permission",
      permission: "users:read",
      params: UserIdParams,
      handler: detail
    },
    {
      method: "patch",
      path: "/api/admin/users/:userId",
      summary: "Modifier l\u2019identit\xE9, le r\xF4le ou la fiche d\u2019enseignant d\u2019un compte",
      tags: [TAG4],
      auth: "permission",
      permission: "users:manage",
      params: UserIdParams,
      body: AdminUserPatchSchema,
      handler: patch
    },
    {
      method: "post",
      path: "/api/admin/users/:userId/status",
      summary: "Activer ou d\xE9sactiver un compte (motif exig\xE9 pour d\xE9sactiver)",
      tags: [TAG4],
      auth: "permission",
      permission: "users:manage",
      params: UserIdParams,
      body: AdminUserStatusSchema,
      handler: status
    },
    {
      method: "post",
      path: "/api/admin/users/:userId/academic-status",
      summary: "Corriger le statut acad\xE9mique d\u2019un compte",
      tags: [TAG4],
      auth: "permission",
      permission: "users:manage",
      params: UserIdParams,
      body: AdminUserAcademicStatusSchema,
      handler: academicStatus
    },
    {
      method: "post",
      path: "/api/admin/users/:userId/sessions/revoke",
      summary: "Fermer toutes les sessions ouvertes d\u2019un compte",
      tags: [TAG4],
      auth: "permission",
      permission: "users:manage",
      params: UserIdParams,
      handler: revokeSessions
    },
    {
      method: "post",
      path: "/api/admin/users/:userId/invitation",
      summary: "Renvoyer l\u2019invitation \xE0 choisir son mot de passe",
      tags: [TAG4],
      auth: "permission",
      permission: "users:manage",
      params: UserIdParams,
      handler: invite2
    },
    {
      method: "post",
      path: "/api/admin/users/:userId/anonymize",
      summary: "Anonymiser un compte : effacer ses donn\xE9es personnelles (irr\xE9versible)",
      tags: [TAG4],
      auth: "permission",
      permission: "users:manage",
      params: UserIdParams,
      body: AdminUserAnonymizeSchema,
      handler: anonymize
    }
  ];
}
function mountAdminUserRoutes(router, records) {
  registerRoutes(router, adminUserRouteSpecs(), records);
}

// server/routes/admissions.ts
init_errors();
init_slug();

// server/schemas/admissions.ts
import { z as z9 } from "zod";
var AdmissionDocumentInputSchema = z9.object({
  docType: z9.enum(DOCUMENT_TYPES, { error: "Type de pi\xE8ce invalide." }),
  mediaId: PositiveId
});
var AdmissionCreateSchema = z9.object({
  programId: PositiveId,
  motivationNote: z9.string().trim().min(30, "Votre note de motivation est trop courte (30 caract\xE8res au minimum).").max(4e3),
  // Le dossier peut être déposé incomplet : l'étudiant le complète ensuite.
  documents: z9.array(AdmissionDocumentInputSchema).max(30).default([])
}).strict();
var AdmissionDocumentsSchema = z9.object({
  documents: z9.array(AdmissionDocumentInputSchema).min(1, "Ajoutez au moins une pi\xE8ce.").max(30, "Un dossier ne peut comporter plus de 30 pi\xE8ces.")
}).strict();
var AdmissionDocumentReviewSchema = z9.object({
  status: z9.enum(["valid", "rejected"], { error: "D\xE9cision de revue invalide." }),
  comment: optional(500).optional()
}).strict().refine((value) => value.status !== "rejected" || !!value.comment?.trim(), {
  error: "Le motif du refus est indispensable : il est communiqu\xE9 \xE0 l\u2019\xE9tudiant.",
  path: ["comment"]
});
var AdmissionDecisionSchema = z9.object({
  decision: z9.enum(["validated", "rejected"], { error: "D\xE9cision invalide." }),
  comment: optional(1e3).optional()
}).strict().refine((value) => value.decision !== "rejected" || !!value.comment?.trim(), {
  error: "Un refus d\u2019admission doit \xEAtre motiv\xE9 : le motif est communiqu\xE9 au candidat.",
  path: ["comment"]
});
var AdmissionListQuerySchema = z9.object({
  status: z9.enum(ADMISSION_STATUSES, { error: "\xC9tat de dossier invalide." }).optional(),
  programId: z9.coerce.number().int().positive().optional(),
  q: z9.string().trim().max(100).optional()
});

// server/routes/admissions.ts
init_audit_log();
var EXTENSIONS = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png"
};
async function sendDocumentFile(ctx, res, documentId, prefix) {
  const document = await ctx.db.one(
    `SELECT d.*, a.user_id FROM admission_documents d JOIN admissions a ON a.id = d.admission_id
     WHERE d.id = $1`,
    [documentId]
  );
  if (!document) throw notFound("Pi\xE8ce justificative introuvable.");
  const file = await readEncrypted(ctx.db, document.media_id);
  if (!file) throw notFound("Pi\xE8ce justificative indisponible.");
  const label = ADMISSION_DOCUMENT_LABELS[document.doc_type] ?? "piece";
  const name = `${slugify(label) || "piece"}-${document.admission_id}.${EXTENSIONS[file.record.mime] ?? "bin"}`;
  sendStoredFile(res, { buffer: file.buffer, mime: file.record.mime, fileName: `${prefix}-${name}` }, "attachment");
}
var create2 = async (req, res) => {
  const ctx = requestContext(req, res);
  const input = validated(req, "body");
  const row = await createAdmission(ctx.db, ctx.userId, input);
  const [admission] = await toAdmissionDtos(ctx.db, [row]);
  res.status(201).json({ admission });
};
var listMine = async (req, res) => {
  const ctx = requestContext(req, res);
  res.json({ admissions: await toAdmissionDtos(ctx.db, await listAdmissionsForUser(ctx.db, ctx.userId)) });
};
var getMine = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const [admission] = await toAdmissionDtos(ctx.db, [await admissionOwnedBy(ctx.db, id, ctx.userId)]);
  res.json({ admission });
};
var addDocuments = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const input = validated(req, "body");
  const [admission] = await toAdmissionDtos(ctx.db, [
    await addAdmissionDocuments(ctx.db, ctx.userId, id, input.documents)
  ]);
  res.json({ admission });
};
var myDocumentFile = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const document = await ctx.db.one(
    "SELECT a.user_id FROM admission_documents d JOIN admissions a ON a.id = d.admission_id WHERE d.id = $1",
    [id]
  );
  if (!document || document.user_id !== ctx.userId) throw notFound("Pi\xE8ce justificative introuvable.");
  await sendDocumentFile(ctx, res, id, "ma-piece");
};
var listForAdmin = async (req, res) => {
  const ctx = requestContext(req, res);
  const query = validated(req, "query");
  const rows = await listAdmissions(ctx.db, {
    status: query.status,
    programId: query.programId,
    search: query.q
  });
  const dtos = await toAdmissionDtos(ctx.db, rows);
  res.json({
    admissions: rows.map((row, index) => ({
      ...dtos[index],
      studentId: row.user_id,
      studentName: row.student_name,
      studentEmail: row.student_email
    }))
  });
};
var getForAdmin = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const row = await findAdmissionById(ctx.db, id);
  if (!row) throw notFound("Dossier d\u2019admission introuvable.");
  const student = await ctx.db.one(
    "SELECT first_name, last_name, email FROM users WHERE id = $1",
    [row.user_id]
  );
  const [admission] = await toAdmissionDtos(ctx.db, [row]);
  res.json({
    admission: {
      ...admission,
      studentId: row.user_id,
      studentName: student ? `${student.first_name} ${student.last_name}` : "Compte supprim\xE9",
      studentEmail: student?.email ?? ""
    }
  });
};
var reviewDocument = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const input = validated(req, "body");
  const { admission, document } = await reviewAdmissionDocument(ctx.db, id, input, {
    id: ctx.userId,
    ip: ctx.ip
  });
  await logAudit(ctx.db, {
    actorId: ctx.userId,
    action: "admission_document.reviewed",
    targetType: "admission_document",
    targetId: id,
    details: { admissionId: admission.id, status: input.status, comment: input.comment?.trim() || null },
    ip: ctx.ip
  });
  const [admissionDto] = await toAdmissionDtos(ctx.db, [admission]);
  res.json({
    admission: admissionDto,
    document: admissionDto?.documents.find((candidate) => candidate.id === document.id) ?? null
  });
};
var decide = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const input = validated(req, "body");
  const row = await decideAdmission(ctx.db, id, input, { id: ctx.userId, ip: ctx.ip });
  await logAudit(ctx.db, {
    actorId: ctx.userId,
    action: "admission.decided",
    targetType: "admission",
    targetId: id,
    details: { decision: input.decision, comment: input.comment?.trim() || null },
    ip: ctx.ip
  });
  const [admission] = await toAdmissionDtos(ctx.db, [row]);
  res.json({ admission });
};
var adminDocumentFile = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  await sendDocumentFile(ctx, res, id, "piece-dossier");
};
function admissionRouteSpecs() {
  return [
    {
      method: "post",
      path: "/api/me/admissions",
      summary: "D\xE9poser un dossier d\u2019admission \xE0 un cursus",
      tags: ["Espace personnel"],
      auth: "session",
      body: AdmissionCreateSchema,
      handler: create2
    },
    {
      method: "get",
      path: "/api/me/admissions",
      summary: "Mes dossiers d\u2019admission",
      tags: ["Espace personnel"],
      auth: "session",
      handler: listMine
    },
    {
      method: "get",
      path: "/api/me/admissions/:id",
      summary: "Un de mes dossiers d\u2019admission",
      tags: ["Espace personnel"],
      auth: "session",
      params: IdParams,
      handler: getMine
    },
    {
      method: "post",
      path: "/api/me/admissions/:id/documents",
      summary: "Compl\xE9ter mon dossier avec de nouvelles pi\xE8ces",
      tags: ["Espace personnel"],
      auth: "session",
      params: IdParams,
      body: AdmissionDocumentsSchema,
      handler: addDocuments
    },
    {
      method: "get",
      path: "/api/me/admissions/documents/:id/file",
      summary: "T\xE9l\xE9charger une pi\xE8ce de mon dossier",
      tags: ["Espace personnel"],
      auth: "session",
      params: IdParams,
      handler: myDocumentFile
    },
    {
      method: "get",
      path: "/api/admin/admissions",
      summary: "Dossiers d\u2019admission \xE0 examiner (scolarit\xE9)",
      tags: ["Administration"],
      auth: "permission",
      permission: "admissions:read",
      query: AdmissionListQuerySchema,
      handler: listForAdmin
    },
    {
      method: "get",
      path: "/api/admin/admissions/:id",
      summary: "D\xE9tail d\u2019un dossier d\u2019admission",
      tags: ["Administration"],
      auth: "permission",
      permission: "admissions:read",
      params: IdParams,
      handler: getForAdmin
    },
    {
      method: "get",
      path: "/api/admin/admission-documents/:id/file",
      summary: "Ouvrir une pi\xE8ce vers\xE9e par un candidat",
      tags: ["Administration"],
      auth: "permission",
      permission: "admissions:read",
      params: IdParams,
      handler: adminDocumentFile
    },
    {
      method: "patch",
      path: "/api/admin/admission-documents/:id",
      summary: "Accepter une pi\xE8ce, ou la refuser avec un motif",
      tags: ["Administration"],
      auth: "permission",
      permission: "admissions:decide",
      params: IdParams,
      body: AdmissionDocumentReviewSchema,
      handler: reviewDocument
    },
    {
      method: "post",
      path: "/api/admin/admissions/:id/decision",
      summary: "D\xE9cider d\u2019un dossier : admission valid\xE9e, ou refus motiv\xE9",
      tags: ["Administration"],
      auth: "permission",
      permission: "admissions:decide",
      params: IdParams,
      body: AdmissionDecisionSchema,
      handler: decide
    }
  ];
}
function mountAdmissionRoutes(router, records) {
  registerRoutes(router, admissionRouteSpecs(), records);
}

// server/routes/attendance.ts
init_rate_limit();
init_errors();

// server/schemas/attendance.ts
import { z as z10 } from "zod";
var PresenceSignalsSchema = z10.object({
  visible: z10.boolean({ error: "Visibilit\xE9 de l\u2019onglet obligatoire." }),
  active: z10.boolean({ error: "Activit\xE9 de l\u2019utilisateur obligatoire." }),
  camera: z10.boolean({ error: "\xC9tat de la cam\xE9ra obligatoire." })
}).strict();
var ChallengeResponseSchema = z10.object({
  nonce: z10.string().regex(/^[A-Za-z0-9_-]{16,64}$/, "R\xE9ponse incoh\xE9rente avec le contr\xF4le de pr\xE9sence en cours."),
  passed: z10.boolean({ error: "R\xE9sultat du contr\xF4le obligatoire." }),
  livenessScore: z10.number({ error: "Score de vie invalide." }).min(0).max(1).optional()
}).strict();
var AttendanceConsentSchema = z10.object({
  accepted: z10.boolean({ error: "Votre d\xE9cision est obligatoire." })
}).strict();
var ProgramIdQuery = z10.object({
  programId: z10.coerce.number({ error: "Formation invalide." }).int().positive()
});
var AttendanceStudentQuerySchema = PageQuery.extend({
  search: z10.string().trim().max(100, "Recherche trop longue.").default("")
});

// server/routes/attendance.ts
init_attendance_consent();

// server/services/attendance-report.ts
init_academicRules();
init_enrollments();
init_programs();
init_lessons();
init_settings2();
init_errors();
init_serializers();
init_attendance_consent();
init_room();
async function canReadAttendance(db, user, programId) {
  if (hasPermission(user.role, "attendance:read_all")) return true;
  return hasPermission(user.role, "attendance:read_own") && isProgramStaff(db, user, programId);
}
async function requirementsOf(db, rows, settings) {
  const lessons = await trackingLessonsById(
    db,
    rows.map((row) => row.lesson_id)
  );
  const requirements = /* @__PURE__ */ new Map();
  for (const [id, lesson2] of lessons) {
    requirements.set(id, watchRequirementOf(lessonCompletionRule(lesson2.kind), lesson2.duration_minutes, settings));
  }
  return requirements;
}
async function toListItems(db, rows, settings) {
  const requirements = await requirementsOf(db, rows, settings);
  return rows.map((row) => ({
    ...toSessionDto(row, {
      requiredSeconds: requirements.get(row.lesson_id) ?? 0,
      heartbeatIntervalSec: settings.heartbeatIntervalSec
    }),
    lessonTitle: row.lesson_title
  }));
}
function detailsOf(payload) {
  return typeof payload === "object" && payload !== null ? payload : {};
}
function toChallengeRecord(row) {
  return {
    id: row.id,
    issuedAt: row.issued_at.toISOString(),
    deadlineAt: row.deadline_at.toISOString(),
    respondedAt: row.responded_at ? row.responded_at.toISOString() : null,
    passed: row.passed,
    unanswered: row.passed === false && row.responded_at === null,
    livenessScore: row.liveness_score,
    captureAvailable: row.capture_media_id !== null
  };
}
async function programAttendanceReport(db, user, programId, query) {
  if (!await canReadAttendance(db, user, programId)) throw forbidden();
  const program = await findProgram(db, programId);
  if (!program) throw notFound("Formation introuvable.");
  const [rows, totals] = await Promise.all([
    programAttendanceRows(db, programId, query.search, query.limit, (query.page - 1) * query.limit),
    programAttendanceTotals(db, programId)
  ]);
  return {
    program: {
      id: program.id,
      code: program.code,
      title: program.title,
      minAttendancePercent: program.min_attendance_percent
    },
    students: rows.map((row) => ({
      enrollmentId: row.enrollment_id,
      // Un compte supprimé garde sa ligne, pour les cumuls, mais pas son identité.
      student: {
        id: row.student_id,
        name: displayName(row),
        email: row.anonymized_at ? "" : row.email
      },
      track: row.track,
      sessions: row.sessions,
      watchedSeconds: row.watched_seconds,
      verifiedSeconds: row.verified_seconds,
      attendancePercent: computeAttendancePercent(row.verified_seconds, row.watched_seconds),
      flaggedSessions: row.flagged_sessions,
      tabSwitches: row.tab_switches,
      inactivityEvents: row.inactivity_events,
      challengesTotal: row.challenges_total,
      challengesFailed: row.challenges_failed,
      lastWatchedAt: row.last_watched_at ? row.last_watched_at.toISOString() : null
    })),
    summary: {
      studentsWithAttendance: totals.students,
      watchedSeconds: totals.watched_seconds,
      verifiedSeconds: totals.verified_seconds,
      attendancePercent: computeAttendancePercent(totals.verified_seconds, totals.watched_seconds),
      flaggedSessions: totals.flagged_sessions
    },
    total: rows[0]?.total ?? 0,
    page: query.page,
    limit: query.limit
  };
}
async function enrollmentAttendanceSessions(db, user, enrollmentId, query) {
  if (!hasPermission(user.role, "attendance:read_own") && !hasPermission(user.role, "attendance:read_all")) {
    throw forbidden();
  }
  const enrollment = await findEnrollmentAttendance(db, enrollmentId);
  const program = enrollment ? await findProgram(db, enrollment.program_id) : null;
  const student = enrollment ? await findStudentBrief(db, enrollment.user_id) : null;
  if (!enrollment || !program || !student) {
    throw hasPermission(user.role, "attendance:read_all") ? notFound("Inscription introuvable.") : forbidden();
  }
  if (!await canReadAttendance(db, user, program.id)) throw forbidden();
  const rows = await listSessionsOfEnrollment(
    db,
    enrollment.user_id,
    program.id,
    query.limit,
    (query.page - 1) * query.limit
  );
  const settings = await getSettings(db);
  const totals = (await attendanceTotals(db, [enrollment.user_id])).get(`${enrollment.user_id}:${program.id}`);
  return {
    enrollment: { id: enrollment.id, track: enrollment.track },
    student: {
      id: student.id,
      name: displayName(student),
      email: student.anonymized_at ? "" : student.email
    },
    program: { id: program.id, title: program.title, minAttendancePercent: program.min_attendance_percent },
    summary: {
      watchedSeconds: totals?.watched_seconds ?? 0,
      verifiedSeconds: totals?.verified_seconds ?? 0,
      attendancePercent: computeAttendancePercent(totals?.verified_seconds ?? 0, totals?.watched_seconds ?? 0)
    },
    sessions: await toListItems(db, rows, settings),
    total: rows[0]?.total ?? 0,
    page: query.page,
    limit: query.limit
  };
}
async function sessionDetail(db, viewer, sessionId, scope) {
  const row = await findSessionDetail(db, sessionId);
  if (!row) throw notFound("S\xE9ance de suivi introuvable.");
  const allowed = scope === "owner" ? row.user_id === viewer.id : await canReadAttendance(db, viewer, row.program_id);
  if (!allowed) throw notFound("S\xE9ance de suivi introuvable.");
  const [events, challenges, settings] = await Promise.all([
    listEvents(db, sessionId),
    listChallenges(db, sessionId),
    getSettings(db)
  ]);
  return {
    session: toSessionDto(row, {
      requiredSeconds: watchRequirementOf(lessonCompletionRule(row.lesson_kind), row.lesson_duration_minutes, settings),
      heartbeatIntervalSec: settings.heartbeatIntervalSec
    }),
    lesson: { id: row.lesson_id, title: row.lesson_title, kind: row.lesson_kind },
    program: { id: row.program_id, title: row.program_title },
    student: {
      id: row.user_id,
      name: displayName({
        first_name: row.student_first_name,
        last_name: row.student_last_name,
        anonymized_at: row.student_anonymized_at
      })
    },
    events: events.map((event) => ({
      id: event.id,
      kind: event.kind,
      at: event.at.toISOString(),
      details: detailsOf(event.payload_json)
    })),
    challenges: challenges.map(toChallengeRecord)
  };
}
async function readChallengeCapture(db, viewer, challengeId, scope) {
  const challenge = await findChallenge(db, challengeId);
  const session2 = challenge ? await findSession(db, challenge.attendance_session_id) : null;
  if (!challenge || !session2 || challenge.capture_media_id === null) return null;
  const allowed = scope === "owner" ? session2.user_id === viewer.id : await canReadAttendance(db, viewer, session2.program_id);
  if (!allowed) return null;
  const file = await readEncrypted(db, challenge.capture_media_id);
  return file && file.record.kind === "attendance_capture" ? file : null;
}
async function myAttendance(db, viewer, programId) {
  const enrollment = await findEnrollment(db, viewer.id, programId);
  if (!enrollment) throw roomDenied("not_enrolled");
  const program = await findProgram(db, programId);
  if (!program) throw notFound("Formation introuvable.");
  const rows = await listSessionsOfEnrollment(db, viewer.id, programId, 20, 0);
  const settings = await getSettings(db);
  const totals = (await attendanceTotals(db, [viewer.id])).get(`${viewer.id}:${programId}`);
  const watchedSeconds = totals?.watched_seconds ?? 0;
  const verifiedSeconds = totals?.verified_seconds ?? 0;
  const attendancePercent = computeAttendancePercent(verifiedSeconds, watchedSeconds);
  return {
    programId,
    watchedSeconds,
    verifiedSeconds,
    attendancePercent,
    minAttendancePercent: program.min_attendance_percent,
    // Sans aucun suivi, l'exigence n'est jamais réputée satisfaite.
    attendanceRequiredMet: watchedSeconds > 0 && attendancePercent >= program.min_attendance_percent,
    consentGiven: await hasAttendanceConsent(db, viewer.id),
    sessions: await toListItems(db, rows, settings)
  };
}

// server/routes/attendance.ts
var CONSENT_CHANGES_PER_HOUR = 20;
var consent = async (req, res) => {
  const ctx = requestContext(req, res);
  const input = validated(req, "body");
  const limit = await consumeRateLimit(ctx.db, `attendance-consent:${ctx.userId}`, CONSENT_CHANGES_PER_HOUR, 36e5);
  if (!limit.allowed) {
    throw tooManyRequests("Trop de modifications rapproch\xE9es. R\xE9essayez plus tard.", limit.retryAfterSeconds);
  }
  res.status(201).json(
    await recordAttendanceConsent(ctx.db, { id: ctx.userId, ip: ctx.ip, userAgent: ctx.userAgent }, input.accepted)
  );
};
var ownAttendance = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated(req, "query");
  res.json(await myAttendance(ctx.db, ctx.user, programId));
};
function sessionHandler(scope) {
  return async (req, res) => {
    const ctx = requestContext(req, res);
    const { id } = validated(req, "params");
    res.json(await sessionDetail(ctx.db, ctx.user, id, scope));
  };
}
function captureHandler(scope) {
  return async (req, res) => {
    const ctx = requestContext(req, res);
    const { id } = validated(req, "params");
    const file = await readChallengeCapture(ctx.db, ctx.user, id, scope);
    if (!file) throw notFound("Image de contr\xF4le introuvable.");
    await logSecurityEvent(ctx.db, {
      userId: ctx.userId,
      eventType: "attendance_capture_opened",
      details: `Image du contr\xF4le de pr\xE9sence ${id} ouverte.`,
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      requestId: ctx.requestId
    });
    sendStoredFile(res, { buffer: file.buffer, mime: file.record.mime, fileName: "controle.jpg" }, "inline");
  };
}
var programStudents = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated(req, "params");
  const query = validated(req, "query");
  res.json(await programAttendanceReport(ctx.db, ctx.user, programId, query));
};
var enrollmentSessions = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const query = validated(req, "query");
  res.json(await enrollmentAttendanceSessions(ctx.db, ctx.user, id, query));
};
function attendanceRouteSpecs() {
  return [
    {
      method: "post",
      path: "/api/me/attendance-consent",
      summary: "Donner ou retirer son accord au contr\xF4le d\u2019assiduit\xE9 par webcam",
      tags: ["Assiduit\xE9"],
      auth: "session",
      body: AttendanceConsentSchema,
      handler: consent
    },
    {
      method: "get",
      path: "/api/me/attendance",
      summary: "Son propre suivi d\u2019assiduit\xE9 dans une formation",
      tags: ["Assiduit\xE9"],
      auth: "session",
      query: ProgramIdQuery,
      handler: ownAttendance
    },
    {
      method: "get",
      path: "/api/me/attendance/sessions/:id",
      summary: "D\xE9tail de l\u2019une de ses s\xE9ances de suivi",
      tags: ["Assiduit\xE9"],
      auth: "session",
      params: IdParams,
      handler: sessionHandler("owner")
    },
    {
      method: "get",
      path: "/api/me/attendance/challenges/:id/capture",
      summary: "Image de l\u2019un de ses contr\xF4les de pr\xE9sence",
      tags: ["Assiduit\xE9"],
      auth: "session",
      params: IdParams,
      handler: captureHandler("owner")
    },
    {
      method: "get",
      path: "/api/attendance/programs/:programId/students",
      summary: "Rapport d\u2019assiduit\xE9 d\u2019une formation, \xE9tudiant par \xE9tudiant",
      tags: ["Assiduit\xE9"],
      auth: "permission",
      permission: "attendance:read_own",
      params: ProgramIdQuery,
      query: AttendanceStudentQuerySchema,
      handler: programStudents
    },
    {
      method: "get",
      path: "/api/attendance/enrollments/:id/sessions",
      summary: "S\xE9ances de suivi d\u2019un inscrit dans une formation",
      tags: ["Assiduit\xE9"],
      auth: "permission",
      permission: "attendance:read_own",
      params: IdParams,
      query: PageQuery,
      handler: enrollmentSessions
    },
    {
      method: "get",
      path: "/api/attendance/sessions/:id",
      summary: "D\xE9tail d\u2019une s\xE9ance de suivi : chronologie et contr\xF4les de pr\xE9sence",
      tags: ["Assiduit\xE9"],
      auth: "permission",
      permission: "attendance:read_own",
      params: IdParams,
      handler: sessionHandler("staff")
    },
    {
      method: "get",
      path: "/api/attendance/challenges/:id/capture",
      summary: "Image d\u2019un contr\xF4le de pr\xE9sence",
      tags: ["Assiduit\xE9"],
      auth: "permission",
      permission: "attendance:read_own",
      params: IdParams,
      handler: captureHandler("staff")
    }
  ];
}
function mountAttendanceRoutes(router, records) {
  registerRoutes(router, attendanceRouteSpecs(), records);
}

// server/routes/auth.ts
import { z as z11 } from "zod";

// server/auth/password.ts
import crypto9 from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
function legacyScrypt(password, salt) {
  return new Promise((resolve, reject) => {
    crypto9.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (error, derived) => {
      if (error) reject(error);
      else resolve(derived);
    });
  });
}
var TARGET = { memoryCost: 19456, timeCost: 2, parallelism: 1 };
var ARGON2_OPTIONS = {
  algorithm: 2,
  memoryCost: TARGET.memoryCost,
  timeCost: TARGET.timeCost,
  parallelism: TARGET.parallelism
};
async function hashPassword(password) {
  return hash(password, ARGON2_OPTIONS);
}
function passwordNeedsRehash(storedHash) {
  const match = /^\$argon2id\$v=(\d+)\$m=(\d+),t=(\d+),p=(\d+)\$/.exec(storedHash);
  if (!match) return true;
  const [, version, memory, time, parallelism] = match;
  return version !== "19" || Number(memory) !== TARGET.memoryCost || Number(time) !== TARGET.timeCost || Number(parallelism) !== TARGET.parallelism;
}
async function verifyPassword(password, storedHash) {
  if (typeof storedHash !== "string" || storedHash.length === 0) {
    return { valid: false, needsRehash: false };
  }
  if (storedHash.startsWith("scrypt$")) {
    const parts = storedHash.split("$");
    if (parts.length !== 3) return { valid: false, needsRehash: false };
    const salt = parts[1];
    const expected = Buffer.from(parts[2] ?? "", "hex");
    const actual = await legacyScrypt(password, salt ?? "");
    const valid2 = expected.length === actual.length && crypto9.timingSafeEqual(expected, actual);
    return { valid: valid2, needsRehash: valid2 };
  }
  if (!storedHash.startsWith("$argon2")) {
    return { valid: false, needsRehash: false };
  }
  const valid = await verify(storedHash, password);
  return { valid, needsRehash: valid && passwordNeedsRehash(storedHash) };
}
var dummyHash = null;
async function dummyVerify(password) {
  dummyHash ??= hashPassword("compte-inexistant-calibration");
  const reference = await dummyHash;
  await verify(reference, password);
  return false;
}

// server/routes/auth.ts
init_rate_limit();
init_errors();
var CONSENT_VERSION = "2026-12";
var ACCOUNT_COLUMNS = `id, first_name, last_name, phone, email, role, academic_status, email_verified, is_active,
  anonymized_at, password_hash, failed_attempts, locked_until`;
async function findAccount(db, email) {
  return db.one(`SELECT ${ACCOUNT_COLUMNS} FROM users WHERE lower(email) = $1`, [email]);
}
function toUserDto(row) {
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    phone: row.phone,
    email: row.email,
    role: row.role,
    academicStatus: row.academic_status,
    emailVerified: row.email_verified,
    isActive: row.is_active
  };
}
function toOtpUser(row) {
  return { id: row.id, email: row.email, first_name: row.first_name, last_name: row.last_name };
}
function requestContext2(req, res) {
  const meta = sessionMeta(req);
  return { ip: meta.ip, userAgent: meta.userAgent, requestId: res.locals.requestId };
}
var GENERIC_OTP_SENT = "Si un code peut \xEAtre envoy\xE9 \xE0 cette adresse, il vient de l\u2019\xEAtre.";
var GENERIC_REGISTERED = "Si cette adresse peut \xEAtre utilis\xE9e, un code d\u2019activation vient de lui \xEAtre envoy\xE9.";
var GENERIC_RESET = "Si ce compte existe et si le code est valide, le mot de passe a \xE9t\xE9 modifi\xE9.";
function refuserSansEmail(res) {
  if (isDemo || emailDeliveryMode() !== "unavailable") return false;
  res.status(503).json({
    error: {
      message: "L\u2019envoi des e-mails n\u2019est pas encore configur\xE9 sur cette installation : le code de double facteur ne peut pas partir. Contactez la scolarit\xE9.",
      code: "EMAIL_UNAVAILABLE"
    }
  });
  return true;
}
var register = async (req, res) => {
  if (refuserSansEmail(res)) return;
  const db = getDb(req);
  const input = validated(req, "body");
  const ctx = requestContext2(req, res);
  const existing = await findAccount(db, input.email);
  let demoCode;
  if (existing && (existing.email_verified || !existing.is_active)) {
    const content = renderEmail({
      title: "Tentative de cr\xE9ation de compte avec votre adresse",
      greetingName: existing.first_name,
      intro: "Quelqu\u2019un vient de demander la cr\xE9ation d\u2019un compte avec votre adresse e-mail.",
      paragraphs: [
        "Votre compte existe d\xE9j\xE0 : aucune modification n\u2019a \xE9t\xE9 apport\xE9e. Si vous \xEAtes \xE0 l\u2019origine de cette demande, connectez-vous simplement avec vos identifiants habituels."
      ],
      buttonLabel: "Acc\xE9der \xE0 mon espace",
      buttonUrl: "/connexion",
      note: "Si vous n\u2019\xEAtes pas \xE0 l\u2019origine de cette demande, vous pouvez ignorer ce message."
    });
    await enqueueEmail(db, {
      recipientEmail: existing.email,
      recipientName: existing.first_name,
      templateKey: "security_alert",
      subject: content.subject,
      htmlBody: content.htmlBody,
      textBody: content.textBody
    });
  } else if (existing) {
    const pendingProfile = {
      firstName: input.firstName,
      lastName: input.lastName,
      phone: input.phone,
      passwordHash: await hashPassword(input.password),
      role: input.accountIntent === "auditor" ? "auditor" : "student"
    };
    const otp = await issueOtp(db, toOtpUser(existing), "register", {
      isDemo,
      appUrl: config.APP_URL,
      pendingProfile
    });
    if (!otp.ok) throw tooManyRequests("Limite de demandes atteinte. R\xE9essayez plus tard.", otp.retryAfterSeconds);
    demoCode = otp.demoCode;
  } else {
    const passwordHash = await hashPassword(input.password);
    const created = await db.one(
      `INSERT INTO users (first_name, last_name, phone, email, password_hash, role, academic_status, email_verified)
       VALUES ($1, $2, $3, $4, $5, $6, $7, FALSE)
       RETURNING ${ACCOUNT_COLUMNS}`,
      [
        input.firstName,
        input.lastName,
        input.phone.replace(/[\s\-().]/g, ""),
        input.email,
        passwordHash,
        input.accountIntent,
        input.accountIntent === "auditor" ? "auditeur" : "prospect"
      ]
    );
    if (!created) throw new Error("Cr\xE9ation de compte impossible.");
    await db.execute(
      `INSERT INTO consents (user_id, consent_key, version, granted, ip_address, user_agent)
       VALUES ($1, 'webcam_attendance', $2, TRUE, $3, $4)`,
      [created.id, CONSENT_VERSION, ctx.ip, ctx.userAgent]
    );
    await logSecurityEvent(db, {
      userId: created.id,
      email: created.email,
      eventType: "account_registered_pending_verification",
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      details: "Compte cr\xE9\xE9, en attente de validation de l\u2019adresse e-mail. Consentement webcam enregistr\xE9.",
      requestId: ctx.requestId
    });
    const otp = await issueOtp(db, toOtpUser(created), "register", { isDemo, appUrl: config.APP_URL });
    if (!otp.ok) throw tooManyRequests("Limite de demandes atteinte. R\xE9essayez plus tard.", otp.retryAfterSeconds);
    demoCode = otp.demoCode;
  }
  res.status(201).json({
    requiresVerification: true,
    email: input.email,
    purpose: "register",
    deliveryMode: emailDeliveryMode(),
    ...demoCode ? { demoOtpCode: demoCode } : {},
    message: GENERIC_REGISTERED
  });
};
var login = async (req, res) => {
  const db = getDb(req);
  const input = validated(req, "body");
  const ctx = requestContext2(req, res);
  const account = await findAccount(db, input.email);
  if (!account || !account.is_active || account.anonymized_at) {
    await dummyVerify(input.password);
    await logSecurityEvent(db, {
      email: input.email,
      eventType: "login_failed",
      severity: "warning",
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      details: "\xC9chec de connexion.",
      requestId: ctx.requestId
    });
    res.status(401).json({ error: { message: "Identifiants incorrects.", code: "UNAUTHORIZED" } });
    return;
  }
  if (isAccountLocked(account.locked_until)) {
    const minutes = remainingLockMinutes(account.locked_until);
    await logSecurityEvent(db, {
      userId: account.id,
      email: account.email,
      eventType: "login_refused_account_locked",
      severity: "warning",
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      details: `Connexion refus\xE9e : compte verrouill\xE9 encore ${minutes} minute(s).`,
      requestId: ctx.requestId
    });
    res.status(423).json({
      error: {
        message: `Compte temporairement verrouill\xE9 apr\xE8s plusieurs \xE9checs. R\xE9essayez dans ${minutes} minute(s).`,
        code: "LOCKED"
      }
    });
    return;
  }
  const accountLimit = await consumeRateLimit(db, `login:${account.id}`, 20, 15 * 6e4);
  if (!accountLimit.allowed) {
    throw tooManyRequests("Trop de tentatives sur ce compte. R\xE9essayez plus tard.", accountLimit.retryAfterSeconds);
  }
  const { valid, needsRehash } = await verifyPassword(input.password, account.password_hash);
  if (!valid) {
    const state = await registerFailure(db, account.id);
    if (state.lockoutJustTriggered) await invalidateActiveOtp(db, account.id);
    await logSecurityEvent(db, {
      userId: account.id,
      email: account.email,
      eventType: state.lockoutJustTriggered ? "brute_force_lockout_triggered" : "login_failed_bad_password",
      severity: state.lockoutJustTriggered ? "critical" : "warning",
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      details: `Mot de passe erron\xE9 (${state.failedAttempts} \xE9chec(s) cons\xE9cutif(s)).`,
      requestId: ctx.requestId
    });
    if (state.lockoutJustTriggered) {
      res.status(423).json({
        error: { message: "Cinq \xE9checs cons\xE9cutifs : compte temporairement bloqu\xE9 par s\xE9curit\xE9.", code: "LOCKED" }
      });
      return;
    }
    res.status(401).json({ error: { message: "Identifiants incorrects.", code: "UNAUTHORIZED" } });
    return;
  }
  if (needsRehash) {
    await db.execute("UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1", [
      account.id,
      await hashPassword(input.password)
    ]);
  }
  await clearFailures(db, account.id);
  if (refuserSansEmail(res)) return;
  const purpose = account.email_verified ? "login_2fa" : "register";
  const otp = await issueOtp(db, toOtpUser(account), purpose, { isDemo, appUrl: config.APP_URL });
  if (!otp.ok) {
    throw tooManyRequests("Limite de r\xE9g\xE9n\xE9ration atteinte (3 demandes par 15 minutes).", otp.retryAfterSeconds);
  }
  await logSecurityEvent(db, {
    userId: account.id,
    email: account.email,
    eventType: "2fa_challenge_sent",
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    details: "Mot de passe valid\xE9 ; code de double facteur envoy\xE9 par e-mail.",
    requestId: ctx.requestId
  });
  res.json({
    requires2FA: true,
    email: account.email,
    purpose,
    deliveryMode: emailDeliveryMode(),
    ...otp.demoCode ? { demoOtpCode: otp.demoCode } : {},
    message: "Saisissez le code \xE0 6 chiffres envoy\xE9 par e-mail pour ouvrir votre session."
  });
};
var verifyCode = async (req, res) => {
  const db = getDb(req);
  const input = validated(req, "body");
  const meta = sessionMeta(req);
  const ctx = requestContext2(req, res);
  const account = await findAccount(db, input.email);
  if (!account || !account.is_active || account.anonymized_at) {
    res.status(401).json({ error: { message: "Code invalide ou expir\xE9.", code: "UNAUTHORIZED" } });
    return;
  }
  const result = await verifyOtp(db, { userId: account.id, purpose: input.purpose, code: input.code });
  if (!result.ok) {
    await logSecurityEvent(db, {
      userId: account.id,
      email: account.email,
      eventType: result.eventType,
      severity: result.lockoutTriggered ? "critical" : "warning",
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      details: "Code de v\xE9rification rejet\xE9.",
      requestId: ctx.requestId
    });
    res.status(result.error.status).json({ error: { message: result.error.message, code: result.error.code } });
    return;
  }
  let updated = account;
  if (input.purpose === "register") {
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
            profile.role === "auditor" ? "auditeur" : "prospect"
          ]
        );
        await tx.execute(
          `INSERT INTO consents (user_id, consent_key, version, granted, ip_address, user_agent)
           VALUES ($1, 'webcam_attendance', $2, TRUE, $3, $4)`,
          [account.id, CONSENT_VERSION, ctx.ip, ctx.userAgent]
        );
      }
      await tx.execute("UPDATE users SET email_verified = TRUE, updated_at = now() WHERE id = $1", [account.id]);
    });
    const refreshed = await findAccount(db, account.email);
    if (refreshed) updated = refreshed;
    await logSecurityEvent(db, {
      userId: account.id,
      email: account.email,
      eventType: "account_email_verified",
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      details: "Adresse e-mail valid\xE9e : compte activ\xE9.",
      requestId: ctx.requestId
    });
  }
  const session2 = await createSession(db, account.id, meta, ctx);
  setSessionCookie(res, session2.token, session2.absoluteExpiresAt);
  await logSecurityEvent(db, {
    userId: account.id,
    email: account.email,
    eventType: "session_opened_2fa_verified",
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    details: "Session ouverte apr\xE8s validation du code \xE0 usage unique.",
    requestId: ctx.requestId
  });
  res.json({
    user: toUserDto(updated),
    csrfToken: session2.csrfToken,
    permissions: ROLE_PERMISSIONS[updated.role]
  });
};
var resendOtp = async (req, res) => {
  if (refuserSansEmail(res)) return;
  const db = getDb(req);
  const input = validated(req, "body");
  const ctx = requestContext2(req, res);
  const generic = { ok: true, deliveryMode: emailDeliveryMode(), message: GENERIC_OTP_SENT };
  const account = await findAccount(db, input.email);
  if (!account || !account.is_active || account.anonymized_at) {
    res.json(generic);
    return;
  }
  const limit = await consumeRateLimit(db, `otp-request:${account.id}`, 6, 15 * 6e4);
  if (!limit.allowed) {
    throw tooManyRequests("Trop de demandes pour ce compte. R\xE9essayez plus tard.", limit.retryAfterSeconds);
  }
  const purpose = !account.email_verified && input.purpose === "login_2fa" ? "register" : input.purpose;
  const otp = await issueOtp(db, toOtpUser(account), purpose, { isDemo, appUrl: config.APP_URL });
  if (!otp.ok) {
    throw tooManyRequests("Limite de r\xE9g\xE9n\xE9ration atteinte (3 demandes par 15 minutes).", otp.retryAfterSeconds);
  }
  await logSecurityEvent(db, {
    userId: account.id,
    email: account.email,
    eventType: "otp_resent",
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    details: `Nouveau code demand\xE9 (${purpose}).`,
    requestId: ctx.requestId
  });
  res.json({ ...generic, ...otp.demoCode ? { demoOtpCode: otp.demoCode } : {} });
};
var forgotPassword = async (req, res) => {
  if (refuserSansEmail(res)) return;
  const db = getDb(req);
  const input = validated(req, "body");
  const ctx = requestContext2(req, res);
  const generic = { ok: true, deliveryMode: emailDeliveryMode(), message: GENERIC_OTP_SENT };
  const account = await findAccount(db, input.email);
  if (!account || !account.is_active || account.anonymized_at) {
    res.json(generic);
    return;
  }
  const limit = await consumeRateLimit(db, `otp-request:${account.id}`, 6, 15 * 6e4);
  if (!limit.allowed) {
    throw tooManyRequests("Trop de demandes pour ce compte. R\xE9essayez plus tard.", limit.retryAfterSeconds);
  }
  const otp = await issueOtp(db, toOtpUser(account), "password_reset", { isDemo, appUrl: config.APP_URL });
  if (!otp.ok) {
    throw tooManyRequests("Limite de r\xE9g\xE9n\xE9ration atteinte (3 demandes par 15 minutes).", otp.retryAfterSeconds);
  }
  await logSecurityEvent(db, {
    userId: account.id,
    email: account.email,
    eventType: "password_reset_requested",
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    details: "Code de r\xE9cup\xE9ration demand\xE9.",
    requestId: ctx.requestId
  });
  res.json({ ...generic, ...otp.demoCode ? { demoOtpCode: otp.demoCode } : {} });
};
var resetPassword = async (req, res) => {
  const db = getDb(req);
  const input = validated(req, "body");
  const ctx = requestContext2(req, res);
  const generic = { ok: true, message: GENERIC_RESET };
  const account = await findAccount(db, input.email);
  if (!account || !account.is_active || account.anonymized_at) {
    res.json(generic);
    return;
  }
  const limit = await consumeRateLimit(db, `password-reset:${account.id}`, 10, 15 * 6e4);
  if (!limit.allowed) {
    throw tooManyRequests("Trop de tentatives pour ce compte. R\xE9essayez plus tard.", limit.retryAfterSeconds);
  }
  const result = await verifyOtp(db, { userId: account.id, purpose: "password_reset", code: input.code });
  if (!result.ok) {
    await logSecurityEvent(db, {
      userId: account.id,
      email: account.email,
      eventType: result.eventType,
      severity: result.lockoutTriggered ? "critical" : "warning",
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      details: "Code de r\xE9cup\xE9ration rejet\xE9.",
      requestId: ctx.requestId
    });
    res.status(result.error.status).json({
      error: { message: "Code invalide ou expir\xE9.", code: result.error.code }
    });
    return;
  }
  const passwordHash = await hashPassword(input.newPassword);
  await db.tx(async (tx) => {
    await tx.execute(
      `UPDATE users SET password_hash = $2, email_verified = TRUE, failed_attempts = 0, locked_until = NULL,
         updated_at = now() WHERE id = $1`,
      [account.id, passwordHash]
    );
    await revokeAllSessions(tx, account.id, "password_reset");
  });
  const content = renderEmail({
    title: "Mot de passe modifi\xE9",
    greetingName: account.first_name,
    intro: "Le mot de passe de votre compte vient d\u2019\xEAtre r\xE9initialis\xE9.",
    paragraphs: [
      "Par s\xE9curit\xE9, toutes vos sessions ouvertes ont \xE9t\xE9 ferm\xE9es. Vous devez vous reconnecter avec votre nouveau mot de passe."
    ],
    note: "Si vous n\u2019\xEAtes pas \xE0 l\u2019origine de cette modification, contactez imm\xE9diatement la scolarit\xE9."
  });
  await enqueueEmail(db, {
    recipientEmail: account.email,
    recipientName: account.first_name,
    templateKey: "security_alert",
    subject: content.subject,
    htmlBody: content.htmlBody,
    textBody: content.textBody
  });
  await logSecurityEvent(db, {
    userId: account.id,
    email: account.email,
    eventType: "password_reset_completed",
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    details: "Mot de passe r\xE9initialis\xE9 ; toutes les sessions pr\xE9c\xE9dentes r\xE9voqu\xE9es.",
    requestId: ctx.requestId
  });
  res.json(generic);
};
var me = async (req, res) => {
  const user = authUser(req);
  const db = getDb(req);
  const account = await db.one(
    `SELECT id, first_name, last_name, phone, email, role, academic_status, email_verified, is_active, anonymized_at
     FROM users WHERE id = $1`,
    [user.id]
  );
  if (!account) throw unauthorized();
  res.json({ user: toUserDto(account), csrfToken: user.csrfToken, permissions: ROLE_PERMISSIONS[account.role] });
};
var logout = async (req, res) => {
  const user = authUser(req);
  await revokeSession(getDb(req), user.sessionId, "logout");
  clearSessionCookie(res);
  res.json({ ok: true });
};
var listSessions = async (req, res) => {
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
      isCurrent: row.id === user.sessionId
    }))
  });
};
var revokeOwnSession = async (req, res) => {
  const user = authUser(req);
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw notFound("Session introuvable.");
  const revoked = await revokeSession(getDb(req), id, "user_revoked", user.id);
  if (!revoked) throw notFound("Session introuvable ou d\xE9j\xE0 ferm\xE9e.");
  res.json({ ok: true });
};
var demoInbox = async (req, res) => {
  if (!isDemo) throw notFound();
  const email = String(req.query.email ?? "").trim().toLowerCase();
  res.json({ messages: email ? await listDemoInbox(getDb(req), email) : [] });
};
function authRouteSpecs() {
  return [
    {
      method: "post",
      path: "/api/auth/register",
      summary: "Cr\xE9er un compte ; un code d\u2019activation est envoy\xE9 par e-mail",
      tags: ["Authentification"],
      auth: "public",
      body: RegisterSchema,
      handler: register
    },
    {
      method: "post",
      path: "/api/auth/login",
      summary: "V\xE9rifier le mot de passe ; un code de double facteur est envoy\xE9 par e-mail",
      tags: ["Authentification"],
      auth: "public",
      body: LoginSchema,
      handler: login
    },
    {
      method: "post",
      path: "/api/auth/verify-otp",
      summary: "Valider le code et ouvrir la session",
      tags: ["Authentification"],
      auth: "public",
      body: VerifyOtpSchema,
      handler: verifyCode
    },
    {
      method: "post",
      path: "/api/auth/resend-otp",
      summary: "Demander un nouveau code",
      tags: ["Authentification"],
      auth: "public",
      body: ResendOtpSchema,
      handler: resendOtp
    },
    {
      method: "post",
      path: "/api/auth/forgot-password",
      summary: "Recevoir un code de r\xE9cup\xE9ration du mot de passe",
      tags: ["Authentification"],
      auth: "public",
      body: ForgotPasswordSchema,
      handler: forgotPassword
    },
    {
      method: "post",
      path: "/api/auth/reset-password",
      summary: "D\xE9finir un nouveau mot de passe avec le code de r\xE9cup\xE9ration",
      tags: ["Authentification"],
      auth: "public",
      body: ResetPasswordSchema,
      handler: resetPassword
    },
    {
      method: "get",
      path: "/api/auth/me",
      summary: "Profil courant, jeton CSRF et droits",
      tags: ["Authentification"],
      auth: "session",
      handler: me
    },
    {
      method: "post",
      path: "/api/auth/logout",
      summary: "Fermer la session en cours",
      tags: ["Authentification"],
      auth: "session",
      handler: logout
    },
    {
      method: "get",
      path: "/api/auth/sessions",
      summary: "Sessions actives du compte",
      tags: ["Authentification"],
      auth: "session",
      handler: listSessions
    },
    {
      method: "delete",
      path: "/api/auth/sessions/:id",
      summary: "Fermer une autre session de son compte",
      tags: ["Authentification"],
      auth: "session",
      params: z11.object({ id: z11.coerce.number().int().positive() }),
      handler: revokeOwnSession
    },
    {
      method: "get",
      path: "/api/auth/demo-inbox",
      summary: "Bo\xEEte d\u2019essai des e-mails (mode d\xE9monstration uniquement)",
      tags: ["Authentification"],
      auth: "public",
      query: z11.object({ email: z11.string().max(254).optional() }),
      handler: demoInbox
    }
  ];
}
function mountAuthRoutes(router, records) {
  registerRoutes(router, authRouteSpecs(), records);
}

// server/routes/enrollments.ts
init_programs();
init_enrollments();
init_settings2();
init_errors();

// server/schemas/enrollments.ts
import { z as z12 } from "zod";
var AuditStartSchema = z12.object({ programId: PositiveId });
var EnrollmentBlockSchema = z12.object({
  blocked: z12.boolean(),
  comment: optional(500).optional()
}).strict();
var AdminEnrollmentQuerySchema = z12.object({
  programId: z12.coerce.number().int().positive().optional(),
  status: z12.enum(ENROLLMENT_STATUSES, { error: "\xC9tat d\u2019inscription invalide." }).optional(),
  q: z12.string().trim().max(100).optional()
});

// server/routes/enrollments.ts
init_enrollments2();
var startAudit = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated(req, "body");
  const program = await findProgram(ctx.db, programId);
  if (!program || !program.is_published) throw notFound("Formation introuvable.");
  const row = await startAuditEnrollment(ctx.db, ctx.userId, program);
  const [enrollment] = await toEnrollmentDtos(ctx.db, ctx.userId, [row], await getSettings(ctx.db));
  res.status(201).json({ enrollment });
};
var listMyEnrollments = async (req, res) => {
  const ctx = requestContext(req, res);
  const rows = await listEnrollments(ctx.db, ctx.userId);
  res.json({ enrollments: await toEnrollmentDtos(ctx.db, ctx.userId, rows, await getSettings(ctx.db)) });
};
var listForAdmin2 = async (req, res) => {
  const ctx = requestContext(req, res);
  const query = validated(req, "query");
  const settings = await getSettings(ctx.db);
  const rows = await searchEnrollments(ctx.db, {
    programId: query.programId,
    status: query.status,
    search: query.q
  });
  const byUser = /* @__PURE__ */ new Map();
  for (const row of rows) byUser.set(row.user_id, [...byUser.get(row.user_id) ?? [], row]);
  const byEnrollment = /* @__PURE__ */ new Map();
  for (const [userId, userRows] of byUser) {
    for (const enrollment of await toEnrollmentDtos(ctx.db, userId, userRows, settings)) {
      byEnrollment.set(enrollment.id, enrollment);
    }
  }
  res.json({
    enrollments: rows.map((row) => ({
      ...byEnrollment.get(row.id),
      userId: row.user_id,
      studentName: row.student_name,
      studentEmail: row.student_email
    }))
  });
};
var setBlock = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const input = validated(req, "body");
  const result = await setManualEnrollmentBlock(ctx.db, id, input, { id: ctx.userId, ip: ctx.ip });
  res.json({
    enrollmentId: result.enrollment.id,
    status: result.enrollment.status,
    blockedReason: result.enrollment.blocked_reason,
    stillBlocked: result.stillBlocked
  });
};
function enrollmentRouteSpecs() {
  return [
    {
      method: "post",
      path: "/api/enrollments/audit",
      summary: "Ouvrir la voie d\u2019audit libre d\u2019une formation",
      tags: ["Espace personnel"],
      auth: "session",
      body: AuditStartSchema,
      handler: startAudit
    },
    {
      method: "get",
      path: "/api/me/enrollments",
      summary: "Mes inscriptions, leur progression et mes \xE9ch\xE9ances",
      tags: ["Espace personnel"],
      auth: "session",
      handler: listMyEnrollments
    },
    {
      method: "get",
      path: "/api/admin/enrollments",
      summary: "Inscriptions (administration et service financier)",
      tags: ["Administration"],
      auth: "session",
      // Lire : direction pédagogique ; suspendre : service financier. La liste sert aux deux.
      guard: requirePermission("enrollments:block", "students:read_all"),
      query: AdminEnrollmentQuerySchema,
      handler: listForAdmin2
    },
    {
      method: "post",
      path: "/api/admin/enrollments/:id/block",
      summary: "Suspendre l\u2019acc\xE8s d\u2019une inscription, ou lever la suspension manuelle",
      tags: ["Administration"],
      auth: "permission",
      permission: "enrollments:block",
      params: IdParams,
      body: EnrollmentBlockSchema,
      handler: setBlock
    }
  ];
}
function mountEnrollmentRoutes(router, records) {
  registerRoutes(router, enrollmentRouteSpecs(), records);
}

// server/routes/exams.ts
init_rate_limit();
init_errors();

// server/schemas/exams.ts
init_examRules();
import { z as z13 } from "zod";
var dateField = z13.coerce.date({ error: "Date de la session invalide." });
var sessionFields = {
  title: required(160),
  sessionAt: dateField,
  durationMinutes: z13.number({ error: "Dur\xE9e invalide." }).int().min(EXAM_MIN_DURATION_MINUTES, `Dur\xE9e minimale : ${EXAM_MIN_DURATION_MINUTES} minutes.`).max(EXAM_MAX_DURATION_MINUTES, `Dur\xE9e maximale : ${EXAM_MAX_DURATION_MINUTES} minutes.`),
  locationCampus: required(120),
  roomNumber: optional(60),
  supervisorName: required(120),
  capacity: z13.number({ error: "Capacit\xE9 invalide." }).int().min(EXAM_MIN_CAPACITY, "Capacit\xE9 minimale : un candidat.").max(EXAM_MAX_CAPACITY, `Capacit\xE9 maximale : ${EXAM_MAX_CAPACITY} candidats.`),
  notes: optional(2e3)
};
var ExamSessionCreateSchema = z13.object({ programId: PositiveId, ...sessionFields }).extend({
  durationMinutes: sessionFields.durationMinutes.default(120),
  roomNumber: sessionFields.roomNumber.default(""),
  notes: sessionFields.notes.default("")
}).strict();
var ExamSessionPatchSchema = z13.object(sessionFields).strict().partial();
var ExamSessionStatusSchema = z13.object({ status: z13.enum(EXAM_SESSION_STATUSES, { error: "\xC9tat de session invalide." }) }).strict();
var ExamSessionListQuerySchema = PageQuery.extend({
  programId: z13.coerce.number({ error: "Formation invalide." }).int().positive().optional(),
  status: z13.enum(EXAM_SESSION_STATUSES, { error: "\xC9tat de session invalide." }).optional()
});
var SearchQuerySchema = PageQuery.extend({
  search: z13.string().trim().max(100, "Recherche trop longue.").default("")
});
var CandidateQuerySchema = z13.object({
  search: z13.string().trim().max(100, "Recherche trop longue.").default("")
});
var SessionIdParams = z13.object({
  sessionId: z13.coerce.number({ error: "Session invalide." }).int().positive()
});
var RegistrationIdParams = z13.object({
  registrationId: z13.coerce.number({ error: "Inscription invalide." }).int().positive()
});
var SessionUserParams = z13.object({
  sessionId: z13.coerce.number({ error: "Session invalide." }).int().positive(),
  userId: z13.coerce.number({ error: "Compte invalide." }).int().positive()
});
var RegistrationUserSchema = z13.object({ userId: PositiveId }).strict();
var ExamAttendanceSchema = z13.object({
  absentUserIds: z13.array(PositiveId).max(EXAM_MAX_CAPACITY, "Trop de comptes cit\xE9s.")
}).strict();
var ExamGradeSchema = z13.object({
  scoreOver20: z13.number({ error: "Note invalide." }).min(0, "La note ne peut pas \xEAtre n\xE9gative.").max(20, "La note est sur 20.").refine((score) => Math.abs(score * 100 - Math.round(score * 100)) < 1e-6, "Deux d\xE9cimales au plus."),
  comment: optional(2e3).default("")
}).strict();
var AttestationRequestSchema = z13.object({ programId: PositiveId }).strict();
var CertificateAttestationSchema = z13.object({ userId: PositiveId, programId: PositiveId }).strict();
var CertificateRevokeSchema = z13.object({ reason: required(500) }).strict();
var CertificateListQuerySchema = SearchQuerySchema.extend({
  programId: z13.coerce.number({ error: "Formation invalide." }).int().positive()
});
var VerificationCodeParams = z13.object({
  code: z13.string().trim().min(1, "Code de v\xE9rification obligatoire.").max(80, "Code de v\xE9rification invalide.")
});

// server/services/exams.ts
init_examRules();
init_academicRules();
init_enrollments();
init_programs();
init_settings2();
init_errors();
init_serializers();
init_audit_log();
init_enrollments2();
init_room();
var LOGISTICAL_COLUMNS = ["session_at", "location_campus", "room_number", "supervisor_name", "duration_minutes"];
var SESSIONS_SHOWN_PER_PROGRAM = 3;
var MY_REGISTRATIONS_SHOWN = 50;
async function permissionsOn(db, viewer, programId) {
  const staff = await isProgramStaff(db, viewer, programId);
  const manage = hasPermission(viewer.role, "exams:manage");
  const grade2 = hasPermission(viewer.role, "grades:edit_all") || hasPermission(viewer.role, "grades:edit_own") && staff;
  const validate3 = hasPermission(viewer.role, "certificates:issue");
  return { manage, grade: grade2, validate: validate3, read: manage || validate3 || grade2 };
}
async function permissionsOnSession(db, viewer, sessionId) {
  const session2 = await findExamSession(db, sessionId);
  if (!session2) throw notFound("Session d\u2019examen introuvable.");
  return permissionsOn(db, viewer, session2.program_id);
}
async function lockRegistration(tx, registrationId) {
  const row = await lockExamRegistration(tx, registrationId);
  if (!row) throw notFound("Inscription \xE0 l\u2019examen introuvable.");
  return row;
}
var sessionOf = (row) => ({
  id: row.exam_session_id,
  title: row.session_title,
  session_at: row.session_at,
  duration_minutes: row.duration_minutes,
  location_campus: row.location_campus,
  room_number: row.room_number,
  supervisor_name: row.supervisor_name,
  status: row.session_status,
  results_published_at: row.results_published_at
});
function sessionSummaryOf(row) {
  return {
    id: row.id,
    title: row.title,
    sessionAt: row.session_at.toISOString(),
    endsAt: new Date(row.session_at.getTime() + row.duration_minutes * 6e4).toISOString(),
    durationMinutes: row.duration_minutes,
    locationCampus: row.location_campus,
    roomNumber: row.room_number,
    supervisorName: row.supervisor_name,
    status: row.status,
    resultsPublishedAt: row.results_published_at ? row.results_published_at.toISOString() : null
  };
}
var registrationClosesAt = (row, settings) => new Date(row.session_at.getTime() - settings.examRegistrationClosesHours * 36e5).toISOString();
function sessionDtoOf(row, settings, permissions) {
  return {
    ...sessionSummaryOf(row),
    program: { id: row.program_id, code: row.program_code, title: row.program_title, type: row.program_type },
    capacity: row.capacity,
    notes: row.notes,
    registrationOpen: examRegistrationOpen(row, settings.examRegistrationClosesHours),
    registrationClosesAt: registrationClosesAt(row, settings),
    seatsTaken: row.seats_taken,
    counts: {
      present: row.present_count,
      graded: row.graded_count,
      validated: row.validated_count,
      absent: row.absent_count
    },
    permissions: { manage: permissions.manage, grade: permissions.grade, validate: permissions.validate }
  };
}
function actorOf3(columns) {
  if (columns.id === null) return null;
  return {
    id: columns.id,
    name: displayName({
      first_name: columns.first_name ?? "",
      last_name: columns.last_name ?? "",
      anonymized_at: columns.anonymized_at
    })
  };
}
var nameOf = (row) => displayName({
  first_name: row.student_first_name,
  last_name: row.student_last_name,
  anonymized_at: row.student_anonymized_at
});
function readinessFrom(progressPercent, minAttendancePercent, watchedSeconds, verifiedSeconds) {
  const attendancePercent = computeAttendancePercent(verifiedSeconds ?? 0, watchedSeconds ?? 0);
  const reasons = followUpConditions({
    moduleCompletionPercent: progressPercent,
    webcamAttendancePercent: attendancePercent,
    minAttendanceRequiredPercent: minAttendancePercent
  });
  return { progressPercent, attendancePercent, minAttendancePercent, eligible: reasons.length === 0, reasons };
}
async function readinessOf(db, userId, programId, progressPercent, minAttendancePercent) {
  const totals = (await attendanceTotals(db, [userId])).get(`${userId}:${programId}`);
  return readinessFrom(progressPercent, minAttendancePercent, totals?.watched_seconds, totals?.verified_seconds);
}
async function readinessOfAll(db, rows) {
  const totals = await attendanceTotals(db, [...new Set(rows.map((row) => row.id))]);
  return new Map(
    rows.map((row) => {
      const line = totals.get(`${row.id}:${row.program_id}`);
      return [
        row.id,
        readinessFrom(row.progress_percent, row.min_attendance_percent, line?.watched_seconds, line?.verified_seconds)
      ];
    })
  );
}
async function registrationDtosOf(db, rows) {
  const readiness = await readinessOfAll(
    db,
    rows.map((row) => ({
      id: row.user_id,
      program_id: row.program_id,
      progress_percent: row.progress_percent,
      min_attendance_percent: row.min_attendance_percent
    }))
  );
  return rows.map((row) => ({
    id: row.id,
    session: sessionSummaryOf(sessionOf(row)),
    program: { id: row.program_id, code: row.program_code, title: row.program_title, type: row.program_type },
    student: {
      id: row.user_id,
      name: nameOf(row),
      email: row.student_anonymized_at ? "" : row.student_email
    },
    convocationNumber: row.convocation_number,
    status: row.status,
    summonedAt: row.summoned_at ? row.summoned_at.toISOString() : null,
    attendanceSigned: row.attendance_signed,
    signedBy: actorOf3({
      id: row.signed_by_id,
      first_name: row.signed_by_first_name,
      last_name: row.signed_by_last_name,
      anonymized_at: row.signed_by_anonymized_at
    }),
    scoreOver20: row.score_over_20,
    gradedAt: row.graded_at ? row.graded_at.toISOString() : null,
    gradedBy: actorOf3({
      id: row.graded_by_id,
      first_name: row.graded_by_first_name,
      last_name: row.graded_by_last_name,
      anonymized_at: row.graded_by_anonymized_at
    }),
    teacherComment: row.teacher_comment,
    validatedAt: row.admin_validated_at ? row.admin_validated_at.toISOString() : null,
    validatedBy: actorOf3({
      id: row.validated_by_id,
      first_name: row.validated_by_first_name,
      last_name: row.validated_by_last_name,
      anonymized_at: row.validated_by_anonymized_at
    }),
    certificateId: row.certificate_id,
    createdAt: row.created_at.toISOString(),
    readiness: readiness.get(row.user_id)
  }));
}
var registrationDtoOf = async (db, row) => (await registrationDtosOf(db, [row]))[0];
function myRegistrationDtoOf(row) {
  const published = row.results_published_at !== null;
  const score = published ? row.score_over_20 : null;
  return {
    id: row.id,
    status: !published && row.status === "graded" ? "registered" : row.status,
    convocationNumber: row.convocation_number,
    exam: sessionSummaryOf(sessionOf(row)),
    program: { id: row.program_id, code: row.program_code, title: row.program_title },
    scoreOver20: score,
    teacherComment: published ? row.teacher_comment || null : null,
    mention: published && row.status === "validated" && score !== null ? mentionForScore(score) : null,
    certificateId: published ? row.certificate_id : null
  };
}
async function listExamSessionsFor(db, viewer, filter) {
  const everywhere = hasPermission(viewer.role, "exams:manage") || hasPermission(viewer.role, "certificates:issue");
  if (!everywhere) {
    if (filter.programId === void 0) throw forbidden();
    if (!(await permissionsOn(db, viewer, filter.programId)).read) throw forbidden();
  }
  const [rows, settings] = await Promise.all([
    listExamSessions(db, {
      programId: filter.programId,
      status: filter.status,
      limit: filter.limit,
      offset: (filter.page - 1) * filter.limit
    }),
    getSettings(db)
  ]);
  const permissions = /* @__PURE__ */ new Map();
  for (const row of rows) {
    if (!permissions.has(row.program_id)) {
      permissions.set(row.program_id, await permissionsOn(db, viewer, row.program_id));
    }
  }
  return {
    sessions: rows.map((row) => sessionDtoOf(row, settings, permissions.get(row.program_id))),
    total: rows[0]?.total ?? 0,
    page: filter.page,
    limit: filter.limit
  };
}
async function examSessionFor(db, viewer, sessionId) {
  const permissions = await permissionsOnSession(db, viewer, sessionId);
  if (!permissions.read) throw forbidden();
  const [row, settings] = await Promise.all([findExamSessionView(db, sessionId), getSettings(db)]);
  if (!row) throw notFound("Session d\u2019examen introuvable.");
  return sessionDtoOf(row, settings, permissions);
}
async function createExamSession(db, actor2, input) {
  if (!hasPermission(actor2.role, "exams:manage")) throw forbidden();
  const program = await findProgram(db, input.programId);
  if (!program) throw notFound("Formation introuvable.");
  const settings = await getSettings(db);
  const earliest = earliestExamStart(settings.examRegistrationClosesHours);
  if (input.sessionAt.getTime() <= earliest.getTime()) {
    throw badRequest(
      `Une session se planifie au moins ${settings.examRegistrationClosesHours} heures \xE0 l\u2019avance, pour laisser aux candidats le temps de s\u2019y inscrire.`,
      { earliestStart: earliest.toISOString() }
    );
  }
  const created = await db.tx(async (tx) => {
    const row = await insertExamSession(tx, {
      program_id: program.id,
      title: input.title,
      session_at: input.sessionAt,
      location_campus: input.locationCampus,
      room_number: input.roomNumber,
      supervisor_name: input.supervisorName,
      capacity: input.capacity,
      status: "scheduled",
      notes: input.notes,
      duration_minutes: input.durationMinutes,
      created_by: actor2.id
    });
    await logAudit(tx, {
      actorId: actor2.id,
      action: "exam_session_created",
      targetType: "exam_session",
      targetId: row.id,
      details: { programId: program.id, title: input.title, sessionAt: input.sessionAt.toISOString() },
      ip: actor2.ip
    });
    return row;
  });
  return examSessionFor(db, actor2, created.id);
}
async function updateExamSession(db, actor2, sessionId, patch2) {
  if (!(await permissionsOnSession(db, actor2, sessionId)).manage) throw forbidden();
  const settings = await getSettings(db);
  await db.tx(async (tx) => {
    const row = await lockExamSession(tx, sessionId);
    if (!row) throw notFound("Session d\u2019examen introuvable.");
    if (row.status === "completed" || row.status === "cancelled") {
      throw conflict("Cette session est termin\xE9e ou annul\xE9e : elle ne se modifie plus.");
    }
    const values = {};
    if (patch2.title !== void 0) values.title = patch2.title;
    if (patch2.notes !== void 0) values.notes = patch2.notes;
    if (patch2.locationCampus !== void 0) values.location_campus = patch2.locationCampus;
    if (patch2.roomNumber !== void 0) values.room_number = patch2.roomNumber;
    if (patch2.supervisorName !== void 0) values.supervisor_name = patch2.supervisorName;
    if (patch2.durationMinutes !== void 0) values.duration_minutes = patch2.durationMinutes;
    if (patch2.capacity !== void 0) {
      const seats = await tx.one(
        `SELECT COUNT(*)::int AS taken FROM exam_registrations
         WHERE exam_session_id = $1 AND status <> 'cancelled'`,
        [sessionId]
      );
      if (patch2.capacity < (seats?.taken ?? 0)) {
        throw conflict("La capacit\xE9 ne peut pas descendre sous le nombre d\u2019inscrits.");
      }
      values.capacity = patch2.capacity;
    }
    if (patch2.sessionAt !== void 0 && patch2.sessionAt.getTime() !== row.session_at.getTime()) {
      if (patch2.sessionAt.getTime() <= earliestExamStart(settings.examRegistrationClosesHours).getTime()) {
        throw badRequest(
          `Une session se planifie au moins ${settings.examRegistrationClosesHours} heures \xE0 l\u2019avance, pour laisser aux candidats le temps de s\u2019y inscrire.`
        );
      }
      values.session_at = patch2.sessionAt;
    }
    for (const column of Object.keys(values)) {
      const current2 = row[column];
      const next = values[column];
      if (next instanceof Date && current2 instanceof Date ? next.getTime() === current2.getTime() : next === current2) {
        delete values[column];
      }
    }
    if (Object.keys(values).length === 0) return;
    const columns = Object.keys(values);
    await tx.execute(
      `UPDATE exam_sessions SET ${columns.map((column, index) => `"${column}" = $${index + 1}`).join(", ")}
       WHERE id = $${columns.length + 1}`,
      [...Object.values(values), sessionId]
    );
    const logistical = columns.filter((column) => LOGISTICAL_COLUMNS.includes(column));
    await logAudit(tx, {
      actorId: actor2.id,
      action: "exam_session_updated",
      targetType: "exam_session",
      targetId: sessionId,
      details: { changed: columns },
      ip: actor2.ip
    });
    if (logistical.length === 0) return;
    const sessionAt = values.session_at ?? row.session_at;
    const stage = nextExamReminderStage(reminderDaysDescending(settings.examSummonDays), sessionAt);
    const resummoned = await tx.execute(
      `UPDATE exam_registrations SET summoned_at = clock_timestamp(), reminder_stage = $2
       WHERE exam_session_id = $1 AND status = 'registered'`,
      [sessionId, stage]
    );
    if ((resummoned.rowCount ?? 0) > 0) {
      for (const registration of await listSummonedRegistrations(tx, sessionId)) {
        if (registration.status === "registered") await sendConvocation(tx, registration, { updated: true });
      }
    }
  });
  return examSessionFor(db, actor2, sessionId);
}
async function setExamSessionStatus(db, actor2, sessionId, status3) {
  if (!(await permissionsOnSession(db, actor2, sessionId)).manage) throw forbidden();
  const settings = await getSettings(db);
  await db.tx(async (tx) => {
    const row = await lockExamSession(tx, sessionId);
    if (!row) throw notFound("Session d\u2019examen introuvable.");
    if (!canTransitionExamSession(row.status, status3)) {
      throw conflict(
        row.status === "completed" ? "Cette session est termin\xE9e." : row.status === "cancelled" ? "Cette session est annul\xE9e." : status3 === "completed" ? "Passez la session \xAB en cours \xBB avant de la clore." : "Changement d\u2019\xE9tat impossible."
      );
    }
    if (status3 === "cancelled") {
      const graded = await tx.one(
        `SELECT COUNT(*)::int AS count FROM exam_registrations
         WHERE exam_session_id = $1 AND status IN ('graded', 'validated')`,
        [sessionId]
      );
      if ((graded?.count ?? 0) > 0) {
        throw conflict("Des copies sont d\xE9j\xE0 not\xE9es : cette session ne peut plus \xEAtre annul\xE9e.");
      }
      for (const registration of await listSummonedRegistrations(tx, sessionId)) {
        if (registration.status === "registered") await sendExamCancellation(tx, registration, settings);
      }
      await tx.execute(
        `UPDATE exam_registrations SET status = 'cancelled' WHERE exam_session_id = $1 AND status <> 'cancelled'`,
        [sessionId]
      );
    }
    await tx.execute("UPDATE exam_sessions SET status = $2 WHERE id = $1", [sessionId, status3]);
    await logAudit(tx, {
      actorId: actor2.id,
      action: "exam_session_status",
      targetType: "exam_session",
      targetId: sessionId,
      details: { from: row.status, to: status3 },
      ip: actor2.ip
    });
  });
  return examSessionFor(db, actor2, sessionId);
}
async function sessionRegistrations(db, actor2, sessionId, filter) {
  if (!(await permissionsOnSession(db, actor2, sessionId)).read) throw forbidden();
  const rows = await listExamRegistrations(db, sessionId, {
    search: filter.search,
    limit: filter.limit,
    offset: (filter.page - 1) * filter.limit
  });
  return {
    registrations: await registrationDtosOf(db, rows),
    total: rows[0]?.total ?? 0,
    page: filter.page,
    limit: filter.limit
  };
}
async function examCandidatesFor(db, actor2, sessionId, search) {
  if (!(await permissionsOnSession(db, actor2, sessionId)).manage) throw forbidden();
  const session2 = await findExamSession(db, sessionId);
  if (!session2) throw notFound("Session d\u2019examen introuvable.");
  const rows = await examCandidates(db, session2.program_id, sessionId, search, 20);
  const readiness = await readinessOfAll(
    db,
    rows.map((row) => ({
      id: row.id,
      program_id: session2.program_id,
      progress_percent: row.progress_percent,
      min_attendance_percent: row.min_attendance_percent
    }))
  );
  return {
    candidates: rows.map((row) => ({
      id: row.id,
      name: `${row.first_name} ${row.last_name}`.trim(),
      email: row.email,
      readiness: readiness.get(row.id)
    })),
    total: rows[0]?.total ?? 0
  };
}
async function attendanceSheetFor(db, actor2, sessionId) {
  if (!(await permissionsOnSession(db, actor2, sessionId)).read) throw forbidden();
  const session2 = await findExamSession(db, sessionId);
  if (!session2) throw notFound("Session d\u2019examen introuvable.");
  const [program, rows, settings, issuedBy] = await Promise.all([
    findProgram(db, session2.program_id),
    listSummonedRegistrations(db, sessionId),
    getSettings(db),
    actorName(db, actor2.id)
  ]);
  if (!program) throw notFound("Formation introuvable.");
  const buffer = await renderAttendanceSheetPdf({
    sessionTitle: session2.title,
    programTitle: program.title,
    sessionAt: session2.session_at,
    durationMinutes: session2.duration_minutes,
    locationCampus: session2.location_campus,
    roomNumber: session2.room_number,
    supervisorName: session2.supervisor_name,
    rows: rows.map((row) => ({ convocationNumber: row.convocation_number, name: nameOf(row) })).sort((first, second) => first.name.localeCompare(second.name, "fr")),
    issuedBy,
    settings
  });
  await logAudit(db, {
    actorId: actor2.id,
    action: "exam_attendance_sheet_printed",
    targetType: "exam_session",
    targetId: sessionId,
    details: { candidates: rows.length },
    ip: actor2.ip
  });
  return { buffer, fileName: `feuille-emargement-${session2.id}.pdf` };
}
async function actorName(db, userId) {
  const user = await db.one(
    "SELECT first_name, last_name FROM users WHERE id = $1",
    [userId]
  );
  return user ? `${user.first_name} ${user.last_name}`.trim() : "l\u2019\xE9quipe p\xE9dagogique";
}
async function registerCandidate(db, actor2, sessionId, userId, options) {
  return db.tx(async (tx) => {
    const session2 = await lockExamSession(tx, sessionId);
    if (!session2) throw notFound("Session d\u2019examen introuvable.");
    const settings = await getSettings(tx);
    if (session2.status === "cancelled") throw conflict("Cette session d\u2019examen est annul\xE9e.");
    if (session2.status !== "scheduled") {
      throw conflictReason("Les inscriptions \xE0 cette session sont closes.", "REGISTRATION_CLOSED");
    }
    if (!options.staff && !examRegistrationOpen(session2, settings.examRegistrationClosesHours)) {
      throw conflictReason(
        `Les inscriptions \xE0 cette session sont closes depuis le ${formatLongDateTime(registrationClosesAt(session2, settings))}.`,
        "REGISTRATION_CLOSED"
      );
    }
    const existing = await tx.one(
      "SELECT * FROM exam_registrations WHERE exam_session_id = $1 AND user_id = $2 FOR UPDATE",
      [sessionId, userId]
    );
    if (existing && existing.status !== "cancelled") {
      throw conflictReason(
        options.staff ? "Ce candidat est d\xE9j\xE0 inscrit \xE0 cette session." : "Vous \xEAtes d\xE9j\xE0 inscrit \xE0 cette session.",
        "ALREADY_REGISTERED"
      );
    }
    const admitted = await tx.one(
      `SELECT r.id FROM exam_registrations r
       LEFT JOIN certificates c ON c.id = r.certificate_id
       WHERE r.user_id = $1 AND r.program_id = $2 AND r.status = 'validated'
         AND (r.certificate_id IS NULL OR c.status = 'valid')`,
      [userId, session2.program_id]
    );
    if (admitted) {
      throw conflictReason(
        options.staff ? "Ce candidat a d\xE9j\xE0 valid\xE9 l\u2019examen de cette formation : il ne s\u2019y repr\xE9sente pas." : "Vous avez d\xE9j\xE0 valid\xE9 l\u2019examen de cette formation : vous n\u2019avez pas \xE0 vous y repr\xE9senter.",
        "ALREADY_ADMITTED"
      );
    }
    if (!existing) {
      const seats = await tx.one(
        `SELECT COUNT(*)::int AS taken FROM exam_registrations
         WHERE exam_session_id = $1 AND status <> 'cancelled'`,
        [sessionId]
      );
      if ((seats?.taken ?? 0) >= session2.capacity) {
        throw conflictReason("Cette session n\u2019a plus de place disponible.", "SESSION_FULL");
      }
    }
    const convocationNumber = await allocateDocumentNumber(tx, "CONV", (/* @__PURE__ */ new Date()).getUTCFullYear());
    const reminderStage = nextExamReminderStage(reminderDaysDescending(settings.examSummonDays), session2.session_at);
    let registrationId;
    if (existing) {
      await tx.execute(
        `UPDATE exam_registrations SET status = 'registered', convocation_number = $2, reminder_stage = $3,
           summoned_at = clock_timestamp(), attendance_signed = FALSE, signed_by = NULL
         WHERE id = $1`,
        [existing.id, convocationNumber, reminderStage]
      );
      registrationId = existing.id;
    } else {
      const inserted = await insertExamRegistration(tx, {
        exam_session_id: sessionId,
        user_id: userId,
        program_id: session2.program_id,
        status: "registered",
        reminder_stage: reminderStage,
        summoned_at: /* @__PURE__ */ new Date(),
        attendance_signed: false,
        teacher_comment: "",
        convocation_number: convocationNumber
      });
      registrationId = inserted.id;
    }
    await logAudit(tx, {
      actorId: actor2.id,
      action: options.staff ? "exam_registration_by_staff" : "exam_registration",
      targetType: "exam_registration",
      targetId: registrationId,
      details: { sessionId, userId, convocationNumber },
      ip: actor2.ip
    });
    const view = await findExamRegistration(tx, registrationId);
    if (!view) throw new Error("Inscription \xE0 l\u2019examen introuvable apr\xE8s enregistrement.");
    await sendConvocation(tx, view, { updated: false });
    return view;
  });
}
async function assertCertifiedCandidate(db, userId, program) {
  const access = await resolveEnrollmentAccess(db, userId, program);
  if (!access.enrollment)
    throw unprocessable("Ce compte n\u2019est pas inscrit \xE0 cette formation.", { reason: "not_enrolled" });
  if (access.enrollment.track !== "certified") {
    throw unprocessable("Ce compte suit la voie d\u2019audit libre : il ne peut pas se pr\xE9senter \xE0 l\u2019examen.", {
      reason: "audit_track"
    });
  }
  if (access.blocked) {
    throw unprocessable("L\u2019acc\xE8s de ce compte \xE0 la formation est suspendu : r\xE9gularisez-le avant de l\u2019inscrire.", {
      reason: access.blocked
    });
  }
}
async function registerStudent(db, actor2, sessionId, userId) {
  if (!(await permissionsOnSession(db, actor2, sessionId)).manage) throw forbidden();
  const session2 = await findExamSession(db, sessionId);
  const program = session2 ? await findProgram(db, session2.program_id) : null;
  if (!session2 || !program) throw notFound("Session d\u2019examen introuvable.");
  await assertCertifiedCandidate(db, userId, program);
  return registrationDtoOf(db, await registerCandidate(db, actor2, sessionId, userId, { staff: true }));
}
async function cancelRegistration(db, actor2, sessionId, userId) {
  if (!(await permissionsOnSession(db, actor2, sessionId)).manage) throw forbidden();
  const settings = await getSettings(db);
  await db.tx(async (tx) => {
    const row = await tx.one(
      "SELECT * FROM exam_registrations WHERE exam_session_id = $1 AND user_id = $2 FOR UPDATE",
      [sessionId, userId]
    );
    if (!row || row.status === "cancelled") throw notFound("Inscription introuvable.");
    if (row.status !== "registered") {
      throw conflict("Cette inscription a une pr\xE9sence ou une note constat\xE9e : elle ne s\u2019annule plus.");
    }
    await tx.execute(`UPDATE exam_registrations SET status = 'cancelled' WHERE id = $1`, [row.id]);
    await logAudit(tx, {
      actorId: actor2.id,
      action: "exam_registration_cancelled_by_staff",
      targetType: "exam_registration",
      targetId: row.id,
      details: { sessionId, userId },
      ip: actor2.ip
    });
    const view = await findExamRegistration(tx, row.id);
    if (view) await sendExamDeregistration(tx, view, settings, { byStaff: true });
  });
}
async function recordAttendance(db, actor2, sessionId, absentUserIds) {
  if (!(await permissionsOnSession(db, actor2, sessionId)).grade) throw forbidden();
  const absent = new Set(absentUserIds);
  return db.tx(async (tx) => {
    const session2 = await lockExamSession(tx, sessionId);
    if (!session2) throw notFound("Session d\u2019examen introuvable.");
    if (session2.status === "cancelled") throw conflict("Cette session d\u2019examen est annul\xE9e.");
    const started = await tx.one("SELECT $1::timestamptz <= clock_timestamp() AS started", [
      session2.session_at
    ]);
    if (!started?.started) throw conflict("La pr\xE9sence se constate \xE0 partir de l\u2019heure de l\u2019examen.");
    const rows = await listUnrecordedRegistrations(tx, sessionId);
    const registered = new Set(rows.map((row) => row.user_id));
    for (const userId of absent) {
      if (!registered.has(userId)) throw badRequest("Un compte cit\xE9 comme absent n\u2019est pas inscrit \xE0 cette session.");
    }
    let present = 0;
    for (const row of rows) {
      const isAbsent = absent.has(row.user_id);
      if (isAbsent) {
        await tx.execute(`UPDATE exam_registrations SET status = 'absent' WHERE id = $1`, [row.id]);
      } else {
        await tx.execute(
          `UPDATE exam_registrations SET status = 'registered', attendance_signed = TRUE, signed_by = $2 WHERE id = $1`,
          [row.id, actor2.id]
        );
        present += 1;
      }
    }
    await logAudit(tx, {
      actorId: actor2.id,
      action: "exam_attendance_recorded",
      targetType: "exam_session",
      targetId: sessionId,
      details: { present, absent: rows.length - present },
      ip: actor2.ip
    });
    return { present, absent: rows.length - present };
  });
}
async function requireRegistrationPermission(db, actor2, registrationId, permission) {
  const row = await findExamRegistration(db, registrationId);
  if (!row) throw notFound("Inscription \xE0 l\u2019examen introuvable.");
  if (!(await permissionsOn(db, actor2, row.program_id))[permission]) throw forbidden();
}
async function gradeRegistration(db, actor2, registrationId, input) {
  await requireRegistrationPermission(db, actor2, registrationId, "grade");
  const score = Number(input.scoreOver20.toFixed(2));
  const row = await db.tx(async (tx) => {
    const current2 = await lockRegistration(tx, registrationId);
    if (current2.session_status === "cancelled") throw conflict("Cette session d\u2019examen est annul\xE9e.");
    if (current2.status === "validated") throw conflict("Cette \xE9valuation est valid\xE9e : sa note ne se modifie plus.");
    if (current2.status === "absent") throw conflict("Un candidat absent ne peut pas \xEAtre not\xE9.");
    if (!current2.attendance_signed) throw conflict("La pr\xE9sence de ce candidat n\u2019est pas constat\xE9e.");
    await tx.execute(
      `UPDATE exam_registrations SET status = 'graded', score_over_20 = $2, teacher_comment = $3,
         graded_by = $4, graded_at = clock_timestamp() WHERE id = $1`,
      [registrationId, score, input.comment, actor2.id]
    );
    await logAudit(tx, {
      actorId: actor2.id,
      action: current2.score_over_20 === null ? "exam_graded" : "exam_regraded",
      targetType: "exam_registration",
      targetId: registrationId,
      details: {
        previousScore: current2.score_over_20,
        scoreOver20: score
      },
      ip: actor2.ip
    });
    return lockRegistration(tx, registrationId);
  });
  return registrationDtoOf(db, row);
}
async function publishResults(db, actor2, sessionId) {
  if (!(await permissionsOnSession(db, actor2, sessionId)).manage) throw forbidden();
  await db.tx(async (tx) => {
    const session2 = await lockExamSession(tx, sessionId);
    if (!session2) throw notFound("Session d\u2019examen introuvable.");
    if (session2.status === "cancelled") throw conflict("Cette session d\u2019examen est annul\xE9e.");
    if (session2.status !== "completed") throw conflict("Cl\xF4turez la session avant de publier ses r\xE9sultats.");
    if (session2.results_published_at) throw conflict("Les r\xE9sultats de cette session sont d\xE9j\xE0 publi\xE9s.");
    const ungraded = await listUngradedPresentRegistrations(tx, sessionId);
    if (ungraded.length > 0) {
      throw unprocessable("Des candidats pr\xE9sents n\u2019ont pas encore de note : la publication les attend.", {
        reason: "ungraded_candidates",
        count: ungraded.length
      });
    }
    await tx.execute("UPDATE exam_sessions SET results_published_at = clock_timestamp() WHERE id = $1", [sessionId]);
    await logAudit(tx, {
      actorId: actor2.id,
      action: "exam_results_published",
      targetType: "exam_session",
      targetId: sessionId,
      ip: actor2.ip
    });
    for (const registration of await listGradedRegistrations(tx, sessionId)) {
      await sendExamResults(tx, registration);
    }
  });
  return examSessionFor(db, actor2, sessionId);
}
async function deliverCertificate(tx, row, attendancePercent, score, actorId, settings) {
  const program = (await programsById(tx, [row.program_id])).get(row.program_id);
  if (!program) throw notFound("Formation introuvable.");
  const docType = certificateDocTypeOf(program.type);
  if (await findValidCertificate(tx, row.user_id, row.program_id, docType)) {
    throw conflictReason("Ce compte tient d\xE9j\xE0 un document en vigueur pour cette formation.", "CERTIFICATE_EXISTS");
  }
  return issueCertificate(tx, {
    docType,
    userId: row.user_id,
    holder: { first_name: row.student_first_name, last_name: row.student_last_name },
    program,
    mention: mentionForScore(score),
    finalScore: score,
    attendanceRate: attendancePercent,
    hoursFollowed: null,
    examDate: row.session_at,
    actorId,
    settings
  });
}
async function announceCertificate(db, certificate, settings) {
  await ensureCertificatePdf(db, certificate);
  await sendCertificateIssued(db, certificate, settings);
}
async function validateRegistration(db, actor2, registrationId) {
  await requireRegistrationPermission(db, actor2, registrationId, "validate");
  const outcome = await db.tx(async (tx) => {
    const row = await lockRegistration(tx, registrationId);
    if (row.session_status === "cancelled") throw conflict("Cette session d\u2019examen est annul\xE9e.");
    if (row.status === "validated") throw conflict("Cette \xE9valuation est d\xE9j\xE0 valid\xE9e.");
    if (row.status !== "graded" || row.score_over_20 === null) {
      throw conflict("Cette \xE9valuation n\u2019est pas encore not\xE9e.");
    }
    if (row.results_published_at === null) {
      throw conflict("Publiez d\u2019abord les r\xE9sultats de la session : la validation les rend d\xE9finitifs.");
    }
    const score = row.score_over_20;
    const readiness = await readinessOf(
      tx,
      row.user_id,
      row.program_id,
      row.progress_percent,
      row.min_attendance_percent
    );
    const evaluation = evaluateAcademicCompletion({
      moduleCompletionPercent: readiness.progressPercent,
      webcamAttendancePercent: readiness.attendancePercent,
      minAttendanceRequiredPercent: readiness.minAttendancePercent,
      onlineQuizAveragePercent: 0,
      presentialExamScoreOutOf20: score,
      adminValidated: true
    });
    if (!evaluation.eligible) {
      throw unprocessable("Les conditions de d\xE9livrance ne sont pas r\xE9unies.", {
        reason: "conditions_not_met",
        conditions: evaluation.reasons
      });
    }
    const settings = await getSettings(tx);
    const certificate = settings.certificateAutoIssue ? await deliverCertificate(tx, row, readiness.attendancePercent, score, actor2.id, settings) : null;
    await tx.execute(
      `UPDATE exam_registrations SET status = 'validated', admin_validated_at = clock_timestamp(),
         admin_validated_by = $2, certificate_id = $3 WHERE id = $1`,
      [registrationId, actor2.id, certificate?.id ?? null]
    );
    await tx.execute(
      `UPDATE exam_registrations SET status = 'cancelled'
       WHERE user_id = $1 AND program_id = $2 AND id <> $3 AND status = 'registered'`,
      [row.user_id, row.program_id, registrationId]
    );
    await logAudit(tx, {
      actorId: actor2.id,
      action: "exam_validated",
      targetType: "exam_registration",
      targetId: registrationId,
      details: {
        scoreOver20: score,
        mention: evaluation.mention,
        certificateId: certificate?.id ?? null,
        autoIssued: settings.certificateAutoIssue
      },
      ip: actor2.ip
    });
    return { updated: await lockRegistration(tx, registrationId), certificate, settings };
  });
  if (outcome.certificate) await announceCertificate(db, outcome.certificate, outcome.settings);
  return {
    registration: await registrationDtoOf(db, outcome.updated),
    certificate: outcome.certificate ? toCertificateDto(outcome.certificate) : null
  };
}
async function issueCertificateFor(db, actor2, registrationId) {
  await requireRegistrationPermission(db, actor2, registrationId, "validate");
  const outcome = await db.tx(async (tx) => {
    const row = await lockRegistration(tx, registrationId);
    if (row.status !== "validated" || row.score_over_20 === null) {
      throw conflict("Cette \xE9valuation n\u2019est pas valid\xE9e.");
    }
    if (row.certificate_id !== null) throw conflict("Le document de cette \xE9valuation est d\xE9j\xE0 d\xE9livr\xE9.");
    const settings = await getSettings(tx);
    const readiness = await readinessOf(
      tx,
      row.user_id,
      row.program_id,
      row.progress_percent,
      row.min_attendance_percent
    );
    const certificate = await deliverCertificate(
      tx,
      row,
      readiness.attendancePercent,
      row.score_over_20,
      actor2.id,
      settings
    );
    await tx.execute("UPDATE exam_registrations SET certificate_id = $2 WHERE id = $1", [
      registrationId,
      certificate.id
    ]);
    await logAudit(tx, {
      actorId: actor2.id,
      action: "certificate_issued_manually",
      targetType: "exam_registration",
      targetId: registrationId,
      details: { certificateId: certificate.id },
      ip: actor2.ip
    });
    return { certificate, settings };
  });
  await announceCertificate(db, outcome.certificate, outcome.settings);
  return toCertificateDto(outcome.certificate);
}
async function myExams(db, viewer) {
  const enrollments = (await listEnrollments(db, viewer.id)).filter(
    (enrollment) => enrollment.track === "certified" && enrollment.status !== "archived" && enrollment.status !== "blocked_payment"
  );
  if (enrollments.length === 0) return { programs: [] };
  const programIds = [...new Set(enrollments.map((enrollment) => enrollment.program_id))];
  const sessions2 = await listUpcomingExamSessions(db, programIds, /* @__PURE__ */ new Date());
  const [programs, settings, registrations2] = await Promise.all([
    programsById(db, programIds),
    getSettings(db),
    listRegistrationsInSessions(
      db,
      viewer.id,
      sessions2.map((session2) => session2.id)
    )
  ]);
  const programsShown = [];
  for (const enrollment of enrollments) {
    const program = programs.get(enrollment.program_id);
    if (!program) continue;
    const readiness = await readinessOf(
      db,
      viewer.id,
      program.id,
      enrollment.progress_percent,
      program.min_attendance_percent
    );
    programsShown.push({
      program: { id: program.id, code: program.code, title: program.title, type: program.type },
      readiness,
      sessions: sessions2.filter((session2) => session2.program_id === program.id).slice(0, SESSIONS_SHOWN_PER_PROGRAM).map((session2) => {
        const mine = registrations2.find((registration) => registration.exam_session_id === session2.id);
        return {
          ...sessionSummaryOf(session2),
          seatsLeft: Math.max(0, session2.capacity - session2.seats_taken),
          registrationOpen: examRegistrationOpen(session2, settings.examRegistrationClosesHours),
          registrationClosesAt: registrationClosesAt(session2, settings),
          registration: mine ? { id: mine.id, convocationNumber: mine.convocation_number, status: mine.status } : null
        };
      })
    });
  }
  return { programs: programsShown };
}
async function myRegistrations(db, viewer) {
  const rows = await listRegistrationsOfUser(db, viewer.id, MY_REGISTRATIONS_SHOWN);
  return { registrations: rows.map(myRegistrationDtoOf) };
}
async function registerSelf(db, actor2, sessionId) {
  const session2 = await findExamSession(db, sessionId);
  if (!session2) throw notFound("Session d\u2019examen introuvable.");
  const program = await findProgram(db, session2.program_id);
  if (!program) throw notFound("Formation introuvable.");
  const enrollment = await requireActiveEnrollment(db, actor2, program);
  if (enrollment.track !== "certified") {
    throw forbidden(
      "La voie d\u2019audit libre ne donne pas acc\xE8s aux examens : passez en voie certifiante pour vous pr\xE9senter."
    );
  }
  return myRegistrationDtoOf(await registerCandidate(db, actor2, sessionId, actor2.id, { staff: false }));
}
async function cancelSelfRegistration(db, actor2, sessionId) {
  const settings = await getSettings(db);
  await db.tx(async (tx) => {
    const session2 = await lockExamSession(tx, sessionId);
    if (!session2) throw notFound("Session d\u2019examen introuvable.");
    const row = await tx.one(
      "SELECT * FROM exam_registrations WHERE exam_session_id = $1 AND user_id = $2 FOR UPDATE",
      [sessionId, actor2.id]
    );
    if (!row || row.status === "cancelled") throw notFound("Inscription introuvable.");
    if (session2.status !== "scheduled") throw conflict("Cette session a commenc\xE9 : l\u2019inscription ne s\u2019annule plus.");
    if (row.status !== "registered") {
      throw conflict("Votre pr\xE9sence est d\xE9j\xE0 constat\xE9e : l\u2019inscription ne s\u2019annule plus.");
    }
    await tx.execute(`UPDATE exam_registrations SET status = 'cancelled' WHERE id = $1`, [row.id]);
    await logAudit(tx, {
      actorId: actor2.id,
      action: "exam_registration_cancelled",
      targetType: "exam_registration",
      targetId: row.id,
      ip: actor2.ip
    });
    const view = await findExamRegistration(tx, row.id);
    if (view) await sendExamDeregistration(tx, view, settings, { byStaff: false });
  });
}
async function myConvocationPdf(db, viewer, registrationId) {
  const row = await findExamRegistration(db, registrationId);
  if (!row || row.user_id !== viewer.id || row.status === "cancelled") return null;
  const buffer = await renderConvocationPdf({
    convocationNumber: row.convocation_number,
    examTitle: row.session_title,
    programTitle: row.program_title,
    sessionAt: row.session_at,
    durationMinutes: row.duration_minutes,
    locationCampus: row.location_campus,
    roomNumber: row.room_number,
    supervisorName: row.supervisor_name,
    candidate: { name: nameOf(row), email: row.student_email },
    arrivalMinutes: EXAM_ARRIVAL_MINUTES,
    accountUrl: `${config.APP_URL}/espace-personnel/examens`,
    settings: await getSettings(db)
  });
  return { buffer, fileName: `convocation-${row.convocation_number}.pdf` };
}

// server/routes/exams.ts
var DOWNLOADS_PER_MINUTE = 60;
var actorOf4 = (req, res) => {
  const ctx = requestContext(req, res);
  return { id: ctx.userId, role: ctx.user.role, ip: ctx.ip, userAgent: ctx.userAgent, requestId: ctx.requestId };
};
var sendPdf = (res, buffer, fileName) => sendStoredFile(res, { buffer, mime: "application/pdf", fileName }, "attachment");
var sessions = async (req, res) => {
  const ctx = requestContext(req, res);
  res.json(await listExamSessionsFor(ctx.db, ctx.user, validated(req, "query")));
};
var create3 = async (req, res) => {
  const ctx = requestContext(req, res);
  res.status(201).json(await createExamSession(ctx.db, actorOf4(req, res), validated(req, "body")));
};
var session = async (req, res) => {
  const ctx = requestContext(req, res);
  const { sessionId } = validated(req, "params");
  res.json(await examSessionFor(ctx.db, ctx.user, sessionId));
};
var update2 = async (req, res) => {
  const ctx = requestContext(req, res);
  const { sessionId } = validated(req, "params");
  res.json(
    await updateExamSession(ctx.db, actorOf4(req, res), sessionId, validated(req, "body"))
  );
};
var status2 = async (req, res) => {
  const ctx = requestContext(req, res);
  const { sessionId } = validated(req, "params");
  res.json(
    await setExamSessionStatus(
      ctx.db,
      actorOf4(req, res),
      sessionId,
      validated(req, "body").status
    )
  );
};
var publish = async (req, res) => {
  const ctx = requestContext(req, res);
  const { sessionId } = validated(req, "params");
  res.json(await publishResults(ctx.db, actorOf4(req, res), sessionId));
};
var registrations = async (req, res) => {
  const ctx = requestContext(req, res);
  const { sessionId } = validated(req, "params");
  res.json(await sessionRegistrations(ctx.db, actorOf4(req, res), sessionId, validated(req, "query")));
};
var candidates = async (req, res) => {
  const ctx = requestContext(req, res);
  const { sessionId } = validated(req, "params");
  res.json(
    await examCandidatesFor(ctx.db, actorOf4(req, res), sessionId, validated(req, "query").search)
  );
};
var sheet = async (req, res) => {
  const ctx = requestContext(req, res);
  const { sessionId } = validated(req, "params");
  const file = await attendanceSheetFor(ctx.db, actorOf4(req, res), sessionId);
  sendPdf(res, file.buffer, file.fileName);
};
var registerFor = async (req, res) => {
  const ctx = requestContext(req, res);
  const { sessionId } = validated(req, "params");
  res.status(201).json(
    await registerStudent(ctx.db, actorOf4(req, res), sessionId, validated(req, "body").userId)
  );
};
var cancelFor = async (req, res) => {
  const ctx = requestContext(req, res);
  const { sessionId, userId } = validated(req, "params");
  await cancelRegistration(ctx.db, actorOf4(req, res), sessionId, userId);
  res.status(204).end();
};
var attendance = async (req, res) => {
  const ctx = requestContext(req, res);
  const { sessionId } = validated(req, "params");
  res.json(
    await recordAttendance(
      ctx.db,
      actorOf4(req, res),
      sessionId,
      validated(req, "body").absentUserIds
    )
  );
};
var grade = async (req, res) => {
  const ctx = requestContext(req, res);
  const { registrationId } = validated(req, "params");
  res.json(await gradeRegistration(ctx.db, actorOf4(req, res), registrationId, validated(req, "body")));
};
var validate2 = async (req, res) => {
  const ctx = requestContext(req, res);
  const { registrationId } = validated(req, "params");
  res.json(await validateRegistration(ctx.db, actorOf4(req, res), registrationId));
};
var issueDocument = async (req, res) => {
  const ctx = requestContext(req, res);
  const { registrationId } = validated(req, "params");
  res.status(201).json(await issueCertificateFor(ctx.db, actorOf4(req, res), registrationId));
};
var myExamsHandler = async (req, res) => {
  const ctx = requestContext(req, res);
  res.json(await myExams(ctx.db, ctx.user));
};
var register2 = async (req, res) => {
  const ctx = requestContext(req, res);
  const { sessionId } = validated(req, "params");
  res.status(201).json(await registerSelf(ctx.db, actorOf4(req, res), sessionId));
};
var withdraw = async (req, res) => {
  const ctx = requestContext(req, res);
  const { sessionId } = validated(req, "params");
  await cancelSelfRegistration(ctx.db, actorOf4(req, res), sessionId);
  res.status(204).end();
};
var myRegistrationsHandler = async (req, res) => {
  const ctx = requestContext(req, res);
  res.json(await myRegistrations(ctx.db, ctx.user));
};
var convocation = async (req, res) => {
  const ctx = requestContext(req, res);
  const { registrationId } = validated(req, "params");
  const file = await myConvocationPdf(ctx.db, ctx.user, registrationId);
  if (!file) throw notFound("Convocation introuvable.");
  sendPdf(res, file.buffer, file.fileName);
};
var certificatesOfUser = async (req, res) => {
  const ctx = requestContext(req, res);
  res.json({ certificates: await myCertificates(ctx.db, ctx.userId) });
};
var download = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const limit = await consumeRateLimit(ctx.db, `certificate-pdf:${ctx.userId}`, DOWNLOADS_PER_MINUTE, 6e4);
  if (!limit.allowed) {
    throw tooManyRequests("Trop de t\xE9l\xE9chargements rapproch\xE9s. R\xE9essayez dans un instant.", limit.retryAfterSeconds);
  }
  const file = await certificatePdfFor(ctx.db, { id: ctx.userId, role: ctx.user.role }, id, {
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    requestId: ctx.requestId
  });
  if (!file) throw notFound("Document introuvable.");
  sendPdf(res, file.buffer, file.fileName);
};
var attestation = async (req, res) => {
  const ctx = requestContext(req, res);
  const issued = await requestAttendanceCertificate(
    ctx.db,
    ctx.user,
    validated(req, "body").programId
  );
  res.status(issued.issued ? 201 : 200).json(issued.certificate);
};
var certificatesOfProgram = async (req, res) => {
  const ctx = requestContext(req, res);
  const query = validated(req, "query");
  res.json(await programCertificates(ctx.db, ctx.user, query));
};
var attestationFor = async (req, res) => {
  const ctx = requestContext(req, res);
  const { userId, programId } = validated(req, "body");
  const issued = await issueAttendanceCertificateFor(ctx.db, actorOf4(req, res), userId, programId);
  res.status(issued.issued ? 201 : 200).json(issued.certificate);
};
var revoke = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const { reason } = validated(req, "body");
  res.json({ certificate: await revokeCertificate(ctx.db, actorOf4(req, res), id, reason) });
};
var key = async (_req, res) => {
  res.json(verificationKey());
};
var verify2 = async (req, res) => {
  const ctx = publicContext(req, res);
  const { code } = validated(req, "params");
  const userAgent = req.headers["user-agent"];
  res.json(
    await verifyCertificate(ctx.db, code, { ip: ctx.ip, userAgent: typeof userAgent === "string" ? userAgent : "" })
  );
};
var exemple = async (req, res) => {
  const ctx = publicContext(req, res);
  const row = await ctx.db.one(
    "SELECT certificate_number FROM certificates ORDER BY issued_at DESC, id DESC LIMIT 1"
  );
  res.json({ reference: row?.certificate_number ?? null });
};
var TAG_EXAMS = ["Examens"];
var TAG_CERTIFICATES = ["Certificats"];
function examRouteSpecs() {
  return [
    // Sessions d'examen, pour l'équipe pédagogique.
    {
      method: "get",
      path: "/api/exam/sessions",
      summary: "Sessions d\u2019examen, d\u2019une formation ou de toutes",
      tags: TAG_EXAMS,
      auth: "session",
      query: ExamSessionListQuerySchema,
      handler: sessions
    },
    {
      method: "post",
      path: "/api/exam/sessions",
      summary: "Planifier une session d\u2019examen en pr\xE9sentiel",
      tags: TAG_EXAMS,
      auth: "permission",
      permission: "exams:manage",
      body: ExamSessionCreateSchema,
      handler: create3
    },
    {
      method: "get",
      path: "/api/exam/sessions/:sessionId",
      summary: "D\xE9tail d\u2019une session d\u2019examen",
      tags: TAG_EXAMS,
      auth: "session",
      params: SessionIdParams,
      handler: session
    },
    {
      method: "patch",
      path: "/api/exam/sessions/:sessionId",
      summary: "Modifier une session ; ses inscrits sont convoqu\xE9s \xE0 nouveau si la date ou le lieu change",
      tags: TAG_EXAMS,
      auth: "permission",
      permission: "exams:manage",
      params: SessionIdParams,
      body: ExamSessionPatchSchema,
      handler: update2
    },
    {
      method: "post",
      path: "/api/exam/sessions/:sessionId/status",
      summary: "D\xE9marrer, clore ou annuler une session",
      tags: TAG_EXAMS,
      auth: "permission",
      permission: "exams:manage",
      params: SessionIdParams,
      body: ExamSessionStatusSchema,
      handler: status2
    },
    {
      method: "post",
      path: "/api/exam/sessions/:sessionId/publish",
      summary: "Publier les r\xE9sultats d\u2019une session close et enti\xE8rement not\xE9e",
      tags: TAG_EXAMS,
      auth: "permission",
      permission: "exams:manage",
      params: SessionIdParams,
      handler: publish
    },
    {
      method: "get",
      path: "/api/exam/sessions/:sessionId/registrations",
      summary: "Inscrits d\u2019une session, pour la feuille d\u2019\xE9margement et les notes",
      tags: TAG_EXAMS,
      auth: "session",
      params: SessionIdParams,
      query: SearchQuerySchema,
      handler: registrations
    },
    {
      method: "get",
      path: "/api/exam/sessions/:sessionId/candidates",
      summary: "Inscrits \xE0 la formation qu\u2019on peut encore inscrire \xE0 la session",
      tags: TAG_EXAMS,
      auth: "session",
      params: SessionIdParams,
      query: CandidateQuerySchema,
      handler: candidates
    },
    {
      method: "get",
      path: "/api/exam/sessions/:sessionId/attendance-sheet",
      summary: "Feuille d\u2019\xE9margement au format PDF",
      tags: TAG_EXAMS,
      auth: "session",
      params: SessionIdParams,
      handler: sheet
    },
    {
      method: "post",
      path: "/api/exam/sessions/:sessionId/registrations",
      summary: "Inscrire un candidat \xE0 la session (scolarit\xE9)",
      tags: TAG_EXAMS,
      auth: "permission",
      permission: "exams:manage",
      params: SessionIdParams,
      body: RegistrationUserSchema,
      handler: registerFor
    },
    {
      method: "delete",
      path: "/api/exam/sessions/:sessionId/registrations/:userId",
      summary: "Annuler l\u2019inscription d\u2019un candidat (scolarit\xE9)",
      tags: TAG_EXAMS,
      auth: "permission",
      permission: "exams:manage",
      params: SessionUserParams,
      handler: cancelFor
    },
    {
      method: "post",
      path: "/api/exam/sessions/:sessionId/attendance",
      summary: "Constater les pr\xE9sences depuis la feuille d\u2019\xE9margement sign\xE9e",
      tags: TAG_EXAMS,
      auth: "session",
      params: SessionIdParams,
      body: ExamAttendanceSchema,
      handler: attendance
    },
    {
      method: "post",
      path: "/api/exam/registrations/:registrationId/grade",
      summary: "Saisir ou corriger la note d\u2019un candidat pr\xE9sent",
      tags: TAG_EXAMS,
      auth: "session",
      params: RegistrationIdParams,
      body: ExamGradeSchema,
      handler: grade
    },
    {
      method: "post",
      path: "/api/exam/registrations/:registrationId/validate",
      summary: "Valider une \xE9valuation et d\xE9livrer son document sign\xE9",
      tags: TAG_EXAMS,
      auth: "permission",
      permission: "certificates:issue",
      params: RegistrationIdParams,
      handler: validate2
    },
    {
      method: "post",
      path: "/api/exam/registrations/:registrationId/certificate",
      summary: "D\xE9livrer le document d\u2019une \xE9valuation valid\xE9e (\xE9mission manuelle)",
      tags: TAG_EXAMS,
      auth: "permission",
      permission: "certificates:issue",
      params: RegistrationIdParams,
      handler: issueDocument
    },
    // Côté candidat.
    {
      method: "get",
      path: "/api/me/exams",
      summary: "Sessions d\u2019examen \xE0 venir de mes formations, et mes conditions",
      tags: TAG_EXAMS,
      auth: "session",
      handler: myExamsHandler
    },
    {
      method: "post",
      path: "/api/me/exams/:sessionId/register",
      summary: "S\u2019inscrire \xE0 une session d\u2019examen ; la convocation part par e-mail",
      tags: TAG_EXAMS,
      auth: "session",
      params: SessionIdParams,
      handler: register2
    },
    {
      method: "delete",
      path: "/api/me/exams/:sessionId/register",
      summary: "Se d\xE9sister d\u2019une session d\u2019examen",
      tags: TAG_EXAMS,
      auth: "session",
      params: SessionIdParams,
      handler: withdraw
    },
    {
      method: "get",
      path: "/api/me/exam-registrations",
      summary: "Mes inscriptions aux examens, r\xE9sultats compris une fois publi\xE9s",
      tags: TAG_EXAMS,
      auth: "session",
      handler: myRegistrationsHandler
    },
    {
      method: "get",
      path: "/api/me/exam-registrations/:registrationId/convocation",
      summary: "Ma convocation au format PDF",
      tags: TAG_EXAMS,
      auth: "session",
      params: RegistrationIdParams,
      handler: convocation
    },
    // Documents délivrés.
    {
      method: "get",
      path: "/api/me/certificates",
      summary: "Mes dipl\xF4mes, certificats et attestations",
      tags: TAG_CERTIFICATES,
      auth: "session",
      handler: certificatesOfUser
    },
    {
      method: "get",
      path: "/api/me/certificates/:id/pdf",
      summary: "T\xE9l\xE9charger un de mes documents sign\xE9s",
      tags: TAG_CERTIFICATES,
      auth: "session",
      params: IdParams,
      handler: download
    },
    {
      method: "post",
      path: "/api/me/attestations",
      summary: "Demander mon attestation d\u2019assiduit\xE9 (voie d\u2019audit)",
      tags: TAG_CERTIFICATES,
      auth: "session",
      body: AttestationRequestSchema,
      handler: attestation
    },
    {
      method: "get",
      path: "/api/certificates",
      summary: "Registre des documents d\xE9livr\xE9s d\u2019une formation",
      tags: TAG_CERTIFICATES,
      auth: "permission",
      permission: "certificates:issue",
      query: CertificateListQuerySchema,
      handler: certificatesOfProgram
    },
    {
      method: "post",
      path: "/api/certificates/attestations",
      summary: "D\xE9livrer l\u2019attestation d\u2019assiduit\xE9 d\u2019un auditeur",
      tags: TAG_CERTIFICATES,
      auth: "permission",
      permission: "certificates:issue",
      body: CertificateAttestationSchema,
      handler: attestationFor
    },
    {
      method: "post",
      path: "/api/certificates/:id/revoke",
      summary: "R\xE9voquer un document d\xE9livr\xE9, avec motif",
      tags: TAG_CERTIFICATES,
      auth: "permission",
      permission: "certificates:revoke",
      params: IdParams,
      body: CertificateRevokeSchema,
      handler: revoke
    },
    // Vérification publique. La clé est déclarée avant le code : sinon « key » serait pris pour un numéro.
    {
      method: "get",
      path: "/api/verify/key",
      summary: "Cl\xE9 publique de signature des documents, pour v\xE9rifier hors plateforme",
      tags: ["V\xE9rification"],
      auth: "public",
      handler: key
    },
    {
      method: "get",
      path: "/api/verify/exemple",
      summary: "Derni\xE8re r\xE9f\xE9rence du registre public, pour l\u2019exemple de la page de v\xE9rification",
      tags: ["V\xE9rification"],
      auth: "public",
      handler: exemple
    },
    {
      method: "get",
      path: "/api/verify/:code",
      summary: "V\xE9rifier publiquement un dipl\xF4me, un certificat ou une attestation",
      tags: ["V\xE9rification"],
      auth: "public",
      params: VerificationCodeParams,
      handler: verify2
    }
  ];
}
function mountExamRoutes(api, records) {
  registerRoutes(api, examRouteSpecs(), records);
}

// server/routes/finance.ts
init_errors();

// server/schemas/finance.ts
init_payments();
import { z as z14 } from "zod";
var IsoInstant = z14.iso.datetime({ error: "Date invalide (format ISO attendu)." });
var AdminOrderQuerySchema = z14.object({
  status: z14.enum(ORDER_STATUSES, { error: "\xC9tat de commande invalide." }).optional(),
  purpose: z14.enum(PAYMENT_PURPOSES, { error: "Objet du r\xE8glement invalide." }).optional(),
  q: z14.string().trim().max(100).optional()
});
var TRANSFER_PROOF_FILTERS = ["pending", "accepted", "rejected", "all"];
var TransferListQuerySchema = z14.object({
  status: z14.enum(TRANSFER_PROOF_FILTERS, { error: "Filtre de justificatif invalide." }).default("pending")
});
var TransferReviewSchema = z14.object({
  comment: optional(500).optional(),
  receivedAt: IsoInstant.optional()
});
var TransferRejectSchema = z14.object({ comment: required(500) });
var TransferConfirmSchema = z14.object({
  reference: z14.string().trim().max(80).optional(),
  comment: optional(500).optional(),
  receivedAt: IsoInstant.optional()
});

// server/services/transfers.ts
init_academicRules();
init_errors();
init_query_builder();
init_audit_log();

// server/services/notifications.ts
init_rate_limit();
async function notifyPermission(db, notice) {
  const roles = ROLES.filter((role) => ROLE_PERMISSIONS[role].includes(notice.permission));
  const recipients = await db.many(
    `SELECT first_name, email FROM users
     WHERE role = ANY($1::text[]) AND is_active AND anonymized_at IS NULL`,
    [roles]
  );
  if (recipients.length === 0) return 0;
  const limit = await consumeRateLimit(db, `notify:${notice.throttleKey}`, 1, (notice.throttleMinutes ?? 15) * 6e4);
  if (!limit.allowed) return 0;
  for (const recipient of recipients) {
    const content = renderEmail({
      title: notice.title,
      greetingName: recipient.first_name,
      intro: notice.intro,
      paragraphs: notice.paragraphs,
      buttonLabel: notice.buttonLabel,
      buttonUrl: notice.buttonUrl,
      note: notice.note
    });
    await enqueueEmail(db, {
      recipientEmail: recipient.email,
      recipientName: recipient.first_name,
      templateKey: "notification",
      subject: content.subject,
      htmlBody: content.htmlBody,
      textBody: content.textBody
    });
  }
  return recipients.length;
}

// server/services/transfers.ts
var MAX_PROOFS_PER_ORDER = 5;
var DAY_MS2 = 864e5;
async function withoutFailing(db, action, context) {
  try {
    await action();
  } catch (error) {
    logger.error({ err: error, ...context }, "Notification non envoy\xE9e");
  }
}
async function attachTransferProof(db, userId, publicId, input) {
  const order = await findOrderByPublicId(db, publicId);
  if (!order || order.user_id !== userId) throw notFound("Commande introuvable.");
  if (order.method !== "virement") {
    throw badRequest("Aucun justificatif n\u2019est attendu : cette commande se r\xE8gle en ligne.");
  }
  if (order.status !== "awaiting_transfer") throw conflict("Cette commande n\u2019attend plus de virement.");
  const proof = await db.tx(async (tx) => {
    const locked2 = await tx.one("SELECT * FROM payment_orders WHERE id = $1 FOR UPDATE", [order.id]);
    if (!locked2 || locked2.status !== "awaiting_transfer") throw conflict("Cette commande n\u2019attend plus de virement.");
    const media = await tx.one(
      "SELECT kind, owner_id FROM media_assets WHERE id = $1",
      [input.mediaId]
    );
    if (!media || media.kind !== "transfer_proof" || media.owner_id !== userId) {
      throw badRequest("Justificatif inconnu : transmettez-le \xE0 nouveau.");
    }
    const used = await tx.one("SELECT 1 FROM transfer_proofs WHERE media_id = $1", [input.mediaId]);
    if (used) throw badRequest("Ce justificatif a d\xE9j\xE0 \xE9t\xE9 transmis pour une commande.");
    const pending = await tx.one("SELECT 1 FROM transfer_proofs WHERE order_id = $1 AND status = 'pending'", [
      order.id
    ]);
    if (pending) throw conflict("Un justificatif est d\xE9j\xE0 en attente d\u2019examen pour cette commande.");
    const count = await tx.one(
      "SELECT COUNT(*)::int AS count FROM transfer_proofs WHERE order_id = $1",
      [order.id]
    );
    if ((count?.count ?? 0) >= MAX_PROOFS_PER_ORDER) {
      throw badRequest(
        `Trop de justificatifs transmis pour cette commande (${MAX_PROOFS_PER_ORDER} au maximum) : contactez le service financier.`
      );
    }
    return insertRow(tx, "transfer_proofs", {
      order_id: order.id,
      media_id: input.mediaId,
      reference: input.reference?.trim() ?? "",
      status: "pending"
    });
  });
  await withoutFailing(
    db,
    async () => {
      await logSecurityEvent(db, {
        userId,
        eventType: "transfer_proof_uploaded",
        details: `Commande ${order.public_id} : justificatif n\xB0 ${proof.id} en attente d'examen.`
      });
      await notifyPermission(db, {
        permission: "finance:confirm_transfer",
        throttleKey: "transfer-proof",
        title: "Justificatif de virement \xE0 examiner",
        intro: "Un \xE9tudiant vient de transmettre un justificatif de virement bancaire.",
        buttonLabel: "Examiner les virements",
        buttonUrl: "/administration/finance/virements"
      });
    },
    { proofId: proof.id, orderId: order.id }
  );
  return proof;
}
function listTransferProofs(db, filter = "pending") {
  return db.many(
    `SELECT t.*, o.public_id, o.user_id, o.amount_gnf, o.purpose, o.status AS order_status,
            (u.first_name || ' ' || u.last_name) AS student_name, u.email AS student_email,
            p.title AS program_title
     FROM transfer_proofs t
     JOIN payment_orders o ON o.id = t.order_id
     JOIN users u ON u.id = o.user_id
     JOIN programs p ON p.id = o.program_id
     ${filter === "all" ? "" : "WHERE t.status = $1"}
     ORDER BY CASE t.status WHEN 'pending' THEN 0 ELSE 1 END, t.uploaded_at DESC
     LIMIT 500`,
    filter === "all" ? [] : [filter]
  );
}
function parseReceivedAt(value) {
  if (!value) return void 0;
  const date = new Date(value);
  if (Number.isNaN(date.getTime()) || date.getTime() > Date.now() + DAY_MS2) {
    throw badRequest("Date d\u2019encaissement invalide.");
  }
  return date;
}
async function notifyRejection(db, orderId, comment) {
  const student = await db.one(
    `SELECT u.first_name, u.email, o.public_id, o.amount_gnf
     FROM payment_orders o JOIN users u ON u.id = o.user_id WHERE o.id = $1`,
    [orderId]
  );
  if (!student) return;
  const content = renderEmail({
    title: "Justificatif de virement \xE0 remplacer",
    greetingName: student.first_name,
    intro: "Le justificatif de virement que vous avez transmis n\u2019a pas pu \xEAtre accept\xE9 par notre service financier.",
    details: [
      { label: "Motif", value: comment },
      { label: "Montant attendu", value: formatCurrencyGnf(student.amount_gnf) }
    ],
    paragraphs: [
      "Transmettez un nouveau justificatif depuis votre espace personnel : votre r\xE8glement sera examin\xE9 de nouveau."
    ],
    buttonLabel: "Ouvrir mes paiements",
    buttonUrl: `/espace-personnel/paiements?commande=${student.public_id}`,
    note: "Pour toute question, contactez le service financier."
  });
  await enqueueEmail(db, {
    recipientEmail: student.email,
    recipientName: student.first_name,
    templateKey: "transfer_proof_rejected",
    subject: content.subject,
    htmlBody: content.htmlBody,
    textBody: content.textBody
  });
}
async function reviewTransferProof(db, proofId, input, reviewer) {
  const proof = await db.one("SELECT * FROM transfer_proofs WHERE id = $1", [proofId]);
  if (!proof) throw notFound("Justificatif introuvable.");
  if (proof.status !== "pending") throw conflict("Ce justificatif a d\xE9j\xE0 \xE9t\xE9 examin\xE9.");
  const comment = input.comment?.trim() || null;
  if (input.decision === "reject" && !comment) {
    throw badRequest("Le motif du refus est indispensable : il est communiqu\xE9 \xE0 l\u2019\xE9tudiant.");
  }
  const receivedAt = parseReceivedAt(input.receivedAt);
  const review = { review_comment: comment, reviewed_by: reviewer.id, reviewed_at: /* @__PURE__ */ new Date() };
  if (input.decision === "reject") {
    const rejected = await updateRow(
      db,
      "transfer_proofs",
      proofId,
      { ...review, status: "rejected" },
      { touch: false }
    );
    if (!rejected) throw notFound("Justificatif introuvable.");
    await logAudit(db, {
      actorId: reviewer.id,
      action: "transfer_proof.rejected",
      targetType: "transfer_proof",
      targetId: proofId,
      details: { orderId: proof.order_id, comment },
      ip: reviewer.ip
    });
    await withoutFailing(db, () => notifyRejection(db, proof.order_id, comment), { proofId });
    return { proof: rejected, confirmation: null };
  }
  const accepted = await db.tx(async (tx) => {
    const locked2 = await tx.one("SELECT * FROM transfer_proofs WHERE id = $1 FOR UPDATE", [proofId]);
    if (!locked2 || locked2.status !== "pending") throw conflict("Ce justificatif a d\xE9j\xE0 \xE9t\xE9 examin\xE9.");
    const order = await findOrderById(tx, locked2.order_id);
    if (!order) throw notFound("Commande introuvable.");
    if (order.status === "refunded")
      throw conflict("Cette commande a \xE9t\xE9 rembours\xE9e : elle ne peut plus \xEAtre encaiss\xE9e.");
    const confirmation = await confirmOrder(tx, order.id, {
      provider: "virement",
      providerTxnId: `VIR-${proofId}`,
      payerAccount: locked2.reference,
      receivedAt,
      confirmedBy: reviewer.id
    });
    const updated = await updateRow(
      tx,
      "transfer_proofs",
      proofId,
      { ...review, status: "accepted" },
      { touch: false }
    );
    if (!updated) throw notFound("Justificatif introuvable.");
    return { proof: updated, confirmation };
  });
  await logAudit(db, {
    actorId: reviewer.id,
    action: "transfer_proof.accepted",
    targetType: "transfer_proof",
    targetId: proofId,
    details: {
      orderId: proof.order_id,
      comment,
      outcome: accepted.confirmation.outcome,
      effectApplied: accepted.confirmation.outcome === "confirmed" ? accepted.confirmation.effectApplied : null
    },
    ip: reviewer.ip
  });
  return accepted;
}
async function confirmTransfer(db, orderId, input, reviewer) {
  const order = await findOrderById(db, orderId);
  if (!order) throw notFound("Commande introuvable.");
  if (order.method !== "virement") throw badRequest("Cette commande n\u2019est pas un virement bancaire.");
  const receivedAt = parseReceivedAt(input.receivedAt);
  const waiting = await db.one(
    "SELECT id FROM transfer_proofs WHERE order_id = $1 AND status = 'pending' ORDER BY id DESC LIMIT 1",
    [orderId]
  );
  if (waiting) {
    const review = await reviewTransferProof(
      db,
      waiting.id,
      { decision: "accept", comment: input.comment, receivedAt: input.receivedAt },
      reviewer
    );
    return review.confirmation;
  }
  const reference = input.reference?.trim() ?? "";
  const confirmation = await db.tx(async (tx) => {
    const locked2 = await tx.one("SELECT * FROM payment_orders WHERE id = $1 FOR UPDATE", [orderId]);
    if (!locked2) throw notFound("Commande introuvable.");
    if (locked2.status === "paid") {
      const payment = await tx.one("SELECT id FROM payments WHERE order_id = $1", [orderId]);
      return { outcome: "already_paid", paymentId: payment?.id ?? 0 };
    }
    if (locked2.status === "refunded")
      throw conflict("Cette commande a \xE9t\xE9 rembours\xE9e : elle ne peut plus \xEAtre encaiss\xE9e.");
    return confirmOrder(tx, orderId, {
      provider: "virement",
      providerTxnId: `VIR-C${orderId}`,
      payerAccount: reference,
      receivedAt,
      confirmedBy: reviewer.id
    });
  });
  await logAudit(db, {
    actorId: reviewer.id,
    action: "transfer.confirmed",
    targetType: "payment_order",
    targetId: orderId,
    details: { reference, comment: input.comment?.trim() || null, outcome: confirmation.outcome },
    ip: reviewer.ip
  });
  return confirmation;
}

// server/routes/finance.ts
var listOrders2 = async (req, res) => {
  const ctx = requestContext(req, res);
  const query = validated(req, "query");
  await expireStaleOrders2(ctx.db);
  const rows = await searchOrders(ctx.db, { status: query.status, purpose: query.purpose, search: query.q });
  const dtos = await toOrderDtos(ctx.db, rows);
  res.json({
    orders: rows.map((row, index) => ({
      ...dtos[index],
      id: row.id,
      userId: row.user_id,
      studentName: row.student_name,
      studentEmail: row.student_email
    }))
  });
};
var confirmOrderTransfer = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const input = validated(req, "body");
  const result = await confirmTransfer(ctx.db, id, input, { id: ctx.userId, ip: ctx.ip });
  res.json({
    outcome: result.outcome,
    effectApplied: result.outcome === "confirmed" ? result.effectApplied : null
  });
};
var listTransfers = async (req, res) => {
  const ctx = requestContext(req, res);
  const { status: status3 } = validated(req, "query");
  const rows = await listTransferProofs(ctx.db, status3);
  res.json({
    proofs: rows.map((row) => ({
      id: row.id,
      status: row.status,
      comment: row.review_comment,
      reference: row.reference,
      uploadedAt: row.uploaded_at.toISOString(),
      reviewedAt: row.reviewed_at ? row.reviewed_at.toISOString() : null,
      orderId: row.order_id,
      publicId: row.public_id,
      userId: row.user_id,
      studentName: row.student_name,
      studentEmail: row.student_email,
      amountGnf: row.amount_gnf,
      programTitle: row.program_title,
      orderStatus: row.order_status,
      fileUrl: `/api/admin/transfers/${row.id}/file`
    }))
  });
};
var transferFile = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const proof = await ctx.db.one(
    "SELECT media_id, order_id FROM transfer_proofs WHERE id = $1",
    [id]
  );
  if (!proof) throw notFound("Justificatif introuvable.");
  const file = await readEncrypted(ctx.db, proof.media_id);
  if (!file) throw notFound("Justificatif indisponible.");
  const extension = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" }[file.record.mime] ?? "bin";
  sendStoredFile(
    res,
    {
      buffer: file.buffer,
      mime: file.record.mime,
      fileName: `justificatif-virement-${proof.order_id}-${id}.${extension}`
    },
    "attachment"
  );
};
var acceptTransfer = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const input = validated(req, "body");
  const { proof, confirmation } = await reviewTransferProof(
    ctx.db,
    id,
    { decision: "accept", ...input },
    { id: ctx.userId, ip: ctx.ip }
  );
  res.json({
    status: proof.status,
    outcome: confirmation?.outcome ?? null,
    // Faux quand le règlement a été encaissé sans pouvoir produire son effet : à examiner.
    effectApplied: confirmation?.outcome === "confirmed" ? confirmation.effectApplied : null
  });
};
var rejectTransfer = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const input = validated(req, "body");
  const { proof } = await reviewTransferProof(
    ctx.db,
    id,
    { decision: "reject", comment: input.comment },
    { id: ctx.userId, ip: ctx.ip }
  );
  res.json({ status: proof.status });
};
function financeRouteSpecs() {
  return [
    {
      method: "get",
      path: "/api/admin/orders",
      summary: "Commandes de r\xE8glement (service financier)",
      tags: ["Administration"],
      auth: "permission",
      permission: "finance:read",
      query: AdminOrderQuerySchema,
      handler: listOrders2
    },
    {
      method: "post",
      path: "/api/admin/orders/:id/confirm-transfer",
      summary: "Encaisser un virement constat\xE9 sur le relev\xE9 bancaire",
      tags: ["Administration"],
      auth: "permission",
      permission: "finance:confirm_transfer",
      params: IdParams,
      body: TransferConfirmSchema,
      handler: confirmOrderTransfer
    },
    {
      method: "get",
      path: "/api/admin/transfers",
      summary: "Justificatifs de virement transmis par les \xE9tudiants",
      tags: ["Administration"],
      auth: "permission",
      permission: "finance:read",
      query: TransferListQuerySchema,
      handler: listTransfers
    },
    {
      method: "get",
      path: "/api/admin/transfers/:id/file",
      summary: "Ouvrir un justificatif de virement",
      tags: ["Administration"],
      auth: "permission",
      permission: "finance:read",
      params: IdParams,
      handler: transferFile
    },
    {
      method: "post",
      path: "/api/admin/transfers/:id/accept",
      summary: "Accepter un justificatif : le r\xE8glement est encaiss\xE9",
      tags: ["Administration"],
      auth: "permission",
      permission: "finance:confirm_transfer",
      params: IdParams,
      body: TransferReviewSchema,
      handler: acceptTransfer
    },
    {
      method: "post",
      path: "/api/admin/transfers/:id/reject",
      summary: "Refuser un justificatif, avec un motif communiqu\xE9 \xE0 l\u2019\xE9tudiant",
      tags: ["Administration"],
      auth: "permission",
      permission: "finance:confirm_transfer",
      params: IdParams,
      body: TransferRejectSchema,
      handler: rejectTransfer
    }
  ];
}
function mountFinanceRoutes(router, records) {
  registerRoutes(router, financeRouteSpecs(), records);
}

// server/routes/forum.ts
init_programs();
init_forum();
init_errors();

// server/schemas/forum.ts
import { z as z15 } from "zod";
function hasControlCharacters(value) {
  return [...value].some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 && character !== "\n" && character !== "\r" && character !== "	";
  });
}
var forumText = (label, max) => z15.string().trim().min(2, `${label} trop court.`).max(max, `${label} trop long (${max} caract\xE8res au maximum).`).refine((value) => !hasControlCharacters(value), "Certains caract\xE8res ne sont pas autoris\xE9s.");
var ThreadCreateSchema = z15.object({
  title: forumText("Titre", 120),
  body: forumText("Message", 5e3)
}).strict();
var PostCreateSchema = z15.object({
  body: forumText("Message", 5e3),
  /** Message auquel il est répondu (dans la même discussion). */
  parentId: PositiveId.optional()
}).strict();
var PostEditSchema = z15.object({ body: forumText("Message", 5e3) }).strict();
var ThreadModerationSchema = z15.object({
  pinned: z15.boolean().optional(),
  locked: z15.boolean().optional()
}).strict().refine((value) => value.pinned !== void 0 || value.locked !== void 0, {
  error: "Aucune modification fournie.",
  path: []
});

// server/services/forum.ts
init_rate_limit();
init_forum();
init_query_builder();
init_errors();
init_serializers();
init_audit_log();
init_room();
var FORUM_EDIT_WINDOW_MS = 15 * 6e4;
var WRITES_PER_MINUTE = 5;
var THREADS_PER_DAY = 5;
var DELETED_BODY = "[Message supprim\xE9]";
async function resolveForumAccess(db, user, program) {
  const access = await resolveRoomAccess(db, user, program);
  return { canPost: true, canModerate: access.viewer === "staff" && hasPermission(user.role, "forum:moderate") };
}
function toAuthor(row, staff) {
  return {
    id: row.author_id,
    name: displayName({
      first_name: row.author_first_name,
      last_name: row.author_last_name,
      anonymized_at: row.author_anonymized_at
    }),
    role: row.author_role,
    isStaff: staff.has(row.author_id) && !row.author_anonymized_at
  };
}
function toThread(row, staff, userId) {
  return {
    id: row.id,
    title: row.title,
    isPinned: row.is_pinned,
    isLocked: row.is_locked,
    author: toAuthor(row, staff),
    createdAt: row.created_at.toISOString(),
    lastMessageAt: row.last_message_at ? row.last_message_at.toISOString() : null,
    postCount: row.post_count,
    isMine: row.author_id === userId
  };
}
function toPost(row, author, options) {
  const deleted = row.deleted_at !== null;
  const isMine = !deleted && row.author_id === options.userId;
  return {
    id: row.id,
    threadId: row.thread_id,
    parentId: row.parent_id,
    author: deleted ? null : toAuthor(author, options.staff),
    body: deleted ? DELETED_BODY : row.body,
    createdAt: row.created_at.toISOString(),
    editedAt: row.edited_at ? row.edited_at.toISOString() : null,
    deleted,
    isMine,
    canEdit: isMine && options.now - row.created_at.getTime() < FORUM_EDIT_WINDOW_MS,
    canDelete: !deleted && (options.canModerate || isMine && row.reply_count === 0)
  };
}
async function authorRow(db, userId) {
  const row = await db.one(
    `SELECT id AS author_id, first_name AS author_first_name, last_name AS author_last_name, role AS author_role,
            teacher_title AS author_title, anonymized_at AS author_anonymized_at
     FROM users WHERE id = $1`,
    [userId]
  );
  if (!row) throw notFound("Compte introuvable.");
  return row;
}
async function dbNow(db) {
  const row = await db.one("SELECT now() AS now");
  return row?.now.getTime() ?? Date.now();
}
async function threadActivity(db, threadId) {
  const row = await db.one(
    `SELECT MAX(created_at) AS last_message_at, COUNT(*)::int AS post_count
     FROM forum_posts WHERE thread_id = $1 AND deleted_at IS NULL`,
    [threadId]
  );
  return row ?? { last_message_at: null, post_count: 0 };
}
async function guardAgainstFlooding(db, userId, openingThread) {
  const writes = await consumeRateLimit(db, `forum-write:${userId}`, WRITES_PER_MINUTE, 6e4);
  if (!writes.allowed) {
    throw tooManyRequests(
      "Vous publiez tr\xE8s vite : patientez un instant avant de continuer.",
      writes.retryAfterSeconds
    );
  }
  if (!openingThread) return;
  const threads = await consumeRateLimit(db, `forum-thread:${userId}`, THREADS_PER_DAY, 24 * 60 * 6e4);
  if (!threads.allowed) {
    throw tooManyRequests(
      "Vous avez ouvert plusieurs discussions aujourd\u2019hui : r\xE9essayez demain.",
      threads.retryAfterSeconds
    );
  }
}
async function listThreads2(db, user, program, page2) {
  const access = await resolveForumAccess(db, user, program);
  const [rows, total, staff] = await Promise.all([
    listThreads(db, program.id, page2.limit, (page2.page - 1) * page2.limit),
    countThreads(db, program.id),
    programStaffIds(db, program.id)
  ]);
  return {
    threads: rows.map((row) => toThread(row, staff, user.id)),
    total,
    page: page2.page,
    limit: page2.limit,
    canPost: access.canPost,
    canModerate: access.canModerate
  };
}
async function createThread(db, user, program, input) {
  const access = await resolveForumAccess(db, user, program);
  await guardAgainstFlooding(db, user.id, true);
  const created = await db.tx(async (tx) => {
    const thread = await insertRow(tx, "forum_threads", {
      program_id: program.id,
      author_id: user.id,
      title: input.title
    });
    const post = await insertRow(tx, "forum_posts", {
      thread_id: thread.id,
      author_id: user.id,
      body: input.body
    });
    return { thread, postId: post.id, createdAt: post.created_at };
  });
  const [staff, author, now] = await Promise.all([
    programStaffIds(db, program.id),
    authorRow(db, user.id),
    dbNow(db)
  ]);
  const options = { userId: user.id, canModerate: access.canModerate, staff, now };
  const firstPost = {
    id: created.postId,
    thread_id: created.thread.id,
    author_id: user.id,
    parent_id: null,
    body: input.body,
    created_at: created.createdAt,
    edited_at: null,
    deleted_at: null,
    reply_count: 0
  };
  return {
    thread: toThread(
      {
        ...created.thread,
        ...author,
        last_message_at: created.createdAt,
        post_count: 1
      },
      staff,
      user.id
    ),
    post: toPost(firstPost, author, options)
  };
}
async function getThread(db, user, program, thread, page2) {
  if (thread.deleted_at) throw notFound("Discussion introuvable.");
  const access = await resolveForumAccess(db, user, program);
  const [rows, total, staff, author, activity, now] = await Promise.all([
    listPosts(db, thread.id, page2.limit, (page2.page - 1) * page2.limit),
    countPosts(db, thread.id),
    programStaffIds(db, program.id),
    authorRow(db, thread.author_id),
    threadActivity(db, thread.id),
    dbNow(db)
  ]);
  const options = { userId: user.id, canModerate: access.canModerate, staff, now };
  return {
    thread: toThread({ ...thread, ...author, ...activity }, staff, user.id),
    posts: rows.map((row) => toPost(row, row, options)),
    total,
    page: page2.page,
    limit: page2.limit,
    canPost: access.canPost,
    canModerate: access.canModerate
  };
}
async function createPost(db, user, program, thread, input) {
  const access = await resolveForumAccess(db, user, program);
  await guardAgainstFlooding(db, user.id, false);
  if (input.parentId) {
    const parent = await db.one(
      "SELECT thread_id, deleted_at FROM forum_posts WHERE id = $1",
      [input.parentId]
    );
    if (!parent || parent.thread_id !== thread.id || parent.deleted_at) {
      throw badRequest("Le message auquel vous r\xE9pondez est introuvable.");
    }
  }
  const created = await db.tx(async (tx) => {
    const current2 = await tx.one("SELECT * FROM forum_threads WHERE id = $1 FOR UPDATE", [thread.id]);
    if (!current2 || current2.deleted_at) throw notFound("Discussion introuvable.");
    if (current2.is_locked && !access.canModerate) {
      throw locked("Cette discussion est ferm\xE9e : vous ne pouvez plus y r\xE9pondre.");
    }
    const inserted = await insertRow(tx, "forum_posts", {
      thread_id: thread.id,
      author_id: user.id,
      parent_id: input.parentId ?? null,
      body: input.body
    });
    const post = { ...inserted, reply_count: 0 };
    await tx.execute("UPDATE forum_threads SET updated_at = now() WHERE id = $1", [thread.id]);
    return post;
  });
  const [staff, author, now] = await Promise.all([
    programStaffIds(db, program.id),
    authorRow(db, user.id),
    dbNow(db)
  ]);
  return toPost(created, author, {
    userId: user.id,
    canModerate: access.canModerate,
    staff,
    now
  });
}
async function editPost(db, user, post, input) {
  if (post.thread_deleted_at || post.deleted_at) throw notFound("Message introuvable.");
  if (post.author_id !== user.id) throw forbidden("Seul l\u2019auteur peut modifier son message.");
  const changed = await db.one(
    `UPDATE forum_posts SET body = $2, edited_at = now()
     WHERE id = $1 AND deleted_at IS NULL AND created_at > now() - ($3::bigint * interval '1 millisecond')
     RETURNING id`,
    [post.id, input.body, FORUM_EDIT_WINDOW_MS]
  );
  if (!changed) {
    const current2 = await findPost(db, post.id);
    if (!current2 || current2.deleted_at || current2.thread_deleted_at) throw notFound("Message introuvable.");
    throw forbidden(
      `Un message se modifie dans les ${FORUM_EDIT_WINDOW_MS / 6e4} minutes qui suivent sa publication.`
    );
  }
  const updated = await findPost(db, post.id);
  if (!updated) throw notFound("Message introuvable.");
  const [staff, now] = await Promise.all([programStaffIds(db, post.program_id), dbNow(db)]);
  return toPost(updated, updated, { userId: user.id, canModerate: false, staff, now });
}
async function deletePost(db, user, program, post) {
  const access = await resolveForumAccess(db, user, program);
  if (post.thread_deleted_at || post.deleted_at) throw notFound("Message introuvable.");
  const own = post.author_id === user.id;
  if (!access.canModerate && !(own && post.reply_count === 0)) {
    throw forbidden(
      own ? "Ce message a re\xE7u des r\xE9ponses : il ne peut plus \xEAtre retir\xE9." : "Seul l\u2019auteur peut retirer son message."
    );
  }
  const result = await db.tx(async (tx) => {
    const thread = await tx.one(
      "SELECT deleted_at FROM forum_threads WHERE id = $1 FOR UPDATE",
      [post.thread_id]
    );
    if (!thread || thread.deleted_at) throw notFound("Discussion introuvable.");
    const opening = await tx.one(
      "SELECT id FROM forum_posts WHERE thread_id = $1 ORDER BY id ASC LIMIT 1",
      [post.thread_id]
    );
    const threadDeleted = opening?.id === post.id;
    await tx.execute("UPDATE forum_posts SET deleted_at = now(), deleted_by = $2 WHERE id = $1", [post.id, user.id]);
    if (threadDeleted) {
      await tx.execute("UPDATE forum_threads SET deleted_at = now() WHERE id = $1", [post.thread_id]);
    }
    return { threadDeleted };
  });
  if (access.canModerate && !own) {
    await logAudit(db, {
      actorId: user.id,
      action: result.threadDeleted ? "forum_thread.deleted" : "forum_post.deleted",
      targetType: "forum_post",
      targetId: post.id,
      ip: user.ip ?? ""
    });
  }
  return result;
}
async function moderateThread(db, user, program, thread, input) {
  const access = await resolveForumAccess(db, user, program);
  if (!access.canModerate) throw forbidden();
  if (thread.deleted_at) throw notFound("Discussion introuvable.");
  const updated = await db.one(
    `UPDATE forum_threads
     SET is_pinned = COALESCE($2, is_pinned), is_locked = COALESCE($3, is_locked), updated_at = now()
     WHERE id = $1 RETURNING *`,
    [thread.id, input.pinned ?? null, input.locked ?? null]
  );
  if (!updated) throw notFound("Discussion introuvable.");
  await logAudit(db, {
    actorId: user.id,
    action: "forum_thread.moderated",
    targetType: "forum_thread",
    targetId: thread.id,
    details: { pinned: input.pinned ?? null, locked: input.locked ?? null },
    ip: user.ip ?? ""
  });
  const [staff, author, activity] = await Promise.all([
    programStaffIds(db, program.id),
    authorRow(db, thread.author_id),
    threadActivity(db, thread.id)
  ]);
  return toThread({ ...updated, ...author, ...activity }, staff, user.id);
}

// server/routes/forum.ts
var page = (req) => validated(req, "query");
async function programOf(db, programId) {
  const program = await findProgram(db, programId);
  if (!program) throw notFound("Formation introuvable.");
  return program;
}
async function threadOf(db, id) {
  const thread = await findThread(db, id);
  if (!thread) throw notFound("Discussion introuvable.");
  return thread;
}
var listThreads3 = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated(req, "params");
  res.json(await listThreads2(ctx.db, ctx.user, await programOf(ctx.db, programId), page(req)));
};
var createThread2 = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated(req, "params");
  const input = validated(req, "body");
  res.status(201).json(await createThread(ctx.db, ctx.user, await programOf(ctx.db, programId), input));
};
var getThread2 = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const thread = await threadOf(ctx.db, id);
  res.json(await getThread(ctx.db, ctx.user, await programOf(ctx.db, thread.program_id), thread, page(req)));
};
var moderateThread2 = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const input = validated(req, "body");
  const thread = await threadOf(ctx.db, id);
  res.json({
    thread: await moderateThread(
      ctx.db,
      { ...ctx.user, ip: ctx.ip },
      await programOf(ctx.db, thread.program_id),
      thread,
      input
    )
  });
};
var createPost2 = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const input = validated(req, "body");
  const thread = await threadOf(ctx.db, id);
  res.status(201).json(await createPost(ctx.db, ctx.user, await programOf(ctx.db, thread.program_id), thread, input));
};
var editPost2 = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const input = validated(req, "body");
  const post = await findPost(ctx.db, id);
  if (!post) throw notFound("Message introuvable.");
  res.json(await editPost(ctx.db, ctx.user, post, input));
};
var deletePost2 = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const post = await findPost(ctx.db, id);
  if (!post) throw notFound("Message introuvable.");
  res.json(
    await deletePost(ctx.db, { ...ctx.user, ip: ctx.ip }, await programOf(ctx.db, post.program_id), post)
  );
};
function forumRouteSpecs() {
  return [
    {
      method: "get",
      path: "/api/lms/programs/:programId/forum",
      summary: "Discussions du forum d\u2019une formation",
      tags: ["Salle de cours"],
      auth: "session",
      params: ProgramIdParams,
      query: PageQuery,
      handler: listThreads3
    },
    {
      method: "post",
      path: "/api/lms/programs/:programId/forum/threads",
      summary: "Ouvrir une discussion",
      tags: ["Salle de cours"],
      auth: "session",
      params: ProgramIdParams,
      body: ThreadCreateSchema,
      handler: createThread2
    },
    {
      method: "get",
      path: "/api/lms/forum/threads/:id",
      summary: "Messages d\u2019une discussion",
      tags: ["Salle de cours"],
      auth: "session",
      params: IdParams,
      query: PageQuery,
      handler: getThread2
    },
    {
      method: "post",
      path: "/api/lms/forum/threads/:id/posts",
      summary: "R\xE9pondre dans une discussion",
      tags: ["Salle de cours"],
      auth: "session",
      params: IdParams,
      body: PostCreateSchema,
      handler: createPost2
    },
    {
      method: "post",
      path: "/api/lms/forum/threads/:id/moderation",
      summary: "\xC9pingler ou fermer une discussion (mod\xE9ration)",
      tags: ["Salle de cours"],
      auth: "session",
      params: IdParams,
      body: ThreadModerationSchema,
      handler: moderateThread2
    },
    {
      method: "patch",
      path: "/api/lms/forum/posts/:id",
      summary: "Modifier son message (dans le quart d\u2019heure)",
      tags: ["Salle de cours"],
      auth: "session",
      params: IdParams,
      body: PostEditSchema,
      handler: editPost2
    },
    {
      method: "delete",
      path: "/api/lms/forum/posts/:id",
      summary: "Retirer son message, ou un message quelconque (mod\xE9ration)",
      tags: ["Salle de cours"],
      auth: "session",
      params: IdParams,
      handler: deletePost2
    }
  ];
}
function mountForumRoutes(router, records) {
  registerRoutes(router, forumRouteSpecs(), records);
}

// server/routes/lms-content.ts
init_programs();
import { Readable as Readable2 } from "node:stream";
import { pipeline } from "node:stream/promises";

// server/lib/range-decrypt.ts
import crypto10 from "node:crypto";
import { Transform } from "node:stream";
var BLOCK_SIZE = 16;
var DATA_COUNTER_OFFSET = 2;
function keystreamBlock(key2, iv, index) {
  const counterBlock = Buffer.alloc(BLOCK_SIZE);
  iv.copy(counterBlock, 0);
  counterBlock.writeUInt32BE(index + DATA_COUNTER_OFFSET, 12);
  const aes = crypto10.createCipheriv("aes-256-ecb", key2, null);
  return aes.update(counterBlock);
}
function decryptSlice(key2, iv, ciphertextSlice, plainStart) {
  const output = Buffer.allocUnsafe(ciphertextSlice.length);
  let consumed = 0;
  while (consumed < ciphertextSlice.length) {
    const absolute = plainStart + consumed;
    const blockIndex = Math.floor(absolute / BLOCK_SIZE);
    const offsetInBlock = absolute % BLOCK_SIZE;
    const keystream = keystreamBlock(key2, iv, blockIndex);
    const take = Math.min(BLOCK_SIZE - offsetInBlock, ciphertextSlice.length - consumed);
    for (let i = 0; i < take; i += 1) {
      output[consumed + i] = ciphertextSlice[consumed + i] ^ keystream[offsetInBlock + i];
    }
    consumed += take;
  }
  return output;
}
var GcmRangeDecryptStream = class extends Transform {
  key;
  iv;
  nextPlainOffset;
  constructor(key2, iv, plainStart) {
    super();
    this.key = key2;
    this.iv = iv;
    this.nextPlainOffset = plainStart;
  }
  _transform(chunk, _encoding, callback) {
    try {
      const plain = decryptSlice(this.key, this.iv, chunk, this.nextPlainOffset);
      this.nextPlainOffset += chunk.length;
      callback(null, plain);
    } catch (error) {
      callback(error instanceof Error ? error : new Error(String(error)));
    }
  }
};

// server/routes/lms-content.ts
init_errors();

// server/schemas/content.ts
import { z as z16 } from "zod";
var statusSchema = z16.enum(["draft", "published"], { error: "\xC9tat invalide." });
var TeachingModuleCreateSchema = z16.object({
  title: required(160),
  description: optional(2e3).default(""),
  sequentialUnlock: z16.boolean({ error: "D\xE9verrouillage s\xE9quentiel invalide." }).default(true)
}).strict();
var TeachingModulePatchSchema = z16.object({
  title: required(160).optional(),
  description: optional(2e3).optional(),
  sequentialUnlock: z16.boolean({ error: "D\xE9verrouillage s\xE9quentiel invalide." }).optional(),
  scormPackageId: z16.union([PositiveId, z16.null()], { error: "Contenu SCORM invalide." }).optional()
}).strict();
var TeachingLessonCreateSchema = z16.object({
  kind: z16.enum(LESSON_KINDS, { error: "Nature de le\xE7on inconnue." }),
  title: required(200),
  orderIndex: z16.number({ error: "Ordre invalide." }).int().min(1).max(999).optional(),
  auditAccessible: z16.boolean({ error: "Acc\xE8s audit invalide." }).default(false),
  status: statusSchema.default("draft"),
  durationMinutes: z16.number({ error: "Dur\xE9e invalide." }).int().min(1).max(1440).default(15),
  contentBody: optional(2e4).default(""),
  documentTitle: optional(160).optional(),
  externalUrl: z16.string().trim().max(600, "Lien trop long.").optional(),
  webinarDate: z16.string().max(40).optional(),
  quiz: z16.unknown().optional()
}).strict();
var TeachingLessonPatchSchema = TeachingLessonCreateSchema.omit({ kind: true }).partial().strict();
var LessonMediaFromExistingSchema = z16.object({
  mediaId: z16.coerce.number({ error: "M\xE9dia invalide." }).int().positive()
}).strict();
var ProgramIdParams2 = z16.object({
  programId: z16.coerce.number({ error: "Formation invalide." }).int().positive()
});
var ModuleIdParams = z16.object({
  moduleId: z16.coerce.number({ error: "Module invalide." }).int().positive()
});
var LessonIdParams = z16.object({
  lessonId: z16.coerce.number({ error: "Le\xE7on invalide." }).int().positive()
});
var ScormIdParams = z16.object({
  packageId: z16.coerce.number({ error: "Contenu SCORM invalide." }).int().positive()
});
var isoDate3 = z16.coerce.date({ error: "Date invalide." });
var WebinarCreateSchema = z16.object({
  title: required(160),
  description: optional(2e3).default(""),
  startsAt: isoDate3,
  durationMinutes: z16.number({ error: "Dur\xE9e invalide." }).int().min(10).max(600).default(60),
  joinUrl: z16.string().trim().max(600, "Lien trop long.").refine(
    (value) => value === "" || /^https:\/\//i.test(value),
    "Un lien de classe virtuelle ne s\u2019ouvre qu\u2019en HTTPS."
  ).default(""),
  moduleId: PositiveId.optional()
}).strict();
var WebinarPatchSchema = z16.object({
  title: required(160).optional(),
  description: optional(2e3).optional(),
  startsAt: isoDate3.optional(),
  durationMinutes: z16.number({ error: "Dur\xE9e invalide." }).int().min(10).max(600).optional(),
  joinUrl: z16.string().trim().max(600, "Lien trop long.").refine(
    (value) => value === "" || /^https:\/\//i.test(value),
    "Un lien de classe virtuelle ne s\u2019ouvre qu\u2019en HTTPS."
  ).optional(),
  status: z16.enum(["scheduled", "live", "completed", "cancelled"], { error: "\xC9tat invalide." }).optional()
}).strict();
var WebinarIdParams = z16.object({
  webinarId: z16.coerce.number({ error: "Webinaire invalide." }).int().positive()
});
var ScormRuntimeSchema = z16.object({
  method: z16.enum(["get", "commit"], { error: "M\xE9thode inconnue." }),
  runtime: z16.record(z16.string(), z16.string().max(4096, "Valeur trop longue.")).optional()
}).strict();
var ScormPackageIdParams = z16.object({
  packageId: z16.coerce.number({ error: "Contenu SCORM invalide." }).int().positive()
});
var MessageSendSchema = z16.object({ body: required(2e3) }).strict();
var StudentIdParams = z16.object({
  studentId: z16.coerce.number({ error: "\xC9tudiant invalide." }).int().positive()
});

// server/lib/stream-tickets.ts
import crypto11 from "node:crypto";
var TICKET_TTL_SECONDS = 120;
var hmacOf = () => crypto11.createHmac("sha256", getSecrets().authSessionSecret);
var sign = (payload) => hmacOf().update(payload).digest("base64url");
function issueStreamTicket(mediaId, userId, sessionRef) {
  const exp = Math.floor(Date.now() / 1e3) + TICKET_TTL_SECONDS;
  const body = `stream.${mediaId}.${userId}.${sessionRef}.${exp}`;
  return { token: `${Buffer.from(body).toString("base64url")}.${sign(body)}`, expiresAt: new Date(exp * 1e3) };
}
function verifyStreamTicket(token) {
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const body = Buffer.from(token.slice(0, dot), "base64url").toString("utf8");
  const expected = sign(body);
  const given = token.slice(dot + 1);
  if (given.length !== expected.length || !crypto11.timingSafeEqual(Buffer.from(given), Buffer.from(expected))) {
    return null;
  }
  const parts = body.split(".");
  if (parts.length !== 5 || parts[0] !== "stream") return null;
  const [, media, user, sessionRef, exp] = parts ?? [];
  if (!media || !user || !sessionRef) return null;
  const expires = Number(exp);
  if (!Number.isInteger(expires) || expires * 1e3 < Date.now()) return null;
  return {
    kind: "stream",
    mediaId: Number(media),
    userId: Number(user),
    sessionRef,
    exp: expires
  };
}
function streamUrlOf(ticket) {
  return `${config.APP_URL}/api/lms/stream/${encodeURIComponent(ticket.token)}`;
}

// server/services/teaching.ts
init_programs();
init_lessons();
init_errors();
init_audit_log();
async function assertCanTeach(db, viewer, programId) {
  if (hasPermission(viewer.role, "courses:edit_all")) return;
  if (!hasPermission(viewer.role, "courses:edit_own")) throw forbidden();
  const member = await db.one("SELECT 1 FROM program_teachers WHERE program_id = $1 AND user_id = $2", [
    programId,
    viewer.id
  ]);
  if (!member) throw forbidden("Vous n\u2019\xEAtes pas de l\u2019\xE9quipe de cette formation.");
}
async function programOf2(db, programId) {
  const program = await findProgram(db, programId);
  if (!program) throw notFound("Formation introuvable.");
  return program;
}
async function moduleOf(db, moduleId) {
  const row = await db.one(
    "SELECT m.*, m.program_id FROM modules m WHERE m.id = $1",
    [moduleId]
  );
  if (!row) throw notFound("Module introuvable.");
  return row;
}
async function lessonById(db, lessonId) {
  const row = await db.one(
    `SELECT l.*, m.program_id FROM lessons l JOIN modules m ON m.id = l.module_id WHERE l.id = $1`,
    [lessonId]
  );
  if (!row) throw notFound("Le\xE7on introuvable.");
  return row;
}
function lessonDtoOf(row) {
  const quiz = Array.isArray(row.quiz_json) ? row.quiz_json : [];
  return {
    id: row.id,
    moduleId: row.module_id,
    orderIndex: row.order_index,
    title: row.title,
    kind: row.kind,
    durationMinutes: row.duration_minutes,
    auditAccessible: row.audit_accessible,
    status: row.status,
    contentBody: row.content_body,
    documentTitle: row.document_title,
    hasVideo: row.video_media_id !== null,
    hasDocument: row.document_media_id !== null,
    externalUrl: row.external_url,
    webinarDate: row.webinar_date,
    quizQuestionCount: quiz.length,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString()
  };
}
function moduleDtoOf(row, lessonsOfModule) {
  return {
    id: row.id,
    programId: row.program_id ?? 0,
    orderIndex: row.order_index,
    title: row.title,
    description: row.description,
    sequentialUnlock: row.sequential_unlock,
    scormPackageId: row.scorm_package_id,
    lessons: lessonsOfModule.map(lessonDtoOf)
  };
}
async function teachingProgram(db, viewer, programId) {
  await assertCanTeach(db, viewer, programId);
  const program = await programOf2(db, programId);
  const [modules, rows] = await Promise.all([listModules(db, programId), listLessons(db, programId)]);
  const byModule = /* @__PURE__ */ new Map();
  for (const row of rows) {
    const list2 = byModule.get(row.module_id) ?? [];
    list2.push(row);
    byModule.set(row.module_id, list2);
  }
  return {
    program: { id: program.id, code: program.code, title: program.title, type: program.type },
    modules: modules.map((module) => moduleDtoOf(module, byModule.get(module.id) ?? [])),
    orphanLessons: rows.filter((row) => !modules.some((module) => module.id === row.module_id)).map(lessonDtoOf)
  };
}
async function createModule(db, actor2, programId, input) {
  await assertCanTeach(db, actor2, programId);
  await programOf2(db, programId);
  const last = await db.one(
    "SELECT order_index FROM modules WHERE program_id = $1 ORDER BY order_index DESC LIMIT 1",
    [programId]
  );
  const row = await db.one(
    `INSERT INTO modules (program_id, order_index, title, description, sequential_unlock)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [programId, (last?.order_index ?? 0) + 1, input.title, input.description ?? "", input.sequentialUnlock ?? true]
  );
  if (!row) throw new Error("Module non cr\xE9\xE9.");
  await logAudit(db, {
    actorId: actor2.id,
    action: "module_created",
    targetType: "module",
    targetId: row.id,
    details: { programId, title: input.title },
    ip: actor2.ip
  });
  return moduleDtoOf(row, []);
}
async function updateModule(db, actor2, moduleId, input) {
  const row = await moduleOf(db, moduleId);
  await assertCanTeach(db, actor2, row.program_id);
  if (input.scormPackageId !== void 0 && input.scormPackageId !== null) {
    const pkg = await db.one(
      "SELECT program_id, module_id FROM scorm_packages WHERE id = $1",
      [input.scormPackageId]
    );
    if (!pkg) throw notFound("Contenu SCORM introuvable.");
    if (pkg.program_id !== row.program_id) throw badRequest("Ce contenu SCORM appartient \xE0 une autre formation.");
    if (pkg.module_id !== null && pkg.module_id !== moduleId) {
      throw conflict("Ce contenu SCORM est d\xE9j\xE0 attach\xE9 \xE0 un autre module.");
    }
  }
  const nextTitle = input.title ?? row.title;
  const nextDescription = input.description ?? row.description;
  const nextSequential = input.sequentialUnlock ?? row.sequential_unlock;
  const nextScorm = input.scormPackageId === void 0 ? row.scorm_package_id : input.scormPackageId;
  await db.execute(
    `UPDATE modules SET title = $2, description = $3, sequential_unlock = $4, scorm_package_id = $5,
       updated_at = now() WHERE id = $1`,
    [row.id, nextTitle, nextDescription, nextSequential, nextScorm]
  );
  if (input.scormPackageId !== void 0 && input.scormPackageId !== null) {
    await db.execute("UPDATE scorm_packages SET module_id = $2 WHERE id = $1", [input.scormPackageId, row.id]);
  }
  if (input.scormPackageId === null && row.scorm_package_id) {
    await db.execute("UPDATE scorm_packages SET module_id = NULL WHERE id = $1", [row.scorm_package_id]);
  }
  const lessonsOfModule = (await listLessons(db, row.program_id)).filter(
    (lesson2) => lesson2.module_id === row.id
  );
  const fresh = await moduleOf(db, row.id);
  return moduleDtoOf({ ...fresh, program_id: row.program_id }, lessonsOfModule);
}
async function deleteModule(db, actor2, moduleId) {
  const row = await moduleOf(db, moduleId);
  await assertCanTeach(db, actor2, row.program_id);
  const count = await db.one("SELECT COUNT(*)::int AS count FROM lessons WHERE module_id = $1", [
    moduleId
  ]);
  if ((count?.count ?? 0) > 0) {
    throw conflict("Ce module contient des le\xE7ons : videz-le avant de le supprimer.");
  }
  await db.execute("UPDATE modules SET scorm_package_id = NULL WHERE id = $1 AND scorm_package_id IS NOT NULL", [
    row.id
  ]);
  await db.execute("DELETE FROM modules WHERE id = $1", [row.id]);
}
var LESSON_KINDS2 = /* @__PURE__ */ new Set(["video", "document", "webinar", "quiz", "text", "link"]);
async function createLesson(db, actor2, moduleId, input) {
  const module = await moduleOf(db, moduleId);
  await assertCanTeach(db, actor2, module.program_id);
  if (!LESSON_KINDS2.has(input.kind)) throw badRequest("Nature de le\xE7on inconnue.");
  if (input.quiz !== void 0) validateQuiz(input.quiz);
  const last = await db.one(
    "SELECT order_index FROM lessons WHERE module_id = $1 ORDER BY order_index DESC LIMIT 1",
    [moduleId]
  );
  const row = await db.one(
    `INSERT INTO lessons (module_id, order_index, title, kind, duration_minutes, audit_accessible, status,
       content_body, document_title, external_url, webinar_date, quiz_json)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb) RETURNING *`,
    [
      moduleId,
      input.orderIndex ?? (last?.order_index ?? 0) + 1,
      input.title,
      input.kind,
      input.durationMinutes ?? 15,
      input.auditAccessible ?? false,
      input.status ?? "draft",
      input.contentBody ?? "",
      input.documentTitle ?? null,
      input.externalUrl ?? null,
      input.webinarDate ?? null,
      input.quiz !== void 0 ? JSON.stringify(input.quiz) : null
    ]
  );
  if (!row) throw new Error("Le\xE7on non cr\xE9\xE9e.");
  await logAudit(db, {
    actorId: actor2.id,
    action: "lesson_created",
    targetType: "lesson",
    targetId: row.id,
    details: { moduleId, kind: input.kind, status: input.status ?? "draft" },
    ip: actor2.ip
  });
  return lessonDtoOf({ ...row, program_id: module.program_id });
}
async function updateLesson(db, actor2, lessonId, input) {
  const row = await lessonById(db, lessonId);
  await assertCanTeach(db, actor2, row.program_id);
  if (input.quiz !== void 0) validateQuiz(input.quiz);
  const next = {
    title: input.title ?? row.title,
    orderIndex: input.orderIndex ?? row.order_index,
    auditAccessible: input.auditAccessible ?? row.audit_accessible,
    status: input.status ?? row.status,
    durationMinutes: input.durationMinutes ?? row.duration_minutes,
    contentBody: input.contentBody ?? row.content_body,
    documentTitle: input.documentTitle ?? row.document_title,
    externalUrl: input.externalUrl ?? row.external_url,
    webinarDate: input.webinarDate ?? row.webinar_date,
    quizJson: input.quiz !== void 0 ? JSON.stringify(input.quiz) : row.quiz_json
  };
  if (input.externalUrl !== void 0 && input.externalUrl !== "" && !/^https:\/\//i.test(input.externalUrl)) {
    throw badRequest("Un lien externe ne s\u2019ouvre qu\u2019en HTTPS.");
  }
  await db.execute(
    `UPDATE lessons SET title = $2, order_index = $3, audit_accessible = $4, status = $5, duration_minutes = $6,
       content_body = $7, document_title = $8, external_url = $9, webinar_date = $10, quiz_json = $11::jsonb,
       updated_at = now() WHERE id = $1`,
    [
      row.id,
      next.title,
      next.orderIndex,
      next.auditAccessible,
      next.status,
      next.durationMinutes,
      next.contentBody,
      next.documentTitle,
      next.externalUrl,
      next.webinarDate,
      typeof next.quizJson === "string" ? next.quizJson : JSON.stringify(next.quizJson ?? null)
    ]
  );
  return lessonDtoOf(await lessonById(db, lessonId));
}
async function deleteLesson(db, actor2, lessonId) {
  const row = await lessonById(db, lessonId);
  await assertCanTeach(db, actor2, row.program_id);
  await db.tx(async (tx) => {
    await tx.execute("DELETE FROM lesson_completions WHERE lesson_id = $1", [row.id]);
    await tx.execute("DELETE FROM quiz_attempts WHERE lesson_id = $1", [row.id]);
    await tx.execute("DELETE FROM attendance_sessions WHERE lesson_id = $1", [row.id]);
    await tx.execute("DELETE FROM lessons WHERE id = $1", [row.id]);
    await logAudit(tx, {
      actorId: actor2.id,
      action: "lesson_deleted",
      targetType: "lesson",
      targetId: row.id,
      details: { title: row.title, programId: row.program_id },
      ip: actor2.ip
    });
  });
}
var QUIZ_SCHEMA = {
  question: "string",
  options: "array",
  correctIndex: "number",
  explanation: "string",
  id: "string"
};
function validateQuiz(value) {
  if (!Array.isArray(value)) throw badRequest("Une auto-\xE9valuation est une liste de questions.");
  if (value.length === 0) throw badRequest("Une auto-\xE9valuation demande au moins une question.");
  if (value.length > 50) throw badRequest("Une auto-\xE9valuation compte au plus 50 questions.");
  value.forEach((question, index) => {
    if (typeof question !== "object" || question === null) {
      throw badRequest(`Question ${index + 1} : mal form\xE9e.`);
    }
    const record = question;
    for (const field of Object.keys(QUIZ_SCHEMA)) {
      if (record[field] === void 0) throw badRequest(`Question ${index + 1} : champ \xAB ${field} \xBB manquant.`);
    }
    if (typeof record.question !== "string" || record.question.trim().length === 0 || record.question.length > 500) {
      throw badRequest(`Question ${index + 1} : \xE9nonc\xE9 requis (500 caract\xE8res au plus).`);
    }
    if (!Array.isArray(record.options) || record.options.length < 2 || record.options.length > 8 || !record.options.every((option) => typeof option === "string" && option.length > 0 && option.length <= 200)) {
      throw badRequest(`Question ${index + 1} : deux \xE0 huit options, de 200 caract\xE8res au plus chacune.`);
    }
    const correct = record.correctIndex;
    if (typeof correct !== "number" || !Number.isInteger(correct) || correct < 0 || correct >= record.options.length) {
      throw badRequest(`Question ${index + 1} : l'option correcte doit d\xE9signer une des options.`);
    }
    if (typeof record.explanation !== "string" || record.explanation.length > 1e3) {
      throw badRequest(`Question ${index + 1} : explication requise (1 000 caract\xE8res au plus).`);
    }
    if (typeof record.id !== "string" || record.id.length === 0 || record.id.length > 60) {
      throw badRequest(`Question ${index + 1} : identifiant requis (60 caract\xE8res au plus).`);
    }
  });
}
async function attachLessonMedia(db, actor2, lessonId, which, file) {
  const row = await lessonById(db, lessonId);
  await assertCanTeach(db, actor2, row.program_id);
  const sniffed = await sniffFileType(file.buffer);
  const limit = which === "video" ? UPLOAD_LIMITS.video : UPLOAD_LIMITS.lessonDocument;
  if (file.buffer.byteLength > limit) {
    throw badRequest(`Fichier trop volumineux : ${Math.round(limit / (1024 * 1024))} Mo au maximum.`);
  }
  const expected = { video: ["mp4"], document: ["pdf"] };
  if (!sniffed || !expected[which].includes(sniffed)) {
    throw badRequest(
      which === "video" ? "Ce fichier n\u2019est pas une vid\xE9o MP4 (d\xE9termin\xE9 d\u2019apr\xE8s son contenu, pas son nom)." : "Ce fichier n\u2019est pas un document PDF (d\xE9termin\xE9 d\u2019apr\xE8s son contenu, pas son nom)."
    );
  }
  const previousId = which === "video" ? row.video_media_id : row.document_media_id;
  const media = await storeEncrypted(db, {
    kind: which === "video" ? "video" : "document",
    ownerId: actor2.id,
    originalName: file.originalName,
    mime: which === "video" ? "video/mp4" : "application/pdf",
    buffer: file.buffer,
    metadata: { document: which === "video" ? "lesson_video" : "lesson_document", lessonId: row.id }
  });
  await db.execute(
    which === "video" ? "UPDATE lessons SET video_media_id = $2, updated_at = now() WHERE id = $1" : "UPDATE lessons SET document_media_id = $2, document_title = $3, updated_at = now() WHERE id = $1",
    which === "video" ? [row.id, media.id] : [row.id, media.id, row.document_title ?? file.originalName.slice(0, 160)]
  );
  if (previousId) await deleteMedia(db, previousId);
  await logAudit(db, {
    actorId: actor2.id,
    action: which === "video" ? "lesson_video_attached" : "lesson_document_attached",
    targetType: "lesson",
    targetId: row.id,
    details: { mediaId: media.id, bytes: file.buffer.byteLength },
    ip: actor2.ip
  });
  return lessonDtoOf(await lessonById(db, lessonId));
}
async function attachLessonMediaFromExisting(db, actor2, lessonId, which, mediaId) {
  const row = await lessonById(db, lessonId);
  await assertCanTeach(db, actor2, row.program_id);
  const media = await findMedia(db, mediaId);
  if (!media || media.status !== "ready") throw notFound("M\xE9dia introuvable ou incomplet.");
  if (media.owner_id !== actor2.id) throw forbidden("Ce m\xE9dia n\u2019a pas \xE9t\xE9 t\xE9l\xE9vers\xE9 par votre compte.");
  if (media.kind !== which) {
    throw badRequest(
      which === "video" ? "Ce m\xE9dia n\u2019est pas une vid\xE9o (nature du fichier t\xE9l\xE9vers\xE9 inattendue)." : "Ce m\xE9dia n\u2019est pas un document (nature du fichier t\xE9l\xE9vers\xE9 inattendue)."
    );
  }
  const previousId = which === "video" ? row.video_media_id : row.document_media_id;
  await db.execute(
    which === "video" ? "UPDATE lessons SET video_media_id = $2, updated_at = now() WHERE id = $1" : "UPDATE lessons SET document_media_id = $2, document_title = $3, updated_at = now() WHERE id = $1",
    which === "video" ? [row.id, media.id] : [row.id, media.id, row.document_title ?? media.original_name.slice(0, 160)]
  );
  if (previousId) await deleteMedia(db, previousId);
  await logAudit(db, {
    actorId: actor2.id,
    action: which === "video" ? "lesson_video_attached" : "lesson_document_attached",
    targetType: "lesson",
    targetId: row.id,
    details: { mediaId: media.id, bytes: media.size_bytes },
    ip: actor2.ip
  });
  return lessonDtoOf(await lessonById(db, lessonId));
}
async function streamTicketFor(db, viewer, lessonId) {
  const { resolveLessonContext: resolveLessonContext2, assertLessonUnlocked: assertLessonUnlocked2 } = await Promise.resolve().then(() => (init_room(), room_exports));
  const context = await resolveLessonContext2(db, viewer, lessonId);
  assertLessonUnlocked2(context);
  const row = context.lesson;
  if (!row.video_media_id) throw notFound("Cette le\xE7on n\u2019a pas de vid\xE9o.");
  const ticket = issueStreamTicket(row.video_media_id, viewer.id, sessionRefOf(viewer));
  return {
    url: streamUrlOf(ticket),
    expiresAt: ticket.expiresAt.toISOString(),
    watermark: `${viewer.firstName} ${viewer.lastName} \xB7 ${viewer.email}`
  };
}
var sessionRefOf = (viewer) => viewer.sessionId ? String(viewer.sessionId) : "0";

// server/services/scorm.ts
import fs4 from "node:fs";
import os2 from "node:os";
import path5 from "node:path";
import AdmZip from "adm-zip";

// server/db/repositories/content.ts
function insertWebinar(db, row) {
  return db.one(
    `INSERT INTO webinars (program_id, module_id, title, description, starts_at, duration_minutes, join_url, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [
      row.program_id,
      row.module_id ?? null,
      row.title,
      row.description ?? "",
      row.starts_at,
      row.duration_minutes,
      row.join_url ?? "",
      row.created_by ?? null
    ]
  );
}
function findWebinar(db, id) {
  return db.one("SELECT * FROM webinars WHERE id = $1", [id]);
}
function lockWebinar(tx, id) {
  return tx.one("SELECT * FROM webinars WHERE id = $1 FOR UPDATE", [id]);
}
function listWebinarsOfProgram(db, programId) {
  return db.many("SELECT * FROM webinars WHERE program_id = $1 ORDER BY starts_at ASC, id ASC", [
    programId
  ]);
}
function insertScormPackage(db, row) {
  return db.one(
    `INSERT INTO scorm_packages (program_id, media_id, original_name, title, version, launch_url, items_json, uploaded_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8) RETURNING *`,
    [
      row.program_id,
      row.media_id,
      row.original_name,
      row.title,
      row.version,
      row.launch_url,
      JSON.stringify(row.items_json ?? []),
      row.uploaded_by ?? null
    ]
  );
}
function findScormPackage(db, id) {
  return db.one("SELECT * FROM scorm_packages WHERE id = $1", [id]);
}
function findScormAttempt(db, packageId, userId) {
  return db.one("SELECT * FROM scorm_attempts WHERE package_id = $1 AND user_id = $2", [
    packageId,
    userId
  ]);
}
function lockScormAttempt(tx, packageId, userId) {
  return tx.one("SELECT * FROM scorm_attempts WHERE package_id = $1 AND user_id = $2 FOR UPDATE", [
    packageId,
    userId
  ]);
}
function upsertScormAttempt(tx, packageId, userId, enrollmentId) {
  return tx.one(
    `INSERT INTO scorm_attempts (package_id, user_id, enrollment_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (package_id, user_id) DO UPDATE SET last_access_at = now()
     RETURNING *`,
    [packageId, userId, enrollmentId]
  );
}
function saveScormRuntime(tx, packageId, userId, runtime, status3, scorePercent) {
  void tx.execute(
    `UPDATE scorm_attempts SET runtime_json = $3::jsonb, status = $4, score_percent = $5, last_access_at = now()
     WHERE package_id = $1 AND user_id = $2`,
    [packageId, userId, JSON.stringify(runtime), status3, scorePercent]
  );
  return Promise.resolve();
}
function listScormAttempts(db, packageId) {
  return db.many(
    `SELECT a.*, u.first_name AS student_first_name, u.last_name AS student_last_name,
            u.anonymized_at AS student_anonymized_at
     FROM scorm_attempts a JOIN users u ON u.id = a.user_id
     WHERE a.package_id = $1 ORDER BY a.last_access_at DESC, a.id DESC`,
    [packageId]
  );
}
function findConversation(db, programId, studentId) {
  return db.one("SELECT * FROM conversations WHERE program_id = $1 AND student_id = $2", [
    programId,
    studentId
  ]);
}
function insertConversation(db, programId, studentId) {
  return db.one("INSERT INTO conversations (program_id, student_id) VALUES ($1, $2) RETURNING *", [
    programId,
    studentId
  ]);
}
function insertMessage(db, conversationId, senderId, body) {
  return db.one(`INSERT INTO messages (conversation_id, sender_id, body) VALUES ($1, $2, $3) RETURNING *`, [
    conversationId,
    senderId,
    body
  ]);
}
function touchConversation(db, conversationId) {
  void db.execute("UPDATE conversations SET last_message_at = now() WHERE id = $1", [conversationId]);
  return Promise.resolve();
}
function lockConversation(tx, id) {
  return tx.one("SELECT * FROM conversations WHERE id = $1 FOR UPDATE", [id]);
}
function listMessages(db, conversationId, limit = 200) {
  return db.many(
    `SELECT * FROM (
       SELECT * FROM messages WHERE conversation_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2
     ) recent ORDER BY created_at ASC, id ASC`,
    [conversationId, limit]
  );
}
function markConversationRead(db, conversationId, readerId) {
  return db.execute(
    `UPDATE messages SET read_at = now()
     WHERE conversation_id = $1 AND sender_id <> $2 AND read_at IS NULL`,
    [conversationId, readerId]
  ).then((result) => result.rowCount ?? 0);
}
function listConversationsOfStudent(db, studentId) {
  return db.many(
    `SELECT c.*, p.title AS program_title, p.code AS program_code,
            (SELECT COUNT(*)::int FROM messages m WHERE m.conversation_id = c.id AND m.sender_id <> $1 AND m.read_at IS NULL) AS unread_count,
            '' AS student_first_name, '' AS student_last_name, NULL::timestamptz AS student_anonymized_at, NULL::text AS student_email
     FROM conversations c JOIN programs p ON p.id = c.program_id
     WHERE c.student_id = $1
     ORDER BY c.last_message_at DESC, c.id DESC`,
    [studentId]
  );
}
function listConversationsOfProgram(db, programId) {
  return db.many(
    `SELECT c.*, p.title AS program_title, p.code AS program_code,
            (SELECT COUNT(*)::int FROM messages m WHERE m.conversation_id = c.id AND m.sender_id = c.student_id AND m.read_at IS NULL) AS unread_count,
            u.first_name AS student_first_name, u.last_name AS student_last_name,
            u.anonymized_at AS student_anonymized_at, u.email AS student_email
     FROM conversations c
     JOIN programs p ON p.id = c.program_id
     JOIN users u ON u.id = c.student_id
     WHERE c.program_id = $1
     ORDER BY c.last_message_at DESC, c.id DESC`,
    [programId]
  );
}

// server/services/scorm.ts
init_errors();
init_serializers();
var MAX_ENTRIES = 4e3;
var MAX_TOTAL_BYTES = 400 * 1024 * 1024;
var MAX_FILE_BYTES = 100 * 1024 * 1024;
var MAX_SUSPEND_DATA = 4096;
var SCORM_DIR = (packageId) => path5.join("scorm", String(packageId));
var deployedRoot = (packageId) => isBlobStorage() ? path5.join(os2.tmpdir(), "universite-valmont", "scorm", String(packageId)) : dataPath(SCORM_DIR(packageId));
var tagText = (xml, tag) => {
  const match = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i").exec(xml);
  return (match?.[1] ?? "").trim();
};
var attr = (element, name) => {
  const match = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, "i").exec(element);
  return match?.[1] ?? null;
};
var attrNS = (element, localName) => {
  const match = new RegExp(`\\b[\\w.-]+:${localName}\\s*=\\s*"([^"]*)"`, "i").exec(element);
  return match?.[1] ?? null;
};
function parseManifest(xml) {
  const is2004 = /imscp_v1p1/.test(xml) && /(?:adlcp_v1p3|adlcp_v1p2S)/.test(xml);
  const version = is2004 ? "2004" : "1.2";
  if (!/<manifest[\s>]/i.test(xml))
    throw badRequest("Ce fichier n\u2019est pas un contenu SCORM : manifeste imsmanifest.xml absent ou vide.");
  const resources = [...xml.matchAll(/<resource\b[^>]*>[\s\S]*?<\/resource>|<resource\b[^>]*\/>/gi)].map(
    (match) => match[0]
  );
  if (resources.length === 0) throw badRequest("Manifeste SCORM sans ressource : aucune mati\xE8re \xE0 lancer.");
  const byIdentifier = /* @__PURE__ */ new Map();
  for (const resource of resources) {
    const identifier = attr(resource, "identifier");
    if (identifier) byIdentifier.set(identifier, resource);
  }
  const launchOf = (resource) => attr(resource, "href") ?? /<file\b[^>]*href="([^"]*)"/i.exec(resource)?.[1] ?? null;
  let launchUrl = null;
  for (const resource of resources) {
    if ((attrNS(resource, "scormtype") ?? attrNS(resource, "scormType")) === "sco") {
      launchUrl = launchOf(resource);
      if (launchUrl) break;
    }
  }
  launchUrl ??= resources.map(launchOf).find((href) => Boolean(href)) ?? null;
  if (!launchUrl) throw badRequest("Manifeste SCORM sans adresse de lancement.");
  const orgXml = tagText(xml, "organization") || xml;
  const items = [...orgXml.matchAll(/<item\b[^>]*>[\s\S]*?<\/item>|<item\b[^>]*\/>/gi)].flatMap((match) => {
    const element = match[0];
    const title = tagText(element, "title") || attr(element, "identifier") || "\xC9l\xE9ment";
    const ref = attr(element, "identifierref");
    const href = ref ? launchOf(byIdentifier.get(ref) ?? "") : null;
    return [{ title, href }];
  });
  const manifestTitle = tagText(xml, "title") || tagText(orgXml, "title");
  return { version, title: manifestTitle || "Contenu SCORM", launchUrl, items };
}
function deploy(zipPath, packageId) {
  const zip = new AdmZip(zipPath);
  const entries = zip.getEntries();
  if (entries.length === 0) throw badRequest("Archive vide : aucun contenu SCORM \xE0 d\xE9ployer.");
  if (entries.length > MAX_ENTRIES) throw badRequest(`Archive trop fournie : ${MAX_ENTRIES} fichiers au plus.`);
  let total = 0;
  const root = path5.resolve(deployedRoot(packageId));
  for (const entry of entries) {
    const name = entry.entryName.replace(/\\/g, "/");
    if (path5.isAbsolute(name) || name.split("/").includes("..")) {
      throw badRequest("Archive refus\xE9e : un de ses fichiers sortirait du dossier du contenu.");
    }
    if (entry.isDirectory) continue;
    const size = entry.header.size;
    total += size;
    if (total > MAX_TOTAL_BYTES) throw badRequest("Archive trop lourde une fois d\xE9comprim\xE9e.");
    if (size > MAX_FILE_BYTES) throw badRequest(`Fichier trop lourd dans l'archive : ${name}`);
    const target = path5.resolve(root, name);
    if (target !== root && !target.startsWith(root + path5.sep)) {
      throw badRequest("Archive refus\xE9e : un de ses fichiers sortirait du dossier du contenu.");
    }
    fs4.mkdirSync(path5.dirname(target), { recursive: true });
    fs4.writeFileSync(target, entry.getData(), { mode: 384 });
  }
  if (!fs4.existsSync(path5.join(root, "imsmanifest.xml"))) {
    throw badRequest(
      "Ce fichier n\u2019est pas un contenu SCORM : manifeste imsmanifest.xml absent \xE0 la racine de l\u2019archive."
    );
  }
}
async function uploadScormPackage(db, input) {
  const manifestName = findManifestName(input.file.buffer);
  if (!manifestName) {
    throw badRequest(
      "Ce fichier n\u2019est pas un contenu SCORM : manifeste imsmanifest.xml absent \xE0 la racine de l\u2019archive."
    );
  }
  const zip = new AdmZip(input.file.buffer);
  const manifest = parseManifest(zip.readAsText(manifestName) ?? "");
  const media = await storeEncrypted(db, {
    kind: "scorm",
    ownerId: input.uploadedBy,
    originalName: input.file.originalName,
    mime: "application/zip",
    buffer: input.file.buffer,
    metadata: { document: "scorm_package", title: manifest.title, version: manifest.version }
  });
  const row = await insertScormPackage(db, {
    program_id: input.programId,
    media_id: media.id,
    original_name: input.file.originalName,
    title: manifest.title,
    version: manifest.version,
    launch_url: manifest.launchUrl,
    items_json: manifest.items,
    uploaded_by: input.uploadedBy
  });
  deploy(input.file.buffer, row.id);
  return row;
}
async function createPackageFromMedia(db, input) {
  const media = await readEncrypted(db, input.mediaId);
  if (!media) throw notFound("M\xE9dia introuvable.");
  const manifestName = findManifestName(media.buffer);
  if (!manifestName) {
    throw badRequest(
      "Ce fichier n\u2019est pas un contenu SCORM : manifeste imsmanifest.xml absent \xE0 la racine de l\u2019archive."
    );
  }
  const manifest = parseManifest(new AdmZip(media.buffer).readAsText(manifestName) ?? "");
  const row = await insertScormPackage(db, {
    program_id: input.programId,
    media_id: input.mediaId,
    original_name: input.originalName,
    title: input.title,
    version: manifest.version,
    launch_url: manifest.launchUrl,
    items_json: manifest.items,
    uploaded_by: input.ownerId
  });
  deploy(media.buffer, row.id);
  return row;
}
var findManifestName = (buffer) => {
  const zip = new AdmZip(buffer);
  const entry = zip.getEntry("imsmanifest.xml");
  return entry && !entry.isDirectory ? "imsmanifest.xml" : null;
};
async function deleteScormPackage(db, packageId) {
  const row = await findScormPackage(db, packageId);
  if (!row) throw notFound("Contenu SCORM introuvable.");
  if (row.module_id) throw badRequest("Ce contenu est attach\xE9 \xE0 un module : d\xE9tachez-le d\u2019abord.");
  await db.execute("DELETE FROM scorm_packages WHERE id = $1", [packageId]);
  await fs4.promises.rm(deployedRoot(packageId), { recursive: true, force: true });
}
var materializing = /* @__PURE__ */ new Map();
async function materializePackage(db, packageId) {
  const pending = materializing.get(packageId);
  if (pending) return pending;
  const promise = (async () => {
    const row = await findScormPackage(db, packageId);
    if (!row) return;
    const media = await readEncrypted(db, row.media_id);
    if (media) deploy(media.buffer, packageId);
  })();
  materializing.set(packageId, promise);
  try {
    await promise;
  } finally {
    materializing.delete(packageId);
  }
}
async function deployedFile(db, packageId, relativePath) {
  const root = path5.resolve(deployedRoot(packageId));
  const target = path5.resolve(root, relativePath);
  if (target !== root && !target.startsWith(root + path5.sep)) return null;
  if (!fs4.existsSync(target) && isBlobStorage()) await materializePackage(db, packageId);
  if (!fs4.existsSync(target) || !fs4.statSync(target).isFile()) return null;
  return fs4.readFileSync(target);
}
var MIME_BY_EXTENSION = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf"
};
function mimeOfName(name) {
  return MIME_BY_EXTENSION[path5.extname(name).toLowerCase()] ?? "application/octet-stream";
}
function toPackageDto(row) {
  const items = Array.isArray(row.items_json) ? row.items_json : [];
  return {
    id: row.id,
    programId: row.program_id,
    title: row.title,
    version: row.version,
    originalName: row.original_name,
    launchUrl: row.launch_url,
    itemCount: items.length,
    moduleId: row.module_id,
    uploadedBy: row.uploaded_by,
    createdAt: row.created_at.toISOString()
  };
}
var STATUSES = /* @__PURE__ */ new Set(["incomplete", "completed", "passed", "failed"]);
var defaultRuntime = () => ({
  "cmi.core.lesson_status": "not attempted",
  "cmi.core.score.raw": "",
  "cmi.core.lesson_location": "",
  "cmi.core.exit": "",
  "cmi.suspend_data": ""
});
var defaultScormRuntime = defaultRuntime;
var SETTABLE = new Set(Object.keys(defaultRuntime()));
function normalizeRuntimeOf(value) {
  const source = typeof value === "object" && value !== null ? value : {};
  return Object.fromEntries(
    Object.entries(source).filter(([, v]) => typeof v === "string").map(([k, v]) => [k, v.slice(0, MAX_SUSPEND_DATA)])
  );
}
function runtimeApply(runtime, key2, value) {
  if (!SETTABLE.has(key2)) return { ok: false, errorCode: "401" };
  const trimmed = value.slice(0, MAX_SUSPEND_DATA);
  if (key2 === "cmi.core.lesson_status" && !STATUSES.has(trimmed) && trimmed !== "not attempted") {
    return { ok: false, errorCode: "406" };
  }
  if (key2 === "cmi.core.score.raw" && trimmed !== "") {
    const score = Number(trimmed);
    if (!Number.isFinite(score) || score < 0 || score > 100) return { ok: false, errorCode: "406" };
  }
  runtime[key2] = trimmed;
  return { ok: true, errorCode: "0" };
}
var CLOSED = /* @__PURE__ */ new Set(["completed", "passed", "failed"]);
function outcomeOf(runtime) {
  const declared = runtime["cmi.core.lesson_status"] ?? "not attempted";
  const rawScore = Number(runtime["cmi.core.score.raw"]);
  const scorePercent = Number.isFinite(rawScore) && runtime["cmi.core.score.raw"] !== "" ? rawScore : null;
  const status3 = CLOSED.has(declared) ? declared === "failed" ? "failed" : "completed" : declared === "not attempted" ? "incomplete" : "incomplete";
  return { status: status3, scorePercent };
}
var attemptStudentName = (row) => displayName({
  first_name: row.student_first_name,
  last_name: row.student_last_name,
  anonymized_at: row.student_anonymized_at
});
async function listScormAttemptsOf(db, packageId) {
  const rows = await listScormAttempts(db, packageId);
  return rows.map((row) => ({
    userId: row.user_id,
    studentName: attemptStudentName(row),
    status: row.status,
    scorePercent: row.score_percent === null ? null : Number(row.score_percent),
    lastAccessAt: row.last_access_at.toISOString()
  }));
}
async function findScormLaunchContext(db, packageId) {
  const row = await findScormPackage(db, packageId);
  if (!row) return null;
  return { program_id: row.program_id, launch_url: row.launch_url, title: row.title, version: row.version };
}
var escapeHtml2 = (value) => value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
function buildLaunchHtml(input) {
  const api = input.version === "2004" ? "API_1484_11" : "API";
  const statusKey = input.version === "2004" ? "cmi.completion_status" : "cmi.core.lesson_status";
  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<title>${escapeHtml2(input.title)}</title>
<style>
  html, body { margin: 0; height: 100%; background: #114B36; }
  .frame { position: absolute; inset: 0; bottom: 28px; border: 0; width: 100%; height: calc(100% - 28px); background: #fff; }
  .mark { position: fixed; left: 0; right: 0; bottom: 0; height: 28px; display: flex;
          align-items: center; justify-content: center; color: #D5E3DB; font: 12px Arial, sans-serif;
          background: #114B36; user-select: none; pointer-events: none; }
</style>
</head>
<body>
<iframe class="frame" id="sco" src="${escapeHtml2(input.baseUrl + "/files/" + input.launchUrl)}" title="Contenu SCORM"></iframe>
<div class="mark">${escapeHtml2(input.watermark)}</div>
<script>
(function () {
  var state = {};
  var pending = false;
  var BASE = ${JSON.stringify(input.baseUrl)};
  function callRuntime(body) {
    return fetch(BASE + '/runtime', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-csrf-token': ${JSON.stringify(input.csrfToken)} },
      credentials: 'same-origin',
      body: JSON.stringify(body)
    }).then(function (response) { return response.json(); });
  }
  callRuntime({ method: 'get' }).then(function (result) {
    for (var key in (result.runtime || {})) state[key] = result.runtime[key];
  });
  function commit() {
    if (pending) return;
    pending = true;
    setTimeout(function () {
      pending = false;
      callRuntime({ method: 'commit', runtime: state });
    }, 400);
  }
  window[${JSON.stringify(api)}] = {
    LMSInitialize: function () { return 'true'; },
    LMSFinish: function () { callRuntime({ method: 'commit', runtime: state }); return 'true'; },
    LMSGetValue: function (key) { return state[key] === undefined ? '' : state[key]; },
    LMSSetValue: function (key, value) {
      state[key] = String(value);
      // Le statut vu de 2004 s'\xE9crit dans la cl\xE9 commune du mod\xE8le de la plateforme.
      if (key === ${JSON.stringify(statusKey)}) state['cmi.core.lesson_status'] = String(value);
      commit();
      return 'true';
    },
    LMSCommit: function () { callRuntime({ method: 'commit', runtime: state }); return 'true'; },
    LMSGetLastError: function () { return '0'; },
    LMSGetErrorString: function () { return 'No error'; },
    LMSGetDiagnostic: function () { return ''; }
  };
})();
</script>
</body>
</html>`;
}

// server/services/webinars.ts
init_errors();
init_audit_log();
var JOIN_WINDOW_MINUTES = 15;
function toWebinarDto(row) {
  return {
    id: row.id,
    programId: row.program_id,
    moduleId: row.module_id,
    title: row.title,
    description: row.description,
    startsAt: row.starts_at.toISOString(),
    durationMinutes: row.duration_minutes,
    joinUrl: row.join_url,
    status: row.status,
    hasRecording: row.recording_media_id !== null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString()
  };
}
var toStudentDto = (row, viewer) => {
  const joinOpensAt = new Date(row.starts_at.getTime() - JOIN_WINDOW_MINUTES * 6e4);
  const joinable = row.status === "scheduled" || row.status === "live";
  const revealed = joinable && joinOpensAt.getTime() <= Date.now();
  const recording = row.status === "completed" && row.recording_media_id ? (() => {
    const ticket = issueStreamTicket(row.recording_media_id, viewer.id, String(viewer.sessionId ?? 0));
    return {
      url: streamUrlOf(ticket),
      expiresAt: ticket.expiresAt.toISOString(),
      watermark: `${viewer.firstName} ${viewer.lastName} \xB7 ${viewer.email}`
    };
  })() : null;
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    startsAt: row.starts_at.toISOString(),
    durationMinutes: row.duration_minutes,
    status: row.status,
    joinUrl: revealed ? row.join_url : null,
    joinOpensAt: joinOpensAt.toISOString(),
    recording
  };
};
async function createWebinar(db, actor2, programId, input) {
  if (input.startsAt.getTime() <= Date.now()) {
    throw badRequest("Un webinaire se planifie dans l\u2019avenir.");
  }
  if (input.moduleId !== void 0) {
    const module = await db.one("SELECT program_id FROM modules WHERE id = $1", [input.moduleId]);
    if (!module) throw notFound("Module introuvable.");
  }
  const row = await insertWebinar(db, {
    program_id: programId,
    module_id: input.moduleId ?? null,
    title: input.title,
    description: input.description,
    starts_at: input.startsAt,
    duration_minutes: input.durationMinutes,
    join_url: input.joinUrl,
    created_by: actor2.id
  });
  await logAudit(db, {
    actorId: actor2.id,
    action: "webinar_created",
    targetType: "webinar",
    targetId: row.id,
    details: { programId, title: input.title, startsAt: input.startsAt.toISOString() },
    ip: actor2.ip
  });
  return toWebinarDto(row);
}
async function updateWebinar(db, actor2, webinarId, input) {
  const updated = await db.tx(async (tx) => {
    const row = await lockWebinar(tx, webinarId);
    if (!row) throw notFound("Webinaire introuvable.");
    const nextStatus = input.status ?? row.status;
    if (nextStatus !== row.status && !canTransition(row.status, nextStatus)) {
      throw conflict(`Un webinaire ${row.status} ne passe pas \xE0 ${nextStatus}.`);
    }
    if (input.startsAt !== void 0 && row.status === "scheduled" && input.startsAt.getTime() <= Date.now()) {
      throw badRequest("Un webinaire se planifie dans l\u2019avenir.");
    }
    if (nextStatus === "completed" && row.recording_media_id === null && input.status === "completed") {
      throw badRequest("D\xE9posez l\u2019enregistrement pour cl\xF4turer un webinaire.");
    }
    await tx.execute(
      `UPDATE webinars SET title = $2, description = $3, starts_at = $4, duration_minutes = $5, join_url = $6,
         status = $7, updated_at = now() WHERE id = $1`,
      [
        row.id,
        input.title ?? row.title,
        input.description ?? row.description,
        input.startsAt ?? row.starts_at,
        input.durationMinutes ?? row.duration_minutes,
        input.joinUrl ?? row.join_url,
        nextStatus
      ]
    );
    const fresh = await findWebinar(tx, webinarId);
    if (!fresh) throw new Error("Webinaire modifi\xE9 mais introuvable.");
    return fresh;
  });
  await logAudit(db, {
    actorId: actor2.id,
    action: "webinar_updated",
    targetType: "webinar",
    targetId: webinarId,
    details: { status: updated.status, title: updated.title },
    ip: actor2.ip
  });
  return toWebinarDto(updated);
}
function canTransition(from, to) {
  return from === "scheduled" && (to === "live" || to === "cancelled") || from === "live" && (to === "completed" || to === "cancelled") || from === to;
}
async function deleteWebinar(db, actor2, webinarId) {
  await db.tx(async (tx) => {
    const row = await lockWebinar(tx, webinarId);
    if (!row) throw notFound("Webinaire introuvable.");
    if (row.status !== "scheduled") throw conflict("Seul un webinaire encore planifi\xE9 se supprime.");
    if (row.recording_media_id) await deleteMedia(tx, row.recording_media_id);
    await tx.execute("DELETE FROM webinars WHERE id = $1", [row.id]);
    await logAudit(tx, {
      actorId: actor2.id,
      action: "webinar_deleted",
      targetType: "webinar",
      targetId: webinarId,
      details: { title: row.title },
      ip: actor2.ip
    });
  });
}
async function attachRecording(db, actor2, webinarId, file) {
  const updated = await db.tx(async (tx) => {
    const row = await lockWebinar(tx, webinarId);
    if (!row) throw notFound("Webinaire introuvable.");
    if (row.status === "cancelled") throw conflict("Ce webinaire est annul\xE9 : rien \xE0 enregistrer.");
    const sniffed = await sniffFileType(file.buffer);
    if (sniffed !== "mp4") {
      throw badRequest("Ce fichier n\u2019est pas une vid\xE9o MP4 (d\xE9termin\xE9 d\u2019apr\xE8s son contenu, pas son nom).");
    }
    const media = await storeEncrypted(tx, {
      kind: "video",
      ownerId: actor2.id,
      originalName: file.originalName,
      mime: "video/mp4",
      buffer: file.buffer,
      metadata: { document: "webinar_recording", webinarId: row.id }
    });
    const previous = row.recording_media_id;
    await tx.execute(
      `UPDATE webinars SET recording_media_id = $2, status = 'completed', updated_at = now() WHERE id = $1`,
      [row.id, media.id]
    );
    if (previous) await deleteMedia(tx, previous);
    const fresh = await findWebinar(tx, webinarId);
    if (!fresh) throw new Error("Webinaire modifi\xE9 mais introuvable.");
    return fresh;
  });
  await logAudit(db, {
    actorId: actor2.id,
    action: "webinar_recording_attached",
    targetType: "webinar",
    targetId: webinarId,
    ip: actor2.ip
  });
  return toWebinarDto(updated);
}
async function studentWebinars(db, viewer, programId) {
  const rows = await listWebinarsOfProgram(db, programId);
  return rows.map((row) => toStudentDto(row, viewer));
}
async function teachingWebinars(db, programId) {
  return (await listWebinarsOfProgram(db, programId)).map(toWebinarDto);
}

// server/services/messaging.ts
init_rate_limit();
init_errors();
init_serializers();
init_room();
init_programs();
init_audit_log();
var MAX_BODY_LENGTH = 2e3;
var MESSAGES_PER_MINUTE = 30;
var nameOf2 = (row) => displayName({ first_name: row.first_name ?? "", last_name: row.last_name ?? "", anonymized_at: row.anonymized_at });
var toMessageDto = (row, senderName, senderIsStaff) => ({
  id: row.id,
  senderId: row.sender_id,
  senderName,
  senderIsStaff,
  body: row.body,
  readAt: row.read_at ? row.read_at.toISOString() : null,
  createdAt: row.created_at.toISOString()
});
var senderNameOf = async (db, senderId) => {
  const row = await db.one(
    "SELECT first_name, last_name, anonymized_at FROM users WHERE id = $1",
    [senderId]
  );
  return row ? nameOf2(row) : "Compte supprim\xE9";
};
var isStaff = (viewer) => hasPermission(viewer.role, "messaging:read_program");
async function assertConversationAccess(db, viewer, conversation) {
  const program = await findProgram(db, conversation.program_id);
  if (!program) throw notFound("Formation introuvable.");
  if (conversation.student_id === viewer.id) {
    const access = await resolveRoomAccess(db, viewer, program);
    if (access.viewer === "staff") return "staff";
    return "student";
  }
  if (isStaff(viewer) && await isProgramStaff(db, viewer, conversation.program_id)) return "staff";
  throw forbidden("Cette messagerie ne vous est pas destin\xE9e.");
}
async function conversationOf(db, programId, studentId) {
  const existing = await findConversation(db, programId, studentId);
  if (existing) return existing;
  const created = await insertConversation(db, programId, studentId);
  if (!created) throw new Error("Conversation non ouverte.");
  return created;
}
async function studentThread(db, viewer, programId) {
  const program = await findProgram(db, programId);
  if (!program) throw notFound("Formation introuvable.");
  const access = await resolveRoomAccess(db, viewer, program);
  if (access.viewer !== "student") return [];
  const conversation = await conversationOf(db, programId, viewer.id);
  await markConversationRead(db, conversation.id, viewer.id);
  const rows = await listMessages(db, conversation.id);
  const messages = [];
  for (const row of rows) {
    messages.push(toMessageDto(row, await senderNameOf(db, row.sender_id), row.sender_id !== viewer.id));
  }
  return messages;
}
async function staffThread(db, viewer, programId, studentId) {
  const conversation = await findConversation(db, programId, studentId);
  if (!conversation) throw notFound("Aucune messagerie pour cet \xE9tudiant dans cette formation.");
  await assertConversationAccess(db, viewer, conversation);
  await markConversationRead(db, conversation.id, viewer.id);
  const rows = await listMessages(db, conversation.id);
  const messages = [];
  for (const row of rows) {
    messages.push(toMessageDto(row, await senderNameOf(db, row.sender_id), row.sender_id !== conversation.student_id));
  }
  return messages;
}
async function sendMessage(db, viewer, programId, body, studentId) {
  const trimmed = body.trim();
  if (trimmed.length === 0) throw badRequest("Un message vide ne s\u2019envoie pas.");
  if (trimmed.length > MAX_BODY_LENGTH) {
    throw badRequest(`Un message compte au plus ${MAX_BODY_LENGTH} caract\xE8res.`);
  }
  const staffSending = studentId !== void 0;
  let conversation;
  if (staffSending) {
    const existing = await findConversation(db, programId, studentId);
    if (!existing) throw notFound("Aucune messagerie pour cet \xE9tudiant dans cette formation.");
    await assertConversationAccess(db, viewer, existing);
    conversation = existing;
  } else {
    const program = await findProgram(db, programId);
    if (!program) throw notFound("Formation introuvable.");
    const access = await resolveRoomAccess(db, viewer, program);
    if (access.viewer !== "student") throw forbidden("L\u2019\xE9quipe \xE9crit depuis son propre \xE9cran.");
    conversation = await conversationOf(db, programId, viewer.id);
  }
  const limit = await consumeRateLimit(db, `messaging:${conversation.id}:${viewer.id}`, MESSAGES_PER_MINUTE, 6e4);
  if (!limit.allowed) {
    throw tooManyRequests("Trop de messages en un instant : laissez filer un peu de temps.", limit.retryAfterSeconds);
  }
  const outcome = await db.tx(async (tx) => {
    await lockConversation(tx, conversation.id);
    const inserted = await insertMessage(tx, conversation.id, viewer.id, trimmed);
    await touchConversation(tx, conversation.id);
    await logAudit(tx, {
      actorId: viewer.id,
      action: "message_sent",
      targetType: "conversation",
      targetId: conversation.id,
      ip: viewer.ip
    });
    const recipient = await tx.one(
      `SELECT u.email, u.first_name FROM conversations c
       JOIN users u ON u.id = CASE WHEN $2 = c.student_id
         THEN (SELECT pt.user_id FROM program_teachers pt WHERE pt.program_id = c.program_id ORDER BY pt.is_main DESC, pt.user_id LIMIT 1)
         ELSE c.student_id END
       WHERE c.id = $1`,
      [conversation.id, viewer.id]
    );
    if (recipient) {
      const sender = await senderNameOf(db, viewer.id);
      const rendered = renderEmail({
        title: staffSending ? "R\xE9ponse de votre formation" : "Nouveau message d\u2019un \xE9tudiant",
        greetingName: recipient.first_name,
        intro: `${sender} vous a \xE9crit dans la messagerie de votre formation.`,
        paragraphs: [trimmed.slice(0, 300)],
        buttonLabel: "Ouvrir la messagerie",
        buttonUrl: "/espace-personnel/messagerie"
      });
      await enqueueEmail(tx, {
        recipientEmail: recipient.email,
        recipientName: recipient.first_name,
        templateKey: "notification",
        subject: rendered.subject,
        htmlBody: rendered.htmlBody,
        textBody: rendered.textBody
      });
    }
    return inserted;
  });
  return {
    message: toMessageDto(outcome, await senderNameOf(db, viewer.id), staffSending),
    conversationId: conversation.id
  };
}
async function studentConversations(db, viewer) {
  const rows = await listConversationsOfStudent(db, viewer.id);
  return rows.map((row) => ({
    programId: row.program_id,
    programTitle: row.program_title,
    programCode: row.program_code,
    studentId: viewer.id,
    studentName: "",
    studentEmail: "",
    lastMessageAt: row.last_message_at.toISOString(),
    unreadCount: row.unread_count
  }));
}
async function staffConversations(db, viewer, programId) {
  if (!isStaff(viewer) || !await isProgramStaff(db, viewer, programId)) {
    throw forbidden("Seule l\u2019\xE9quipe de cette formation lit ses messageries.");
  }
  const rows = await listConversationsOfProgram(db, programId);
  return rows.map((row) => ({
    programId: row.program_id,
    programTitle: row.program_title,
    programCode: row.program_code,
    studentId: row.student_id,
    studentName: nameOf2({
      first_name: row.student_first_name,
      last_name: row.student_last_name,
      anonymized_at: row.student_anonymized_at
    }),
    studentEmail: row.student_email ?? "",
    lastMessageAt: row.last_message_at.toISOString(),
    unreadCount: row.unread_count
  }));
}

// server/routes/lms-content.ts
init_room();
var TAG5 = "Salle de cours";
var stream = async (req, res) => {
  const ctx = publicContext(req, res);
  const claims = verifyStreamTicket(req.params.token);
  if (!claims || claims.kind !== "stream") throw notFound("Billet de diffusion inconnu ou expir\xE9.");
  const record = await findMedia(ctx.db, claims.mediaId);
  if (!record) throw notFound("M\xE9dia introuvable.");
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
  const total = record.size_bytes;
  const start = range && range[1] !== "" ? Number(range[1]) : 0;
  const end = range && range[2] !== "" ? Math.min(Number(range[2]), total - 1) : total - 1;
  if (total <= 0 || start >= total || start > end) {
    res.status(416).set("Content-Range", `bytes */${total}`).end();
    return;
  }
  const header3 = await getObjectStream(record.storage_path, { start: 0, end: 31 });
  if (!header3) throw notFound("M\xE9dia introuvable.");
  const headerParts = [];
  for await (const part of header3.stream) {
    headerParts.push(Buffer.from(part));
  }
  const headerBytes = Buffer.concat(headerParts);
  if (headerBytes.length < 32) throw notFound("M\xE9dia introuvable.");
  const iv = headerBytes.subarray(4, 16);
  const key2 = record.direct_key ? Buffer.from(record.direct_key, "base64") : getSecrets().dataEncryptionKey;
  const fetched = await getObjectStream(record.storage_path, { start: 32 + start, end: 32 + end });
  if (!fetched) throw notFound("M\xE9dia introuvable.");
  res.status(range ? 206 : 200);
  res.setHeader("Content-Type", "video/mp4");
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Content-Range", `bytes ${start}-${end}/${total}`);
  res.setHeader("Content-Length", String(end - start + 1));
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Content-Disposition", "inline");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const source = Readable2.fromWeb(fetched.stream);
  try {
    await pipeline(source, new GcmRangeDecryptStream(key2, iv, start), res);
  } catch (error) {
    source.destroy();
    res.destroy();
    if (error?.code !== "ERR_STREAM_PREMATURE_CLOSE") {
      throw error;
    }
  }
};
var streamTicket = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const ticket = await streamTicketFor(ctx.db, ctx.user, id);
  await logSecurityEvent(ctx.db, {
    userId: ctx.userId,
    eventType: "lesson_stream_opened",
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    requestId: ctx.requestId,
    details: `Vid\xE9o de la le\xE7on ${id} ouverte en diffusion sign\xE9e.`
  });
  res.json(ticket);
};
async function assertScormAccess(db, viewer, packageId) {
  const pkg = await findScormLaunchContext(db, packageId);
  if (!pkg) throw notFound("Contenu SCORM introuvable.");
  const program = await findProgram(db, pkg.program_id);
  if (!program) throw notFound("Formation introuvable.");
  const access = await resolveRoomAccess(db, viewer, program);
  if (access.viewer === "student" && access.enrollment.track !== "certified") {
    throw forbidden("Les contenus SCORM sont r\xE9serv\xE9s \xE0 la voie certifiante.");
  }
  return { programId: pkg.program_id, launchUrl: pkg.launch_url, title: pkg.title, version: pkg.version };
}
var scormLaunch = async (req, res) => {
  const ctx = requestContext(req, res);
  const { packageId } = validated(req, "params");
  const info = await assertScormAccess(ctx.db, ctx.user, packageId);
  const enrollment = await ctx.db.one(
    "SELECT id, track FROM enrollments WHERE user_id = $1 AND program_id = $2",
    [ctx.userId, info.programId]
  ) ?? null;
  if (!enrollment) throw forbidden("Vous n\u2019\xEAtes pas inscrit \xE0 cette formation.");
  await ctx.db.tx(async (tx) => upsertScormAttempt(tx, packageId, ctx.userId, enrollment.id));
  const html = buildLaunchHtml({
    title: info.title,
    version: info.version,
    launchUrl: info.launchUrl,
    watermark: `${ctx.user.firstName} ${ctx.user.lastName} \xB7 ${ctx.user.email}`,
    csrfToken: ctx.user.csrfToken,
    baseUrl: `/api/lms/scorm/${packageId}`
  });
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.send(html);
};
var scormFile = async (req, res) => {
  const ctx = requestContext(req, res);
  const { packageId } = validated(req, "params");
  const splat = req.params.splat;
  const relative = (Array.isArray(splat) ? splat.join("/") : String(splat ?? "")).replace(/\\/g, "/");
  await assertScormAccess(ctx.db, ctx.user, packageId);
  const content = await deployedFile(ctx.db, packageId, relative);
  if (!content) throw notFound("Fichier introuvable dans ce contenu.");
  res.setHeader("Content-Type", mimeOfName(relative));
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader(
    "Content-Security-Policy",
    "sandbox; default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'"
  );
  res.send(content);
};
var scormRuntime = async (req, res) => {
  const ctx = requestContext(req, res);
  const { packageId } = validated(req, "params");
  const input = validated(req, "body");
  const info = await assertScormAccess(ctx.db, ctx.user, packageId);
  const enrollment = await ctx.db.one(
    "SELECT id FROM enrollments WHERE user_id = $1 AND program_id = $2",
    [ctx.userId, info.programId]
  );
  if (!enrollment) throw forbidden("Vous n\u2019\xEAtes pas inscrit \xE0 cette formation.");
  if (input.method === "get") {
    const row = await findScormAttempt(ctx.db, packageId, ctx.userId);
    res.json({
      runtime: { ...defaultScormRuntime(), ...normalizeRuntimeOf(row?.runtime_json) }
    });
    return;
  }
  const outcome = await ctx.db.tx(async (tx) => {
    const row = await lockScormAttempt(tx, packageId, ctx.userId);
    const runtime = normalizeRuntimeOf(row?.runtime_json);
    for (const [key2, value] of Object.entries(input.runtime ?? {})) {
      const applied = runtimeApply(runtime, key2, value);
      if (!applied.ok) {
        throw forbidden(`Cl\xE9 SCORM refus\xE9e (${applied.errorCode}) : ${key2}.`);
      }
    }
    const closed = outcomeOf(runtime);
    await saveScormRuntime(tx, packageId, ctx.userId, runtime, closed.status, closed.scorePercent);
    return closed;
  });
  res.json({ status: outcome.status, scorePercent: outcome.scorePercent });
};
var webinars = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated(req, "params");
  const program = await findProgram(ctx.db, programId);
  if (!program) throw notFound("Formation introuvable.");
  await resolveRoomAccess(ctx.db, ctx.user, program);
  res.json({ webinars: await studentWebinars(ctx.db, ctx.user, programId) });
};
var myThread = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated(req, "params");
  res.json({ messages: await studentThread(ctx.db, ctx.user, programId) });
};
var sendToStaff = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated(req, "params");
  const input = validated(req, "body");
  const sent = await sendMessage(ctx.db, { ...ctx.user, ip: ctx.ip }, programId, input.body);
  res.status(201).json(sent.message);
};
var myConversations = async (req, res) => {
  const ctx = requestContext(req, res);
  res.json({ conversations: await studentConversations(ctx.db, ctx.user) });
};
function lmsContentRouteSpecs() {
  return [
    {
      method: "get",
      path: "/api/lms/stream/:token",
      summary: "Diffusion sign\xE9e d\u2019une vid\xE9o (billet court, lecture en ligne, aucune remise de fichier)",
      tags: [TAG5],
      auth: "public",
      handler: stream
    },
    {
      method: "post",
      path: "/api/lms/lessons/:id/stream-ticket",
      summary: "Demander un billet de diffusion sign\xE9 pour la vid\xE9o d\u2019une le\xE7on",
      tags: [TAG5],
      auth: "session",
      params: IdParams,
      handler: streamTicket
    },
    {
      method: "get",
      path: "/api/lms/scorm/:packageId",
      summary: "Lancer un contenu SCORM (coquille h\xF4te avec API JavaScript)",
      tags: [TAG5],
      auth: "session",
      params: ScormIdParams,
      handler: scormLaunch
    },
    {
      method: "get",
      path: "/api/lms/scorm/:packageId/files/*splat",
      summary: "Fichier d\u2019un contenu SCORM d\xE9ploy\xE9",
      tags: [TAG5],
      auth: "session",
      params: ScormIdParams,
      handler: scormFile
    },
    {
      method: "post",
      path: "/api/lms/scorm/:packageId/runtime",
      summary: "Runtime SCORM : lecture et enregistrement des d\xE9clarations du SCO",
      tags: [TAG5],
      auth: "session",
      params: ScormIdParams,
      body: ScormRuntimeSchema,
      handler: scormRuntime
    },
    {
      method: "get",
      path: "/api/lms/programs/:programId/webinars",
      summary: "Webinaires de la formation, vus d\u2019un inscrit",
      tags: [TAG5],
      auth: "session",
      params: ProgramIdParams,
      handler: webinars
    },
    {
      method: "get",
      path: "/api/lms/programs/:programId/messages",
      summary: "Ma messagerie avec l\u2019\xE9quipe de la formation",
      tags: [TAG5],
      auth: "session",
      params: ProgramIdParams,
      handler: myThread
    },
    {
      method: "post",
      path: "/api/lms/programs/:programId/messages",
      summary: "\xC9crire \xE0 l\u2019\xE9quipe de la formation",
      tags: [TAG5],
      auth: "session",
      params: ProgramIdParams,
      body: MessageSendSchema,
      handler: sendToStaff
    },
    {
      method: "get",
      path: "/api/me/conversations",
      summary: "Mes messageries, formations confondues",
      tags: [TAG5],
      auth: "session",
      handler: myConversations
    }
  ];
}
function mountLmsContentRoutes(router, records) {
  registerRoutes(router, lmsContentRouteSpecs(), records);
}

// server/routes/lms.ts
init_rate_limit();
init_programs();
init_errors();
init_slug();

// server/schemas/lms.ts
import { z as z17 } from "zod";
var QuizQuestionSchema = z17.object({
  id: z17.string().trim().min(1, "Identifiant de question obligatoire.").max(40),
  question: z17.string().trim().min(1, "\xC9nonc\xE9 de la question obligatoire.").max(1e3),
  options: z17.array(z17.string().trim().min(1).max(500)).min(2, "Au moins deux options sont requises.").max(10),
  correctIndex: z17.number({ error: "R\xE9ponse correcte invalide." }).int().min(0).max(9),
  explanation: z17.string().trim().max(1e3).default("")
});
var QuizSchema = z17.array(QuizQuestionSchema).min(1, "Une auto-\xE9valuation comporte au moins une question.").max(50).refine((questions) => new Set(questions.map((question) => question.id)).size === questions.length, {
  error: "Les identifiants de questions doivent \xEAtre uniques.",
  path: []
}).refine((questions) => questions.every((question) => question.correctIndex < question.options.length), {
  error: "La r\xE9ponse correcte doit d\xE9signer une option existante.",
  path: []
});
var QuizSubmissionSchema = z17.object({
  answers: z17.record(z17.string().max(40), z17.number({ error: "R\xE9ponse invalide." }).int().min(0).max(99))
}).strict();
var AttendanceStartSchema = z17.object({ lessonId: PositiveId }).strict();
var SECURITY_ALERT_TYPES = ["capture_attempt", "download_blocked", "devtools_opened", "other"];
var SecurityAlertSchema = z17.object({
  eventType: z17.enum(SECURITY_ALERT_TYPES, { error: "Type d\u2019\xE9v\xE9nement inconnu." }).default("other"),
  details: z17.string().trim().max(300).default("")
}).strict();

// server/services/lesson-progress.ts
init_academicRules();
init_rate_limit();
init_enrollments();
init_query_builder();
init_errors();
init_enrollments2();
init_room();
var QUIZ_ATTEMPTS_PER_10_MINUTES = 20;
var QUIZ_NOTICE = "Auto-\xE9valuation formative uniquement : elle ne conf\xE8re aucune validation acad\xE9mique ni cr\xE9dit ECTS.";
function enrollmentOf(context) {
  if (context.access.viewer !== "student") {
    throw forbidden("La progression et le suivi de pr\xE9sence sont r\xE9serv\xE9s aux personnes inscrites.");
  }
  return context.access.enrollment;
}
function quizOf(context) {
  const parsed = QuizSchema.safeParse(context.lesson.quiz_json);
  if (!parsed.success) {
    logger.error({ lessonId: context.lesson.id }, "Auto-\xE9valuation mal form\xE9e");
    throw unprocessable("Cette auto-\xE9valuation est temporairement indisponible.", {
      reason: "quiz_unavailable"
    });
  }
  return parsed.data;
}
function formatDuration(totalSeconds) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes === 0) return `${seconds} s`;
  return seconds === 0 ? `${minutes} min` : `${minutes} min ${seconds}`;
}
async function recordCompletion(db, context) {
  const enrollment = enrollmentOf(context);
  return db.tx(async (tx) => {
    await tx.execute("SELECT id FROM enrollments WHERE id = $1 FOR UPDATE", [enrollment.id]);
    await tx.execute(
      `INSERT INTO lesson_completions (enrollment_id, lesson_id, watched_seconds)
       VALUES ($1, $2, $3) ON CONFLICT (enrollment_id, lesson_id) DO NOTHING`,
      [enrollment.id, context.lesson.id, context.watchedSeconds]
    );
    const progressPercent = await refreshProgress(tx, enrollment.id);
    return {
      completedLessonIds: (await completedLessonIds(tx, [enrollment.id])).get(enrollment.id) ?? [],
      progressPercent
    };
  });
}
async function completeLesson(db, context) {
  enrollmentOf(context);
  assertLessonUnlocked(context);
  if (context.rule === "quiz") {
    throw unprocessable("Cette auto-\xE9valuation se valide en la soumettant.", { reason: "quiz_required" });
  }
  if (context.rule === "presence") {
    throw unprocessable("La pr\xE9sence \xE0 cette classe virtuelle est valid\xE9e par l\u2019enseignant : elle ne se d\xE9clare pas.", {
      reason: "presence_required"
    });
  }
  if (context.watchedSeconds < context.requiredSeconds) {
    throw unprocessable(
      `Le temps de suivi constat\xE9 est insuffisant : il reste encore ${formatDuration(
        context.requiredSeconds - context.watchedSeconds
      )} avant de pouvoir valider cette le\xE7on.`,
      {
        reason: "watch_time_insufficient",
        watchedSeconds: context.watchedSeconds,
        requiredSeconds: context.requiredSeconds
      }
    );
  }
  const update4 = await recordCompletion(db, context);
  return {
    lessonId: context.lesson.id,
    completed: true,
    progressPercent: update4.progressPercent,
    completedLessonIds: update4.completedLessonIds,
    nextLessonId: await nextOpenLessonId(db, context.program.id, context.track, update4.completedLessonIds)
  };
}
async function submitQuizAttempt(db, context, submission) {
  const enrollment = enrollmentOf(context);
  assertLessonUnlocked(context);
  if (context.lesson.kind !== "quiz") {
    throw badRequest("Cette le\xE7on n\u2019est pas une auto-\xE9valuation.");
  }
  const quiz = quizOf(context);
  const limit = await consumeRateLimit(
    db,
    `quiz-attempt:${context.user.id}:${context.lesson.id}`,
    QUIZ_ATTEMPTS_PER_10_MINUTES,
    10 * 6e4
  );
  if (!limit.allowed) {
    throw tooManyRequests("Trop de tentatives rapproch\xE9es. R\xE9essayez dans un instant.", limit.retryAfterSeconds);
  }
  const graded = gradeQuiz(quiz, submission.answers);
  const saved = await db.tx(async (tx) => {
    await tx.execute("SELECT id FROM enrollments WHERE id = $1 FOR UPDATE", [enrollment.id]);
    const attempt = await insertRow(
      tx,
      "quiz_attempts",
      {
        user_id: context.user.id,
        enrollment_id: enrollment.id,
        lesson_id: context.lesson.id,
        program_id: context.program.id,
        score_percent: graded.scorePercent,
        answers_json: submission.answers
      },
      { jsonColumns: ["answers_json"], returning: "id" }
    );
    await tx.execute(
      `INSERT INTO lesson_completions (enrollment_id, lesson_id, watched_seconds)
       VALUES ($1, $2, 0) ON CONFLICT (enrollment_id, lesson_id) DO NOTHING`,
      [enrollment.id, context.lesson.id]
    );
    const progressPercent = await refreshProgress(tx, enrollment.id);
    return {
      attemptId: attempt.id,
      progressPercent,
      completedLessonIds: (await completedLessonIds(tx, [enrollment.id])).get(enrollment.id) ?? []
    };
  });
  return {
    attemptId: saved.attemptId,
    scorePercent: graded.scorePercent,
    correctCount: graded.correctCount,
    totalQuestions: graded.totalQuestions,
    feedback: graded.feedback,
    academicValidationConferred: false,
    notice: QUIZ_NOTICE,
    completed: true,
    progressPercent: saved.progressPercent,
    nextLessonId: await nextOpenLessonId(db, context.program.id, context.track, saved.completedLessonIds)
  };
}
async function reviewLatestQuizAttempt(db, context) {
  const enrollment = enrollmentOf(context);
  assertLessonUnlocked(context);
  if (context.lesson.kind !== "quiz") {
    throw badRequest("Cette le\xE7on n\u2019est pas une auto-\xE9valuation.");
  }
  const quiz = quizOf(context);
  const attempt = await db.one(
    `SELECT id, created_at, answers_json FROM quiz_attempts
     WHERE user_id = $1 AND enrollment_id = $2 AND lesson_id = $3 ORDER BY id DESC LIMIT 1`,
    [context.user.id, enrollment.id, context.lesson.id]
  );
  if (!attempt) return null;
  const stored = QuizSubmissionSchema.safeParse({ answers: attempt.answers_json });
  const graded = gradeQuiz(quiz, stored.success ? stored.data.answers : {});
  return {
    attemptId: attempt.id,
    attemptedAt: attempt.created_at.toISOString(),
    scorePercent: graded.scorePercent,
    correctCount: graded.correctCount,
    totalQuestions: graded.totalQuestions,
    feedback: graded.feedback,
    academicValidationConferred: false,
    notice: QUIZ_NOTICE
  };
}

// server/routes/lms.ts
init_room();
var SECURITY_ALERTS_PER_HOUR = 20;
var DOCUMENT_EXTENSIONS = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx"
};
var INLINE_DOCUMENT_TYPES = /* @__PURE__ */ new Set(["application/pdf"]);
var room = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated(req, "params");
  const program = await findProgram(ctx.db, programId);
  if (!program) throw notFound("Formation introuvable.");
  res.json(await buildRoom(ctx.db, ctx.user, program, await resolveRoomAccess(ctx.db, ctx.user, program)));
};
var lesson = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const context = await resolveLessonContext(ctx.db, ctx.user, id);
  assertLessonUnlocked(context);
  const { lesson: row, program } = context;
  const quiz = QuizSchema.safeParse(row.quiz_json);
  const attempts = await ctx.db.one(
    "SELECT COUNT(*)::int AS attempts, MAX(score_percent) AS best FROM quiz_attempts WHERE user_id = $1 AND lesson_id = $2",
    [ctx.userId, row.id]
  );
  res.json({
    id: row.id,
    moduleId: row.module_id,
    moduleTitle: row.module_title,
    orderIndex: row.order_index,
    title: row.title,
    kind: row.kind,
    durationMinutes: row.duration_minutes,
    contentBody: row.content_body,
    document: row.document_media_id !== null ? { title: row.document_title || row.title, url: `/api/lms/lessons/${row.id}/document` } : null,
    video: { available: false, url: null },
    externalUrl: row.external_url,
    webinarDate: row.webinar_date,
    quiz: row.kind === "quiz" && quiz.success ? quiz.data.map(({ id: questionId, question, options }) => ({ id: questionId, question, options })) : null,
    completed: context.completed,
    lockedReason: context.lockedReason,
    watchedSeconds: context.watchedSeconds,
    requiredSeconds: context.requiredSeconds,
    attemptsCount: attempts?.attempts ?? 0,
    bestScorePercent: attempts?.best ?? null,
    program: { id: program.id, title: program.title, slug: program.slug }
  });
};
var lessonDocument = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const context = await resolveLessonContext(ctx.db, ctx.user, id);
  assertLessonUnlocked(context);
  const mediaId = context.lesson.document_media_id;
  if (mediaId === null) throw notFound("Document introuvable.");
  let file;
  try {
    file = await readEncrypted(ctx.db, mediaId);
  } catch (error) {
    if (error.code === "ENOENT") throw notFound("Document indisponible.");
    throw error;
  }
  if (!file) throw notFound("Document indisponible.");
  await logSecurityEvent(ctx.db, {
    userId: ctx.userId,
    eventType: "lesson_document_opened",
    details: `Document de la le\xE7on ${id} ouvert (formation ${context.program.id}).`,
    requestId: ctx.requestId
  });
  const extension = DOCUMENT_EXTENSIONS[file.record.mime] ?? "bin";
  sendStoredFile(
    res,
    {
      buffer: file.buffer,
      mime: file.record.mime,
      fileName: `${slugify(context.lesson.document_title || context.lesson.title) || "document"}.${extension}`
    },
    INLINE_DOCUMENT_TYPES.has(file.record.mime) ? "inline" : "attachment"
  );
};
var complete = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const result = await completeLesson(ctx.db, await resolveLessonContext(ctx.db, ctx.user, id));
  res.json(result);
};
var quizAttempt = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const submission = validated(req, "body");
  const result = await submitQuizAttempt(
    ctx.db,
    await resolveLessonContext(ctx.db, ctx.user, id),
    submission
  );
  res.status(201).json(result);
};
var quizReview = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const review = await reviewLatestQuizAttempt(
    ctx.db,
    await resolveLessonContext(ctx.db, ctx.user, id)
  );
  res.json(review);
};
var startTracking = async (req, res) => {
  const ctx = requestContext(req, res);
  const { lessonId } = validated(req, "body");
  res.status(201).json(await startAttendanceSession(ctx.db, ctx.user, lessonId));
};
var heartbeat = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const signals = validated(req, "body");
  res.json(await heartbeatAttendance(ctx.db, ctx.user, id, signals));
};
var endTracking = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  res.json({ session: await endAttendanceSession(ctx.db, ctx.user, id) });
};
var challengeResponse = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const answer = validated(req, "body");
  res.json(await respondToChallenge(ctx.db, ctx.user, id, answer));
};
var challengeCapture = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const file = uploadedFile(req);
  res.status(201).json(await storeChallengeCapture(ctx.db, ctx.user, id, { buffer: file.buffer }));
};
var securityAlert = async (req, res) => {
  const ctx = requestContext(req, res);
  const input = validated(req, "body");
  const limit = await consumeRateLimit(ctx.db, `security-alert:${ctx.userId}`, SECURITY_ALERTS_PER_HOUR, 60 * 6e4);
  if (!limit.allowed) {
    throw tooManyRequests("Trop de signalements rapproch\xE9s. R\xE9essayez plus tard.", limit.retryAfterSeconds);
  }
  await logSecurityEvent(ctx.db, {
    userId: ctx.userId,
    eventType: `course_${input.eventType}`,
    severity: "warning",
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    details: input.details || "Comportement anormal signal\xE9 par le lecteur de cours.",
    requestId: ctx.requestId
  });
  res.json({ logged: true });
};
function lmsRouteSpecs() {
  return [
    {
      method: "get",
      path: "/api/lms/programs/:programId/room",
      summary: "Salle de cours d\u2019une formation : le\xE7ons ouvertes au compte, \xE9tat, verrous",
      tags: ["Salle de cours"],
      auth: "session",
      params: ProgramIdParams,
      handler: room
    },
    {
      method: "get",
      path: "/api/lms/lessons/:id",
      summary: "Contenu d\u2019une le\xE7on (accessible et d\xE9verrouill\xE9e seulement)",
      tags: ["Salle de cours"],
      auth: "session",
      params: IdParams,
      handler: lesson
    },
    {
      method: "get",
      path: "/api/lms/lessons/:id/document",
      summary: "Document prot\xE9g\xE9 d\u2019une le\xE7on",
      tags: ["Salle de cours"],
      auth: "session",
      params: IdParams,
      handler: lessonDocument
    },
    {
      method: "post",
      path: "/api/lms/lessons/:id/complete",
      summary: "Valider une le\xE7on (temps de suivi constat\xE9 par le serveur)",
      tags: ["Salle de cours"],
      auth: "session",
      params: IdParams,
      handler: complete
    },
    {
      method: "post",
      path: "/api/lms/lessons/:id/quiz-attempts",
      summary: "Soumettre une auto-\xE9valuation (formative : aucune validation acad\xE9mique)",
      tags: ["Salle de cours"],
      auth: "session",
      params: IdParams,
      body: QuizSubmissionSchema,
      handler: quizAttempt
    },
    {
      method: "get",
      path: "/api/lms/lessons/:id/quiz-attempts/latest",
      summary: "Relire le corrig\xE9 de sa derni\xE8re auto-\xE9valuation",
      tags: ["Salle de cours"],
      auth: "session",
      params: IdParams,
      handler: quizReview
    },
    {
      method: "post",
      path: "/api/lms/attendance/sessions",
      summary: "Ouvrir le suivi de pr\xE9sence d\u2019une le\xE7on",
      tags: ["Salle de cours"],
      auth: "session",
      body: AttendanceStartSchema,
      handler: startTracking
    },
    {
      method: "post",
      path: "/api/lms/attendance/sessions/:id/heartbeat",
      summary: "Signaler sa pr\xE9sence : le navigateur annonce son \xE9tat, le serveur mesure le temps",
      tags: ["Assiduit\xE9"],
      auth: "session",
      params: IdParams,
      body: PresenceSignalsSchema,
      handler: heartbeat
    },
    {
      method: "post",
      path: "/api/lms/attendance/sessions/:id/end",
      summary: "Terminer le suivi de pr\xE9sence d\u2019une le\xE7on",
      tags: ["Assiduit\xE9"],
      auth: "session",
      params: IdParams,
      handler: endTracking
    },
    {
      method: "post",
      path: "/api/lms/attendance/challenges/:id/response",
      summary: "R\xE9pondre \xE0 un contr\xF4le de pr\xE9sence",
      tags: ["Assiduit\xE9"],
      auth: "session",
      params: IdParams,
      body: ChallengeResponseSchema,
      handler: challengeResponse
    },
    {
      method: "post",
      path: "/api/lms/attendance/challenges/:id/capture",
      summary: "Transmettre l\u2019image d\u2019un contr\xF4le de pr\xE9sence (JPEG, PNG, WebP ; 200 Ko maximum)",
      tags: ["Assiduit\xE9"],
      auth: "session",
      params: IdParams,
      middleware: [uploadMiddleware(UPLOAD_LIMITS.attendanceCapture, "file")],
      handler: challengeCapture
    },
    {
      method: "post",
      path: "/api/lms/security-alert",
      summary: "Signaler un comportement anormal du lecteur de cours",
      tags: ["Salle de cours"],
      auth: "session",
      body: SecurityAlertSchema,
      handler: securityAlert
    }
  ];
}
function mountLmsRoutes(router, records) {
  registerRoutes(router, lmsRouteSpecs(), records);
}

// server/routes/payments.ts
init_programs();
init_settings2();
init_errors();

// server/schemas/payments.ts
init_payments();
import { z as z18 } from "zod";
var OrderCreateSchema = z18.object({
  programId: PositiveId,
  purpose: z18.enum(PAYMENT_PURPOSES, { error: "Objet du r\xE8glement invalide." }),
  method: z18.enum(ACTIVE_PAYMENT_METHODS, {
    error: "Ce moyen de r\xE8glement n\u2019est pas disponible. Choisissez le virement bancaire ou la carte bancaire."
  }),
  paymentPlan: z18.enum(["full", "installments"], { error: "Plan de r\xE8glement invalide." }).optional(),
  installmentId: PositiveId.optional(),
  payerAccount: z18.string().trim().max(80).optional()
}).strict();
var SandboxOutcomeSchema = z18.object({
  outcome: z18.enum(["paid", "failed", "cancelled"], { error: "Issue de paiement d\u2019essai invalide." })
});
var TransferProofSchema = z18.object({
  mediaId: PositiveId,
  reference: z18.string().trim().max(80).optional()
});

// server/services/payment-notifications.ts
init_academicRules();
init_errors();
async function processPaymentNotification(db, note) {
  const result = await db.tx(async (tx) => {
    const claimed = await tx.one(
      `INSERT INTO webhook_events (provider, external_id, event_type, payload_json)
       VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (provider, external_id) DO NOTHING
       RETURNING id`,
      [note.provider, note.eventId, note.eventType.slice(0, 200), note.payload]
    );
    if (!claimed) return { outcome: "duplicate" };
    await tx.execute("UPDATE webhook_events SET processed_at = now() WHERE id = $1", [claimed.id]);
    if (note.status === "refunded") return applyRefund(tx, note);
    const order = (note.providerRef ? await findOrderByProviderRef(tx, note.providerRef) : null) ?? (note.orderPublicId ? await findOrderByPublicId(tx, note.orderPublicId) : null);
    if (!order || order.provider !== note.provider) {
      logger.warn(
        { provider: note.provider, eventId: note.eventId, eventType: note.eventType },
        "Notification de r\xE8glement sans commande correspondante"
      );
      return {
        outcome: "ignored",
        alert: {
          key: "payment-unknown-order",
          title: "Notification de r\xE8glement inattendue",
          text: `Le prestataire \xAB ${note.provider} \xBB a annonc\xE9 un r\xE8glement (\xE9v\xE9nement ${note.eventId}) qui ne correspond \xE0 aucune commande de ce type. V\xE9rifiez la configuration du prestataire.`,
          eventType: "payment_notification_unknown_order",
          severity: "warning"
        }
      };
    }
    if (note.status !== "paid") {
      await closeOrder(tx, order.id, note.status);
      return { outcome: "applied" };
    }
    if (note.amountGnf !== null && note.amountGnf !== order.amount_gnf) {
      await closeOrder(tx, order.id, "failed");
      return {
        outcome: "rejected",
        alert: {
          key: `payment-amount:${note.eventId}`,
          title: "R\xE8glement d\u2019un montant inattendu",
          text: `Le prestataire a encaiss\xE9 ${formatCurrencyGnf(note.amountGnf)} pour la commande ${order.public_id} qui exige ${formatCurrencyGnf(order.amount_gnf)}. La commande a \xE9t\xE9 suspendue et aucun droit n\u2019a \xE9t\xE9 accord\xE9 : v\xE9rifiez l\u2019op\xE9ration et remboursez si n\xE9cessaire.`,
          eventType: "payment_amount_mismatch",
          severity: "critical",
          userId: order.user_id
        }
      };
    }
    if (note.transactionId) {
      const previous = await findPaymentByProviderTxn(tx, note.provider, note.transactionId);
      if (previous && previous.order_id !== order.id) {
        await closeOrder(tx, order.id, "failed");
        return {
          outcome: "rejected",
          alert: {
            key: `payment-reuse:${note.transactionId}`,
            title: "Op\xE9ration de r\xE8glement r\xE9utilis\xE9e",
            text: `L\u2019op\xE9ration \xAB ${note.transactionId} \xBB du prestataire ${note.provider} a \xE9t\xE9 annonc\xE9e pour la commande ${order.public_id} alors qu\u2019elle a d\xE9j\xE0 r\xE9gl\xE9 une autre commande. Aucun droit n\u2019a \xE9t\xE9 accord\xE9.`,
            eventType: "payment_transaction_reused",
            severity: "critical",
            userId: order.user_id
          }
        };
      }
    }
    const confirmation = await confirmOrder(tx, order.id, {
      provider: note.provider,
      providerTxnId: note.transactionId ?? note.eventId
    });
    if (confirmation.outcome === "already_paid") return { outcome: "duplicate" };
    if (confirmation.outcome === "closed") return { outcome: "ignored" };
    return { outcome: "applied" };
  });
  if (result.alert) {
    await logSecurityEvent(db, {
      eventType: result.alert.eventType,
      severity: result.alert.severity,
      userId: result.alert.userId,
      details: result.alert.text
    });
    await alertAdmins(db, { key: result.alert.key, title: result.alert.title, text: result.alert.text });
  }
  return result.outcome;
}
async function applyRefund(tx, note) {
  const payment = note.transactionId ? await findPaymentByProviderTxn(tx, note.provider, note.transactionId) : null;
  if (!payment) return { outcome: "ignored" };
  const recorded = await tx.one(
    "SELECT COALESCE(SUM(amount_gnf), 0)::int AS total FROM refunds WHERE payment_id = $1",
    [payment.id]
  );
  const already = recorded?.total ?? 0;
  const cumulative = Math.min(payment.amount_gnf, note.amountGnf ?? payment.amount_gnf);
  const delta = cumulative - already;
  if (delta <= 0) return { outcome: "applied" };
  await tx.execute("INSERT INTO refunds (payment_id, amount_gnf, reason) VALUES ($1, $2, $3)", [
    payment.id,
    delta,
    `Remboursement d\xE9clar\xE9 par le prestataire (${note.eventId})`
  ]);
  const fullyRefunded = cumulative >= payment.amount_gnf;
  await tx.execute("UPDATE payments SET status = $2 WHERE id = $1", [
    payment.id,
    fullyRefunded ? "refunded" : "partially_refunded"
  ]);
  await tx.execute("UPDATE invoices SET pdf_media_id = NULL WHERE id = $1", [payment.invoice_id]);
  if (fullyRefunded) {
    await tx.execute("UPDATE payment_orders SET status = 'refunded', updated_at = now() WHERE id = $1", [
      payment.order_id
    ]);
    await tx.execute("UPDATE invoices SET status = 'refunded' WHERE id = $1", [payment.invoice_id]);
  }
  return {
    outcome: "applied",
    alert: {
      key: `payment-refund:${note.eventId}`,
      title: "R\xE8glement rembours\xE9",
      text: `Un remboursement de ${formatCurrencyGnf(delta)} a \xE9t\xE9 d\xE9clar\xE9 pour le re\xE7u ${payment.receipt_number}${fullyRefunded ? " (remboursement int\xE9gral)." : " (remboursement partiel)."} Examinez si les droits accord\xE9s par ce r\xE8glement doivent \xEAtre suspendus.`,
      eventType: "payment_refunded",
      severity: "warning",
      userId: payment.user_id
    }
  };
}
async function simulateSandboxPayment(db, publicId, outcome) {
  if (!sandboxEnabled()) throw notFound("Page introuvable.");
  const session2 = await findSandboxSession(db, publicId);
  if (!session2) throw notFound("Paiement d\u2019essai introuvable.");
  const result = await db.tx(async (tx) => {
    const changed = await tx.execute(
      "UPDATE sandbox_payments SET status = $2, updated_at = now() WHERE ref = $1 AND status = 'pending'",
      [session2.ref, outcome]
    );
    if ((changed.rowCount ?? 0) === 0) throw conflict("Ce paiement d\u2019essai a d\xE9j\xE0 \xE9t\xE9 trait\xE9.");
    const applied = await processPaymentNotification(tx, {
      eventId: `evt_sandbox_${session2.ref}`,
      provider: "sandbox",
      eventType: `sandbox.${outcome}`,
      status: outcome,
      orderPublicId: publicId,
      providerRef: session2.ref,
      amountGnf: session2.amount_gnf,
      transactionId: `pi_${session2.ref}`,
      payload: JSON.stringify({ ref: session2.ref, outcome })
    });
    return applied;
  });
  return { outcome: result, paid: outcome === "paid" && result === "applied" };
}

// server/routes/payments.ts
var createOrder2 = async (req, res) => {
  const ctx = requestContext(req, res);
  const input = validated(req, "body");
  const { order, reused } = await createOrder(ctx.db, ctx.userId, input);
  const [orderDto] = await toOrderDtos(ctx.db, [order]);
  res.status(reused ? 200 : 201).json({ order: orderDto, reused });
};
var listMyOrders = async (req, res) => {
  const ctx = requestContext(req, res);
  await expireStaleOrders2(ctx.db);
  res.json({ orders: await toOrderDtos(ctx.db, await listOrders(ctx.db, ctx.userId)) });
};
async function ownOrder(ctx, publicId) {
  const order = await findOrderByPublicId(ctx.db, publicId);
  if (!order || order.user_id !== ctx.userId) throw notFound("Commande introuvable.");
  return order;
}
var getMyOrder = async (req, res) => {
  const ctx = requestContext(req, res);
  const { publicId } = validated(req, "params");
  await expireStaleOrders2(ctx.db);
  const [orderDto] = await toOrderDtos(ctx.db, [await ownOrder(ctx, publicId)]);
  res.json({ order: orderDto });
};
var cancelMyOrder = async (req, res) => {
  const ctx = requestContext(req, res);
  const { publicId } = validated(req, "params");
  const [orderDto] = await toOrderDtos(ctx.db, [await cancelOrder(ctx.db, ctx.userId, publicId)]);
  res.json({ order: orderDto });
};
var addTransferProof = async (req, res) => {
  const ctx = requestContext(req, res);
  const { publicId } = validated(req, "params");
  const input = validated(req, "body");
  const proof = await attachTransferProof(ctx.db, ctx.userId, publicId, input);
  res.status(201).json({ transferProof: { id: proof.id, status: proof.status } });
};
var listMyPayments = async (req, res) => {
  const ctx = requestContext(req, res);
  res.json({ payments: await toPaymentDtos(ctx.db, await listPayments(ctx.db, ctx.userId)) });
};
var receiptPdf = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const payment = await findPaymentById(ctx.db, id);
  if (!payment || payment.user_id !== ctx.userId && !hasPermission(ctx.user.role, "finance:read")) {
    throw notFound("Re\xE7u introuvable.");
  }
  const { receiptMediaId } = await ensurePaymentDocuments(ctx.db, payment.id);
  const pdf = await readOfficialPdf(ctx.db, receiptMediaId);
  if (!pdf) throw notFound("Re\xE7u indisponible.");
  sendStoredFile(res, { ...pdf, mime: "application/pdf" }, "inline");
};
var invoicePdf = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const invoice = await findInvoiceById(ctx.db, id);
  if (!invoice || invoice.user_id !== ctx.userId && !hasPermission(ctx.user.role, "finance:read")) {
    throw notFound("Facture introuvable.");
  }
  const pdf = await readOfficialPdf(ctx.db, await ensureInvoiceDocument(ctx.db, invoice.id));
  if (!pdf) throw notFound("Facture indisponible.");
  sendStoredFile(res, { ...pdf, mime: "application/pdf" }, "inline");
};
var sandboxSummary = async (req, res) => {
  const { db } = publicContext(req, res);
  const { publicId } = validated(req, "params");
  if (!sandboxEnabled()) throw notFound("Page introuvable.");
  const session2 = await findSandboxSession(db, publicId);
  const order = await findOrderByPublicId(db, publicId);
  if (!session2 || !order) throw notFound("Paiement d\u2019essai introuvable.");
  const [program, invoice, settings] = await Promise.all([
    findProgram(db, order.program_id),
    db.one("SELECT label FROM invoices WHERE id = $1", [order.invoice_id]),
    getSettings(db)
  ]);
  res.json({
    publicId,
    amountGnf: session2.amount_gnf,
    currency: "GNF",
    status: session2.status,
    label: invoice?.label ?? "R\xE8glement",
    programTitle: program?.title ?? "",
    merchantName: settings.organizationName,
    isTest: true
  });
};
var sandboxPay = async (req, res) => {
  const { db } = publicContext(req, res);
  const { publicId } = validated(req, "params");
  const { outcome } = validated(req, "body");
  const result = await simulateSandboxPayment(db, publicId, outcome);
  res.json({
    outcome: result.outcome,
    paid: result.paid,
    returnUrl: `${config.APP_URL}/espace-personnel/paiements?commande=${publicId}&issue=${result.paid ? "success" : outcome}`
  });
};
function paymentRouteSpecs() {
  return [
    {
      method: "post",
      path: "/api/me/orders",
      summary: "Cr\xE9er une commande de r\xE8glement (montant fix\xE9 par le serveur) ; une commande identique ouverte est renvoy\xE9e",
      tags: ["Espace personnel"],
      auth: "session",
      body: OrderCreateSchema,
      handler: createOrder2
    },
    {
      method: "get",
      path: "/api/me/orders",
      summary: "Mes commandes de r\xE8glement et leur \xE9tat",
      tags: ["Espace personnel"],
      auth: "session",
      handler: listMyOrders
    },
    {
      method: "get",
      path: "/api/me/orders/:publicId",
      summary: "Une de mes commandes (suivi du r\xE8glement)",
      tags: ["Espace personnel"],
      auth: "session",
      params: PublicIdParams,
      handler: getMyOrder
    },
    {
      method: "post",
      path: "/api/me/orders/:publicId/cancel",
      summary: "Annuler ma commande non r\xE9gl\xE9e",
      tags: ["Espace personnel"],
      auth: "session",
      params: PublicIdParams,
      handler: cancelMyOrder
    },
    {
      method: "post",
      path: "/api/me/orders/:publicId/transfer-proof",
      summary: "Transmettre le justificatif d\u2019un virement bancaire",
      tags: ["Espace personnel"],
      auth: "session",
      params: PublicIdParams,
      body: TransferProofSchema,
      handler: addTransferProof
    },
    {
      method: "get",
      path: "/api/me/payments",
      summary: "Mes r\xE8glements encaiss\xE9s et leurs re\xE7us",
      tags: ["Espace personnel"],
      auth: "session",
      handler: listMyPayments
    },
    {
      method: "get",
      path: "/api/me/payments/:id/receipt.pdf",
      summary: "Re\xE7u officiel au format PDF",
      tags: ["Espace personnel"],
      auth: "session",
      params: IdParams,
      handler: receiptPdf
    },
    {
      method: "get",
      path: "/api/me/invoices/:id.pdf",
      summary: "Facture au format PDF",
      tags: ["Espace personnel"],
      auth: "session",
      params: IdParams,
      handler: invoicePdf
    },
    {
      method: "get",
      path: "/api/payments/sandbox/:publicId",
      summary: "Prestataire simul\xE9 : r\xE9capitulatif du paiement d\u2019essai (d\xE9monstration et tests uniquement)",
      tags: ["Prestataire simul\xE9"],
      auth: "public",
      params: PublicIdParams,
      handler: sandboxSummary
    },
    {
      method: "post",
      path: "/api/payments/sandbox/:publicId",
      summary: "Prestataire simul\xE9 : issue du paiement d\u2019essai, puis notification sign\xE9e \xE0 la plateforme",
      tags: ["Prestataire simul\xE9"],
      auth: "public",
      params: PublicIdParams,
      body: SandboxOutcomeSchema,
      handler: sandboxPay
    }
  ];
}
function mountPaymentRoutes(router, records) {
  registerRoutes(router, paymentRouteSpecs(), records);
}

// server/routes/programs.ts
init_serializers();
init_errors();
init_programs();

// server/schemas/programs.ts
import { z as z19 } from "zod";
var PROGRAM_FORMATS = ["presentiel", "en_ligne", "hybride"];
var SemesterSchema = z19.object({
  semester: required(60),
  focus: required(600),
  credits: z19.number().int().min(0).max(240)
});
var InternshipSchema = z19.object({
  title: required(200),
  duration: required(120),
  requirement: required(300)
});
var PracticalSchema = z19.object({
  title: required(200),
  location: required(200),
  dates: required(120),
  supervisor: required(120)
});
var AmountGnf = z19.number({ error: "Montant invalide." }).int().min(0).max(2e8);
var ProgramFields = {
  code: z19.string().trim().toUpperCase().min(2, "Le code doit comporter au moins 2 caract\xE8res.").max(20).regex(/^[A-Z0-9][A-Z0-9-]*$/, "Code : lettres, chiffres et tirets uniquement (ex. ARC-L3)."),
  title: required(200),
  type: z19.enum(PROGRAM_TYPES, { error: "Type de formation invalide." }),
  domain: required(100),
  level: required(100),
  format: z19.enum(PROGRAM_FORMATS, { error: "Format de formation invalide." }),
  formatLabel: required(150),
  durationLabel: required(100),
  totalHours: z19.number({ error: "Dur\xE9e invalide." }).int().min(1).max(2e4),
  priceGnf: AmountGnf,
  applicationFeeGnf: AmountGnf,
  registrationFeeGnf: AmountGnf,
  auditEligible: z19.boolean(),
  auditDays: z19.number({ error: "Dur\xE9e invalide." }).int().min(1).max(90),
  isPublished: z19.boolean(),
  summary: required(2e3),
  objectives: z19.array(required(300)).max(30),
  semesters: z19.array(SemesterSchema).max(30),
  internships: z19.array(InternshipSchema).max(30),
  practicals: z19.array(PracticalSchema).max(30),
  prerequisites: required(1e3),
  scheduleLabel: required(200),
  minAttendancePercent: z19.number({ error: "Taux invalide." }).int().min(0).max(100),
  teacherIds: z19.array(z19.number().int().positive()).max(12)
};
var ProgramCreateSchema = z19.object(ProgramFields);
var ProgramUpdateSchema = ProgramCreateSchema.partial().refine(
  (value) => Object.values(value).some((field) => field !== void 0),
  { error: "Aucune modification fournie.", path: [] }
);
var CohortCreateSchema = z19.object({
  label: required(80),
  startDate: z19.iso.date("Date de d\xE9but invalide (format AAAA-MM-JJ)."),
  applicationDeadline: z19.iso.date("Date limite invalide (format AAAA-MM-JJ).").optional()
});
var ProgramSlugParams = z19.object({
  slug: z19.string().min(1).max(120).regex(/^[a-zA-Z0-9-]+$/, "Identifiant de formation invalide.")
});
var CATALOG_DURATIONS = ["courte", "moyenne", "longue"];
var CatalogQuerySchema = z19.object({
  type: z19.enum(PROGRAM_TYPES).optional(),
  format: z19.enum(PROGRAM_FORMATS).optional(),
  domain: optional(100).min(1).optional(),
  level: optional(100).min(1).optional(),
  duration: z19.enum(CATALOG_DURATIONS).optional(),
  auditOnly: z19.enum(["1"]).optional(),
  minPrice: z19.coerce.number().int().min(0).optional(),
  maxPrice: z19.coerce.number().int().min(0).optional(),
  q: optional(100).optional(),
  sort: z19.enum(["relevance", "price_asc", "price_desc", "title"]).default("relevance"),
  page: z19.coerce.number().int().min(1).max(1e4).default(1),
  // 200 : l'espace personnel charge le catalogue entier pour afficher les tarifs localement.
  limit: z19.coerce.number().int().min(1).max(200).default(50)
});

// server/services/catalog.ts
init_programs();
init_errors();
init_audit_log();
var COLUMN_OF = {
  code: "code",
  title: "title",
  type: "type",
  domain: "domain",
  level: "level",
  format: "format",
  formatLabel: "format_label",
  durationLabel: "duration_label",
  totalHours: "total_hours",
  priceGnf: "price_gnf",
  applicationFeeGnf: "application_fee_gnf",
  registrationFeeGnf: "registration_fee_gnf",
  auditEligible: "audit_eligible",
  auditDays: "audit_days",
  isPublished: "is_published",
  summary: "summary",
  objectives: "objectives_json",
  semesters: "semesters_json",
  internships: "internships_json",
  practicals: "practicals_json",
  prerequisites: "prerequisites",
  scheduleLabel: "schedule_label",
  minAttendancePercent: "min_attendance_percent"
};
var COLUMNS2 = Object.values(COLUMN_OF);
var PRICE_COLUMNS = ["price_gnf", "application_fee_gnf", "registration_fee_gnf"];
function toColumns(input) {
  const values = {};
  for (const [field, column] of Object.entries(COLUMN_OF)) {
    const value = input[field];
    if (value !== void 0) values[column] = value;
  }
  return values;
}
function applyFeeRule(values, type) {
  if (type === "ponctuelle") {
    values.application_fee_gnf = 0;
    values.registration_fee_gnf = 0;
  }
}
async function assertTeachers(db, teacherIds) {
  if (!teacherIds) return;
  const valid = await countValidTeachers(db, teacherIds);
  if (valid !== new Set(teacherIds).size) {
    throw conflict("Un des enseignants indiqu\xE9s n\u2019existe pas ou n\u2019a pas un r\xF4le d\u2019enseignant.");
  }
}
async function assertPublishable(db, programId, publish2) {
  if (!publish2) return;
  if (await countPublishedLessons(db, programId) === 0) {
    throw conflict("Impossible de publier une formation sans contenu : publiez d\u2019abord au moins une le\xE7on.");
  }
}
function diff(before, after, columns) {
  const changes = {};
  for (const column of columns) {
    const key2 = column;
    if (JSON.stringify(before[key2]) !== JSON.stringify(after[key2])) {
      changes[column] = PRICE_COLUMNS.includes(column) ? { before: before[key2], after: after[key2], price: true } : { before: before[key2], after: after[key2] };
    }
  }
  return changes;
}
async function createProgram(db, input, actor2) {
  await assertTeachers(db, input.teacherIds);
  const values = toColumns(input);
  values.is_published = false;
  values.slug = await uniqueSlug(db, input.title, input.code);
  values.search_text = searchTextOf(input);
  applyFeeRule(values, input.type);
  const existing = await db.one("SELECT id FROM programs WHERE lower(code) = lower($1)", [input.code]);
  if (existing) throw conflict(`Le code ${input.code} est d\xE9j\xE0 utilis\xE9 par une autre formation.`);
  const row = await db.tx(async (tx) => {
    const created = await createProgramRow(tx, values);
    await replaceProgramTeachers(tx, created.id, input.teacherIds);
    return created;
  });
  await logAudit(db, {
    actorId: actor2.id,
    action: "program.create",
    targetType: "program",
    targetId: row.id,
    details: { code: row.code, title: row.title, type: row.type, priceGnf: row.price_gnf },
    ip: actor2.ip
  });
  return row;
}
async function updateProgram(db, id, input, actor2) {
  const before = await findProgram(db, id);
  if (!before) throw notFound("Formation introuvable.");
  await assertTeachers(db, input.teacherIds);
  await assertPublishable(db, id, input.isPublished);
  const values = toColumns(input);
  applyFeeRule(values, input.type ?? before.type);
  const searchable = ["title", "domain", "level", "summary"];
  if (searchable.some((field) => input[field] !== void 0)) {
    values.search_text = searchTextOf({
      title: input.title ?? before.title,
      domain: input.domain ?? before.domain,
      level: input.level ?? before.level,
      summary: input.summary ?? before.summary
    });
  }
  const row = await db.tx(async (tx) => {
    const updated = await updateProgramRow(tx, id, values);
    if (updated && input.teacherIds) await replaceProgramTeachers(tx, id, input.teacherIds);
    return updated;
  });
  if (!row) throw notFound("Formation introuvable.");
  await logAudit(db, {
    actorId: actor2.id,
    action: "program.update",
    targetType: "program",
    targetId: id,
    details: { code: row.code, changes: diff(before, row, COLUMNS2), teacherIds: input.teacherIds },
    ip: actor2.ip
  });
  return row;
}

// server/routes/programs.ts
init_audit_log();
var NO_EXTRAS = { teachers: [], nextCohort: null };
var isPast = (cohort) => new Date(cohort.start_date).toISOString().slice(0, 10) < (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
async function loadExtras(db, rows) {
  const ids = rows.map((row) => row.id);
  const [teachers, cohorts] = await Promise.all([
    teachersByProgram(db, ids),
    nextCohortsByProgram(db, ids)
  ]);
  await withImageUrls(db, rows);
  return new Map(
    rows.map((row) => [row.id, { teachers: teachers.get(row.id) ?? [], nextCohort: cohorts.get(row.id) ?? null }])
  );
}
var canPreviewUnpublished = (user) => !!user && hasPermission(user.role, "catalog:manage");
var listCatalog = async (req, res) => {
  const { db } = publicContext(req, res);
  const query = validated(req, "query");
  const { rows, total } = await listPrograms(db, {
    ...query,
    includeUnpublished: canPreviewUnpublished(req.authUser)
  });
  const extras = await loadExtras(db, rows);
  res.json({
    programs: rows.map((row) => toProgramDto(row, extras.get(row.id) ?? NO_EXTRAS)),
    total,
    page: query.page,
    limit: query.limit
  });
};
var programDetail = async (req, res) => {
  const { db } = publicContext(req, res);
  const { slug } = validated(req, "params");
  const program = await findProgramBySlug(db, slug);
  if (!program || !program.is_published && !canPreviewUnpublished(req.authUser)) {
    throw notFound("Formation introuvable.");
  }
  const [extras, modules, cohorts] = await Promise.all([
    loadExtras(db, [program]),
    listModuleOutlines(db, program.id),
    listCohorts(db, program.id)
  ]);
  res.json({
    program: toProgramDto(program, extras.get(program.id) ?? NO_EXTRAS),
    modules,
    upcomingCohorts: cohorts.filter((cohort) => !isPast(cohort)).map(toCohortDto)
  });
};
var catalogFacets2 = async (req, res) => {
  const { db } = publicContext(req, res);
  res.json(await catalogFacets(db));
};
var listForAdmin3 = async (req, res) => {
  const { db } = requestContext(req, res);
  const rows = await listAllPrograms(db);
  const extras = await loadExtras(db, rows);
  res.json({
    programs: rows.map((row) => toProgramAdminDto(row, extras.get(row.id) ?? NO_EXTRAS))
  });
};
var create4 = async (req, res) => {
  const ctx = requestContext(req, res);
  const input = validated(req, "body");
  const row = await createProgram(ctx.db, input, { id: ctx.userId, ip: ctx.ip });
  const extras = await loadExtras(ctx.db, [row]);
  res.status(201).json(toProgramAdminDto(row, extras.get(row.id) ?? NO_EXTRAS));
};
var update3 = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const input = validated(req, "body");
  const row = await updateProgram(ctx.db, id, input, { id: ctx.userId, ip: ctx.ip });
  const extras = await loadExtras(ctx.db, [row]);
  res.json(toProgramAdminDto(row, extras.get(row.id) ?? NO_EXTRAS));
};
var uploadImage = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  if (!await findProgram(ctx.db, id)) throw notFound("Formation introuvable.");
  const file = uploadedFile(req);
  const kind = await sniffFileType(file.buffer);
  if (kind !== "jpg" && kind !== "png" && kind !== "webp") {
    throw badRequest("Format d\u2019image non pris en charge : JPEG, PNG ou WebP attendu.");
  }
  const image = await storePublicImage(ctx.db, {
    buffer: file.buffer,
    ownerId: ctx.userId,
    originalName: file.originalName
  });
  const row = await updateProgramRow(ctx.db, id, { image_media_id: image.id });
  await logAudit(ctx.db, {
    actorId: ctx.userId,
    action: "program.image",
    targetType: "program",
    targetId: id,
    details: { mediaId: image.id },
    ip: ctx.ip
  });
  res.json({
    imageUrl: `/media/${image.storage_path.replace(/^public\//, "")}`,
    updatedAt: row?.updated_at.toISOString()
  });
};
var createCohort = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const input = validated(req, "body");
  const program = await findProgram(ctx.db, id);
  if (!program) throw notFound("Formation introuvable.");
  if (input.applicationDeadline && input.applicationDeadline >= input.startDate) {
    throw badRequest("La date limite de candidature doit pr\xE9c\xE9der le d\xE9but de la rentr\xE9e.");
  }
  const cohort = await insertCohort(ctx.db, id, input);
  await logAudit(ctx.db, {
    actorId: ctx.userId,
    action: "cohort.create",
    targetType: "program",
    targetId: id,
    details: input,
    ip: ctx.ip
  });
  res.status(201).json(toCohortDto(cohort));
};
var deleteCohort2 = async (req, res) => {
  const ctx = requestContext(req, res);
  const { id } = validated(req, "params");
  const cohort = await ctx.db.one("SELECT program_id FROM cohorts WHERE id = $1", [id]);
  if (!cohort || !await deleteCohort(ctx.db, cohort.program_id, id)) throw notFound("Rentr\xE9e introuvable.");
  await logAudit(ctx.db, {
    actorId: ctx.userId,
    action: "cohort.delete",
    targetType: "cohort",
    targetId: id,
    ip: ctx.ip
  });
  res.json({ ok: true });
};
function programRouteSpecs() {
  return [
    {
      method: "get",
      path: "/api/programs",
      summary: "Catalogue des formations, avec filtres et recherche",
      tags: ["Catalogue"],
      auth: "public",
      guard: [optionalAuth],
      query: CatalogQuerySchema,
      handler: listCatalog
    },
    {
      method: "get",
      path: "/api/catalog/facets",
      summary: "Valeurs propos\xE9es par les filtres du catalogue",
      tags: ["Catalogue"],
      auth: "public",
      handler: catalogFacets2
    },
    {
      method: "get",
      path: "/api/programs/:slug",
      summary: "D\xE9tail d\u2019une formation : programme, enseignants, rentr\xE9es",
      tags: ["Catalogue"],
      auth: "public",
      guard: [optionalAuth],
      params: ProgramSlugParams,
      handler: programDetail
    },
    {
      method: "get",
      path: "/api/admin/programs",
      summary: "Toutes les formations, brouillons compris (administration)",
      tags: ["Administration"],
      auth: "permission",
      permission: "catalog:manage",
      handler: listForAdmin3
    },
    {
      method: "post",
      path: "/api/admin/programs",
      summary: "Cr\xE9er une formation (en brouillon)",
      tags: ["Administration"],
      auth: "permission",
      permission: "catalog:manage",
      body: ProgramCreateSchema,
      handler: create4
    },
    {
      method: "patch",
      path: "/api/admin/programs/:id",
      summary: "Modifier une formation (prix, contenu, publication, enseignants)",
      tags: ["Administration"],
      auth: "permission",
      permission: "catalog:manage",
      params: IdParams,
      body: ProgramUpdateSchema,
      handler: update3
    },
    {
      method: "post",
      path: "/api/admin/programs/:id/image",
      summary: "Remplacer le visuel d\u2019une formation (JPEG, PNG, WebP ; 5 Mo maximum)",
      tags: ["Administration"],
      auth: "permission",
      permission: "catalog:manage",
      params: IdParams,
      middleware: [uploadMiddleware(UPLOAD_LIMITS.programImage, "image")],
      handler: uploadImage
    },
    {
      method: "post",
      path: "/api/admin/programs/:id/cohorts",
      summary: "Planifier une rentr\xE9e",
      tags: ["Administration"],
      auth: "permission",
      permission: "catalog:manage",
      params: IdParams,
      body: CohortCreateSchema,
      handler: createCohort
    },
    {
      method: "delete",
      path: "/api/admin/cohorts/:id",
      summary: "Supprimer une rentr\xE9e",
      tags: ["Administration"],
      auth: "permission",
      permission: "catalog:manage",
      params: IdParams,
      handler: deleteCohort2
    }
  ];
}
function mountProgramRoutes(router, records) {
  registerRoutes(router, programRouteSpecs(), records);
}

// server/routes/teaching.ts
init_errors();
var TAG6 = "Portail enseignant";
var actorOf5 = (req, res) => {
  const ctx = requestContext(req, res);
  return {
    id: ctx.user.id,
    role: ctx.user.role,
    ip: ctx.ip,
    firstName: ctx.user.firstName,
    lastName: ctx.user.lastName
  };
};
var showProgram = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated(req, "params");
  res.json(await teachingProgram(ctx.db, ctx.user, programId));
};
var addModule = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated(req, "params");
  const input = validated(req, "body");
  res.status(201).json(await createModule(ctx.db, actorOf5(req, res), programId, input));
};
var patchModule = async (req, res) => {
  const ctx = requestContext(req, res);
  const { moduleId } = validated(req, "params");
  res.json(await updateModule(ctx.db, actorOf5(req, res), moduleId, validated(req, "body")));
};
var removeModule = async (req, res) => {
  const ctx = requestContext(req, res);
  const { moduleId } = validated(req, "params");
  await deleteModule(ctx.db, actorOf5(req, res), moduleId);
  res.status(204).end();
};
var addLesson = async (req, res) => {
  const ctx = requestContext(req, res);
  const { moduleId } = validated(req, "params");
  const input = validated(req, "body");
  res.status(201).json(await createLesson(ctx.db, actorOf5(req, res), moduleId, input));
};
var patchLesson = async (req, res) => {
  const ctx = requestContext(req, res);
  const { lessonId } = validated(req, "params");
  res.json(await updateLesson(ctx.db, actorOf5(req, res), lessonId, validated(req, "body")));
};
var removeLesson = async (req, res) => {
  const ctx = requestContext(req, res);
  const { lessonId } = validated(req, "params");
  await deleteLesson(ctx.db, actorOf5(req, res), lessonId);
  res.status(204).end();
};
var attachVideo = async (req, res) => {
  const ctx = requestContext(req, res);
  const { lessonId } = validated(req, "params");
  res.json(await attachLessonMedia(ctx.db, actorOf5(req, res), lessonId, "video", uploadedFile(req)));
};
var attachDocument = async (req, res) => {
  const ctx = requestContext(req, res);
  const { lessonId } = validated(req, "params");
  res.json(await attachLessonMedia(ctx.db, actorOf5(req, res), lessonId, "document", uploadedFile(req)));
};
var attachVideoFromExisting = async (req, res) => {
  const ctx = requestContext(req, res);
  const { lessonId } = validated(req, "params");
  const { mediaId } = validated(req, "body");
  res.json(await attachLessonMediaFromExisting(ctx.db, actorOf5(req, res), lessonId, "video", mediaId));
};
var attachDocumentFromExisting = async (req, res) => {
  const ctx = requestContext(req, res);
  const { lessonId } = validated(req, "params");
  const { mediaId } = validated(req, "body");
  res.json(await attachLessonMediaFromExisting(ctx.db, actorOf5(req, res), lessonId, "document", mediaId));
};
var uploadScorm = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated(req, "params");
  await assertCanTeach(ctx.db, ctx.user, programId);
  const pkg = await uploadScormPackage(ctx.db, {
    programId,
    file: uploadedFile(req),
    uploadedBy: ctx.userId
  });
  res.status(201).json(toPackageDto(pkg));
};
var removeScorm = async (req, res) => {
  const ctx = requestContext(req, res);
  const { packageId } = validated(req, "params");
  const pkg = await ctx.db.one("SELECT program_id FROM scorm_packages WHERE id = $1", [
    packageId
  ]);
  if (!pkg) throw notFound("Contenu SCORM introuvable.");
  await assertCanTeach(ctx.db, ctx.user, pkg.program_id);
  await deleteScormPackage(ctx.db, packageId);
  res.status(204).end();
};
var scormAttempts = async (req, res) => {
  const ctx = requestContext(req, res);
  const { packageId } = validated(req, "params");
  const pkg = await ctx.db.one("SELECT program_id FROM scorm_packages WHERE id = $1", [
    packageId
  ]);
  if (!pkg) throw notFound("Contenu SCORM introuvable.");
  await assertCanTeach(ctx.db, ctx.user, pkg.program_id);
  res.json({ attempts: await listScormAttemptsOf(ctx.db, packageId) });
};
var addWebinar = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated(req, "params");
  await assertCanTeach(ctx.db, ctx.user, programId);
  const input = validated(req, "body");
  res.status(201).json(
    await createWebinar(ctx.db, actorOf5(req, res), programId, {
      title: input.title,
      description: input.description,
      startsAt: input.startsAt,
      durationMinutes: input.durationMinutes,
      joinUrl: input.joinUrl,
      moduleId: input.moduleId
    })
  );
};
var programOfWebinar = async (db, webinarId) => {
  const row = await db.one("SELECT program_id FROM webinars WHERE id = $1", [webinarId]);
  if (!row) throw notFound("Webinaire introuvable.");
  return row.program_id;
};
var patchWebinar = async (req, res) => {
  const ctx = requestContext(req, res);
  const { webinarId } = validated(req, "params");
  await assertCanTeach(ctx.db, ctx.user, await programOfWebinar(ctx.db, webinarId));
  const input = validated(req, "body");
  res.json(await updateWebinar(ctx.db, actorOf5(req, res), webinarId, input));
};
var removeWebinar = async (req, res) => {
  const ctx = requestContext(req, res);
  const { webinarId } = validated(req, "params");
  await assertCanTeach(ctx.db, ctx.user, await programOfWebinar(ctx.db, webinarId));
  await deleteWebinar(ctx.db, actorOf5(req, res), webinarId);
  res.status(204).end();
};
var attachRecordingMedia = async (req, res) => {
  const ctx = requestContext(req, res);
  const { webinarId } = validated(req, "params");
  await assertCanTeach(ctx.db, ctx.user, await programOfWebinar(ctx.db, webinarId));
  res.json(await attachRecording(ctx.db, actorOf5(req, res), webinarId, uploadedFile(req)));
};
var listWebinars = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated(req, "params");
  await assertCanTeach(ctx.db, ctx.user, programId);
  res.json({ webinars: await teachingWebinars(ctx.db, programId) });
};
var listConversations = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId } = validated(req, "params");
  await assertCanTeach(ctx.db, ctx.user, programId);
  res.json({ conversations: await staffConversations(ctx.db, ctx.user, programId) });
};
var readThread = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId, studentId } = validated(req, "params");
  res.json({ messages: await staffThread(ctx.db, ctx.user, programId, studentId) });
};
var reply = async (req, res) => {
  const ctx = requestContext(req, res);
  const { programId, studentId } = validated(req, "params");
  const input = validated(req, "body");
  const sent = await sendMessage(ctx.db, { ...ctx.user, ip: ctx.ip }, programId, input.body, studentId);
  res.status(201).json(sent.message);
};
var exportAttempts = async (req, res) => {
  const ctx = requestContext(req, res);
  const { packageId } = validated(req, "params");
  const pkg = await ctx.db.one("SELECT program_id FROM scorm_packages WHERE id = $1", [
    packageId
  ]);
  if (!pkg) throw notFound("Contenu SCORM introuvable.");
  await assertCanTeach(ctx.db, ctx.user, pkg.program_id);
  const attempts = await listScormAttemptsOf(ctx.db, packageId);
  sendStoredFile(
    res,
    {
      buffer: Buffer.from(
        toCsv(
          ["\xC9tudiant", "\xC9tat", "Note (%)", "Dernier acc\xE8s"],
          attempts.map((row) => [row.studentName, row.status, row.scorePercent ?? "", row.lastAccessAt])
        ),
        "utf8"
      ),
      mime: "text/csv; charset=utf-8",
      fileName: "suivi-scorm.csv"
    },
    "attachment"
  );
};
function teachingRouteSpecs() {
  return [
    {
      method: "get",
      path: "/api/teaching/programs/:programId",
      summary: "Formation vue de son \xE9quipe : modules, le\xE7ons, brouillons",
      tags: [TAG6],
      auth: "session",
      params: ProgramIdParams2,
      handler: showProgram
    },
    {
      method: "post",
      path: "/api/teaching/programs/:programId/modules",
      summary: "Ajouter un module \xE0 la formation",
      tags: [TAG6],
      auth: "session",
      params: ProgramIdParams2,
      body: TeachingModuleCreateSchema,
      handler: addModule
    },
    {
      method: "patch",
      path: "/api/teaching/modules/:moduleId",
      summary: "Modifier un module (titre, ordre, d\xE9verrouillage, contenu SCORM)",
      tags: [TAG6],
      auth: "session",
      params: ModuleIdParams,
      body: TeachingModulePatchSchema,
      handler: patchModule
    },
    {
      method: "delete",
      path: "/api/teaching/modules/:moduleId",
      summary: "Supprimer un module vide",
      tags: [TAG6],
      auth: "session",
      params: ModuleIdParams,
      handler: removeModule
    },
    {
      method: "post",
      path: "/api/teaching/modules/:moduleId/lessons",
      summary: "Ajouter une le\xE7on \xE0 un module",
      tags: [TAG6],
      auth: "session",
      params: ModuleIdParams,
      body: TeachingLessonCreateSchema,
      handler: addLesson
    },
    {
      method: "patch",
      path: "/api/teaching/lessons/:lessonId",
      summary: "Modifier une le\xE7on : titre, ordre, \xE9tat, contenu",
      tags: [TAG6],
      auth: "session",
      params: LessonIdParams,
      body: TeachingLessonPatchSchema,
      handler: patchLesson
    },
    {
      method: "delete",
      path: "/api/teaching/lessons/:lessonId",
      summary: "Supprimer une le\xE7on",
      tags: [TAG6],
      auth: "session",
      params: LessonIdParams,
      handler: removeLesson
    },
    {
      method: "post",
      path: "/api/teaching/lessons/:lessonId/video",
      summary: "Verser la vid\xE9o MP4 d\u2019une le\xE7on (chiffr\xE9e au repos)",
      tags: [TAG6],
      auth: "session",
      params: LessonIdParams,
      middleware: [uploadMiddleware(UPLOAD_LIMITS.video)],
      handler: attachVideo
    },
    {
      method: "post",
      path: "/api/teaching/lessons/:lessonId/video-from-media",
      summary: "Rattacher \xE0 la le\xE7on une vid\xE9o d\xE9j\xE0 t\xE9l\xE9vers\xE9e en direct",
      tags: [TAG6],
      auth: "session",
      params: LessonIdParams,
      body: LessonMediaFromExistingSchema,
      handler: attachVideoFromExisting
    },
    {
      method: "post",
      path: "/api/teaching/lessons/:lessonId/document",
      summary: "Verser le document PDF d\u2019une le\xE7on (chiffr\xE9 au repos)",
      tags: [TAG6],
      auth: "session",
      params: LessonIdParams,
      middleware: [uploadMiddleware(UPLOAD_LIMITS.lessonDocument)],
      handler: attachDocument
    },
    {
      method: "post",
      path: "/api/teaching/lessons/:lessonId/document-from-media",
      summary: "Rattacher \xE0 la le\xE7on un document d\xE9j\xE0 t\xE9l\xE9vers\xE9 en direct",
      tags: [TAG6],
      auth: "session",
      params: LessonIdParams,
      body: LessonMediaFromExistingSchema,
      handler: attachDocumentFromExisting
    },
    {
      method: "post",
      path: "/api/teaching/programs/:programId/scorm",
      summary: "Verser un colis SCORM 1.2/2004 (zip, manifeste v\xE9rifi\xE9)",
      tags: [TAG6],
      auth: "session",
      params: ProgramIdParams2,
      middleware: [uploadMiddleware(UPLOAD_LIMITS.scormPackage)],
      handler: uploadScorm
    },
    {
      method: "delete",
      path: "/api/teaching/scorm/:packageId",
      summary: "Retirer un colis SCORM non attach\xE9",
      tags: [TAG6],
      auth: "session",
      params: ScormIdParams,
      handler: removeScorm
    },
    {
      method: "get",
      path: "/api/teaching/scorm/:packageId/attempts",
      summary: "Suivi des essais d\u2019un colis SCORM",
      tags: [TAG6],
      auth: "session",
      params: ScormIdParams,
      handler: scormAttempts
    },
    {
      method: "get",
      path: "/api/teaching/scorm/:packageId/attempts.csv",
      summary: "Exporter le suivi des essais SCORM (CSV)",
      tags: [TAG6],
      auth: "session",
      params: ScormIdParams,
      handler: exportAttempts
    },
    {
      method: "get",
      path: "/api/teaching/programs/:programId/webinars",
      summary: "Webinaires de la formation, tels que l\u2019\xE9quipe les voit",
      tags: [TAG6],
      auth: "session",
      params: ProgramIdParams2,
      handler: listWebinars
    },
    {
      method: "post",
      path: "/api/teaching/programs/:programId/webinars",
      summary: "Planifier un webinaire",
      tags: [TAG6],
      auth: "session",
      params: ProgramIdParams2,
      body: WebinarCreateSchema,
      handler: addWebinar
    },
    {
      method: "patch",
      path: "/api/teaching/webinars/:webinarId",
      summary: "Modifier un webinaire : horaire, lien, \xE9tat",
      tags: [TAG6],
      auth: "session",
      params: WebinarIdParams,
      body: WebinarPatchSchema,
      handler: patchWebinar
    },
    {
      method: "delete",
      path: "/api/teaching/webinars/:webinarId",
      summary: "Supprimer un webinaire planifi\xE9",
      tags: [TAG6],
      auth: "session",
      params: WebinarIdParams,
      handler: removeWebinar
    },
    {
      method: "post",
      path: "/api/teaching/webinars/:webinarId/recording",
      summary: "D\xE9poser l\u2019enregistrement MP4 d\u2019un webinaire",
      tags: [TAG6],
      auth: "session",
      params: WebinarIdParams,
      middleware: [uploadMiddleware(UPLOAD_LIMITS.video)],
      handler: attachRecordingMedia
    },
    {
      method: "get",
      path: "/api/teaching/programs/:programId/conversations",
      summary: "Messageries des \xE9tudiants de la formation",
      tags: [TAG6],
      auth: "session",
      params: ProgramIdParams2,
      handler: listConversations
    },
    {
      method: "get",
      path: "/api/teaching/programs/:programId/conversations/:studentId",
      summary: "Lire le fil d\u2019un \xE9tudiant",
      tags: [TAG6],
      auth: "session",
      params: StudentIdParams.merge(ProgramIdParams2),
      handler: readThread
    },
    {
      method: "post",
      path: "/api/teaching/programs/:programId/conversations/:studentId",
      summary: "R\xE9pondre \xE0 un \xE9tudiant",
      tags: [TAG6],
      auth: "session",
      params: StudentIdParams.merge(ProgramIdParams2),
      body: MessageSendSchema,
      handler: reply
    }
  ];
}
function mountTeachingRoutes(router, records) {
  registerRoutes(router, teachingRouteSpecs(), records);
}

// server/routes/uploads.ts
import crypto12 from "node:crypto";
import { z as z20 } from "zod";
init_programs();
init_errors();
var TAG7 = "Fichiers";
var DIRECT_LIMITS = {
  video: 2 * 1024 * 1024 * 1024,
  scorm: 200 * 1024 * 1024,
  document: 50 * 1024 * 1024,
  image: 10 * 1024 * 1024
};
var GCM_FRAME_BYTES = 16 + 4 + 12;
var DirectTokenSchema = z20.object({
  kind: z20.enum(MEDIA_KINDS, { error: "Nature de fichier inconnue." }),
  sizeBytes: z20.number({ error: "Taille invalide." }).int().positive("La taille doit \xEAtre strictement positive."),
  contentType: z20.string().trim().regex(/^[\w.+-]+\/[\w.+-]+$/, "Type de contenu invalide.").max(160, "Type de contenu trop long."),
  originalName: required(255)
}).strict();
var ivSchema = z20.string().trim().regex(/^[A-Za-z0-9+/\-_]{16}$/, "Vecteur d\u2019initialisation invalide.").refine((value) => Buffer.from(value, "base64").byteLength === 12, "Vecteur d\u2019initialisation invalide.");
var DirectCompleteSchema = z20.object({
  pathname: z20.string().trim().min(1, "Ce champ est obligatoire.").max(300, "Chemin trop long."),
  iv: ivSchema,
  originalName: z20.string().trim().max(255, "Nom trop long.").optional()
}).strict();
var ScormFromMediaSchema = z20.object({
  programId: PositiveId,
  mediaId: PositiveId,
  title: required(200)
}).strict();
function assertCanUploadDirect(user) {
  if (!hasPermission(user.role, "courses:edit_own")) {
    throw forbidden("T\xE9l\xE9versement r\xE9serv\xE9 \xE0 l\u2019\xE9quipe p\xE9dagogique.");
  }
}
function directLimitOf(kind) {
  const limit = DIRECT_LIMITS[kind];
  if (limit === void 0) {
    throw unprocessable(
      "T\xE9l\xE9versement direct non pr\xE9vu pour cette nature de fichier : utilisez le versement standard."
    );
  }
  return limit;
}
var directToken = async (req, res) => {
  const ctx = requestContext(req, res);
  assertCanUploadDirect(ctx.user);
  const input = validated(req, "body");
  if (!isBlobStorage()) {
    throw unprocessable("T\xE9l\xE9versement direct indisponible : le stockage objet n\u2019est pas configur\xE9.");
  }
  const limit = directLimitOf(input.kind);
  if (input.sizeBytes > limit) {
    throw badRequest(`Fichier trop volumineux : ${Math.round(limit / (1024 * 1024))} Mo au maximum.`);
  }
  const pathname = ["files", input.kind, randomToken(2), `${randomToken(16)}.bin`].join("/");
  const fileKey = crypto12.randomBytes(32).toString("base64");
  const pending = await ctx.db.one(
    `INSERT INTO pending_uploads (pathname, kind, owner_id, size_bytes, content_type, original_name, file_key)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING pathname, kind, owner_id, size_bytes, content_type, original_name, file_key`,
    [pathname, input.kind, ctx.userId, input.sizeBytes, input.contentType, input.originalName, fileKey]
  );
  if (!pending) throw new Error("Enregistrement du t\xE9l\xE9versement impossible.");
  const { generateClientTokenFromReadWriteToken } = await import("@vercel/blob/client");
  const token = await generateClientTokenFromReadWriteToken({
    pathname,
    maximumSizeInBytes: input.sizeBytes + GCM_FRAME_BYTES,
    allowedContentTypes: ["application/octet-stream"],
    addRandomSuffix: false,
    allowOverwrite: false
  });
  res.status(201).json({ token, pathname, fileKey });
};
var directComplete = async (req, res) => {
  const ctx = requestContext(req, res);
  assertCanUploadDirect(ctx.user);
  const input = validated(req, "body");
  const pending = await ctx.db.one(
    "SELECT pathname, kind, owner_id, size_bytes, content_type, original_name, file_key FROM pending_uploads WHERE pathname = $1",
    [input.pathname]
  );
  if (!pending) throw notFound("T\xE9l\xE9versement inconnu ou expir\xE9.");
  if (pending.owner_id !== ctx.userId) throw forbidden("Ce t\xE9l\xE9versement appartient \xE0 un autre compte.");
  const originalName = input.originalName ?? pending.original_name;
  const media = await ctx.db.tx(async (tx) => {
    const row = await tx.one(
      "DELETE FROM pending_uploads WHERE pathname = $1 RETURNING pathname, kind, owner_id, size_bytes, content_type, original_name, file_key",
      [input.pathname]
    );
    if (!row) return null;
    return tx.one(
      `INSERT INTO media_assets (kind, owner_id, original_name, mime, size_bytes, storage_path, sha256, encryption_iv, status, direct_key, metadata_json)
       VALUES ($1, $2, $3, $4, $5, $6, 'direct', $7, 'ready', $8, '{}'::jsonb)
       RETURNING id, kind, owner_id, original_name, mime, size_bytes, storage_path, sha256, status, metadata_json, created_at`,
      [
        row.kind,
        row.owner_id,
        originalName.slice(0, 255),
        row.content_type,
        row.size_bytes,
        row.pathname,
        input.iv,
        row.file_key
      ]
    );
  });
  if (!media) throw notFound("T\xE9l\xE9versement inconnu ou d\xE9j\xE0 confirm\xE9.");
  res.json({
    media: {
      id: media.id,
      kind: media.kind,
      originalName: media.original_name,
      mime: media.mime,
      sizeBytes: media.size_bytes,
      storagePath: media.storage_path
    }
  });
};
var scormFromMedia = async (req, res) => {
  const ctx = requestContext(req, res);
  assertCanUploadDirect(ctx.user);
  const input = validated(req, "body");
  if (!await findProgram(ctx.db, input.programId)) throw notFound("Formation introuvable.");
  const media = await findMedia(ctx.db, input.mediaId);
  if (!media) throw notFound("M\xE9dia introuvable.");
  const pkg = await createPackageFromMedia(ctx.db, {
    programId: input.programId,
    mediaId: input.mediaId,
    ownerId: ctx.userId,
    title: input.title,
    originalName: media.original_name
  });
  res.status(201).json(pkg);
};
function uploadsRouteSpecs() {
  return [
    {
      method: "post",
      path: "/api/uploads/direct-token",
      summary: "D\xE9livre un jeton de t\xE9l\xE9versement direct (navigateur \u2192 stockage objet, chiffr\xE9 c\xF4t\xE9 client)",
      tags: [TAG7],
      auth: "session",
      body: DirectTokenSchema,
      handler: directToken
    },
    {
      method: "post",
      path: "/api/uploads/direct-complete",
      summary: "Confirme un t\xE9l\xE9versement direct et enregistre le m\xE9dia associ\xE9",
      tags: [TAG7],
      auth: "session",
      body: DirectCompleteSchema,
      handler: directComplete
    },
    {
      method: "post",
      path: "/api/uploads/scorm/from-media",
      summary: "Cr\xE9e, pour une formation, un colis SCORM depuis un m\xE9dia d\xE9j\xE0 t\xE9l\xE9vers\xE9",
      tags: [TAG7],
      auth: "session",
      body: ScormFromMediaSchema,
      handler: scormFromMedia
    }
  ];
}
function mountUploadsRoutes(router, records) {
  registerRoutes(router, uploadsRouteSpecs(), records);
}

// server/routes/webhooks.ts
import express from "express";
import { z as z21 } from "zod";
init_errors();

// server/lib/webhooks.ts
import crypto13 from "node:crypto";
var WEBHOOK_TOLERANCE_SECONDS = 5 * 60;
var VERSION = "v1";
function keyOf2(secret) {
  if (secret.startsWith("whsec_")) return Buffer.from(secret.slice("whsec_".length), "base64");
  return Buffer.from(secret, "utf8");
}
function signatureOf2(secret, id, timestamp, payload) {
  return crypto13.createHmac("sha256", keyOf2(secret)).update(`${id}.${timestamp}.${payload}`).digest("base64");
}
function verifyWebhook(options) {
  const { payload, headers, secret } = options;
  const tolerance = options.toleranceSeconds ?? WEBHOOK_TOLERANCE_SECONDS;
  if (!headers.id || !headers.timestamp || !headers.signature) {
    return "en-t\xEAtes de signature absents";
  }
  if (payload.length > 512 * 1024) return "corps trop volumineux";
  const timestamp = Number(headers.timestamp);
  if (!Number.isInteger(timestamp) || Math.abs(Math.floor(Date.now() / 1e3) - timestamp) > tolerance) {
    return "horodatage invalide ou trop ancien";
  }
  const expected = signatureOf2(secret, headers.id, headers.timestamp, payload);
  const valid = headers.signature.split(/\s+/).some((candidate) => {
    const [version, value] = candidate.split(",");
    return version === VERSION && value !== void 0 && timingSafeEqualStrings(value, expected);
  });
  return valid ? null : "signature invalide";
}

// server/routes/webhooks.ts
var rawBody = express.raw({ type: "*/*", limit: "512kb" });
var ResendEventSchema = z21.object({
  type: z21.string().max(100),
  data: z21.object({
    event_id: z21.string().max(200).optional(),
    email: z21.string().max(254).optional(),
    bounce: z21.object({ type: z21.string().max(50).optional(), message: z21.string().max(500).optional() }).optional()
  }).optional()
});
var SandboxEventSchema = z21.object({
  eventId: z21.string().min(8).max(120).regex(/^[A-Za-z0-9_.:-]+$/),
  orderPublicId: z21.string().regex(PUBLIC_ID_PATTERN),
  outcome: z21.enum(["paid", "failed", "cancelled"])
});
function header2(req, name) {
  const value = req.headers[name];
  return typeof value === "string" ? value : void 0;
}
function bodyOf(req) {
  return Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
}
function parseJson(text2) {
  try {
    return JSON.parse(text2);
  } catch {
    return null;
  }
}
var resendWebhook = async (req, res) => {
  if (!config.RESEND_WEBHOOK_SECRET) throw unauthorized("Notifications non configur\xE9es.");
  const payload = bodyOf(req);
  const headers = {
    id: header2(req, "svix-id"),
    timestamp: header2(req, "svix-timestamp"),
    signature: header2(req, "svix-signature")
  };
  const refusal = verifyWebhook({ payload, headers, secret: config.RESEND_WEBHOOK_SECRET });
  if (refusal) {
    logger.warn({ reason: refusal, ip: req.ip }, "Notification Resend refus\xE9e");
    throw unauthorized("Signature de notification invalide.");
  }
  const parsed = ResendEventSchema.safeParse(parseJson(payload));
  if (!parsed.success) throw badRequest("Notification illisible.");
  const { type, data } = parsed.data;
  const db = getDb(req);
  const externalId = data?.event_id || headers.id;
  const claimed = await db.one(
    `INSERT INTO webhook_events (provider, external_id, event_type, payload_json)
     VALUES ('resend', $1, $2, $3::jsonb)
     ON CONFLICT (provider, external_id) DO NOTHING
     RETURNING id`,
    [externalId, type, payload]
  );
  if (!claimed) {
    res.json({ received: true, duplicate: true });
    return;
  }
  await db.execute("UPDATE webhook_events SET processed_at = now() WHERE id = $1", [claimed.id]);
  const email = (data?.email ?? "").trim().toLowerCase();
  const bounceType = data?.bounce?.type;
  const mustSuppress = email.length > 0 && (type === "email.complained" || type === "email.bounced" && (bounceType === "Permanent" || bounceType === "Undetermined"));
  if (mustSuppress) {
    const reason = type === "email.complained" ? "Plainte pour spam d\xE9clar\xE9e par le destinataire." : `Rebond d\xE9finitif : ${data?.bounce?.message ?? "adresse inaccessible"}`;
    await suppressEmail(db, email, reason);
    await logSecurityEvent(db, {
      email,
      eventType: "email_address_suppressed",
      severity: "warning",
      details: reason
    });
  }
  res.json({ received: true });
};
var sandboxPaymentWebhook = async (req, res) => {
  if (!sandboxEnabled() || !config.SANDBOX_WEBHOOK_SECRET) throw unauthorized("Notifications non configur\xE9es.");
  const payload = bodyOf(req);
  const refusal = verifyWebhook({
    payload,
    headers: {
      id: header2(req, "webhook-id"),
      timestamp: header2(req, "webhook-timestamp"),
      signature: header2(req, "webhook-signature")
    },
    secret: config.SANDBOX_WEBHOOK_SECRET
  });
  if (refusal) {
    logger.warn({ reason: refusal, ip: req.ip }, "Notification du prestataire simul\xE9 refus\xE9e");
    throw unauthorized("Signature de notification invalide.");
  }
  const parsed = SandboxEventSchema.safeParse(parseJson(payload));
  if (!parsed.success) throw badRequest("Notification illisible.");
  const db = getDb(req);
  const session2 = await findSandboxSession(db, parsed.data.orderPublicId);
  if (!session2) throw notFound("Paiement d\u2019essai introuvable.");
  const outcome = await processPaymentNotification(db, {
    eventId: parsed.data.eventId,
    provider: "sandbox",
    eventType: `sandbox.${parsed.data.outcome}`,
    status: parsed.data.outcome,
    orderPublicId: parsed.data.orderPublicId,
    providerRef: session2.ref,
    amountGnf: session2.amount_gnf,
    transactionId: `pi_${session2.ref}`,
    payload
  });
  res.json({ received: true, outcome });
};
var stripePaymentWebhook = async (req, res) => {
  if (config.PAYMENT_PROVIDER !== "stripe" || !config.STRIPE_WEBHOOK_SECRET) {
    throw unauthorized("Notifications non configur\xE9es.");
  }
  const payload = bodyOf(req);
  const refusal = verifyStripeSignature({
    payload,
    header: header2(req, "stripe-signature"),
    secret: config.STRIPE_WEBHOOK_SECRET
  });
  if (refusal) {
    logger.warn({ reason: refusal, ip: req.ip }, "Notification Stripe refus\xE9e");
    await logSecurityEvent(getDb(req), {
      eventType: "payment_webhook_refused",
      severity: "warning",
      ip: req.ip,
      details: `Notification de r\xE8glement refus\xE9e : ${refusal}.`
    });
    throw unauthorized("Signature de notification invalide.");
  }
  const reading = stripeEventToNotification(parseJson(payload));
  if (!reading.eventId || !reading.eventType) throw badRequest("Notification illisible.");
  const outcome = reading.notification ? await processPaymentNotification(getDb(req), reading.notification) : "ignored";
  res.json({ received: true, outcome });
};
function webhookRouteSpecs() {
  return [
    {
      method: "post",
      path: "/api/webhooks/resend",
      summary: "Notifications de Resend (rebonds, plaintes) ; signature v\xE9rifi\xE9e",
      tags: ["Webhooks"],
      auth: "public",
      guard: [rawBody],
      handler: resendWebhook
    },
    {
      method: "post",
      path: "/api/webhooks/payments/sandbox",
      summary: "R\xE8glements annonc\xE9s par le prestataire simul\xE9 ; signature v\xE9rifi\xE9e (d\xE9monstration et tests)",
      tags: ["Webhooks"],
      auth: "public",
      guard: [rawBody],
      handler: sandboxPaymentWebhook
    },
    {
      method: "post",
      path: "/api/webhooks/payments/stripe",
      summary: "R\xE8glements annonc\xE9s par Stripe ; signature v\xE9rifi\xE9e",
      tags: ["Webhooks"],
      auth: "public",
      guard: [rawBody],
      handler: stripePaymentWebhook
    }
  ];
}
function mountWebhookRoutes(router, records) {
  registerRoutes(router, webhookRouteSpecs(), records);
}

// server/routes/index.ts
function mountApiRoutes(api, records, limiters) {
  api.use("/api", limiters.global);
  api.use("/api/lms/attendance/sessions", limiters.presence);
  api.use("/api/auth", limiters.auth);
  api.use("/api/verify", limiters.publicVerify);
  api.use("/api/uploads", limiters.upload);
  api.use("/api/webhooks", limiters.webhook);
  mountAuthRoutes(api, records);
  mountProgramRoutes(api, records);
  mountAccountRoutes(api, records);
  mountEnrollmentRoutes(api, records);
  mountAdmissionRoutes(api, records);
  mountPaymentRoutes(api, records);
  mountFinanceRoutes(api, records);
  mountLmsRoutes(api, records);
  mountLmsContentRoutes(api, records);
  mountTeachingRoutes(api, records);
  mountForumRoutes(api, records);
  mountAttendanceRoutes(api, records);
  mountExamRoutes(api, records);
  mountAdminUserRoutes(api, records);
  mountAdminSettingsRoutes(api, records);
  mountAdminLogRoutes(api, records);
  mountAdminDashboardRoutes(api, records);
  mountUploadsRoutes(api, records);
  mountWebhookRoutes(api, records);
}

// server/app.ts
var projectRoot2 = path6.resolve(path6.dirname(fileURLToPath2(import.meta.url)), "..");
var distDir = path6.join(projectRoot2, "dist");
var JSON_BODY_LIMIT = "1mb";
function createApp(options) {
  const app = express2();
  app.set("trust proxy", parseTrustProxy(config.TRUST_PROXY));
  app.disable("x-powered-by");
  app.locals.db = options.db;
  const routeRecords = [];
  app.locals.routeRecords = routeRecords;
  app.use(requestLogger);
  app.use(securityHeaders);
  app.use(compression());
  app.use(cookieParser());
  const jsonParser = express2.json({ limit: JSON_BODY_LIMIT, type: "application/json" });
  app.use("/api", (req, res, next) => {
    if (req.path.startsWith("/webhooks/")) {
      next();
      return;
    }
    jsonParser(req, res, next);
  });
  app.use(sameOriginJsonOnly);
  app.get("/api/health/live", (_req, res) => {
    res.json({ ok: true, status: "live", mode: config.APP_MODE, timestamp: (/* @__PURE__ */ new Date()).toISOString() });
  });
  app.get("/api/health/ready", async (_req, res) => {
    try {
      await options.db.one("SELECT 1 AS ok");
      res.json({ ok: true, status: "ready", database: "up", timestamp: (/* @__PURE__ */ new Date()).toISOString() });
    } catch (error) {
      logger.error({ err: error }, "Base de donn\xE9es injoignable");
      res.status(503).json({ ok: false, status: "not_ready", database: "down" });
    }
  });
  const api = express2.Router();
  mountApiRoutes(api, routeRecords, createApiLimiters());
  app.use(api);
  app.use(apiNotFoundHandler);
  if (!isBlobStorage()) {
    app.use(
      "/media",
      express2.static(dataPath("public"), {
        maxAge: "365d",
        immutable: true,
        fallthrough: false,
        index: false,
        redirect: false
      })
    );
  }
  if (options.vite) {
    app.use(options.vite.middlewares);
  } else if (fs5.existsSync(distDir)) {
    app.use(
      express2.static(distDir, {
        index: false,
        setHeaders: (res, filePath) => {
          if (/[\\/]assets[\\/]/.test(filePath)) {
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          }
        }
      })
    );
    app.get(/^\/(?!api\/).*/, (req, res, next) => {
      if (req.method !== "GET" && req.method !== "HEAD") {
        next();
        return;
      }
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(path6.join(distDir, "index.html"));
    });
  }
  app.use(errorHandler);
  if (!isProduction) {
    logger.info("Application assembl\xE9e (d\xE9veloppement).");
  }
  return app;
}
function parseTrustProxy(value) {
  if (/^\d+$/.test(value)) return Number(value);
  if (value === "true") return true;
  if (value === "false") return false;
  return value;
}
var buildId = crypto14.createHash("sha256").update(String(Date.now())).digest("hex").slice(0, 12);

// server/db/embedded.ts
import { spawn, spawnSync } from "node:child_process";
import fs6 from "node:fs";
import net from "node:net";
import os3 from "node:os";
import path7 from "node:path";
import pg2 from "pg";
var EXE = process.platform === "win32" ? ".exe" : "";
var INITDB_TIMEOUT_MS = 18e4;
var READY_TIMEOUT_MS = 9e4;
var STOP_TIMEOUT_SECONDS = 30;
var sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
var isAsciiPath = (value) => /^[\u0020-\u007e]*$/.test(value);
function asciiSafePath(preferred) {
  if (process.platform !== "win32" || isAsciiPath(preferred)) return preferred;
  return path7.join(path7.parse(preferred).root, "universite-valmont", path7.basename(preferred));
}
function isPortFree(port, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.unref();
    tester.once("error", () => resolve(false));
    tester.listen({ port, host }, () => {
      tester.close(() => resolve(true));
    });
  });
}
async function findFreePort(preferred, host = "127.0.0.1") {
  if (await isPortFree(preferred, host)) return preferred;
  for (let candidate = preferred + 1; candidate < preferred + 50; candidate += 1) {
    if (await isPortFree(candidate, host)) return candidate;
  }
  throw new Error("Aucun port libre trouv\xE9 pour la base de donn\xE9es embarqu\xE9e.");
}
function readJsonFile(file) {
  try {
    return JSON.parse(fs6.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}
function tail(text2, maxChars = 2e3) {
  const trimmed = text2.trim();
  return trimmed.length > maxChars ? `\u2026${trimmed.slice(-maxChars)}` : trimmed;
}
function childEnvironment() {
  const env = {};
  for (const [key2, value] of Object.entries(process.env)) {
    if (!key2.startsWith("PG") && value !== void 0) env[key2] = value;
  }
  return { ...env, LC_MESSAGES: "C", PGCLIENTENCODING: "UTF8" };
}
function windowsTool(name) {
  return path7.join(process.env.SystemRoot ?? "C:\\Windows", "System32", `${name}.exe`);
}
function runCommand(file, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      cwd: options.cwd,
      env: childEnvironment(),
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(
        new Error(`Commande trop lente (plus de ${Math.round(options.timeoutMs / 1e3)} s) : ${path7.basename(file)}`)
      );
    }, options.timeoutMs);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}
function processExists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}
function isPostgresProcess(pid) {
  if (!processExists(pid)) return false;
  if (process.platform === "win32") {
    const result2 = spawnSync(windowsTool("tasklist"), ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], {
      encoding: "utf8",
      windowsHide: true
    });
    const image = (result2.stdout ?? "").split(",")[0]?.replaceAll('"', "").trim().toLowerCase();
    return image === "postgres.exe";
  }
  const result = spawnSync("ps", ["-o", "comm=", "-p", String(pid)], { encoding: "utf8" });
  return (result.stdout ?? "").trim().split(/\s+/)[0]?.endsWith("postgres") === true;
}
function forceKill(pid) {
  if (process.platform === "win32") {
    spawnSync(windowsTool("taskkill"), ["/PID", String(pid), "/T", "/F"], { encoding: "utf8", windowsHide: true });
  } else {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
    }
  }
}
function postmasterPidFile(dataDir) {
  return path7.join(dataDir, "postmaster.pid");
}
function ownerFile(dataDir) {
  return `${dataDir}.owner.json`;
}
function readPostmasterState(dataDir) {
  if (!fs6.existsSync(postmasterPidFile(dataDir))) return null;
  const lines = fs6.readFileSync(postmasterPidFile(dataDir), "utf8").split(/\r?\n/);
  const pid = Number(lines[0]);
  if (!Number.isInteger(pid) || pid <= 0) return { pid: 0, port: 0 };
  return { pid, port: Number(lines[3]) || 0 };
}
function platformPackage() {
  const key2 = `${process.platform}/${process.arch}`;
  const packages = {
    "win32/x64": "@embedded-postgres/windows-x64",
    "linux/x64": "@embedded-postgres/linux-x64",
    "linux/arm64": "@embedded-postgres/linux-arm64",
    "linux/arm": "@embedded-postgres/linux-arm",
    "linux/ppc64": "@embedded-postgres/linux-ppc64",
    "darwin/x64": "@embedded-postgres/darwin-x64",
    "darwin/arm64": "@embedded-postgres/darwin-arm64"
  };
  const packageName = packages[key2];
  if (!packageName) {
    throw new Error(
      `PostgreSQL embarqu\xE9 indisponible pour ${key2}. Utilisez un serveur PostgreSQL externe (DATABASE_URL).`
    );
  }
  return packageName;
}
async function loadBinaries() {
  const paths = await import(platformPackage());
  const sourceRoot = path7.resolve(path7.dirname(paths.postgres), "..");
  const version = readJsonFile(path7.join(sourceRoot, "..", "package.json"))?.version ?? "inconnue";
  const installedDir = path7.join(sourceRoot, "bin");
  let binDir = installedDir;
  if (process.platform === "win32" && !isAsciiPath(installedDir)) {
    const target = asciiSafePath(path7.join(systemDataHome(), "universite-valmont", "pg-native", version));
    const stamp = path7.join(target, "valmont-source.json");
    const alreadyCopied = readJsonFile(stamp)?.source === sourceRoot && fs6.existsSync(path7.join(target, "bin", "postgres.exe"));
    if (!alreadyCopied) {
      logger.info({ target }, "Copie des ex\xE9cutables PostgreSQL dans un dossier sans accent (une seule fois).");
      fs6.rmSync(target, { recursive: true, force: true });
      await fs6.promises.cp(sourceRoot, target, { recursive: true });
      fs6.writeFileSync(stamp, JSON.stringify({ source: sourceRoot, version }));
    }
    binDir = path7.join(target, "bin");
  }
  const binaries = {
    binDir,
    version,
    exe: (name) => path7.join(binDir, `${name}${EXE}`)
  };
  for (const name of ["initdb", "postgres", "pg_ctl"]) {
    if (!fs6.existsSync(binaries.exe(name))) {
      throw new Error(`Ex\xE9cutable PostgreSQL introuvable (\xAB ${name} \xBB). Relancez \xAB npm install \xBB.`);
    }
  }
  return binaries;
}
function logPostgresLine(line) {
  if (!line.trim()) return;
  if (line.includes("the database system is starting up")) return;
  if (/\b(FATAL|PANIC|ERROR|WARNING)\b/.test(line)) {
    logger.warn({ component: "postgres", message: line }, "PostgreSQL embarqu\xE9");
  } else {
    logger.debug({ component: "postgres", message: line }, "PostgreSQL embarqu\xE9");
  }
}
function launchPostgres(binaries, dataDir, port) {
  const child = spawn(
    binaries.exe("postgres"),
    [
      "-D",
      dataDir,
      "-p",
      String(port),
      // Boucle locale uniquement : la base n'est jamais exposée sur le réseau.
      "-c",
      "listen_addresses=127.0.0.1",
      "-c",
      "shared_buffers=64MB",
      "-c",
      "max_connections=50",
      "-c",
      "log_min_messages=warning"
    ],
    { cwd: binaries.binDir, env: childEnvironment(), stdio: ["ignore", "pipe", "pipe"], windowsHide: true }
  );
  for (const stream2 of [child.stdout, child.stderr]) {
    stream2.setEncoding("utf8");
    let pending = "";
    stream2.on("data", (chunk) => {
      pending += chunk;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() ?? "";
      lines.forEach(logPostgresLine);
    });
  }
  return child;
}
async function initialiseCluster(binaries, dataDir, user, password) {
  const passwordDir = fs6.mkdtempSync(asciiSafePath(path7.join(os3.tmpdir(), "valmont-pgpw-")));
  const passwordFile = path7.join(passwordDir, "password");
  try {
    fs6.writeFileSync(passwordFile, `${password}
`, { mode: 384 });
    const result = await runCommand(
      binaries.exe("initdb"),
      [
        `--pgdata=${dataDir}`,
        "--auth=scram-sha-256",
        `--username=${user}`,
        `--pwfile=${passwordFile}`,
        // UTF-8 et ordre de tri neutre : les accents français sont stockés sans dégradation.
        "--encoding=UTF8",
        "--locale=C"
      ],
      { cwd: binaries.binDir, timeoutMs: INITDB_TIMEOUT_MS }
    );
    if (result.code !== 0) {
      throw new Error(`Initialisation de PostgreSQL \xE9chou\xE9e :
${tail(result.stderr || result.stdout)}`);
    }
  } finally {
    fs6.rmSync(passwordDir, { recursive: true, force: true });
  }
}
async function canConnect(port, user, password) {
  const client = new pg2.Client({
    host: "127.0.0.1",
    port,
    user,
    password,
    database: "postgres",
    connectionTimeoutMillis: 2e3
  });
  try {
    await client.connect();
    await client.end();
    return true;
  } catch {
    return false;
  }
}
async function waitUntilReady(port, user, password, isStopped) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (isStopped()) throw new Error("Le serveur PostgreSQL embarqu\xE9 s'est arr\xEAt\xE9 pendant son d\xE9marrage.");
    if (await canConnect(port, user, password)) return;
    await sleep(250);
  }
  throw new Error(`PostgreSQL embarqu\xE9 non disponible apr\xE8s ${READY_TIMEOUT_MS / 1e3} s.`);
}
async function stopPostmaster(binaries, dataDir, pid) {
  if (pid <= 0 || !processExists(pid)) return;
  const result = await runCommand(
    binaries.exe("pg_ctl"),
    ["-D", dataDir, "-m", "fast", "-w", "-t", String(STOP_TIMEOUT_SECONDS), "stop"],
    { cwd: binaries.binDir, timeoutMs: (STOP_TIMEOUT_SECONDS + 15) * 1e3 }
  );
  if (result.code === 0 || !processExists(pid)) return;
  logger.error(
    { pid, output: tail(result.stderr || result.stdout) },
    "Arr\xEAt propre impossible : arr\xEAt forc\xE9 de PostgreSQL."
  );
  forceKill(pid);
  for (let attempt = 0; attempt < 40 && processExists(pid); attempt += 1) {
    await sleep(250);
  }
}
function stopPostmasterNow(binaries, dataDir, pid) {
  if (pid <= 0 || !processExists(pid)) return;
  spawnSync(binaries.exe("pg_ctl"), ["-D", dataDir, "-m", "fast", "-w", "-t", "10", "stop"], {
    cwd: binaries.binDir,
    env: childEnvironment(),
    encoding: "utf8",
    timeout: 15e3,
    windowsHide: true
  });
  if (processExists(pid)) forceKill(pid);
}
async function claimDataDirectory(binaries, dataDir, preferredPort) {
  const state = readPostmasterState(dataDir);
  if (!state) return null;
  if (state.pid <= 0 || !isPostgresProcess(state.pid)) {
    fs6.rmSync(postmasterPidFile(dataDir), { force: true });
    logger.warn({ dataDir }, "Verrou p\xE9rim\xE9 de PostgreSQL supprim\xE9 apr\xE8s un arr\xEAt brutal.");
    return null;
  }
  const owner = readJsonFile(ownerFile(dataDir));
  const isOrphan = !!owner && owner.postgresPid === state.pid && !processExists(owner.ownerPid);
  if (!isOrphan) {
    throw new Error(
      `Le dossier de donn\xE9es \xAB ${dataDir} \xBB est d\xE9j\xE0 utilis\xE9 par une autre instance de l'application (processus ${owner?.ownerPid ?? state.pid}). Fermez-la avant de relancer, ou indiquez un autre dossier (DATA_DIR).`
    );
  }
  logger.warn({ pid: state.pid }, "Serveur PostgreSQL rest\xE9 actif apr\xE8s un arr\xEAt brutal de l'application.");
  if (state.port === preferredPort) return state;
  await stopPostmaster(binaries, dataDir, state.pid);
  return null;
}
var EmbeddedCluster = class _EmbeddedCluster {
  port;
  dataDir;
  url;
  binaries;
  pid;
  /** Positionné quand l'arrêt est voulu, pour ne pas signaler l'arrêt comme une panne. */
  shutdownExpected = false;
  stopped = false;
  constructor(fields) {
    this.binaries = fields.binaries;
    this.dataDir = fields.dataDir;
    this.port = fields.port;
    this.pid = fields.pid;
    this.url = this.connectionUrl(fields);
  }
  static async start(options) {
    if (process.platform !== "win32" && typeof process.getuid === "function" && process.getuid() === 0) {
      throw new Error(
        "PostgreSQL embarqu\xE9 ne peut pas d\xE9marrer avec le compte root. Utilisez une base externe (DATABASE_URL)."
      );
    }
    if (!/^[a-z_][a-z0-9_]{0,62}$/.test(options.database)) {
      throw new Error(`Nom de base de donn\xE9es invalide : \xAB ${options.database} \xBB.`);
    }
    const binaries = await loadBinaries();
    fs6.mkdirSync(options.dataDir, { recursive: true, mode: 448 });
    const dataDir = fs6.realpathSync.native(path7.resolve(options.dataDir));
    const orphan = await claimDataDirectory(binaries, dataDir, options.port);
    const cluster = new _EmbeddedCluster({
      binaries,
      dataDir,
      port: orphan?.port ?? 0,
      pid: orphan?.pid ?? 0,
      user: options.user,
      password: options.password,
      database: options.database
    });
    if (!orphan) {
      if (!fs6.existsSync(path7.join(dataDir, "PG_VERSION"))) {
        await initialiseCluster(binaries, dataDir, options.user, options.password);
      }
      cluster.port = await findFreePort(options.port);
      cluster.url = cluster.connectionUrl(options);
      const child = launchPostgres(binaries, dataDir, cluster.port);
      if (typeof child.pid !== "number") {
        throw new Error("PostgreSQL embarqu\xE9 n'a pas pu \xEAtre lanc\xE9.");
      }
      cluster.pid = child.pid;
      let exited = false;
      child.once("exit", (code) => {
        exited = true;
        if (!cluster.shutdownExpected) {
          logger.warn({ pid: cluster.pid, code }, "Le serveur PostgreSQL embarqu\xE9 s'est arr\xEAt\xE9.");
        }
      });
      try {
        await waitUntilReady(cluster.port, options.user, options.password, () => exited);
      } catch (error) {
        cluster.shutdownExpected = true;
        await stopPostmaster(binaries, dataDir, cluster.pid);
        throw error;
      }
    }
    try {
      await cluster.prepare(options);
    } catch (error) {
      await cluster.stop();
      throw error;
    }
    activeClusters.add(cluster);
    return cluster;
  }
  connectionUrl(fields) {
    const password = encodeURIComponent(fields.password);
    return `postgresql://${fields.user}:${password}@127.0.0.1:${this.port}/${fields.database}`;
  }
  /** Aligne le mot de passe du cluster sur le secret en cours et crée la base si elle manque. */
  async prepare(options) {
    const client = new pg2.Client({
      host: "127.0.0.1",
      port: this.port,
      user: options.user,
      password: options.password,
      database: "postgres",
      connectionTimeoutMillis: 5e3
    });
    await client.connect();
    try {
      await client.query(`ALTER ROLE "${options.user}" WITH PASSWORD '${options.password.replace(/'/g, "''")}'`);
      const existing = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [options.database]);
      if (existing.rowCount === 0) {
        await client.query(`CREATE DATABASE "${options.database}"`);
      }
    } finally {
      await client.end();
    }
    fs6.writeFileSync(
      ownerFile(this.dataDir),
      JSON.stringify({
        postgresPid: this.pid,
        ownerPid: process.pid,
        startedAt: (/* @__PURE__ */ new Date()).toISOString()
      })
    );
  }
  async stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.shutdownExpected = true;
    activeClusters.delete(this);
    await stopPostmaster(this.binaries, this.dataDir, this.pid);
    fs6.rmSync(ownerFile(this.dataDir), { force: true });
  }
  /** Variante synchrone pour la fin du processus. */
  emergencyStop() {
    if (this.stopped) return;
    this.stopped = true;
    this.shutdownExpected = true;
    stopPostmasterNow(this.binaries, this.dataDir, this.pid);
    try {
      fs6.rmSync(ownerFile(this.dataDir), { force: true });
    } catch {
    }
  }
};
var activeClusters = /* @__PURE__ */ new Set();
process.once("exit", () => {
  for (const cluster of activeClusters) cluster.emergencyStop();
});
async function startEmbeddedDatabase(options) {
  return EmbeddedCluster.start(options);
}

// server/db/migrate.ts
import crypto15 from "node:crypto";
import fs7 from "node:fs";
import path8 from "node:path";
import { fileURLToPath as fileURLToPath3 } from "node:url";
var MIGRATION_LOCK_ID = 7412026001;
function migrationsDir() {
  const here = path8.dirname(fileURLToPath3(import.meta.url));
  const candidates2 = [path8.join(here, "migrations"), path8.resolve(here, "..", "server", "db", "migrations")];
  return candidates2.find((dir) => fs7.existsSync(dir)) ?? candidates2[0];
}
function listMigrations() {
  const dir = migrationsDir();
  const files = fs7.readdirSync(dir).filter((file) => /^\d{4}_[a-z0-9_]+\.sql$/.test(file)).sort();
  return files.map((file) => {
    const sql = fs7.readFileSync(path8.join(dir, file), "utf8");
    return {
      version: Number(file.slice(0, 4)),
      name: file.slice(5, -4),
      file,
      checksum: crypto15.createHash("sha256").update(sql).digest("hex"),
      sql
    };
  });
}
async function migrate(db) {
  const migrations = listMigrations();
  for (let i = 1; i < migrations.length; i += 1) {
    if (migrations[i].version <= migrations[i - 1].version) {
      throw new Error(`Num\xE9ros de migration non strictement croissants autour de ${migrations[i].file}.`);
    }
  }
  let lastLockError = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      return await runMigrations(db, migrations);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes("Une autre instance applique d\xE9j\xE0 les migrations.")) throw error;
      lastLockError = error instanceof Error ? error : new Error(message);
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  }
  throw lastLockError ?? new Error("Verrou de migration indisponible.");
}
function runMigrations(db, migrations) {
  return db.tx(async (tx) => {
    const lock = await tx.one("SELECT pg_try_advisory_xact_lock($1) AS locked", [
      MIGRATION_LOCK_ID
    ]);
    if (!lock?.locked) {
      throw new Error("Une autre instance applique d\xE9j\xE0 les migrations.");
    }
    await tx.execute(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        checksum TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    const appliedRows = await tx.many(
      "SELECT version, checksum FROM schema_migrations ORDER BY version"
    );
    const appliedByChecksum = new Map(appliedRows.map((row) => [row.version, row.checksum]));
    const applied = [];
    for (const migration of migrations) {
      const known = appliedByChecksum.get(migration.version);
      if (known !== void 0) {
        if (known !== migration.checksum) {
          throw new Error(
            `La migration ${migration.file} a \xE9t\xE9 modifi\xE9e apr\xE8s son application. Cr\xE9ez une nouvelle migration au lieu de modifier une migration existante.`
          );
        }
        continue;
      }
      await tx.execute(migration.sql);
      await tx.execute("INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)", [
        migration.version,
        migration.name,
        migration.checksum
      ]);
      applied.push(migration.file);
    }
    if (applied.length > 0) {
      logger.info({ applied }, "Migrations de base de donn\xE9es appliqu\xE9es");
    }
    return { applied };
  });
}

// server/db/index.ts
function embeddedDataDir() {
  const preferred = dataPath("pgdata");
  const dataDir = asciiSafePath(preferred);
  if (dataDir !== preferred) {
    logger.warn(
      { preferred, dataDir },
      "Le dossier de donn\xE9es contient des caract\xE8res non ASCII : la base embarqu\xE9e est d\xE9plac\xE9e."
    );
  }
  return dataDir;
}
async function connectDatabase() {
  if (config.DATABASE_URL) {
    const pool2 = createPool(config.DATABASE_URL, { max: config.DB_POOL_MAX });
    await pool2.query("SELECT 1");
    const db2 = createDb(pool2);
    await migrate(db2);
    return { db: db2, url: config.DATABASE_URL, close: () => pool2.end() };
  }
  const secrets = getSecrets();
  const embedded = await startEmbeddedDatabase({
    dataDir: embeddedDataDir(),
    port: config.EMBEDDED_PG_PORT,
    user: "valmont",
    password: secrets.embeddedDbPassword,
    database: "universite_valmont"
  });
  const pool = createPool(embedded.url, { max: 10, statementTimeoutMs: 3e4 });
  const db = createDb(pool);
  try {
    await migrate(db);
  } catch (error) {
    await pool.end().catch(() => void 0);
    await embedded.stop().catch(() => void 0);
    throw error;
  }
  return {
    db,
    url: embedded.url,
    close: async () => {
      await pool.end().catch(() => void 0);
      await embedded.stop().catch((error) => {
        logger.warn({ err: error }, "Arr\xEAt du PostgreSQL embarqu\xE9 interrompu");
      });
    }
  };
}

// api/db.ts
var ready = null;
function getDatabase() {
  ready ??= connectDatabase().catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}

// api/app.ts
var ready2 = null;
function getApp() {
  ready2 ??= (async () => {
    const database = await getDatabase();
    const app = createApp({ db: database.db });
    configureEmailWorker(emailWorkerContext(database.db));
    return { app, database };
  })().catch((error) => {
    ready2 = null;
    throw error;
  });
  return ready2;
}
async function handler(req, res) {
  try {
    const { app } = await getApp();
    app(req, res);
  } catch (error) {
    logger.error({ err: error }, "Initialisation du handler serverless impossible");
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: { message: "Service momentan\xE9ment indisponible.", code: "UNAVAILABLE" } }));
  }
}
export {
  handler as default
};

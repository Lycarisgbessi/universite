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

// server/auth/rate-limit.ts
var rate_limit_exports = {};
__export(rate_limit_exports, {
  consumeRateLimit: () => consumeRateLimit,
  peekRateLimit: () => peekRateLimit,
  purgeRateLimits: () => purgeRateLimits
});
async function consumeRateLimit(db, key, max, windowMs) {
  const row = await db.one(
    `INSERT INTO rate_limits (key, count, reset_at)
     VALUES ($1, 1, now() + ($2::bigint * interval '1 millisecond'))
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.reset_at <= now() THEN 1 ELSE rate_limits.count + 1 END,
       reset_at = CASE WHEN rate_limits.reset_at <= now() THEN EXCLUDED.reset_at ELSE rate_limits.reset_at END
     RETURNING count, reset_at`,
    [key, windowMs]
  );
  if (!row) return { allowed: false, remaining: 0, retryAfterSeconds: 60 };
  const allowed = row.count <= max;
  return {
    allowed,
    remaining: Math.max(0, max - row.count),
    retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((row.reset_at.getTime() - Date.now()) / 1e3))
  };
}
async function peekRateLimit(db, key) {
  const row = await db.one(
    "SELECT count, reset_at FROM rate_limits WHERE key = $1 AND reset_at > now()",
    [key]
  );
  if (!row) return null;
  return {
    allowed: true,
    remaining: row.count,
    retryAfterSeconds: Math.max(0, Math.ceil((row.reset_at.getTime() - Date.now()) / 1e3))
  };
}
async function purgeRateLimits(db) {
  const result = await db.execute("DELETE FROM rate_limits WHERE reset_at < now()");
  return result.rowCount ?? 0;
}
var init_rate_limit = __esm({
  "server/auth/rate-limit.ts"() {
    "use strict";
  }
});

// api/cron/tasks.ts
import { timingSafeEqual } from "node:crypto";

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

// server/email/queue.ts
import { waitUntil } from "@vercel/functions";

// server/crypto/boxes.ts
import crypto from "node:crypto";
var MAGIC = Buffer.from("UVE1", "ascii");
var IV_LENGTH = 12;
var TAG_LENGTH = 16;
var HEADER_LENGTH = MAGIC.length + IV_LENGTH + TAG_LENGTH;
function encryptBuffer(plain, key) {
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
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
function decryptBuffer(file, key) {
  if (!isEncryptedFile(file)) {
    throw new Error("Fichier chiffr\xE9 au format inattendu.");
  }
  const iv = file.subarray(MAGIC.length, MAGIC.length + IV_LENGTH);
  const tag = file.subarray(MAGIC.length + IV_LENGTH, HEADER_LENGTH);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(file.subarray(HEADER_LENGTH)), decipher.final()]);
}
function encryptText(plain, key) {
  return `enc:v1:${encryptBuffer(Buffer.from(plain, "utf8"), key).toString("base64")}`;
}
function isEncryptedText(value) {
  return typeof value === "string" && value.startsWith("enc:v1:");
}
function decryptText(value, key) {
  return decryptBuffer(Buffer.from(value.slice("enc:v1:".length), "base64"), key).toString("utf8");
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
    const detail = (await response.text().catch(() => "")).slice(0, 300);
    return {
      ok: false,
      error: `Resend ${response.status} : ${detail}`,
      // 400/401/403/422 : configuration ou destinataire invalide, inutile d'insister.
      permanent: response.status === 400 || response.status === 401 || response.status === 403 || response.status === 422
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Envoi impossible" };
  }
}

// shared/settings.ts
import { z as z2 } from "zod";
var reminderDays = (max) => z2.array(z2.number().int().min(0).max(max)).refine((days) => days.every((day, index) => index === 0 || day < (days[index - 1] ?? 0)), {
  message: "Les paliers de relance vont du plus lointain au plus proche, sans doublon (ex. : 14, 7)."
});
var dueDays = z2.array(z2.number().int().min(0).max(365)).length(3, "Trois jalons d\u2019\xE9ch\xE9ance sont requis.").refine((days) => days.every((day, index) => index === 0 || day > (days[index - 1] ?? -1)), {
  message: "Les jalons d\u2019\xE9ch\xE9ance vont du plus proche au plus lointain, sans doublon (ex. : 0, 45, 90)."
});
var contactEmail = z2.email("Adresse e-mail de contact invalide.").max(160).default("scolarite@universite-valmont.edu");
var SettingsFieldsSchema = z2.object({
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
var SettingsSchema = SettingsFieldsSchema.refine(
  (s) => s.challengeIntervalMinSec < s.challengeIntervalMaxSec,
  {
    message: "L\u2019intervalle minimal de contr\xF4le doit \xEAtre inf\xE9rieur \xE0 l\u2019intervalle maximal.",
    path: ["challengeIntervalMaxSec"]
  }
).refine((s) => s.sessionIdleMinutes <= s.sessionMaxHours * 60, {
  message: "L\u2019expiration apr\xE8s inactivit\xE9 ne peut d\xE9passer la dur\xE9e maximale d\u2019une session.",
  path: ["sessionIdleMinutes"]
});
var DEFAULT_SETTINGS = SettingsSchema.parse({});
var SettingsPatchSchema = patchableOf(SettingsFieldsSchema.shape);
function patchableOf(shape) {
  const entries = Object.keys(shape).map((key) => {
    const field = shape[key];
    return [key, z2.optional(field instanceof z2.ZodDefault ? field.removeDefault() : field)];
  });
  return z2.strictObject(Object.fromEntries(entries));
}
var SETTING_GROUPS = [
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
var CAPTURE_POLICY_LABELS = {
  anomaly: "Uniquement en cas d\u2019anomalie",
  none: "Aucune image conserv\xE9e",
  all: "Toutes les images de contr\xF4le"
};
var integer = (min, max) => ({ type: "integer", min, max });
var SETTING_FIELD_TYPES = {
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
var SETTING_FORM = SETTING_GROUPS.map((entry) => ({ ...entry, value: SETTING_FIELD_TYPES[entry.key] }));

// server/lib/brand.ts
var brandOf = (settings) => ({
  name: settings.organizationName.trim(),
  tagline: settings.organizationTagline.trim(),
  contactEmail: settings.contactEmail.trim()
});
var current = brandOf(DEFAULT_SETTINGS);
function brand() {
  return current;
}
function applyBrand(settings) {
  current = brandOf(settings);
}
function brandSignature(value = current) {
  return value.tagline ? `${value.name} \u2014 ${value.tagline}` : value.name;
}

// server/lib/html.ts
function escapeHtml(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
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
  const key = getSecrets().dataEncryptionKey;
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
      secret ? encryptText(input.htmlBody, key) : input.htmlBody,
      secret ? encryptText(input.textBody, key) : input.textBody,
      suppressed ? "suppressed" : "queued",
      input.sendAt ?? /* @__PURE__ */ new Date()
    ]
  );
  kickEmailWorker();
  return row?.id ?? 0;
}
var workerContext = null;
var kickScheduled = false;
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
async function attemptDelivery(ctx, job, html, text) {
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
    text,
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
    const text = decodeEmailBody(job.text_body);
    const result = await attemptDelivery(ctx, job, html, text);
    if (result.outcome === "sent") {
      const keepBody = isDemo;
      await db.execute(
        `UPDATE email_jobs
         SET status = 'sent', attempts = attempts + 1, provider_id = $2, sent_at = now(), error = NULL,
             html_body = $3, text_body = $4, claimed_at = NULL
         WHERE id = $1`,
        [job.id, result.providerId, secret && !keepBody ? null : html, secret && !keepBody ? null : text]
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

// server/db/settings.ts
var SETTINGS_KEY = "app";
var CACHE_TTL_MS = 3e4;
var cache = null;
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

// server/jobs/backup.ts
import fs4 from "node:fs";
import path4 from "node:path";
import zlib from "node:zlib";

// server/storage/index.ts
import fs3 from "node:fs";
import path3 from "node:path";

// server/lib/ids.ts
import crypto3 from "node:crypto";
function randomToken(bytes = 32) {
  return crypto3.randomBytes(bytes).toString("base64url");
}

// server/storage/index.ts
function isBlobStorage() {
  return typeof process.env.BLOB_READ_WRITE_TOKEN === "string" && process.env.BLOB_READ_WRITE_TOKEN.length > 0;
}
async function putObject(key, data) {
  if (isBlobStorage()) {
    const { put } = await import("@vercel/blob");
    await put(key, data, { access: "public", addRandomSuffix: false, allowOverwrite: true });
    return;
  }
  const target = dataPath(key);
  await fs3.promises.mkdir(path3.dirname(target), { recursive: true });
  const temporary = `${target}.${randomToken(6)}.tmp`;
  await fs3.promises.writeFile(temporary, data, { mode: 384 });
  await fs3.promises.rename(temporary, target);
}
async function deleteObjects(keys) {
  if (keys.length === 0) return;
  if (isBlobStorage()) {
    const { del } = await import("@vercel/blob");
    await del(keys).catch(() => void 0);
    return;
  }
  await Promise.all(keys.map((key) => fs3.promises.rm(dataPath(key), { force: true })));
}
async function deleteObject(key) {
  return deleteObjects([key]);
}

// server/jobs/backup.ts
var BACKUP_DIR = ["backups"];
var BACKUP_PREFIX = "backups/";
var KEEP_DAYS = 14;
var BACKUP_TABLES = [
  "users",
  "consents",
  "settings",
  "media_assets",
  "programs",
  "program_teachers",
  "cohorts",
  "modules",
  "lessons",
  "admissions",
  "admission_documents",
  "enrollments",
  "lesson_completions",
  "document_counters",
  "invoices",
  "payment_orders",
  "payments",
  "installments",
  "transfer_proofs",
  "refunds",
  "attendance_sessions",
  "attendance_events",
  "attendance_challenges",
  "quiz_attempts",
  "exam_sessions",
  "exam_registrations",
  "certificates",
  "conversations",
  "messages",
  "webinars",
  "scorm_packages",
  "scorm_attempts",
  "forum_threads",
  "forum_posts",
  "notifications"
];
var sqlLiteral = (value) => {
  if (value === null) return "NULL";
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (value instanceof Date) return `'${value.toISOString()}'::timestamptz`;
  if (typeof value === "object") return `${escapeText(JSON.stringify(value))}::jsonb`;
  return `'${escapeText(String(value))}'`;
};
var escapeText = (text) => `'${text.replace(/'/g, "''")}'`;
var columnsOf = (table, row) => Object.keys(row);
var rowToInsert = (table, row) => {
  const columns = columnsOf(table, row);
  const values = columns.map((column) => sqlLiteral(row[column]));
  return `INSERT INTO "${table}" (${columns.map((column) => `"${column}"`).join(", ")}) VALUES (${values.join(", ")});
`;
};
async function runBackup(db, now = /* @__PURE__ */ new Date()) {
  const day = now.toISOString().slice(0, 10);
  const fileName = `valmont-${day}.sql.gz`;
  const header = `-- Sauvegarde Universit\xE9 Valmont du ${now.toISOString()}
-- Restauration : base neuve, migrations appliqu\xE9es, puis ce fichier rejou\xE9.
BEGIN;
SET session_replication_role = replica;
`;
  const chunks = [Buffer.from(header, "utf8")];
  let tables = 0;
  for (const table of BACKUP_TABLES) {
    const exists = await db.one(`SELECT to_regclass($1) IS NOT NULL AS present`, [
      `public.${table}`
    ]);
    if (!exists?.present) continue;
    const rows = await db.many(`SELECT * FROM "${table}"`);
    if (rows.length === 0) continue;
    chunks.push(Buffer.from(`-- ${table} (${rows.length} lignes)
`, "utf8"));
    for (const row of rows) chunks.push(Buffer.from(rowToInsert(table, row), "utf8"));
    tables += 1;
  }
  chunks.push(Buffer.from("COMMIT;\n", "utf8"));
  const gzipped = zlib.gzipSync(Buffer.concat(chunks), { level: 6 });
  await putObject(`${BACKUP_PREFIX}${fileName}`, gzipped);
  const cutoff = Date.now() - KEEP_DAYS * 864e5;
  if (isBlobStorage()) {
    const { list, del } = await import("@vercel/blob");
    const stale = [];
    let cursor;
    do {
      const page = await list({ prefix: BACKUP_PREFIX, cursor });
      for (const blob of page.blobs) {
        const name = blob.pathname;
        if (!name.startsWith(`${BACKUP_PREFIX}valmont-`) || !name.endsWith(".sql.gz")) continue;
        if (blob.uploadedAt.getTime() < cutoff) stale.push(name);
      }
      cursor = page.hasMore ? page.cursor : void 0;
    } while (cursor);
    if (stale.length > 0) await del(stale);
  } else {
    const directory = dataPath(...BACKUP_DIR);
    for (const entry of await fs4.promises.readdir(directory)) {
      if (!entry.startsWith("valmont-") || !entry.endsWith(".sql.gz")) continue;
      const full = path4.join(directory, entry);
      const stat = await fs4.promises.stat(full);
      if (stat.mtimeMs < cutoff) await fs4.promises.rm(full, { force: true });
    }
  }
  logger.info({ file: fileName, bytes: gzipped.byteLength, tables }, "Sauvegarde quotidienne r\xE9alis\xE9e");
  return { file: fileName, bytes: gzipped.byteLength, tables };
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

// server/services/maintenance.ts
var formatDueDate = (value) => new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "Africa/Conakry" }).format(value);
async function autoBlockLateEnrollments(db, settings, now = /* @__PURE__ */ new Date()) {
  const rows = await db.many(
    `SELECT DISTINCT ON (e.id) e.id, e.user_id, u.email, u.first_name, i.due_at, i.label, p.title AS program_title
     FROM enrollments e
     JOIN users u ON u.id = e.user_id
     JOIN programs p ON p.id = e.program_id
     JOIN installments i ON i.enrollment_id = e.id
     WHERE e.status = 'active'
       AND e.payment_plan = 'installments'
       AND i.status = 'pending'
       AND i.due_at < $1
       AND u.anonymized_at IS NULL AND u.is_active
     ORDER BY e.id, i.due_at ASC`,
    [new Date(now.getTime() - settings.installmentGraceDays * 864e5)]
  );
  let blocked = 0;
  for (const row of rows) {
    await db.tx(async (tx) => {
      const locked = await tx.one(
        "SELECT status, blocked_reason FROM enrollments WHERE id = $1 FOR UPDATE",
        [row.id]
      );
      if (!locked || locked.status !== "active") return;
      await tx.execute(
        `UPDATE enrollments SET status = 'blocked_payment', blocked_reason = 'late_installment', updated_at = now()
         WHERE id = $1`,
        [row.id]
      );
      await logSecurityEvent(tx, {
        userId: row.user_id,
        eventType: "enrollment_auto_blocked",
        severity: "warning",
        details: `Acc\xE8s suspendu : \xE9ch\xE9ance \xAB ${row.label} \xBB impay\xE9e au-del\xE0 du d\xE9lai de gr\xE2ce (${settings.installmentGraceDays} jours).`
      });
      const content = renderEmail({
        title: "Votre acc\xE8s \xE0 la formation est suspendu",
        greetingName: row.first_name,
        intro: `Une \xE9ch\xE9ance de votre scolarit\xE9 (\xAB ${row.label} \xBB, due le ${formatDueDate(row.due_at)}) est rest\xE9e impay\xE9e au-del\xE0 du d\xE9lai de gr\xE2ce de ${settings.installmentGraceDays} jours : l'acc\xE8s au cours de \xAB ${row.program_title} \xBB est suspendu.`,
        details: [
          { label: "Formation", value: row.program_title },
          { label: "\xC9ch\xE9ance impay\xE9e", value: row.label },
          { label: "Due le", value: formatDueDate(row.due_at) }
        ],
        paragraphs: ["D\xE8s le paiement enregistr\xE9, l\u2019acc\xE8s est r\xE9tabli automatiquement, avec la progression conserv\xE9e."],
        buttonLabel: "R\xE9gulariser mon \xE9ch\xE9ance",
        buttonUrl: "/espace-personnel/paiements",
        note: `La scolarit\xE9 peut vous renseigner : ${settings.contactEmail}.`
      });
      await enqueueEmail(tx, {
        recipientEmail: row.email,
        recipientName: row.first_name,
        templateKey: "notification",
        subject: content.subject,
        htmlBody: content.htmlBody,
        textBody: content.textBody
      });
      blocked += 1;
    });
  }
  return blocked;
}
async function expireStaleOrders(db, now = /* @__PURE__ */ new Date()) {
  const result = await db.execute(
    `UPDATE payment_orders SET status = 'expired', updated_at = now()
     WHERE status IN ('pending', 'processing', 'awaiting_transfer') AND expires_at < $1`,
    [now]
  );
  return result.rowCount ?? 0;
}
async function purgeExpiredData(db, settings, now = /* @__PURE__ */ new Date()) {
  const logs = await db.execute(
    `DELETE FROM security_logs WHERE created_at < $1
       AND created_at < ($1::timestamptz - ($2::int * interval '1 month'))`,
    [now, settings.logRetentionMonths]
  ).then((r) => r.rowCount ?? 0).then(
    async (count) => count + await db.execute(
      "DELETE FROM audit_logs WHERE created_at < $1 AND created_at < now() - ($2::int * interval '1 month')",
      [now, settings.logRetentionMonths]
    ).then((r) => r.rowCount ?? 0)
  );
  const otp = await db.execute("DELETE FROM otp_codes WHERE expires_at < ($1::timestamptz - interval '2 days')", [now]).then((r) => r.rowCount ?? 0);
  const jobs = await db.execute("DELETE FROM jobs WHERE status IN ('done', 'failed') AND created_at < $1 - interval '30 days'", [now]).then((r) => r.rowCount ?? 0);
  const emails = await db.execute(
    `DELETE FROM email_jobs WHERE status IN ('sent', 'failed', 'cancelled', 'bounced', 'suppressed')
       AND created_at < $1 - interval '90 days'`,
    [now]
  ).then((r) => r.rowCount ?? 0);
  const { purgeRateLimits: purgeRateLimits2 } = await Promise.resolve().then(() => (init_rate_limit(), rate_limit_exports));
  const rateLimits = await purgeRateLimits2(db);
  await db.execute("DELETE FROM pending_uploads WHERE created_at < $1 - interval '2 days'", [now]);
  return { logs, otp, jobs, emails, rateLimits };
}

// shared/examRules.ts
var EXAM_ARRIVAL_MINUTES = 30;
function nextExamReminderStage(daysBefore, sessionAt, now = /* @__PURE__ */ new Date()) {
  const timeLeft = sessionAt.getTime() - now.getTime();
  const index = daysBefore.findIndex((days) => timeLeft > days * 864e5);
  return index === -1 ? daysBefore.length : index;
}
var reminderDaysDescending = (days) => [...days].sort((a, b) => b - a);
function daysUntil(date, now = /* @__PURE__ */ new Date()) {
  return Math.max(1, Math.ceil((date.getTime() - now.getTime()) / 864e5));
}

// shared/academicRules.ts
function formatCurrencyGnf(amount) {
  const rounded = Math.round(Number.isFinite(amount) ? amount : 0);
  return `${new Intl.NumberFormat("fr-FR", {
    maximumFractionDigits: 0
  }).format(rounded)} GNF`;
}

// server/services/reminders.ts
var formatDueDate2 = (value) => new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "Africa/Conakry" }).format(value);
async function sendInstallmentReminders(db, settings, now = /* @__PURE__ */ new Date()) {
  const days = reminderDaysDescending(settings.installmentReminderDays);
  if (days.length === 0) return 0;
  const windowDays = days[0] ?? 0;
  const rows = await db.many(
    `SELECT i.id, i.reminder_stage, e.user_id, u.email, u.first_name, i.label, i.amount_gnf, i.due_at,
            p.title AS program_title, $2::text AS contact_email
     FROM installments i
     JOIN enrollments e ON e.id = i.enrollment_id
     JOIN users u ON u.id = e.user_id
     JOIN programs p ON p.id = e.program_id
     WHERE i.status = 'pending'
       AND e.status = 'active'
       AND u.anonymized_at IS NULL AND u.is_active
       AND i.due_at >= $1::timestamptz
       AND i.due_at <= $1::timestamptz + ($3::int * interval '1 day')
     ORDER BY i.due_at ASC, i.id ASC
     LIMIT 200`,
    [now, settings.contactEmail, windowDays]
  );
  let sent = 0;
  for (const row of rows) {
    const target = nextExamReminderStage(days, row.due_at, now);
    if (target === null || target <= row.reminder_stage) continue;
    await db.tx(async (tx) => {
      const locked = await tx.one(
        "SELECT reminder_stage FROM installments WHERE id = $1 FOR UPDATE",
        [row.id]
      );
      if (!locked || locked.reminder_stage >= target) return;
      await tx.execute("UPDATE installments SET reminder_stage = $2 WHERE id = $1", [row.id, target]);
      const content = renderEmail({
        title: `\xC9ch\xE9ance \xE0 venir : ${row.label}`,
        greetingName: row.first_name,
        intro: `Une \xE9ch\xE9ance de votre scolarit\xE9 arrive \xE0 \xE9ch\xE9ance le ${formatDueDate2(row.due_at)}.`,
        details: [
          { label: "Formation", value: row.program_title },
          { label: "\xC9ch\xE9ance", value: row.label },
          { label: "Montant", value: formatCurrencyGnf(row.amount_gnf) },
          { label: "\xC0 payer avant le", value: formatDueDate2(row.due_at) }
        ],
        paragraphs: [
          "Payez depuis votre espace personnel, par mobile money, carte ou virement ; votre acc\xE8s suit votre scolarit\xE9."
        ],
        buttonLabel: "Voir mes \xE9ch\xE9ances",
        buttonUrl: "/espace-personnel/paiements",
        note: `La scolarit\xE9 peut vous renseigner : ${settings.contactEmail}.`
      });
      await enqueueEmail(tx, {
        recipientEmail: row.email,
        recipientName: row.first_name,
        templateKey: "installment_reminder",
        subject: content.subject,
        htmlBody: content.htmlBody,
        textBody: content.textBody
      });
      sent += 1;
    });
  }
  return sent;
}
async function sendAuditConversionReminders(db, settings, now = /* @__PURE__ */ new Date()) {
  const days = reminderDaysDescending(settings.auditReminderDays);
  if (days.length === 0) return 0;
  const windowDays = days[0] ?? 0;
  const rows = await db.many(
    `SELECT e.id, e.audit_reminder_stage AS reminder_stage, e.user_id, u.email, u.first_name,
            e.audit_expires_at, p.title AS program_title, $2::text AS contact_email
     FROM enrollments e
     JOIN users u ON u.id = e.user_id
     JOIN programs p ON p.id = e.program_id
     WHERE e.track = 'audit'
       AND e.status = 'active'
       AND u.anonymized_at IS NULL AND u.is_active
       AND e.audit_expires_at >= $1::timestamptz
       AND e.audit_expires_at <= $1::timestamptz + ($3::int * interval '1 day')
     ORDER BY e.audit_expires_at ASC, e.id ASC
     LIMIT 200`,
    [now, settings.contactEmail, windowDays]
  );
  let sent = 0;
  for (const row of rows) {
    const target = nextExamReminderStage(days, row.audit_expires_at, now);
    if (target === null || target <= row.reminder_stage) continue;
    await db.tx(async (tx) => {
      const locked = await tx.one(
        "SELECT audit_reminder_stage AS stage FROM enrollments WHERE id = $1 FOR UPDATE",
        [row.id]
      );
      if (!locked || locked.stage >= target) return;
      await tx.execute("UPDATE enrollments SET audit_reminder_stage = $2, updated_at = now() WHERE id = $1", [
        row.id,
        target
      ]);
      const content = renderEmail({
        title: "Votre acc\xE8s gratuit d\u2019audit touche \xE0 sa fin",
        greetingName: row.first_name,
        intro: `Votre p\xE9riode d\u2019audit de la formation \xAB ${row.program_title} \xBB se termine le ${formatDueDate2(row.audit_expires_at)}.`,
        details: [
          { label: "Formation", value: row.program_title },
          { label: "Fin de l\u2019audit", value: formatDueDate2(row.audit_expires_at) }
        ],
        paragraphs: [
          "En passant en voie certifiante, vous conservez toute votre progression, vous acc\xE9dez aux auto-\xE9valuations et au contenu r\xE9serv\xE9, et vous pouvez vous pr\xE9senter \xE0 l\u2019\xE9valuation qui certifie."
        ],
        buttonLabel: "Passer en voie certifiante",
        buttonUrl: "/espace-personnel",
        note: `La scolarit\xE9 peut vous renseigner : ${settings.contactEmail}.`
      });
      await enqueueEmail(tx, {
        recipientEmail: row.email,
        recipientName: row.first_name,
        templateKey: "audit_conversion",
        subject: content.subject,
        htmlBody: content.htmlBody,
        textBody: content.textBody
      });
      sent += 1;
    });
  }
  return sent;
}
async function sendWebinarReminders(db, now = /* @__PURE__ */ new Date()) {
  const rows = await db.many(
    `SELECT id, title, starts_at, duration_minutes, join_url, program_id
     FROM webinars
     WHERE status = 'scheduled'
       AND reminder_stage = 0
       AND starts_at >= $1
       AND starts_at <= $1 + interval '24 hours'
     ORDER BY starts_at ASC
     LIMIT 50`,
    [now]
  );
  let sent = 0;
  for (const webinar of rows) {
    await db.tx(async (tx) => {
      const locked = await tx.one(
        "SELECT reminder_stage FROM webinars WHERE id = $1 FOR UPDATE",
        [webinar.id]
      );
      if (!locked || locked.reminder_stage !== 0) return;
      const attendees = await tx.many(
        `SELECT u.email, u.first_name
         FROM enrollments e JOIN users u ON u.id = e.user_id
         WHERE e.program_id = $1 AND e.status = 'active'
           AND u.anonymized_at IS NULL AND u.is_active
         ORDER BY u.id ASC`,
        [webinar.program_id]
      );
      for (const attendee of attendees) {
        const content = renderEmail({
          title: `Classe virtuelle : ${webinar.title}`,
          greetingName: attendee.first_name,
          intro: `Votre classe virtuelle \xAB ${webinar.title} \xBB se tient le ${formatDueDate2(webinar.starts_at)} \xE0 ${new Intl.DateTimeFormat("fr-FR", { timeStyle: "short", timeZone: "Africa/Conakry" }).format(webinar.starts_at)} (dur\xE9e : ${webinar.duration_minutes} minutes).`,
          details: [
            { label: "S\xE9ance", value: webinar.title },
            { label: "D\xE9but", value: formatDueDate2(webinar.starts_at) },
            ...webinar.join_url ? [{ label: "Lien de connexion", value: webinar.join_url }] : []
          ],
          paragraphs: [
            "Le lien de connexion appara\xEEt aussi dans votre espace personnel un quart d\u2019heure avant le d\xE9but."
          ],
          buttonLabel: "Voir mes classes virtuelles",
          buttonUrl: "/espace-personnel"
        });
        await enqueueEmail(tx, {
          recipientEmail: attendee.email,
          recipientName: attendee.first_name,
          templateKey: "notification",
          subject: content.subject,
          htmlBody: content.htmlBody,
          textBody: content.textBody
        });
        sent += 1;
      }
      await tx.execute("UPDATE webinars SET reminder_stage = 1, updated_at = now() WHERE id = $1", [webinar.id]);
    });
  }
  return sent;
}

// server/db/repositories/exams.ts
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
function lockExamRegistration(tx, id) {
  return tx.one(`${REGISTRATION_VIEW} WHERE r.id = $1 FOR UPDATE OF r`, [id]);
}
async function listRegistrationsDueForReminder(db, stage, withinDays, now) {
  return (await db.many(
    `SELECT r.id FROM exam_registrations r JOIN exam_sessions s ON s.id = r.exam_session_id
       WHERE r.status = 'registered' AND r.reminder_stage = $1 AND s.status = 'scheduled'
         AND s.session_at > $3 AND s.session_at <= $3 + ($2::int * interval '1 day')
       ORDER BY r.id LIMIT 500`,
    [stage, withinDays, now]
  )).map((row) => row.id);
}

// server/lib/pdf.ts
import PDFDocument from "pdfkit";
var WIDTH = 595.28;
var MARGIN = 48;
var CONTENT_WIDTH = WIDTH - MARGIN * 2;
var LONG_DATE = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "Africa/Conakry" });
var LONG_TIME = new Intl.DateTimeFormat("fr-FR", { timeStyle: "short", timeZone: "Africa/Conakry" });
function formatLongDate(value) {
  return LONG_DATE.format(new Date(value));
}
function formatClockTime(value) {
  return LONG_TIME.format(new Date(value));
}

// server/services/exam-mails.ts
function queueExamMail(db, to, key, content) {
  const rendered = renderEmail(content);
  return enqueueEmail(db, {
    recipientEmail: to.email,
    recipientName: to.firstName,
    templateKey: key,
    subject: rendered.subject,
    htmlBody: rendered.htmlBody,
    textBody: rendered.textBody
  });
}
var EXAMS_PAGE = "/espace-personnel/examens";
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
async function sendExamReminders(db, settings, now = /* @__PURE__ */ new Date()) {
  const days = reminderDaysDescending(settings.examSummonDays);
  let sent = 0;
  for (const [stage, day] of days.entries()) {
    const due = await listRegistrationsDueForReminder(db, stage, day, now);
    for (const id of due) {
      const reminded = await db.tx(async (tx) => {
        const row = await lockExamRegistration(tx, id);
        if (!row || row.status !== "registered" || row.reminder_stage !== stage || row.session_status !== "scheduled") {
          return false;
        }
        const target = nextExamReminderStage(days, row.session_at, now);
        if (target <= row.reminder_stage) return false;
        await tx.execute("UPDATE exam_registrations SET reminder_stage = $2 WHERE id = $1", [id, target]);
        const when = daysUntil(row.session_at, now);
        await queueExamMail(tx, candidateOf(row), "exam_summons", {
          title: `Rappel : votre examen a lieu ${when === 1 ? "demain" : `dans ${when} jours`}`,
          greetingName: row.student_first_name,
          intro: `Votre examen final en pr\xE9sentiel approche : il a lieu ${when === 1 ? "demain" : `dans ${when} jours`}.`,
          details: examDetails(row),
          buttonLabel: "Voir ma convocation",
          buttonUrl: EXAMS_PAGE
        });
        return true;
      });
      if (reminded) sent += 1;
    }
  }
  return sent;
}

// server/services/attendance.ts
import sharp2 from "sharp";

// shared/attendanceRules.ts
var MIN_VALID_SESSION_SECONDS = 30;
var FLAG_AFTER_TAB_SWITCHES = 3;
var FLAG_AFTER_INACTIVITY_EVENTS = 2;
function hasAttendanceAnomaly(session) {
  return session.tabSwitches >= FLAG_AFTER_TAB_SWITCHES || session.inactivityEvents >= FLAG_AFTER_INACTIVITY_EVENTS || session.challengesFailed > 0;
}
function sessionEndStatus(session) {
  if (session.watchedSeconds < MIN_VALID_SESSION_SECONDS) return "invalid";
  return hasAttendanceAnomaly(session) ? "flagged" : "valid";
}

// server/db/repositories/attendance.ts
function lockSession(db, id) {
  return db.one("SELECT * FROM attendance_sessions WHERE id = $1 FOR UPDATE", [id]);
}
function insertEvent(db, sessionId, kind, details = {}) {
  return db.execute(
    `INSERT INTO attendance_events (attendance_session_id, kind, at, payload_json)
     VALUES ($1, $2, clock_timestamp(), $3::jsonb)`,
    [sessionId, kind, JSON.stringify(details)]
  );
}

// server/media/store.ts
import sharp from "sharp";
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

// server/services/attendance.ts
var MAX_SILENCE_MULTIPLIER = 3;
var SWEEP_BATCH = 200;
var PURGE_BATCH = 500;
var anomaliesOf = (row) => ({
  tabSwitches: row.tab_switches,
  inactivityEvents: row.inactivity_events,
  challengesFailed: row.challenges_failed
});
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
async function closeSession(tx, sessionId, reason) {
  const row = await lockSession(tx, sessionId);
  if (!row || row.status !== "in_progress") return null;
  const failed = await failUnansweredChallenges(tx, sessionId, { all: true });
  const status = sessionEndStatus({
    watchedSeconds: row.watched_seconds,
    ...anomaliesOf({ ...row, challenges_failed: row.challenges_failed + failed })
  });
  const closed = await tx.one(
    `UPDATE attendance_sessions SET status = $2, ended_at = $3, next_challenge_at = NULL
     WHERE id = $1 AND status = 'in_progress' RETURNING *`,
    [sessionId, status, row.last_heartbeat_at ?? row.started_at]
  );
  if (closed) await insertEvent(tx, sessionId, "ended", { reason, status });
  return closed;
}
async function sweepStaleAttendanceSessions(db) {
  const settings = await getSettings(db);
  const silenceLimitSec = settings.heartbeatIntervalSec * MAX_SILENCE_MULTIPLIER;
  return db.tx(async (tx) => {
    const stale = await tx.many(
      `SELECT * FROM attendance_sessions
       WHERE status = 'in_progress'
         AND COALESCE(last_heartbeat_at, started_at) < clock_timestamp() - ($1::int * interval '1 second')
       ORDER BY id LIMIT ${SWEEP_BATCH} FOR UPDATE`,
      [silenceLimitSec]
    );
    let expired = 0;
    for (const row of stale) {
      expired += await failUnansweredChallenges(tx, row.id, { all: true });
      await closeSession(tx, row.id, "silent");
    }
    return { closed: stale.length, expired };
  });
}
async function purgeAttendanceCaptures(db, retentionDays, now = /* @__PURE__ */ new Date()) {
  const media = await db.many(
    `SELECT id FROM media_assets
     WHERE kind = 'attendance_capture' AND created_at < $1
     ORDER BY id LIMIT ${PURGE_BATCH}`,
    [new Date(now.getTime() - retentionDays * 864e5)]
  );
  for (const row of media) await deleteMedia(db, row.id);
  return media.length;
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
var TASK_ORDER = [
  "attendance-sweep",
  "exam-reminders",
  "webinar-reminders",
  "installment-reminders",
  "audit-reminders",
  "auto-block",
  "purge",
  "backup"
];
async function runTask(db, kind, now) {
  const settings = await getSettings(db);
  switch (kind) {
    case "attendance-sweep": {
      const sweep = await sweepStaleAttendanceSessions(db);
      const captures = await purgeAttendanceCaptures(db, settings.captureRetentionDays, now);
      return { ...sweep, capturesPurged: captures };
    }
    case "exam-reminders":
      return { sent: await sendExamReminders(db, settings, now) };
    case "webinar-reminders":
      return { sent: await sendWebinarReminders(db, now) };
    case "installment-reminders":
      return { sent: await sendInstallmentReminders(db, settings, now) };
    case "audit-reminders":
      return { sent: await sendAuditConversionReminders(db, settings, now) };
    case "auto-block":
      return {
        blocked: await autoBlockLateEnrollments(db, settings, now),
        expiredOrders: await expireStaleOrders(db, now)
      };
    case "purge":
      return { ...purgeShape(await purgeExpiredData(db, settings, now)) };
    case "backup": {
      const backup = await runBackup(db, now);
      return { file: backup.file, bytes: backup.bytes, tables: backup.tables };
    }
  }
}
var purgeShape = (result) => ({
  logsPurged: result.logs,
  otpPurged: result.otp,
  jobsPurged: result.jobs,
  emailsPurged: result.emails,
  rateLimitsPurged: result.rateLimits
});
async function runDueTasks(db, now = /* @__PURE__ */ new Date()) {
  const runs = [];
  for (const kind of TASK_ORDER) {
    const windowMs = WINDOWS_MS[kind] ?? 60 * 6e4;
    let due = false;
    await db.tx(async (tx) => {
      const state = await tx.one(
        "SELECT last_run_at FROM recurring_runs WHERE kind = $1 FOR UPDATE",
        [kind]
      );
      if (state && now.getTime() - state.last_run_at.getTime() < windowMs) return;
      await tx.execute(
        `INSERT INTO recurring_runs (kind, last_run_at) VALUES ($1, $2)
         ON CONFLICT (kind) DO UPDATE SET last_run_at = EXCLUDED.last_run_at`,
        [kind, now]
      );
      due = true;
    });
    if (!due) continue;
    try {
      const result = await runTask(db, kind, now);
      await db.execute(
        `INSERT INTO jobs (kind, status, attempts, result_json, created_at, started_at, completed_at)
         VALUES ($1, 'done', 1, $2::jsonb, $3, $3, $3)`,
        [kind, JSON.stringify(result), /* @__PURE__ */ new Date()]
      );
      runs.push({ kind, result });
    } catch (error) {
      logger.error({ err: error, kind }, "T\xE2che planifi\xE9e en \xE9chec");
      await db.execute(
        `INSERT INTO jobs (kind, status, attempts, error, created_at, started_at, completed_at)
           VALUES ($1, 'failed', 1, $2, $3, $3, $3)`,
        [kind, error instanceof Error ? error.message : String(error), /* @__PURE__ */ new Date()]
      ).catch(() => void 0);
    }
  }
  return runs;
}

// server/jobs/runner.ts
function emailWorkerContext(db) {
  return { db, resendApiKey: config.RESEND_API_KEY, fromEmail: config.RESEND_FROM_EMAIL };
}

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
  async run(text, params) {
    const startedAt = process.hrtime.bigint();
    try {
      return await this.executor.query(text, params);
    } catch (error) {
      const dbError = error;
      if (dbError?.code === "23505") {
        throw new UniqueConstraintError(dbError.constraint ?? "inconnu", dbError.table ?? "");
      }
      throw error;
    } finally {
      const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      if (elapsedMs > SLOW_QUERY_MS) {
        logger.warn({ elapsedMs: Math.round(elapsedMs), query: text.slice(0, 200) }, "Requ\xEAte lente");
      }
    }
  }
  async many(text, params = []) {
    const result = await this.run(text, params);
    return result.rows;
  }
  async one(text, params = []) {
    const rows = await this.many(text, params);
    return rows[0] ?? null;
  }
  /**
   * Exécute une écriture (INSERT/UPDATE/DELETE/DDL) sans lire de lignes.
   * Nommée « execute » et non « exec » : « exec » est le nom de child_process.exec,
   * et cette méthode ne lance aucun processus — elle envoie du SQL paramétré.
   */
  async execute(text, params = []) {
    return this.run(text, params);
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

// server/db/embedded.ts
import { spawn, spawnSync } from "node:child_process";
import fs5 from "node:fs";
import net from "node:net";
import os2 from "node:os";
import path5 from "node:path";
import pg2 from "pg";
var EXE = process.platform === "win32" ? ".exe" : "";
var INITDB_TIMEOUT_MS = 18e4;
var READY_TIMEOUT_MS = 9e4;
var STOP_TIMEOUT_SECONDS = 30;
var sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
var isAsciiPath = (value) => /^[\u0020-\u007e]*$/.test(value);
function asciiSafePath(preferred) {
  if (process.platform !== "win32" || isAsciiPath(preferred)) return preferred;
  return path5.join(path5.parse(preferred).root, "universite-valmont", path5.basename(preferred));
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
    return JSON.parse(fs5.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}
function tail(text, maxChars = 2e3) {
  const trimmed = text.trim();
  return trimmed.length > maxChars ? `\u2026${trimmed.slice(-maxChars)}` : trimmed;
}
function childEnvironment() {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith("PG") && value !== void 0) env[key] = value;
  }
  return { ...env, LC_MESSAGES: "C", PGCLIENTENCODING: "UTF8" };
}
function windowsTool(name) {
  return path5.join(process.env.SystemRoot ?? "C:\\Windows", "System32", `${name}.exe`);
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
        new Error(`Commande trop lente (plus de ${Math.round(options.timeoutMs / 1e3)} s) : ${path5.basename(file)}`)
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
  return path5.join(dataDir, "postmaster.pid");
}
function ownerFile(dataDir) {
  return `${dataDir}.owner.json`;
}
function readPostmasterState(dataDir) {
  if (!fs5.existsSync(postmasterPidFile(dataDir))) return null;
  const lines = fs5.readFileSync(postmasterPidFile(dataDir), "utf8").split(/\r?\n/);
  const pid = Number(lines[0]);
  if (!Number.isInteger(pid) || pid <= 0) return { pid: 0, port: 0 };
  return { pid, port: Number(lines[3]) || 0 };
}
function platformPackage() {
  const key = `${process.platform}/${process.arch}`;
  const packages = {
    "win32/x64": "@embedded-postgres/windows-x64",
    "linux/x64": "@embedded-postgres/linux-x64",
    "linux/arm64": "@embedded-postgres/linux-arm64",
    "linux/arm": "@embedded-postgres/linux-arm",
    "linux/ppc64": "@embedded-postgres/linux-ppc64",
    "darwin/x64": "@embedded-postgres/darwin-x64",
    "darwin/arm64": "@embedded-postgres/darwin-arm64"
  };
  const packageName = packages[key];
  if (!packageName) {
    throw new Error(
      `PostgreSQL embarqu\xE9 indisponible pour ${key}. Utilisez un serveur PostgreSQL externe (DATABASE_URL).`
    );
  }
  return packageName;
}
async function loadBinaries() {
  const paths = await import(platformPackage());
  const sourceRoot = path5.resolve(path5.dirname(paths.postgres), "..");
  const version = readJsonFile(path5.join(sourceRoot, "..", "package.json"))?.version ?? "inconnue";
  const installedDir = path5.join(sourceRoot, "bin");
  let binDir = installedDir;
  if (process.platform === "win32" && !isAsciiPath(installedDir)) {
    const target = asciiSafePath(path5.join(systemDataHome(), "universite-valmont", "pg-native", version));
    const stamp = path5.join(target, "valmont-source.json");
    const alreadyCopied = readJsonFile(stamp)?.source === sourceRoot && fs5.existsSync(path5.join(target, "bin", "postgres.exe"));
    if (!alreadyCopied) {
      logger.info({ target }, "Copie des ex\xE9cutables PostgreSQL dans un dossier sans accent (une seule fois).");
      fs5.rmSync(target, { recursive: true, force: true });
      await fs5.promises.cp(sourceRoot, target, { recursive: true });
      fs5.writeFileSync(stamp, JSON.stringify({ source: sourceRoot, version }));
    }
    binDir = path5.join(target, "bin");
  }
  const binaries = {
    binDir,
    version,
    exe: (name) => path5.join(binDir, `${name}${EXE}`)
  };
  for (const name of ["initdb", "postgres", "pg_ctl"]) {
    if (!fs5.existsSync(binaries.exe(name))) {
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
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding("utf8");
    let pending = "";
    stream.on("data", (chunk) => {
      pending += chunk;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() ?? "";
      lines.forEach(logPostgresLine);
    });
  }
  return child;
}
async function initialiseCluster(binaries, dataDir, user, password) {
  const passwordDir = fs5.mkdtempSync(asciiSafePath(path5.join(os2.tmpdir(), "valmont-pgpw-")));
  const passwordFile = path5.join(passwordDir, "password");
  try {
    fs5.writeFileSync(passwordFile, `${password}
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
    fs5.rmSync(passwordDir, { recursive: true, force: true });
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
    fs5.rmSync(postmasterPidFile(dataDir), { force: true });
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
    fs5.mkdirSync(options.dataDir, { recursive: true, mode: 448 });
    const dataDir = fs5.realpathSync.native(path5.resolve(options.dataDir));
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
      if (!fs5.existsSync(path5.join(dataDir, "PG_VERSION"))) {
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
    fs5.writeFileSync(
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
    fs5.rmSync(ownerFile(this.dataDir), { force: true });
  }
  /** Variante synchrone pour la fin du processus. */
  emergencyStop() {
    if (this.stopped) return;
    this.stopped = true;
    this.shutdownExpected = true;
    stopPostmasterNow(this.binaries, this.dataDir, this.pid);
    try {
      fs5.rmSync(ownerFile(this.dataDir), { force: true });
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
import crypto4 from "node:crypto";
import fs6 from "node:fs";
import path6 from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
var MIGRATION_LOCK_ID = 7412026001;
function migrationsDir() {
  const here = path6.dirname(fileURLToPath2(import.meta.url));
  const candidates = [
    path6.join(here, "migrations"),
    path6.resolve(here, "..", "server", "db", "migrations")
  ];
  return candidates.find((dir) => fs6.existsSync(dir)) ?? candidates[0];
}
function listMigrations() {
  const dir = migrationsDir();
  const files = fs6.readdirSync(dir).filter((file) => /^\d{4}_[a-z0-9_]+\.sql$/.test(file)).sort();
  return files.map((file) => {
    const sql = fs6.readFileSync(path6.join(dir, file), "utf8");
    return {
      version: Number(file.slice(0, 4)),
      name: file.slice(5, -4),
      file,
      checksum: crypto4.createHash("sha256").update(sql).digest("hex"),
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

// api/cron/tasks.ts
function isAuthorized(req) {
  const expected = Buffer.from(`Bearer ${config.CRON_SECRET}`, "utf8");
  const provided = Buffer.from(req.headers.authorization ?? "", "utf8");
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}
async function handler(req, res) {
  if (!config.CRON_SECRET) {
    res.statusCode = 404;
    res.end();
    return;
  }
  if (!isAuthorized(req)) {
    res.statusCode = 401;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: { message: "En-t\xEAte Authorization invalide.", code: "UNAUTHORIZED" } }));
    return;
  }
  try {
    const database = await getDatabase();
    const tasks = await runDueTasks(database.db);
    let emails = null;
    try {
      emails = await processEmailQueue(emailWorkerContext(database.db));
    } catch (error) {
      logger.error({ err: error }, "Passage de la file d\u2019e-mails impossible");
    }
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ ok: true, tasks, emails }));
  } catch (error) {
    logger.error({ err: error }, "Cron des t\xE2ches planifi\xE9es en \xE9chec");
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: { message: "T\xE2ches planifi\xE9es en \xE9chec.", code: "CRON_FAILED" } }));
  }
}
export {
  handler as default
};

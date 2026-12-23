import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Charge .env si présent (sans écraser les variables déjà définies).
for (const envFile of ['.env.local', '.env']) {
  const envPath = path.join(projectRoot, envFile);
  if (fs.existsSync(envPath)) {
    try {
      process.loadEnvFile(envPath);
    } catch {
      // Fichier illisible : les variables d'environnement restent la source.
    }
  }
}

const int = (fallback: number) => z.coerce.number().int().default(fallback);

const ConfigSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_MODE: z.enum(['demo', 'production']).default('production'),

  PORT: int(3000).pipe(z.number().int().min(1).max(65535)),
  HOST: z.string().default('127.0.0.1'),
  APP_URL: z.string().url().optional(),
  APP_NAME: z.string().default('Université Valmont'),
  TRUST_PROXY: z.string().default('loopback'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  DATA_DIR: z.string().min(1).optional(),
  DATABASE_URL: z.string().min(1).optional(),
  EMBEDDED_PG_PORT: int(54329).pipe(z.number().int().min(1024).max(65535)),
  FFMPEG_PATH: z.string().min(1).optional(),

  AUTH_SESSION_SECRET: z.string().min(32).optional(),
  DATA_ENCRYPTION_KEY: z.string().min(32).optional(),
  CERTIFICATE_SIGNING_KEY: z.string().min(32).optional(),

  RESEND_API_KEY: z.string().min(1).optional(),
  RESEND_FROM_EMAIL: z.string().default('Université Valmont <scolarite@universite-valmont.edu>'),
  RESEND_WEBHOOK_SECRET: z.string().min(1).optional(),

  // Secret du endpoint de cron (Authorization: Bearer, envoyé par la plateforme Vercel).
  CRON_SECRET: z.string().min(16).optional(),
  // Connexions simultanées du pool par instance (2 conseillé en serverless).
  DB_POOL_MAX: int(10).pipe(z.number().int().min(1).max(50)),
  // Base publique du magasin Blob (images servies en CDN) ; ex. https://xxx.public.blob.vercel-storage.com
  BLOB_PUBLIC_BASE_URL: z.string().url().optional(),

  PAYMENT_PROVIDER: z.enum(['sandbox', 'bank_only', 'stripe']).default('sandbox'),
  STRIPE_SECRET_KEY: z.string().min(1).optional(),
  STRIPE_WEBHOOK_SECRET: z.string().min(1).optional(),
  SANDBOX_WEBHOOK_SECRET: z.string().min(32).optional(),

  ENABLE_API_DOCS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
});

/** Configuration résolue : DATA_DIR et APP_URL sont toujours définis après chargement. */
export type AppConfig = z.infer<typeof ConfigSchema> & { DATA_DIR: string; APP_URL: string };

/** Emplacement système des données de l'application (hors dossier du projet). */
export function systemDataHome(): string {
  return process.env.LOCALAPPDATA ?? path.join(os.homedir(), '.local', 'share');
}

function defaultDataDir(): string {
  return path.join(systemDataHome(), 'universite-valmont');
}

function load(): AppConfig {
  const env = { ...process.env, DATA_DIR: process.env.DATA_DIR ?? defaultDataDir() };
  const parsed = ConfigSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `${issue.path.join('.') || 'configuration'} : ${issue.message}`);
    throw new Error(`Configuration invalide.\n${details.join('\n')}`);
  }
  const config = parsed.data;

  if (config.NODE_ENV === 'production') {
    const problems: string[] = [];
    if (config.APP_MODE === 'demo') problems.push('APP_MODE=demo est interdit en production.');
    if (config.PAYMENT_PROVIDER === 'sandbox') {
      problems.push('PAYMENT_PROVIDER=sandbox est interdit en production (utiliser stripe ou bank_only).');
    }
    if (!config.APP_URL) problems.push('APP_URL (adresse publique du site) est obligatoire en production.');
    if (!config.DATABASE_URL) problems.push('DATABASE_URL est obligatoire en production (PostgreSQL).');
    if (!config.AUTH_SESSION_SECRET) problems.push('AUTH_SESSION_SECRET est obligatoire en production.');
    if (!config.DATA_ENCRYPTION_KEY) problems.push('DATA_ENCRYPTION_KEY est obligatoire en production.');
    if (!config.CERTIFICATE_SIGNING_KEY) problems.push('CERTIFICATE_SIGNING_KEY est obligatoire en production.');
    // RESEND_API_KEY reste optionnel : sans elle, le serveur démarre mais l'envoi d'e-mails
    // (dont les codes de double facteur) échoue explicitement jusqu'à configuration du fournisseur.
    if (problems.length > 0) {
      throw new Error(`Démarrage refusé en production :\n${problems.map((p) => `- ${p}`).join('\n')}`);
    }
  }

  // Le règlement par Stripe ne s'ouvre qu'avec des identifiants de la bonne forme : un démarrage
  // avec une clef mal reportée est refusé, plutôt que des règlements qui échoueraient plus tard.
  if (config.PAYMENT_PROVIDER === 'stripe') {
    const problems: string[] = [];
    if (!config.STRIPE_SECRET_KEY?.startsWith('sk_')) {
      problems.push('STRIPE_SECRET_KEY doit être la clef secrète Stripe (débutant par sk_).');
    }
    if (!config.STRIPE_WEBHOOK_SECRET?.startsWith('whsec_')) {
      problems.push('STRIPE_WEBHOOK_SECRET doit être le secret de notification Stripe (débutant par whsec_).');
    }
    if (problems.length > 0) {
      throw new Error(`Configuration Stripe invalide :\n${problems.map((p) => `- ${p}`).join('\n')}`);
    }
  }

  const resolved: AppConfig = Object.freeze({
    ...config,
    DATA_DIR: path.resolve(config.DATA_DIR!),
    APP_URL: (config.APP_URL ?? `http://localhost:${config.PORT}`).replace(/\/+$/, ''),
  });
  return resolved;
}

export const config: AppConfig = load();

export const isDemo = config.APP_MODE === 'demo';
export const isTest = config.NODE_ENV === 'test';
export const isProduction = config.NODE_ENV === 'production';
/** Exécution dans une fonction serverless Vercel (pas de processus persistant). */
export const isVercel = process.env.VERCEL === '1';

export function dataPath(...segments: string[]): string {
  return path.join(config.DATA_DIR, ...segments);
}

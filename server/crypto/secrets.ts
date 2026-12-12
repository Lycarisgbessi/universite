import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config, isProduction } from '../config.ts';
import { generateCertificateSigningKey, generateRandomSecret } from './generate.ts';

export { generateCertificateSigningKey, generateRandomSecret };

export interface Secrets {
  /** Clé de signature des jetons de session et des codes à usage unique. */
  authSessionSecret: string;
  /** Clé AES-256 (32 octets) de chiffrement des fichiers et messages secrets au repos. */
  dataEncryptionKey: Buffer;
  /** Clé privée Ed25519 (PEM) de signature des certificats. */
  certificateSigningKey: string;
  /** Secret de signature des notifications du prestataire de paiement simulé. */
  sandboxWebhookSecret: string;
  /** Mot de passe du PostgreSQL embarqué. */
  embeddedDbPassword: string;
}

type StoredSecrets = Record<string, string>;

let cached: Secrets | null = null;

function readStoredSecrets(): StoredSecrets {
  const file = path.join(config.DATA_DIR, 'secrets.json');
  if (!fs.existsSync(file)) return {};
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as StoredSecrets;
  } catch {
    throw new Error(`Le fichier ${file} est illisible. Corrigez-le ou supprimez-le pour en régénérer un.`);
  }
}

interface SecretDefinition {
  /** Valeur fournie par l'environnement, qui prime toujours. */
  envValue: string | undefined;
  key: keyof StoredSecrets;
  generate: () => string;
  /** Secret indispensable au fonctionnement : sauf en production s'il est absent. */
  requiredInProduction: boolean;
}

/**
 * Secrets de l'application.
 *
 * - En production, ils viennent obligatoirement de l'environnement : aucun secret n'est lu ni
 *   écrit sur disque, et le démarrage est refusé s'il en manque un (voir server/config.ts).
 * - Sinon, ils sont générés une seule fois puis conservés dans <DATA_DIR>/secrets.json,
 *   pour que les sessions, les fichiers chiffrés et les signatures survivent aux redémarrages.
 */
export function getSecrets(): Secrets {
  if (cached) return cached;

  const stored = isProduction ? {} : readStoredSecrets();
  let mutated = false;

  const resolve = (definition: SecretDefinition): string => {
    if (definition.envValue) return definition.envValue;
    if (isProduction) {
      if (definition.requiredInProduction) {
        throw new Error(`Secret manquant en production : ${definition.key}`);
      }
      // Secret facultatif non fourni (par ex. prestataire simulé inutilisé) : valeur éphémère.
      return definition.generate();
    }
    if (!stored[definition.key]) {
      stored[definition.key] = definition.generate();
      mutated = true;
    }
    return stored[definition.key]!;
  };

  const useSandbox = config.PAYMENT_PROVIDER === 'sandbox';

  const dataKeyRaw = resolve({
    envValue: config.DATA_ENCRYPTION_KEY,
    key: 'dataEncryptionKey',
    generate: () => generateRandomSecret(),
    requiredInProduction: true,
  });
  const dataEncryptionKey = /^[0-9a-f]{64}$/i.test(dataKeyRaw)
    ? Buffer.from(dataKeyRaw, 'hex')
    : Buffer.from(dataKeyRaw, 'base64');

  cached = {
    authSessionSecret: resolve({
      envValue: config.AUTH_SESSION_SECRET,
      key: 'authSessionSecret',
      generate: () => generateRandomSecret(),
      requiredInProduction: true,
    }),
    dataEncryptionKey,
    certificateSigningKey: resolve({
      envValue: config.CERTIFICATE_SIGNING_KEY,
      key: 'certificateSigningKey',
      generate: generateCertificateSigningKey,
      requiredInProduction: true,
    }),
    sandboxWebhookSecret: resolve({
      envValue: config.SANDBOX_WEBHOOK_SECRET,
      key: 'sandboxWebhookSecret',
      generate: () => generateRandomSecret(),
      requiredInProduction: false,
    }),
    embeddedDbPassword: resolve({
      envValue: process.env.EMBEDDED_DB_PASSWORD,
      key: 'embeddedDbPassword',
      generate: () => generateRandomSecret(24),
      // Seule la base embarquée en a besoin ; en production, elle est toujours externe.
      requiredInProduction: false,
    }),
  };

  if (dataEncryptionKey.byteLength !== 32) {
    throw new Error('DATA_ENCRYPTION_KEY doit contenir exactement 32 octets (hexadécimal ou base64).');
  }
  if (cached.authSessionSecret.length < 32 || (useSandbox && cached.sandboxWebhookSecret.length < 32)) {
    throw new Error(
      'Les secrets AUTH_SESSION_SECRET et SANDBOX_WEBHOOK_SECRET doivent comporter 32 caractères au minimum.',
    );
  }

  if (mutated) {
    fs.mkdirSync(config.DATA_DIR, { recursive: true });
    fs.writeFileSync(path.join(config.DATA_DIR, 'secrets.json'), JSON.stringify(stored, null, 2), { mode: 0o600 });
  }
  return cached;
}

export function resetSecretsCache(): void {
  cached = null;
}

export function parsePrivateKey(pem: string): crypto.KeyObject {
  return crypto.createPrivateKey(pem.replace(/\\n/g, '\n'));
}

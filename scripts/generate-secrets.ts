// Génère les secrets de production, prêts à coller dans un fichier d'environnement.
//
//   npm run secrets:generate             → affiche les variables sur la sortie standard
//   npm run secrets:generate -- --write  → les ajoute au fichier .env, sans écraser les valeurs existantes
//
// Les clés de service (RESEND_API_KEY, STRIPE_SECRET_KEY…) sont délivrées par les prestataires :
// seules des valeurs vides sont ajoutées en guise de rappel.
import fs from 'node:fs';
import path from 'node:path';
import { generateCertificateSigningKey, generateRandomSecret } from '../server/crypto/generate.ts';

const ENV_FILE = path.resolve('.env');
const HEADER = [
  '# Université Valmont — secrets générés le ' + new Date().toISOString(),
  '# À conserver hors de tout dépôt. Perdre DATA_ENCRYPTION_KEY rend les fichiers chiffrés illisibles ;',
  '# perdre CERTIFICATE_SIGNING_KEY invalide les certificats déjà signés.',
];
const GENERATED: ReadonlyArray<readonly [name: string, value: () => string]> = [
  ['AUTH_SESSION_SECRET', () => generateRandomSecret()],
  ['DATA_ENCRYPTION_KEY', () => generateRandomSecret()],
  // Sauts de ligne encodés : la valeur tient sur une seule ligne dans un fichier .env.
  ['CERTIFICATE_SIGNING_KEY', () => generateCertificateSigningKey().replace(/\r?\n/g, '\\n')],
  ['SANDBOX_WEBHOOK_SECRET', () => generateRandomSecret()],
];
const REMINDERS = ['APP_URL', 'DATABASE_URL', 'RESEND_API_KEY', 'RESEND_FROM_EMAIL', 'PAYMENT_PROVIDER'];

const existing = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, 'utf8') : '';
const present = new Set(
  existing
    .split(/\r?\n/)
    .map((line) => /^([A-Z0-9_]+)=/.exec(line.trim())?.[1])
    .filter((name): name is string => !!name),
);
const missing = [...GENERATED, ...REMINDERS.map((name) => [name, () => ''] as const)].filter(
  ([name]) => !present.has(name),
);

if (!process.argv.includes('--write')) {
  console.log(
    [...HEADER, ...GENERATED.map(([name, value]) => `${name}=${value()}`), ...REMINDERS.map((name) => `${name}=`)].join(
      '\n',
    ),
  );
} else if (missing.length === 0) {
  console.log('Toutes les variables sont déjà présentes dans .env : rien à ajouter.');
} else {
  const separator = existing.length === 0 || existing.endsWith('\n') ? '' : '\n';
  const block = [...HEADER, ...missing.map(([name, value]) => `${name}=${value()}`)].join('\n');
  fs.writeFileSync(ENV_FILE, `${existing}${separator}${block}\n`, { mode: 0o600 });
  console.log(`${missing.length} variable(s) ajoutée(s) au fichier .env (valeurs existantes conservées).`);
}

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Ce fichier s'exécute avant chaque fichier de test : l'environnement doit être posé
// avant le premier import d'un module serveur (la configuration est lue une seule fois).
// Aucun module du serveur ne doit donc être importé ici.

const infoFile = path.join(os.tmpdir(), 'valmont-test-db.json');
const info = JSON.parse(fs.readFileSync(infoFile, 'utf8')) as { url: string; base: string };

process.env.NODE_ENV = 'test';
process.env.APP_MODE = 'demo';
process.env.LOG_LEVEL = 'silent';
process.env.DATABASE_URL = info.url;
process.env.DATA_DIR = path.join(info.base, 'app-data');
process.env.TRUST_PROXY = 'loopback';
process.env.PAYMENT_PROVIDER = 'sandbox';
// Secrets de test, publics et sans valeur : ils permettent d'exercer la vérification des notifications.
process.env.RESEND_WEBHOOK_SECRET = 'test-webhook-secret-0123456789abcdef';
process.env.SANDBOX_WEBHOOK_SECRET = 'test-sandbox-webhook-secret-0123456789abcdef';

export {};

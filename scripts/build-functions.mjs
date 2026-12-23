import { unlink } from 'node:fs/promises';
import { build } from 'esbuild';

/**
 * Assemble les fonctions serverless Vercel : les imports relatifs « .ts » du serveur
 * sont résolus et fusionnés ici — le compilateur Vercel ne sait pas les réécrire pour
 * ESM. Les paquets de node_modules restent externes : ils sont tracés et inclus par
 * la plateforme (binaires natifs compris). Sur Vercel, les sources .ts de api/ sont
 * ensuite retirées du dossier de construction : seul le bundle est déployé (elles
 * restent versionnées dans le dépôt).
 */
await build({
  entryPoints: ['./api/app.ts', './api/cron/tasks.ts'],
  outdir: 'api',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  packages: 'external',
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'info',
});
// Sur Vercel seulement : le compilateur des fonctions ne doit voir que les bundles.
// En local, les sources restent en place (elles sont versionnées dans le dépôt).
if (process.env.VERCEL === '1') {
  await unlink('api/app.ts');
  await unlink('api/cron/tasks.ts');
}
console.log('Fonctions serverless assemblées dans api/.');

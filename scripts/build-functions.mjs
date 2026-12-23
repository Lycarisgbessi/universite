import { build } from 'esbuild';

/**
 * Assemble les fonctions serverless Vercel dans api/ (app.js, cron/tasks.js).
 * Les imports relatifs « .ts » du serveur sont résolus et fusionnés ici — le
 * compilateur Vercel ne sait pas les réécrire pour ESM. Les paquets de
 * node_modules restent externes : la plateforme trace et inclut les binaires natifs.
 *
 * Les bundles sont VERSIONNÉS dans le dépôt (les sources .ts de api/ ne sont pas
 * envoyées à Vercel — voir .vercelignore). Après toute modification du code serveur,
 * régénérer : `npm run build:functions` puis committer.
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
console.log('Fonctions serverless assemblées dans api/.');

import { build } from 'esbuild';

/**
 * Assemble les fonctions serverless Vercel : les imports relatifs « .ts » du serveur
 * sont résolus et fusionnés ici — le compilateur Vercel ne sait pas les réécrire pour
 * ESM. Les paquets de node_modules restent externes : ils sont tracés et inclus par
 * la plateforme (binaires natifs compris).
 */
await build({
  entryPoints: ['api/app.ts', 'api/cron/tasks.ts'],
  outdir: 'dist-server',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  packages: 'external',
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'info',
});
console.log('Fonctions serverless assemblées dans dist-server/.');

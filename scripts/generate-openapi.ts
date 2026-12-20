import fs from 'node:fs';
import express from 'express';
import { mountApiRoutes } from '../server/routes/index.ts';
import { createApiLimiters } from '../server/http/security.ts';
import type { RouteRecord } from '../server/http/router.ts';

/**
 * Génère la spécification OpenAPI 3.1 de l'API, d'après les déclarations mêmes des
 * routes (chemin, résumé, niveau d'accès, corps et filtres validés par zod).
 *
 *   npm run openapi   — écrit docs/openapi.json
 *
 * Les réponses ne sont pas décrites champ par champ : les DTO partagés
 * (shared/api/*.ts) restent la référence typée ; la spécification décrit l'accès,
 * les paramètres et les erreurs communes.
 */

const records: RouteRecord[] = [];
const api = express.Router();
mountApiRoutes(api, records, createApiLimiters());

const authOf = (record: RouteRecord): Array<Record<string, string[]>> => {
  if (record.auth === 'public') return [];
  const scopes = record.permission ? [record.permission] : [];
  return [{ sessionCookie: scopes }];
};

const paths: Record<string, Record<string, unknown>> = {};
for (const record of records) {
  const item: Record<string, unknown> = {
    summary: record.summary,
    tags: record.tags,
    security: authOf(record),
    responses: {
      '400': { description: 'Requête invalide (VALIDATION_ERROR ou BAD_REQUEST)' },
      '401': { description: 'Session absente ou expirée' },
      '403': { description: 'Droits insuffisants (FORBIDDEN, ou jeton CSRF manquant)' },
      '404': { description: 'Ressource introuvable' },
      '429': { description: 'Limite de débit atteinte' },
      '500': { description: 'Erreur interne (identifiant de requête dans la réponse)' },
    },
  };
  if (record.permission) item.description = `Droit requis : ${record.permission}.`;
  if (record.params)
    item.parameters = [
      { in: 'path', required: true, schema: {}, description: 'Identifiants du chemin (validés par zod)' },
    ];
  if (record.query)
    item.parameters = [{ in: 'query', schema: {}, description: 'Filtres et pagination (validés par zod)' }];
  if (record.body) item.requestBody = { required: true, content: { 'application/json': { schema: {} } } };
  const openApiPath = record.path.replace(/\{(\w+)\}/g, '{$1}');
  (paths[openApiPath] ??= {})[record.method.toLowerCase() === 'delete' ? 'delete' : record.method] = item;
}

const spec = {
  openapi: '3.1.0',
  info: {
    title: 'API Université Valmont',
    version: '2.0.0',
    description:
      'Plateforme de formation universitaire en ligne. Session par cookie (valmont_session) et jeton CSRF (en-tête x-csrf-token, reçu à l’ouverture de session) obligatoires sur toute requête qui modifie des données. Erreurs en JSON : { error: { message, code, details?, requestId } }.',
  },
  servers: [{ url: '/', description: 'Même origine que l’interface' }],
  components: {
    securitySchemes: {
      sessionCookie: {
        type: 'apiKey',
        in: 'cookie',
        name: 'valmont_session',
        description: 'Session ouverte par POST /api/auth/login puis /api/auth/verify-otp (double facteur e-mail).',
      },
    },
  },
  tags: [...new Set(records.flatMap((record) => record.tags))].map((name) => ({ name })),
  paths,
};

fs.mkdirSync('docs', { recursive: true });
fs.writeFileSync('docs/openapi.json', JSON.stringify(spec, null, 2));
console.log(`OpenAPI écrit : docs/openapi.json (${records.length} routes, ${Object.keys(paths).length} chemins).`);

import type { Router } from 'express';
import type { ApiLimiters } from '../http/security.ts';
import type { RouteRecord } from '../http/router.ts';
import { mountAuthRoutes } from './auth.ts';
import { mountProgramRoutes } from './programs.ts';
import { mountWebhookRoutes } from './webhooks.ts';

/**
 * Assemble toute l'API. Chaque domaine déclare ses routes avec leur chemin complet et leur
 * niveau d'accès : cette déclaration sert à la fois au branchement et à la documentation OpenAPI.
 */
export function mountApiRoutes(api: Router, records: RouteRecord[], limiters: ApiLimiters): void {
  // Limitations de débit par famille de routes ; les sondes de santé restent hors compteur.
  api.use('/api', limiters.global);
  api.use('/api/auth', limiters.auth);
  api.use('/api/verify', limiters.publicVerify);
  api.use('/api/uploads', limiters.upload);
  api.use('/api/webhooks', limiters.webhook);

  mountAuthRoutes(api, records);
  mountProgramRoutes(api, records);
  mountWebhookRoutes(api, records);
}

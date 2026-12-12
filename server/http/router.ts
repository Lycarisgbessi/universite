import type { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import type { ZodType } from 'zod';
import { requireAuth, requirePermission } from '../auth/middleware.ts';
import type { Permission } from '../../shared/permissions.ts';
import { validate } from './validate.ts';

export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

export type AuthKind = 'public' | 'session' | 'permission';

export interface RouteSpec {
  method: HttpMethod;
  path: string;
  summary: string;
  tags: string[];
  /** public : accessible sans compte ; session : compte requis ; permission : droit applicatif requis. */
  auth: AuthKind;
  /** Droit exigé quand auth vaut 'permission'. */
  permission?: Permission;
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
  /** Garde d'accès personnalisée (remplace celle déduite de auth). */
  guard?: RequestHandler[];
  middleware?: RequestHandler[];
  handler: (req: Request, res: Response, next: NextFunction) => void | Promise<void>;
}

/** Métadonnées d'une route, utilisées pour générer la documentation OpenAPI. */
export interface RouteRecord {
  method: HttpMethod;
  path: string;
  summary: string;
  tags: string[];
  auth: AuthKind;
  permission?: Permission;
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
}

function defaultGuard(spec: RouteSpec): RequestHandler[] {
  if (spec.guard) return spec.guard;
  if (spec.auth === 'public') return [];
  if (spec.auth === 'session') return [requireAuth];
  if (!spec.permission) {
    throw new Error(`Route ${spec.method.toUpperCase()} ${spec.path} : droit manquant pour auth = 'permission'.`);
  }
  return requirePermission(spec.permission);
}

/**
 * Branche une route sur le routeur : documentation, garde d'accès, validation puis gestionnaire.
 */
export function registerRoute(router: Router, spec: RouteSpec, records: RouteRecord[] = []): void {
  records.push({
    method: spec.method,
    path: spec.path,
    summary: spec.summary,
    tags: spec.tags,
    auth: spec.auth,
    permission: spec.permission,
    body: spec.body,
    query: spec.query,
    params: spec.params,
  });

  const validators: RequestHandler[] = [];
  if (spec.params) validators.push(validate('params', spec.params));
  if (spec.query) validators.push(validate('query', spec.query));
  if (spec.body) validators.push(validate('body', spec.body));

  router[spec.method](spec.path, ...defaultGuard(spec), ...(spec.middleware ?? []), ...validators, spec.handler);
}

export function registerRoutes(router: Router, specs: RouteSpec[], records: RouteRecord[] = []): void {
  for (const spec of specs) registerRoute(router, spec, records);
}

/** Donnée validée par le schéma de la route. */
export function validated<T>(req: Request, target: 'body' | 'query' | 'params'): T {
  return req.validated[target] as T;
}

import type { Request, Response, Router } from 'express';
import { requestContext } from '../http/context.ts';
import { registerRoutes, validated, type RouteRecord, type RouteSpec } from '../http/router.ts';
import {
  AdminUserAcademicStatusSchema,
  type AdminUserAcademicStatusInput,
  AdminUserAnonymizeSchema,
  type AdminUserAnonymizeInput,
  AdminUserCreateSchema,
  type AdminUserCreateInput,
  AdminUserListQuerySchema,
  type AdminUserListQuery,
  AdminUserPatchSchema,
  type AdminUserPatchInput,
  AdminUserStatusSchema,
  type AdminUserStatusInput,
  UserIdParams,
} from '../schemas/admin-users.ts';
import {
  anonymizeAccount,
  type AdminActor,
  createAccount,
  listUsers,
  resendInvitation,
  revokeUserSessions,
  setAccountActive,
  setAcademicStatus,
  updateAccount,
  userDetail,
} from '../services/admin-users.ts';

type Handler = (req: Request, res: Response) => Promise<void>;

const TAG = 'Administration — Comptes';

/** Compte agissant, avec ce qu'il faut pour tracer son action. */
const actorOf = (req: Request, res: Response): AdminActor => {
  const ctx = requestContext(req, res);
  return {
    id: ctx.user.id,
    role: ctx.user.role,
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    requestId: ctx.requestId,
    sessionId: ctx.user.sessionId,
  };
};

const list: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  res.json(await listUsers(ctx.db, ctx.user, validated<AdminUserListQuery>(req, 'query')));
};

const create: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const created = await createAccount(ctx.db, actorOf(req, res), validated<AdminUserCreateInput>(req, 'body'));
  res.status(201).json(created);
};

const detail: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { userId } = validated<{ userId: number }>(req, 'params');
  res.json(await userDetail(ctx.db, ctx.user, userId));
};

const patch: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { userId } = validated<{ userId: number }>(req, 'params');
  res.json(await updateAccount(ctx.db, actorOf(req, res), userId, validated<AdminUserPatchInput>(req, 'body')));
};

const status: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { userId } = validated<{ userId: number }>(req, 'params');
  res.json(await setAccountActive(ctx.db, actorOf(req, res), userId, validated<AdminUserStatusInput>(req, 'body')));
};

const academicStatus: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { userId } = validated<{ userId: number }>(req, 'params');
  res.json(
    await setAcademicStatus(ctx.db, actorOf(req, res), userId, validated<AdminUserAcademicStatusInput>(req, 'body')),
  );
};

const revokeSessions: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { userId } = validated<{ userId: number }>(req, 'params');
  res.json(await revokeUserSessions(ctx.db, actorOf(req, res), userId));
};

const invite: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { userId } = validated<{ userId: number }>(req, 'params');
  res.json(await resendInvitation(ctx.db, actorOf(req, res), userId));
};

const anonymize: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const { userId } = validated<{ userId: number }>(req, 'params');
  res.json(await anonymizeAccount(ctx.db, actorOf(req, res), userId, validated<AdminUserAnonymizeInput>(req, 'body')));
};

export function adminUserRouteSpecs(): RouteSpec[] {
  return [
    {
      method: 'get',
      path: '/api/admin/users',
      summary: 'Comptes : recherche, filtres, pagination',
      tags: [TAG],
      auth: 'permission',
      permission: 'users:read',
      query: AdminUserListQuerySchema,
      handler: list,
    },
    {
      method: 'post',
      path: '/api/admin/users',
      summary: 'Ouvrir un compte et convier son titulaire à choisir son mot de passe',
      tags: [TAG],
      auth: 'permission',
      permission: 'users:manage',
      body: AdminUserCreateSchema,
      handler: create,
    },
    {
      method: 'get',
      path: '/api/admin/users/:userId',
      summary: 'Fiche d’un compte : inscriptions, résultats, documents, dossier, encaissements',
      tags: [TAG],
      auth: 'permission',
      permission: 'users:read',
      params: UserIdParams,
      handler: detail,
    },
    {
      method: 'patch',
      path: '/api/admin/users/:userId',
      summary: 'Modifier l’identité, le rôle ou la fiche d’enseignant d’un compte',
      tags: [TAG],
      auth: 'permission',
      permission: 'users:manage',
      params: UserIdParams,
      body: AdminUserPatchSchema,
      handler: patch,
    },
    {
      method: 'post',
      path: '/api/admin/users/:userId/status',
      summary: 'Activer ou désactiver un compte (motif exigé pour désactiver)',
      tags: [TAG],
      auth: 'permission',
      permission: 'users:manage',
      params: UserIdParams,
      body: AdminUserStatusSchema,
      handler: status,
    },
    {
      method: 'post',
      path: '/api/admin/users/:userId/academic-status',
      summary: 'Corriger le statut académique d’un compte',
      tags: [TAG],
      auth: 'permission',
      permission: 'users:manage',
      params: UserIdParams,
      body: AdminUserAcademicStatusSchema,
      handler: academicStatus,
    },
    {
      method: 'post',
      path: '/api/admin/users/:userId/sessions/revoke',
      summary: 'Fermer toutes les sessions ouvertes d’un compte',
      tags: [TAG],
      auth: 'permission',
      permission: 'users:manage',
      params: UserIdParams,
      handler: revokeSessions,
    },
    {
      method: 'post',
      path: '/api/admin/users/:userId/invitation',
      summary: 'Renvoyer l’invitation à choisir son mot de passe',
      tags: [TAG],
      auth: 'permission',
      permission: 'users:manage',
      params: UserIdParams,
      handler: invite,
    },
    {
      method: 'post',
      path: '/api/admin/users/:userId/anonymize',
      summary: 'Anonymiser un compte : effacer ses données personnelles (irréversible)',
      tags: [TAG],
      auth: 'permission',
      permission: 'users:manage',
      params: UserIdParams,
      body: AdminUserAnonymizeSchema,
      handler: anonymize,
    },
  ];
}

export function mountAdminUserRoutes(router: Router, records: RouteRecord[]): void {
  registerRoutes(router, adminUserRouteSpecs(), records);
}

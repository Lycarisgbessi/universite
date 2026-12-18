import type { Request, Response, Router } from 'express';
import { requestContext } from '../http/context.ts';
import { registerRoutes, validated, type RouteRecord, type RouteSpec } from '../http/router.ts';
import { AdminSettingsPatchSchema, type AdminSettingsPatchInput } from '../schemas/admin-settings.ts';
import { readSettings, updateSettings } from '../services/admin-settings.ts';
import type { AdminActor } from '../services/admin-users.ts';

type Handler = (req: Request, res: Response) => Promise<void>;

const TAG = 'Administration — Réglages';

const read: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  res.json(await readSettings(ctx.db, ctx.user));
};

const update: Handler = async (req, res) => {
  const ctx = requestContext(req, res);
  const actor: AdminActor = {
    id: ctx.user.id,
    role: ctx.user.role,
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    requestId: ctx.requestId,
  };
  res.json(await updateSettings(ctx.db, actor, validated<AdminSettingsPatchInput>(req, 'body')));
};

export function adminSettingsRouteSpecs(): RouteSpec[] {
  return [
    {
      method: 'get',
      path: '/api/admin/settings',
      summary: 'Réglages de la plateforme, avec leur nature et la version lue',
      tags: [TAG],
      auth: 'permission',
      permission: 'settings:manage',
      handler: read,
    },
    {
      method: 'patch',
      path: '/api/admin/settings',
      summary: 'Modifier des réglages (modification partielle, version lue exigée)',
      tags: [TAG],
      auth: 'permission',
      permission: 'settings:manage',
      body: AdminSettingsPatchSchema,
      handler: update,
    },
  ];
}

export function mountAdminSettingsRoutes(router: Router, records: RouteRecord[]): void {
  registerRoutes(router, adminSettingsRouteSpecs(), records);
}

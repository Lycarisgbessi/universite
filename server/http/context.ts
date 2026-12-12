import type { Request, Response } from 'express';
import type { Db } from '../db/client.ts';
import { authUser, clientIp, getDb, sessionMeta } from '../auth/middleware.ts';

/** Tout ce dont un traitement a besoin au sujet de la requête en cours. */
export interface RequestContext {
  db: Db;
  user: Express.AuthUser;
  userId: number;
  ip: string;
  userAgent: string;
  requestId: string;
}

/** Contexte d'une requête authentifiée : base de données, utilisateur, traçabilité. */
export function requestContext(req: Request, res: Response): RequestContext {
  const user = authUser(req);
  const meta = sessionMeta(req);
  return {
    db: getDb(req),
    user,
    userId: user.id,
    ip: clientIp(req),
    userAgent: meta.userAgent,
    requestId: res.locals.requestId,
  };
}

/** Contexte réduit des routes publiques (pas d'utilisateur). */
export function publicContext(req: Request, res: Response): Pick<RequestContext, 'db' | 'ip' | 'requestId'> {
  return { db: getDb(req), ip: clientIp(req), requestId: res.locals.requestId };
}

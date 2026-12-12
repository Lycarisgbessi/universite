import type { Response } from 'express';
import { config } from '../config.ts';
import { SESSION_COOKIE_NAME } from '../lib/constants.ts';

export const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'strict' as const,
  secure: config.NODE_ENV === 'production',
  path: '/',
};

/** Pose le cookie de session : inaccessible au JavaScript du navigateur, jamais envoyé depuis un autre site. */
export function setSessionCookie(res: Response, token: string, expiresAt: Date): void {
  res.cookie(SESSION_COOKIE_NAME, token, {
    ...SESSION_COOKIE_OPTIONS,
    expires: expiresAt,
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, { ...SESSION_COOKIE_OPTIONS, expires: new Date(0), maxAge: 0 });
}

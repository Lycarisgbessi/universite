import type { AddressInfo } from 'node:net';
import http from 'node:http';
import express from 'express';
import { describe, expect, it } from 'vitest';
import { createApiLimiters, isPresenceHeartbeat } from '../../server/http/security.ts';

/**
 * Limites de débit. La limite générale protège l'API d'un déluge venu d'une seule adresse.
 * Le signal de présence du lecteur de cours, lui, revient à cadence fixe chez chaque spectateur,
 * et des centaines peuvent partager une adresse (Wi-Fi d'un campus) : il ne doit pas l'épuiser.
 */

const HEARTBEAT = '/api/lms/attendance/sessions/7/heartbeat';

/** Requête réduite à ses chemins, comme le voit un limiteur monté sous un préfixe. */
const request = (baseUrl: string, url: string): Parameters<typeof isPresenceHeartbeat>[0] =>
  ({ baseUrl, url }) as Parameters<typeof isPresenceHeartbeat>[0];

describe('limites de débit : signaux de présence', () => {
  it('reconnaît le signal de présence, et lui seul', () => {
    expect(isPresenceHeartbeat(request('', HEARTBEAT))).toBe(true);
    expect(isPresenceHeartbeat(request('/api', '/lms/attendance/sessions/7/heartbeat'))).toBe(true);
    expect(isPresenceHeartbeat(request('', `${HEARTBEAT}/`))).toBe(true);
    expect(isPresenceHeartbeat(request('', `${HEARTBEAT}?x=1`))).toBe(true);
    // Tout le reste reste soumis à la limite générale.
    expect(isPresenceHeartbeat(request('', '/api/lms/attendance/sessions'))).toBe(false);
    expect(isPresenceHeartbeat(request('', '/api/lms/attendance/sessions/7'))).toBe(false);
    expect(isPresenceHeartbeat(request('', '/api/lms/attendance/sessions/7/end'))).toBe(false);
    expect(isPresenceHeartbeat(request('', '/api/lms/attendance/challenges/7/response'))).toBe(false);
    expect(isPresenceHeartbeat(request('', '/api/elsewhere/heartbeat'))).toBe(false);
  });

  it('ne laisse pas la limite générale bloquer les signaux de présence, et tient pour le reste', async () => {
    const limiters = createApiLimiters();
    const app = express();
    app.use('/api', limiters.global);
    app.use('/api/lms/attendance/sessions', limiters.presence);
    app.post('/api/lms/attendance/sessions/:id/heartbeat', (_req, res) => res.json({ ok: true }));
    app.get('/api/elsewhere', (_req, res) => res.json({ ok: true }));
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      /** Envoie `count` fois une requête, cent à la fois, et renvoie les statuts reçus. */
      const send = async (path: string, method: 'GET' | 'POST', count: number): Promise<number[]> => {
        const statuses: number[] = [];
        for (let sent = 0; sent < count; sent += 100) {
          statuses.push(
            ...(await Promise.all(
              Array.from(
                { length: Math.min(100, count - sent) },
                async () => (await fetch(`${base}${path}`, { method })).status,
              ),
            )),
          );
        }
        return statuses;
      };

      // Mille signaux, comme 250 spectateurs derrière une même adresse : tous passent.
      expect(await send(HEARTBEAT, 'POST', 1_000)).toEqual(Array.from({ length: 1_000 }, () => 200));

      // La limite générale tient : 900 requêtes passent, la 901e est refusée…
      expect(await send('/api/elsewhere', 'GET', 900)).toEqual(Array.from({ length: 900 }, () => 200));
      const refused = await fetch(`${base}/api/elsewhere`);
      expect(refused.status).toBe(429);
      // Le temps d'attente est annoncé au client : par l'en-tête standard, et dans la réponse.
      const retryAfter = Number(refused.headers.get('Retry-After'));
      expect(retryAfter).toBeGreaterThanOrEqual(1);
      expect(retryAfter).toBeLessThanOrEqual(60);
      expect(refused.headers.get('RateLimit')).toMatch(/^"[^"]+"; r=0; t=\d+$/);
      expect(await refused.json()).toMatchObject({
        error: { code: 'TOO_MANY_REQUESTS', retryAfterSeconds: retryAfter },
      });
      // …sans toucher aux signaux de présence.
      expect((await fetch(`${base}${HEARTBEAT}`, { method: 'POST' })).status).toBe(200);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

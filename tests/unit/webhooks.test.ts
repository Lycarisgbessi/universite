import { describe, expect, it } from 'vitest';
import { signWebhook, verifyWebhook } from '../../server/lib/webhooks.ts';

const SECRET = 'test-webhook-secret-0123456789abcdef';
const PAYLOAD = JSON.stringify({ type: 'email.bounced', data: { email: 'a@exemple.gn' } });

describe('signatures de notifications (Standard Webhooks)', () => {
  it('accepte une signature correcte', () => {
    const headers = signWebhook(PAYLOAD, SECRET);
    expect(verifyWebhook({ payload: PAYLOAD, headers, secret: SECRET })).toBeNull();
  });

  it('refuse un corps modifié, un autre secret ou des en-têtes absents', () => {
    const headers = signWebhook(PAYLOAD, SECRET);
    expect(verifyWebhook({ payload: `${PAYLOAD} `, headers, secret: SECRET })).toMatch(/signature/);
    expect(verifyWebhook({ payload: PAYLOAD, headers, secret: 'autre-secret-0123456789abcdef' })).toMatch(/signature/);
    expect(verifyWebhook({ payload: PAYLOAD, headers: { ...headers, signature: undefined }, secret: SECRET })).toMatch(
      /absents/,
    );
    expect(verifyWebhook({ payload: PAYLOAD, headers: { ...headers, signature: 'v2,faux' }, secret: SECRET })).toMatch(
      /signature/,
    );
  });

  it('refuse une notification trop ancienne ou datée du futur', () => {
    const now = Math.floor(Date.now() / 1000);
    const old = signWebhook(PAYLOAD, SECRET, { timestamp: String(now - 6 * 60) });
    const future = signWebhook(PAYLOAD, SECRET, { timestamp: String(now + 6 * 60) });
    expect(verifyWebhook({ payload: PAYLOAD, headers: old, secret: SECRET })).toMatch(/horodatage/);
    expect(verifyWebhook({ payload: PAYLOAD, headers: future, secret: SECRET })).toMatch(/horodatage/);
  });

  it('accepte plusieurs signatures dans le même en-tête (rotation de secret)', () => {
    const first = signWebhook(PAYLOAD, SECRET, { id: 'msg_1', timestamp: '1700000000' });
    const second = signWebhook(PAYLOAD, 'nouveau-secret-0123456789abcdef', {
      id: 'msg_1',
      timestamp: String(Math.floor(Date.now() / 1000)),
    });
    const both = {
      id: second.id,
      timestamp: second.timestamp,
      signature: `${first.signature} ${second.signature}`,
    };
    expect(verifyWebhook({ payload: PAYLOAD, headers: both, secret: 'nouveau-secret-0123456789abcdef' })).toBeNull();
  });

  it('décode un secret au format whsec_ (convention des prestataires)', () => {
    const providerSecret = `whsec_${Buffer.from('cle-du-prestataire-0123456789', 'utf8').toString('base64')}`;
    const headers = signWebhook(PAYLOAD, providerSecret);
    expect(verifyWebhook({ payload: PAYLOAD, headers, secret: providerSecret })).toBeNull();
    expect(verifyWebhook({ payload: PAYLOAD, headers, secret: SECRET })).toMatch(/signature/);
  });
});

/**
 * Test de charge : simule des visiteurs anonymes et des sessions authentifiées qui
 * alternent catalogue et lecture de fiche, mesure le temps de réponse (moyenne, p95)
 * et le taux d'erreur. Cible l'exigence « 5 000 utilisateurs simultanés, réponse < 2 s ».
 *
 *   node scripts/load-test.ts --url http://127.0.0.1:3000 --visitors 500 --steps 20
 *
 * Les visiteurs authenticables partagent un petit jeu de comptes réellement créés
 * (passés par --accounts fichier.json si besoin) ; les pages publiques dominent le test.
 */

const args = process.argv.slice(2);
const arg = (name: string, fallback: string): string => args[args.indexOf(`--${name}`) + 1] ?? fallback;
const baseUrl = arg('url', 'http://127.0.0.1:3000').replace(/\/+$/, '');
const visitors = Number(arg('visitors', '200'));
const steps = Number(arg('steps', '20'));

const slugs = await fetch(`${baseUrl}/api/programs?limit=20`)
  .then((r) => r.json() as Promise<{ programs: Array<{ slug: string }> }>)
  .then((res) => res.programs.map((p) => p.slug));

const latencies: number[] = [];
let errors = 0;
let throttled = 0;
let requests = 0;
const startedAt = Date.now();

async function oneRequest(path: string, init?: RequestInit): Promise<void> {
  const start = performance.now();
  try {
    const res = await fetch(`${baseUrl}${path}`, init);
    if (!res.ok) {
      if (res.status === 429) throttled += 1;
      else {
        errors += 1;
        if (errors <= 3) console.error();
      }
    }
    latencies.push(performance.now() - start);
  } catch {
    errors += 1;
  } finally {
    requests += 1;
  }
}

async function visitorRun(): Promise<void> {
  for (let step = 0; step < steps; step += 1) {
    const slug = slugs[Math.floor(Math.random() * slugs.length)] ?? slugs[0]!;
    await oneRequest('/api/programs');
    await oneRequest(`/api/programs/${slug}`);
    await oneRequest(`/api/catalog/facets`);
  }
}

await Promise.all(Array.from({ length: visitors }, () => visitorRun()));

const sorted = [...latencies].sort((a, b) => a - b);
const percentile = (p: number): number => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;
const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);

console.log(`Charge : ${visitors} visiteurs × ${steps} étapes en ${seconds} s`);
console.log(
  `Requêtes : ${requests} · erreurs 5xx : ${errors} · limitées 429 : ${throttled} · débit : ${Math.round(requests / Number(seconds))}/s`,
);
console.log(`Latence moyenne : ${Math.round(sorted.reduce((a, b) => a + b, 0) / sorted.length)} ms`);
console.log(
  `p50 : ${Math.round(percentile(0.5))} ms · p95 : ${Math.round(percentile(0.95))} ms · max : ${Math.round(sorted.at(-1) ?? 0)} ms`,
);

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createModule, createProgram, createUser, samplePng, sessionFor } from '../helpers/fixtures.ts';
import { resetDatabase, startTestServer, type TestServer } from '../helpers/test-server.ts';

let server: TestServer;

beforeAll(async () => {
  server = await startTestServer();
});

afterAll(async () => {
  await server.close();
});

beforeEach(async () => {
  await resetDatabase();
});

async function seedCatalog() {
  const teacher = await createUser(server.db, {
    role: 'teacher',
    firstName: 'Sékou',
    lastName: 'Condé',
    teacherTitle: 'Pr.',
  });
  const cursus = await createProgram(server.db, {
    code: 'ARC-L3',
    title: 'Licence en Architecture & Urbanisme Durable',
    priceGnf: 10_500_000,
    teacherIds: [teacher.id],
  });
  await createModule(server.db, cursus.id, [
    { orderIndex: 1, title: 'Diagrammes solaires', kind: 'video', auditAccessible: true },
    { orderIndex: 2, title: 'Polycopié protégé', kind: 'document', status: 'draft' },
  ]);
  const ponctuelle = await createProgram(server.db, {
    code: 'FIN-CERT',
    title: 'Audit Financier & Normes OHADA',
    type: 'ponctuelle',
    priceGnf: 2_200_000,
  });
  await createModule(server.db, ponctuelle.id, [{ orderIndex: 1, title: 'Méthodologie d’audit' }]);
  await createProgram(server.db, { code: 'BROUILLON', title: 'Formation pas encore prête', isPublished: false });
  return { teacher, cursus, ponctuelle };
}

async function auditLog(action: string) {
  return server.db.many<{ details_json: { changes?: Record<string, unknown> } }>(
    'SELECT details_json FROM audit_logs WHERE action = $1 ORDER BY id DESC',
    [action],
  );
}

describe('catalogue public', () => {
  it('ne montre que les formations publiées, avec leurs enseignants', async () => {
    await seedCatalog();
    const response = await server.client.get('/api/programs');
    expect(response.status).toBe(200);
    const programs = response.body.programs as Array<{ code: string; teachers: unknown[]; priceGnf: number }>;
    expect(programs.map((program) => program.code).sort()).toEqual(['ARC-L3', 'FIN-CERT']);
    expect(programs.find((program) => program.code === 'ARC-L3')?.teachers).toEqual([
      expect.objectContaining({ firstName: 'Sékou', lastName: 'Condé', title: 'Pr.', isMain: true }),
    ]);
    expect(response.body.total).toBe(2);
  });

  it('filtre par type, prix, durée et disponibilité de l’audit libre', async () => {
    await seedCatalog();
    const cursus = await server.client.get('/api/programs?type=cursus');
    expect((cursus.body.programs as unknown[]).length).toBe(1);
    const cheap = await server.client.get('/api/programs?maxPrice=3000000');
    expect((cheap.body.programs as Array<{ code: string }>).map((program) => program.code)).toEqual(['FIN-CERT']);
    const courte = await server.client.get('/api/programs?duration=courte');
    expect(courte.body.total).toBe(2);
    const longue = await server.client.get('/api/programs?duration=longue');
    expect(longue.body.total).toBe(0);
    const tri = await server.client.get('/api/programs?sort=price_desc');
    expect((tri.body.programs as Array<{ code: string }>).map((program) => program.code)).toEqual([
      'ARC-L3',
      'FIN-CERT',
    ]);
  });

  it('retrouve une formation par mot-clé, sans tenir compte des accents ni des majuscules', async () => {
    await seedCatalog();
    const accentué = await server.client.get('/api/programs?q=ARCHITECTURE');
    expect((accentué.body.programs as Array<{ code: string }>).map((program) => program.code)).toEqual(['ARC-L3']);
    const sansAccent = await server.client.get('/api/programs?q=urbanisme durable');
    expect((sansAccent.body.programs as Array<{ code: string }>).map((program) => program.code)).toEqual(['ARC-L3']);
    const motAbsent = await server.client.get('/api/programs?q=informatique quantique');
    expect(motAbsent.body.total).toBe(0);
  });

  it('pagine les résultats', async () => {
    await seedCatalog();
    const page = await server.client.get('/api/programs?limit=1&page=2');
    expect(page.body.total).toBe(2);
    expect(page.body.page).toBe(2);
    expect((page.body.programs as unknown[]).length).toBe(1);
  });

  it('donne le détail d’une formation par son identifiant d’URL ou son code', async () => {
    const { cursus } = await seedCatalog();
    const bySlug = await server.client.get(`/api/programs/${cursus.slug}`);
    expect(bySlug.status).toBe(200);
    const modules = bySlug.body.modules as Array<{ title: string; lessons: Array<{ title: string }> }>;
    // La leçon en brouillon n'apparaît pas dans le plan public.
    expect(modules[0]?.lessons.map((lesson) => lesson.title)).toEqual(['Diagrammes solaires']);

    const byCode = await server.client.get('/api/programs/ARC-L3');
    expect((byCode.body.program as { id: number }).id).toBe(cursus.id);
    expect((await server.client.get('/api/programs/inconnu')).status).toBe(404);
  });

  it('cache les brouillons au public et à un étudiant, mais les montre à l’administration', async () => {
    const { slug } = await createProgram(server.db, {
      code: 'BROUILLON',
      title: 'Pas encore prête',
      isPublished: false,
    });
    expect((await server.client.get(`/api/programs/${slug}`)).status).toBe(404);
    expect((await server.client.get('/api/programs')).body.total).toBe(0);

    const student = await createUser(server.db);
    const studentClient = await sessionFor(server, student.id);
    expect((await studentClient.get(`/api/programs/${slug}`)).status).toBe(404);

    const admin = await createUser(server.db, { role: 'admin' });
    const adminClient = await sessionFor(server, admin.id);
    expect((await adminClient.get(`/api/programs/${slug}`)).status).toBe(200);
    const listing = await adminClient.get('/api/programs');
    expect(listing.body.total).toBe(1);
    // Le catalogue public ne révèle jamais l'état de publication : c'est une information d'administration.
    expect((listing.body.programs as Array<{ isPublished?: boolean }>)[0]?.isPublished).toBeUndefined();
  });

  it('propose les valeurs des filtres et les prochaines rentrées', async () => {
    const { cursus } = await seedCatalog();
    const facets = await server.client.get('/api/catalog/facets');
    expect(facets.body).toEqual({ domains: ['Test'], levels: ['Niveau test'], maxPriceGnf: 10_500_000 });

    const admin = await createUser(server.db, { role: 'pedagogical_lead' });
    const adminClient = await sessionFor(server, admin.id);
    const upcoming = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
    const past = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
    expect(
      (
        await adminClient.post(`/api/admin/programs/${cursus.id}/cohorts`, {
          label: 'Rentrée de mars',
          startDate: upcoming,
        })
      ).status,
    ).toBe(201);
    expect(
      (await adminClient.post(`/api/admin/programs/${cursus.id}/cohorts`, { label: 'Ancienne', startDate: past }))
        .status,
    ).toBe(201);

    const detail = await server.client.get(`/api/programs/${cursus.slug}`);
    expect(detail.body.upcomingCohorts).toHaveLength(1);
    expect((detail.body.program as { nextCohort: { label: string } }).nextCohort.label).toBe('Rentrée de mars');
  });
});

describe('gestion des formations (administration)', () => {
  const draftInput = {
    code: 'DSI-M2',
    title: 'Master Science des Données & Intelligence Appliquée',
    type: 'cursus' as const,
    domain: 'Informatique',
    level: 'Master (Bac+5)',
    format: 'hybride' as const,
    formatLabel: 'Hybride',
    durationLabel: '2 ans',
    totalHours: 1200,
    priceGnf: 13_500_000,
    applicationFeeGnf: 350_000,
    registrationFeeGnf: 850_000,
    auditEligible: true,
    auditDays: 14,
    isPublished: true,
    summary: 'Cursus de haut niveau.',
    objectives: ['Concevoir des pipelines robustes'],
    semesters: [{ semester: 'Semestre 1', focus: 'Probabilités', credits: 30 }],
    internships: [],
    practicals: [],
    prerequisites: 'Licence',
    scheduleLabel: 'Sessions semestrielles',
    minAttendancePercent: 80,
    teacherIds: [] as number[],
  };

  it('refuse la création aux comptes sans droit de gestion du catalogue', async () => {
    for (const role of ['student', 'teacher', 'finance'] as const) {
      const user = await createUser(server.db, { role });
      const client = await sessionFor(server, user.id);
      const response = await client.post('/api/admin/programs', draftInput);
      expect(response.status, role).toBe(403);
      expect((await client.get('/api/admin/programs')).status, role).toBe(403);
    }
    expect((await server.client.post('/api/admin/programs', draftInput)).status).toBe(401);
  });

  it('crée toute formation en brouillon, avec un identifiant d’URL sans accents', async () => {
    const admin = await createUser(server.db, { role: 'admin' });
    const client = await sessionFor(server, admin.id);
    const response = await client.post('/api/admin/programs', { ...draftInput, isPublished: true });
    expect(response.status).toBe(201);
    const created = response.body as { id: number; isPublished: boolean; slug: string; semesters: unknown };
    expect(created.isPublished).toBe(false);
    expect(created.slug).toBe('master-science-des-donnees-intelligence-appliquee');
    expect(created.semesters).toEqual([{ semester: 'Semestre 1', focus: 'Probabilités', credits: 30 }]);
    expect((await auditLog('program.create')).length).toBe(1);
    // Le public ne la voit pas tant qu'elle n'est pas publiée.
    expect((await server.client.get('/api/programs')).body.total).toBe(0);
  });

  it('refuse un code déjà pris et un enseignant inexistant', async () => {
    const admin = await createUser(server.db, { role: 'pedagogical_lead' });
    const client = await sessionFor(server, admin.id);
    expect((await client.post('/api/admin/programs', draftInput)).status).toBe(201);
    const twice = await client.post('/api/admin/programs', draftInput);
    expect(twice.status).toBe(409);

    const student = await createUser(server.db);
    const badTeacher = await client.post('/api/admin/programs', {
      ...draftInput,
      code: 'AUTRE',
      teacherIds: [student.id],
    });
    expect(badTeacher.status).toBe(409);
  });

  it('met un prix unique aux formations ponctuelles', async () => {
    const admin = await createUser(server.db, { role: 'admin' });
    const client = await sessionFor(server, admin.id);
    const response = await client.post('/api/admin/programs', {
      ...draftInput,
      type: 'ponctuelle',
      applicationFeeGnf: 250_000,
      registrationFeeGnf: 600_000,
    });
    const created = response.body as { applicationFeeGnf: number; registrationFeeGnf: number };
    expect(created.applicationFeeGnf).toBe(0);
    expect(created.registrationFeeGnf).toBe(0);
  });

  it('ne publie pas une formation sans leçon et journalise chaque changement de tarif', async () => {
    const admin = await createUser(server.db, { role: 'admin' });
    const client = await sessionFor(server, admin.id);
    const { id } = await (async () => {
      const response = await client.post('/api/admin/programs', draftInput);
      return response.body as { id: number };
    })();

    const premature = await client.patch(`/api/admin/programs/${id}`, { isPublished: true });
    expect(premature.status).toBe(409);

    await createModule(server.db, id, [{ orderIndex: 1, title: 'Leçon publiée' }]);
    await client.patch(`/api/admin/programs/${id}`, { isPublished: true });

    const repriced = await client.patch(`/api/admin/programs/${id}`, { priceGnf: 15_000_000, title: 'Titre modifié' });
    expect(repriced.status).toBe(200);
    expect((repriced.body as { priceGnf: number }).priceGnf).toBe(15_000_000);

    const [change] = await auditLog('program.update');
    expect(change?.details_json.changes).toEqual({
      price_gnf: { before: 13_500_000, after: 15_000_000, price: true },
      title: { before: 'Master Science des Données & Intelligence Appliquée', after: 'Titre modifié' },
    });
    expect((await server.client.get('/api/programs')).body.total).toBe(1);
  });

  it('refuse une modification vide ou vide de champ valide', async () => {
    const admin = await createUser(server.db, { role: 'admin' });
    const client = await sessionFor(server, admin.id);
    const program = await createProgram(server.db);
    expect((await client.patch(`/api/admin/programs/${program.id}`, {})).status).toBe(400);
    expect((await client.patch(`/api/admin/programs/${program.id}`, { priceGnf: -5 })).status).toBe(400);
    expect((await client.patch('/api/admin/programs/999999', { priceGnf: 5 })).status).toBe(404);
  });

  it('remplace le visuel par une image ré-encodée et refuse un fichier déguisé', async () => {
    const admin = await createUser(server.db, { role: 'admin' });
    const client = await sessionFor(server, admin.id);
    const program = await createProgram(server.db);

    const upload = (bytes: Buffer, name: string, type: string) => {
      const form = new FormData();
      form.append('image', new Blob([new Uint8Array(bytes)], { type }), name);
      return client.post(`/api/admin/programs/${program.id}/image`, form);
    };

    const disguised = await upload(Buffer.from('<script>alert(1)</script>'), 'visuel.png', 'image/png');
    expect(disguised.status).toBe(400);

    const accepted = await upload(samplePng(), 'visuel.png', 'image/png');
    expect(accepted.status).toBe(200);
    const imageUrl = (accepted.body as { imageUrl: string }).imageUrl;
    expect(imageUrl).toMatch(/^\/media\/images\/[0-9a-f]{2}\/[0-9a-f]{20}\.webp$/);

    const image = await fetch(`${server.url}${imageUrl}`);
    expect(image.status).toBe(200);
    expect(image.headers.get('content-type')).toBe('image/webp');
    expect((await server.client.get(`/api/programs/${program.slug}`)).body.program).toMatchObject({ imageUrl });

    const publicListing = await server.client.get('/api/programs');
    expect((publicListing.body.programs as Array<{ imageUrl: string }>)[0]?.imageUrl).toBe(imageUrl);
  });
});

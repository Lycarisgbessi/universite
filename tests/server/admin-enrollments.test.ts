import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createProgram, createUser, enrollUser, sessionFor, type UserOverrides } from '../helpers/fixtures.ts';
import { bodyAs, resetDatabase, startTestServer, type TestServer } from '../helpers/test-server.ts';

/**
 * Liste des inscriptions vue du back-office : lisible par la direction pédagogique comme par
 * le service financier, et une recherche qui traite les jokers SQL comme des lettres.
 */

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

async function member(role: NonNullable<UserOverrides['role']>, overrides: UserOverrides = {}) {
  const user = await createUser(server.db, { role, ...overrides });
  return { id: user.id, email: user.email, client: await sessionFor(server, user.id) };
}

const PATH = '/api/admin/enrollments';

describe('inscriptions vues du back-office', () => {
  it('se lisent à la direction pédagogique comme au service financier, à personne d’autre', async () => {
    const finance = await member('finance');
    const lead = await member('pedagogical_lead');
    const teacher = await member('teacher');
    const student = await member('student');
    const program = await createProgram(server.db);
    const Mariama = await createUser(server.db, { firstName: 'Mariama', lastName: 'Ba' });
    await enrollUser(server.db, Mariama.id, program.id);

    for (const viewer of [teacher.client, student.client]) {
      expect((await viewer.get(PATH)).status).toBe(403);
    }
    expect((await server.client.get(PATH)).status).toBe(401);
    expect((await lead.client.get(PATH)).status).toBe(200);
    const list = bodyAs<{ enrollments: Array<{ studentName: string }> }>(await finance.client.get(PATH));
    expect(list.enrollments.map((row) => row.studentName)).toEqual(['Mariama Ba']);

    // La lecture n'est pas le pouvoir de suspendre : la direction pédagogique s'en tient à voir.
    expect((await lead.client.post(`${PATH}/1/block`, { blocked: true, comment: 'Non' })).status).toBe(403);
  });

  it('cherchent les jokers SQL comme des caractères ordinaires', async () => {
    const lead = await member('pedagogical_lead');
    const program = await createProgram(server.db, { title: 'Formation 100 % pratique' });
    const Aminata = await createUser(server.db, { firstName: 'Aminata', lastName: 'Diallo_Sow' });
    const Bakary = await createUser(server.db, { firstName: 'Bakary', lastName: 'Kaba' });
    await enrollUser(server.db, Aminata.id, program.id);
    await enrollUser(server.db, Bakary.id, program.id);

    const search = async (q: string) =>
      bodyAs<{ enrollments: Array<{ studentName: string }> }>(
        await lead.client.get(`${PATH}?q=${encodeURIComponent(q)}`),
      );
    const found = async (q: string): Promise<number> => (await search(q)).enrollments.length;

    // Le souligné de « Diallo_Sow » est un caractère, pas « n'importe quel ».
    expect(await found('Diallo_Sow')).toBe(1);
    // Le pour cent de « 100 % » ne fait pas toutes les inscriptions apparaître.
    expect(await found('%')).toBe(0);
    // Le souligné se cherche comme caractère : il ne trouve que « Diallo_Sow », qui en porte un.
    expect(await found('_')).toBe(1);
    // L'antislash, qui sert à échapper en SQL, se cherche lui aussi tel quel.
    expect(await found('\\')).toBe(0);
    expect(await found('aminata')).toBe(1);
    expect(await found('100 %')).toBe(0);
    // La recherche porte sur le nom et l'adresse : « kaba » retrouve Bakary.
    expect((await search('kaba')).enrollments.map((row) => row.studentName)).toEqual(['Bakary Kaba']);
  });
});

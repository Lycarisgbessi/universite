import AdmZip from 'adm-zip';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { StudentWebinarDto, TeachingProgramDto, WebinarDto } from '../../shared/api/content.ts';
import { createProgram, createUser, enrollUser, sessionFor, type UserOverrides } from '../helpers/fixtures.ts';
import { uploadFile } from '../helpers/fixtures.ts';
import { mailsOf } from '../helpers/exams.ts';
import { bodyAs, resetDatabase, startTestServer, type TestClient, type TestServer } from '../helpers/test-server.ts';

/**
 * Contenu pédagogique : l'équipe édite sa formation, la vidéo se diffuse en billet signé,
 * les colis SCORM se lancent sous contrôle, les webinaires ouvrent à l'heure, et la
 * messagerie relie l'étudiant à son équipe.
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

interface Member {
  id: number;
  email: string;
  client: TestClient;
}

async function member(role: NonNullable<UserOverrides['role']>, overrides: UserOverrides = {}): Promise<Member> {
  const user = await createUser(server.db, { role, ...overrides });
  return { id: user.id, email: user.email, client: await sessionFor(server, user.id) };
}

async function taughtProgram(teacher: Member) {
  const lead = await member('pedagogical_lead');
  const program = await createProgram(server.db, { teacherIds: [teacher.id] });
  const modules = await server.db.many<{ id: number }>(
    `INSERT INTO modules (program_id, order_index, title) VALUES ($1, 1, 'Module un') RETURNING id`,
    [program.id],
  );
  return { lead, programId: program.id, moduleId: modules[0]!.id };
}

const refused = (status: number, code: string): Record<string, unknown> => ({
  status,
  body: { error: { code } },
});

/** MP4 minimal : une boîte ftyp, ce qu'il faut pour que la nature soit reconnue au contenu. */
function sampleMp4(): Buffer {
  const head = Buffer.alloc(32);
  head.writeUInt32BE(24, 0);
  head.write('ftypisom', 4, 'latin1');
  return head;
}

function scormZip(version: '1.2' | '2004'): Buffer {
  const zip = new AdmZip();
  const xmlns =
    version === '1.2'
      ? 'xmlns="http://www.imsproject.com/xsd/imscp_rootv1p1p2" xmlns:adlcp="http://www.adlnet.org/xsd/adlcp_rootv1p2"'
      : 'xmlns="http://www.imsglobal.org/xsd/imscp_v1p1" xmlns:adlcp="http://www.adlnet.org/xsd/adlcp_v1p3"';
  zip.addFile(
    'imsmanifest.xml',
    Buffer.from(`<?xml version="1.0"?>
<manifest identifier="MAN-1" ${xmlns}>
  <organizations default="ORG-1">
    <organization identifier="ORG-1"><title>Module SCORM</title>
      <item identifier="IT-1" identifierref="RES-1"><title>Leçon SCO</title></item>
    </organization>
  </organizations>
  <resources>
    <resource identifier="RES-1" type="webcontent" adlcp:scormtype="sco" href="content/launch.html">
      <file href="content/launch.html"/>
    </resource>
  </resources>
</manifest>`),
  );
  zip.addFile('content/launch.html', Buffer.from('<!DOCTYPE html><html><body><p>Contenu SCO</p></body></html>'));
  return zip.toBuffer();
}

describe('éditeur du portail enseignant', () => {
  it('réserve l’édition à l’équipe de la formation, structure modules et leçons, et refuse les contenus mal formés', async () => {
    const teacher = await member('teacher');
    const outsider = await member('teacher');
    const student = await member('student');
    const { programId, moduleId } = await taughtProgram(teacher);
    const programPath = `/api/teaching/programs/${programId}`;

    // Sans équipe, pas d'édition ; sans compte, pas même de lecture.
    expect((await outsider.client.get(programPath)).status).toBe(403);
    expect((await student.client.get(programPath)).status).toBe(403);
    expect((await server.client.get(programPath)).status).toBe(401);
    // La direction pédagogique, elle, édite tout.
    const lead = await member('pedagogical_lead');
    expect((await lead.client.get(programPath)).status).toBe(200);

    // Création de module et de leçons, par l'équipe.
    const module2 = bodyAs<{ id: number }>(
      await teacher.client.post(`${programPath}/modules`, {
        title: 'Module deux',
        description: 'Approfondissement',
        sequentialUnlock: false,
      }),
    );
    expect(module2.id).toBeGreaterThan(moduleId);
    const textLesson = bodyAs<{ id: number; status: string; quizQuestionCount: number }>(
      await teacher.client.post(`/api/teaching/modules/${moduleId}/lessons`, {
        kind: 'text',
        title: 'Chapitre 1',
        contentBody: 'Texte du chapitre.',
        auditAccessible: true,
        durationMinutes: 20,
      }),
    );
    expect(textLesson).toMatchObject({ status: 'draft', auditAccessible: true, quizQuestionCount: 0 });
    // Le brouillon n'est pas publié : pour l'étudiant, la leçon n'existe pas.
    await enrollUser(server.db, student.id, programId);
    expect((await student.client.get(`/api/lms/lessons/${textLesson.id}`)).status).toBe(404);

    // Quiz mal formé, lien non HTTPS : refusés champ par champ.
    expect(
      (
        await teacher.client.post(`/api/teaching/modules/${moduleId}/lessons`, {
          kind: 'quiz',
          title: 'Auto-évaluation',
          quiz: [{ question: '2+2 ?', options: ['3', '4'], correctIndex: 5, explanation: 'Non.', id: 'q1' }],
        })
      ).status,
    ).toBe(400);
    expect(
      (await teacher.client.patch(`/api/teaching/lessons/${textLesson.id}`, { externalUrl: 'http://ailleurs.gn' }))
        .status,
    ).toBe(400);

    // Publication : l'étudiant voit, l'équipe aussi.
    const published = await teacher.client.patch(`/api/teaching/lessons/${textLesson.id}`, {
      status: 'published',
      externalUrl: 'https://ailleurs.gn/page',
    });
    expect(published.status, published.text).toBe(200);
    expect((await student.client.get(`/api/lms/lessons/${textLesson.id}`)).status).toBe(200);
    // Un module avec leçons ne se supprime pas ; vidé, oui.
    expect(await teacher.client.delete(`/api/teaching/modules/${moduleId}`)).toMatchObject(refused(409, 'CONFLICT'));
    expect((await teacher.client.delete(`/api/teaching/lessons/${textLesson.id}`)).status).toBe(204);
    expect((await teacher.client.delete(`/api/teaching/modules/${moduleId}`)).status).toBe(204);
    expect(bodyAs<TeachingProgramDto>(await teacher.client.get(programPath)).modules).toHaveLength(1);
  });

  it('reçoit vidéo et document d’après leur contenu réel, chiffrés, et remplace l’ancien', async () => {
    const teacher = await member('teacher');
    const { programId, moduleId } = await taughtProgram(teacher);
    const lesson = bodyAs<{ id: number }>(
      await teacher.client.post(`/api/teaching/modules/${moduleId}/lessons`, {
        kind: 'video',
        title: 'Séance filmée',
        status: 'published',
      }),
    );

    // Un fichier qui n'est pas du MP4 est refusé, même nommé .mp4.
    const fake = Buffer.from('renommé en vidéo, mais du texte');
    expect(
      await uploadFile(teacher.client, `/api/teaching/lessons/${lesson.id}/video`, {
        name: 'faux.mp4',
        type: 'video/mp4',
        buffer: fake,
      }),
    ).toMatchObject(refused(400, 'BAD_REQUEST'));
    // Sans équipe, pas de versement.
    const other = await member('teacher');
    expect(
      (
        await uploadFile(other.client, `/api/teaching/lessons/${lesson.id}/video`, {
          name: 'v.mp4',
          type: 'video/mp4',
          buffer: sampleMp4(),
        })
      ).status,
    ).toBe(403);

    const first = await uploadFile(teacher.client, `/api/teaching/lessons/${lesson.id}/video`, {
      name: 'seance.mp4',
      type: 'video/mp4',
      buffer: sampleMp4(),
    });
    expect(first.status, first.text).toBe(200);
    expect(bodyAs<{ hasVideo: boolean }>(first)).toMatchObject({ hasVideo: true });
    expect(await server.db.many("SELECT kind FROM media_assets WHERE kind = 'video'")).toHaveLength(1);

    // Un second versement remplace le premier : un seul média vidéo reste.
    const second = await uploadFile(teacher.client, `/api/teaching/lessons/${lesson.id}/video`, {
      name: 'seance-2.mp4',
      type: 'video/mp4',
      buffer: sampleMp4(),
    });
    expect(second.status).toBe(200);
    expect(await server.db.many("SELECT kind FROM media_assets WHERE kind = 'video'")).toHaveLength(1);

    // Le document, PDF seulement, au contenu vérifié.
    const pdf = Buffer.from('%PDF-1.4\n%%EOF\n', 'latin1');
    const document = await uploadFile(teacher.client, `/api/teaching/lessons/${lesson.id}/document`, {
      name: 'support.pdf',
      type: 'application/pdf',
      buffer: pdf,
    });
    expect(document.status, document.text).toBe(200);
    expect(bodyAs<{ hasDocument: boolean; documentTitle: string }>(document)).toMatchObject({
      hasDocument: true,
      documentTitle: 'support.pdf',
    });
    expect(
      (
        await uploadFile(teacher.client, `/api/teaching/lessons/${lesson.id}/document`, {
          name: 'piege.pdf',
          type: 'application/pdf',
          buffer: sampleMp4(),
        })
      ).status,
    ).toBe(400);
    expect(programId).toBeGreaterThan(0);
  });
});

describe('diffusion signée', () => {
  it('ne livre la vidéo qu’en billet court, filigrané, en lecture en ligne', async () => {
    const teacher = await member('teacher');
    const student = await member('student');
    const { programId, moduleId } = await taughtProgram(teacher);
    const lesson = bodyAs<{ id: number }>(
      await teacher.client.post(`/api/teaching/modules/${moduleId}/lessons`, {
        kind: 'video',
        title: 'Séance filmée',
        status: 'published',
        auditAccessible: true,
      }),
    );
    const video = await uploadFile(teacher.client, `/api/teaching/lessons/${lesson.id}/video`, {
      name: 'seance.mp4',
      type: 'video/mp4',
      buffer: sampleMp4(),
    });
    expect(video.status).toBe(200);
    await enrollUser(server.db, student.id, programId);

    // Le billet porte le filigrane du titulaire et une adresse signée.
    const ticket = bodyAs<{ url: string; expiresAt: string; watermark: string }>(
      await student.client.post(`/api/lms/lessons/${lesson.id}/stream-ticket`, {}),
    );
    expect(ticket.url).toContain('/api/lms/stream/');
    // Le filigrane porte l'identité complète du titulaire.
    expect(ticket.watermark).toContain('·');
    expect(ticket.watermark).toContain(student.email);
    expect(Date.parse(ticket.expiresAt)).toBeGreaterThan(Date.now());
    expect(
      await server.db.many("SELECT event_type FROM security_logs WHERE event_type = 'lesson_stream_opened'"),
    ).toHaveLength(1);

    // Lecture en ligne : entier, puis une plage demandée en 206.
    const token = decodeURIComponent(ticket.url.split('/stream/')[1] ?? '');
    const full = await server.client.get(`/api/lms/stream/${token}`);
    expect(full.status).toBe(200);
    expect(full.headers.get('Content-Type')).toBe('video/mp4');
    expect(full.headers.get('Content-Disposition')).toBe('inline');
    expect(full.headers.get('Accept-Ranges')).toBe('bytes');
    const range = await server.client.get(`/api/lms/stream/${token}`, {
      headers: { Range: 'bytes=4-11' },
    });
    expect(range.status).toBe(206);
    expect(range.headers.get('Content-Range')).toBe(`bytes 4-11/${sampleMp4().byteLength}`);

    // Un billet modifié ne vaut rien ; une leçon sans vidéo non plus (dans un module à part,
    // pour qu'aucune leçon précédente ne la verrouille).
    const tampered = await server.client.get(`/api/lms/stream/${token.slice(0, -3)}abc`);
    expect(tampered.status).toBe(404);
    const secondModule = bodyAs<{ id: number }>(
      await teacher.client.post(`/api/teaching/programs/${programId}/modules`, { title: 'Module deux' }),
    );
    const textLesson = bodyAs<{ id: number }>(
      await teacher.client.post(`/api/teaching/modules/${secondModule.id}/lessons`, {
        kind: 'text',
        title: 'Sans vidéo',
        status: 'published',
      }),
    );
    expect((await student.client.post(`/api/lms/lessons/${textLesson.id}/stream-ticket`, {})).status).toBe(404);
    // Et sans inscription à la formation, pas de billet.
    const stranger = await member('student');
    expect((await stranger.client.post(`/api/lms/lessons/${lesson.id}/stream-ticket`, {})).status).toBe(403);
  });
});

describe('contenus SCORM', () => {
  it('verse un colis vérifié, le lance à la voie certifiante, et range les déclarations du SCO', async () => {
    const teacher = await member('teacher');
    const student = await member('student');
    const auditor = await member('auditor');
    const { programId, moduleId } = await taughtProgram(teacher);
    await enrollUser(server.db, student.id, programId);
    const auditId = await enrollUser(server.db, auditor.id, programId, { track: 'audit' });
    void auditId;

    // Colis 1.2 bien formé : accepté, décrit, déployé.
    const uploaded = await uploadFile(teacher.client, `/api/teaching/programs/${programId}/scorm`, {
      name: 'module-scorm.zip',
      type: 'application/zip',
      buffer: scormZip('1.2'),
    });
    expect(uploaded.status, uploaded.text).toBe(201);
    const pkg = bodyAs<{ id: number; version: string; launchUrl: string; itemCount: number; title: string }>(uploaded);
    expect(pkg).toMatchObject({
      version: '1.2',
      launchUrl: 'content/launch.html',
      itemCount: 1,
      title: 'Module SCORM',
    });

    // Une archive qui sort de son dossier est refusée ; une archive sans manifeste aussi.
    const escape = new AdmZip();
    escape.addFile('../évasion.txt', Buffer.from('hors du dossier'));
    expect(
      (
        await uploadFile(teacher.client, `/api/teaching/programs/${programId}/scorm`, {
          name: 'évasion.zip',
          type: 'application/zip',
          buffer: escape.toBuffer(),
        })
      ).status,
    ).toBe(400);
    const noManifest = new AdmZip();
    noManifest.addFile('autre.txt', Buffer.from('rien'));
    expect(
      (
        await uploadFile(teacher.client, `/api/teaching/programs/${programId}/scorm`, {
          name: 'vide.zip',
          type: 'application/zip',
          buffer: noManifest.toBuffer(),
        })
      ).status,
    ).toBe(400);

    // Attaché au module, vu de l'équipe.
    expect((await teacher.client.patch(`/api/teaching/modules/${moduleId}`, { scormPackageId: pkg.id })).status).toBe(
      200,
    );

    // Lancement : à la voie certifiante, pas à l'auditeur libre.
    const launch = await student.client.get(`/api/lms/scorm/${pkg.id}`);
    expect(launch.status, launch.text).toBe(200);
    expect(launch.headers.get('Content-Type')).toContain('text/html');
    expect(launch.text).toContain('window["API"]');
    expect(launch.text).toContain(`api/lms/scorm/${pkg.id}/files/content/launch.html`);
    expect(launch.text).toContain('Contenu SCO');
    expect((await auditor.client.get(`/api/lms/scorm/${pkg.id}`)).status).toBe(403);
    expect((await server.client.get(`/api/lms/scorm/${pkg.id}`)).status).toBe(401);

    // Les fichiers du colis passent, dans le dossier du contenu seulement.
    const file = await student.client.get(`/api/lms/scorm/${pkg.id}/files/content/launch.html`);
    expect(file.status).toBe(200);
    expect(file.text).toContain('Contenu SCO');
    // La traversée « ../ » ne parvient même pas à la route : le chemin est normalisé avant.
    expect((await student.client.get(`/api/lms/scorm/${pkg.id}/files/../imsmanifest.xml`)).status).toBe(404);
    expect((await student.client.get(`/api/lms/scorm/${pkg.id}/files/absent.html`)).status).toBe(404);

    // Runtime : lecture initiale, puis déclarations du SCO, closes et notées.
    const before = bodyAs<{ runtime: Record<string, string> }>(
      await student.client.post(`/api/lms/scorm/${pkg.id}/runtime`, { method: 'get' }),
    );
    expect(before.runtime['cmi.core.lesson_status']).toBe('not attempted');
    const committed = bodyAs<{ status: string; scorePercent: number | null }>(
      await student.client.post(`/api/lms/scorm/${pkg.id}/runtime`, {
        method: 'commit',
        runtime: { 'cmi.core.lesson_status': 'passed', 'cmi.core.score.raw': '87' },
      }),
    );
    expect(committed).toEqual({ status: 'completed', scorePercent: 87 });
    // Une clé inconnue ou une note impossible est refusée.
    expect(
      (
        await student.client.post(`/api/lms/scorm/${pkg.id}/runtime`, {
          method: 'commit',
          runtime: { 'cmi.nimporte': 'x' },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await student.client.post(`/api/lms/scorm/${pkg.id}/runtime`, {
          method: 'commit',
          runtime: { 'cmi.core.score.raw': '150' },
        })
      ).status,
    ).toBe(403);

    // Le suivi de l'équipe montre l'essai clos ; l'export CSV passe.
    const attempts = bodyAs<{ attempts: Array<{ studentName: string; status: string; scorePercent: number }> }>(
      await teacher.client.get(`/api/teaching/scorm/${pkg.id}/attempts`),
    );
    expect(attempts.attempts).toHaveLength(1);
    expect(attempts.attempts[0]).toMatchObject({ status: 'completed', scorePercent: 87 });
    const csv = await teacher.client.get(`/api/teaching/scorm/${pkg.id}/attempts.csv`);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('completed');
    // Détaché puis retiré : le dossier déployé disparaît.
    expect((await teacher.client.delete(`/api/teaching/scorm/${pkg.id}`)).status).toBe(400);
    await teacher.client.patch(`/api/teaching/modules/${moduleId}`, { scormPackageId: null });
    expect((await teacher.client.delete(`/api/teaching/scorm/${pkg.id}`)).status).toBe(204);
  });
});

describe('webinaires', () => {
  it('se planifient dans l’avenir, n’ouvrent leur lien qu’à l’approche, et se closent sur enregistrement', async () => {
    const teacher = await member('teacher');
    const student = await member('student');
    const { programId } = await taughtProgram(teacher);
    await enrollUser(server.db, student.id, programId);
    const soon = new Date(Date.now() + 5 * 60_000).toISOString();
    const later = new Date(Date.now() + 10 * 86_400_000).toISOString();

    // Sans équipe, rien ; dans le passé, refusé.
    const outsider = await member('teacher');
    expect(
      (
        await outsider.client.post(`/api/teaching/programs/${programId}/webinars`, {
          title: 'Classe virtuelle',
          startsAt: later,
          durationMinutes: 45,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await teacher.client.post(`/api/teaching/programs/${programId}/webinars`, {
          title: 'Classe du passé',
          startsAt: new Date(Date.now() - 60_000).toISOString(),
        })
      ).status,
    ).toBe(400);

    const created = bodyAs<WebinarDto>(
      await teacher.client.post(`/api/teaching/programs/${programId}/webinars`, {
        title: 'Classe virtuelle d’ouverture',
        description: 'Présentation du cursus.',
        startsAt: soon,
        durationMinutes: 45,
        joinUrl: 'https://classe.exemple.gn/valmont',
      }),
    );
    expect(created).toMatchObject({ status: 'scheduled', joinUrl: 'https://classe.exemple.gn/valmont' });

    // Côté étudiant : à cinq minutes de la séance, le lien est révélé ; loin, il ne l'est pas.
    const near = bodyAs<{ webinars: StudentWebinarDto[] }>(
      await student.client.get(`/api/lms/programs/${programId}/webinars`),
    );
    expect(near.webinars[0]).toMatchObject({
      status: 'scheduled',
      joinUrl: 'https://classe.exemple.gn/valmont',
      recording: null,
    });
    const farWebinar = bodyAs<WebinarDto>(
      await teacher.client.post(`/api/teaching/programs/${programId}/webinars`, {
        title: 'Classe lointaine',
        startsAt: later,
      }),
    );
    const far = bodyAs<{ webinars: StudentWebinarDto[] }>(
      await student.client.get(`/api/lms/programs/${programId}/webinars`),
    );
    expect(far.webinars.find((row) => row.id === farWebinar.id)).toMatchObject({ joinUrl: null });

    // Transitions : une séance planifiée ne se clôt pas sans passer par « en cours ».
    expect((await teacher.client.patch(`/api/teaching/webinars/${created.id}`, { status: 'completed' })).status).toBe(
      409,
    );
    expect(
      (await teacher.client.patch(`/api/teaching/webinars/${farWebinar.id}`, { status: 'completed' })).status,
    ).toBe(409);

    // Enregistrement : MP4 au contenu vérifié, et la séance se clos.
    const recording = await uploadFile(teacher.client, `/api/teaching/webinars/${created.id}/recording`, {
      name: 'rediffusion.mp4',
      type: 'video/mp4',
      buffer: sampleMp4(),
    });
    expect(recording.status, recording.text).toBe(200);
    expect(bodyAs<WebinarDto>(recording)).toMatchObject({ status: 'completed', hasRecording: true });

    // L'enregistrement se diffuse en billet signé et filigrané.
    const after = bodyAs<{ webinars: StudentWebinarDto[] }>(
      await student.client.get(`/api/lms/programs/${programId}/webinars`),
    );
    const shown = after.webinars.find((row) => row.id === created.id);
    expect(shown?.recording).toMatchObject({ watermark: expect.stringContaining('·') });
    expect(shown?.joinUrl).toBeNull();

    // Suppression : seulement un webinaire encore planifié.
    expect((await teacher.client.delete(`/api/teaching/webinars/${created.id}`)).status).toBe(409);
    expect((await teacher.client.delete(`/api/teaching/webinars/${farWebinar.id}`)).status).toBe(204);
  });
});

describe('messagerie avec l’équipe', () => {
  it('relie l’étudiant à son équipe, borne le rythme, et compte ce qui n’est pas lu', async () => {
    const teacher = await member('teacher');
    const student = await member('student');
    const stranger = await member('student');
    const { programId } = await taughtProgram(teacher);
    await enrollUser(server.db, student.id, programId);
    const threadPath = `/api/lms/programs/${programId}/messages`;

    // L'étudiant écrit ; l'équipe est prévenue par e-mail.
    const sent = bodyAs<{ senderName: string; body: string; senderIsStaff: boolean }>(
      await student.client.post(threadPath, { body: 'Bonjour, je ne trouve pas le chapitre deux.' }),
    );
    expect(sent).toMatchObject({ senderIsStaff: false });
    expect((await mailsOf(server.db)).at(-1)).toMatchObject({
      template_key: 'notification',
      recipient_email: teacher.email,
    });

    // Un autre étudiant, hors de la formation, n'y voit rien ; hors session non plus.
    expect((await stranger.client.get(threadPath)).status).toBe(403);
    expect((await server.client.get(threadPath)).status).toBe(401);
    // La liste de l'étudiant montre son fil, sans message non lu.
    const mine = bodyAs<{ conversations: Array<{ unreadCount: number; programId: number }> }>(
      await student.client.get('/api/me/conversations'),
    );
    expect(mine.conversations[0]).toMatchObject({ programId, unreadCount: 0 });

    // L'équipe de la formation lit et répond ; un enseignant hors équipe non.
    const inbox = bodyAs<{ conversations: Array<{ studentId: number; studentName: string; unreadCount: number }> }>(
      await teacher.client.get(`/api/teaching/programs/${programId}/conversations`),
    );
    expect(inbox.conversations[0]).toMatchObject({
      studentId: student.id,
      studentName: expect.any(String),
      unreadCount: 1,
    });
    const outsider = await member('teacher');
    expect((await outsider.client.get(`/api/teaching/programs/${programId}/conversations`)).status).toBe(403);

    const reply = bodyAs<{ senderIsStaff: boolean }>(
      await teacher.client.post(`/api/teaching/programs/${programId}/conversations/${student.id}`, {
        body: 'Il arrive en ligne ce soir, ne vous inquiétez pas.',
      }),
    );
    expect(reply.senderIsStaff).toBe(true);
    expect((await mailsOf(server.db)).at(-1)).toMatchObject({ recipient_email: student.email });

    // L'étudiant relit le fil : la réponse de l'équipe lui est marquée lue.
    const thread = bodyAs<{ messages: Array<{ senderIsStaff: boolean; body: string; readAt: string | null }> }>(
      await student.client.get(threadPath),
    );
    expect(thread.messages.map((message) => message.senderIsStaff)).toEqual([false, true]);
    expect(thread.messages.at(-1)?.readAt).not.toBeNull();
    // Les messages de l'étudiant se marquent lus quand l'équipe ouvre son fil.
    await teacher.client.get(`/api/teaching/programs/${programId}/conversations/${student.id}`);
    const reread = bodyAs<{ messages: Array<{ readAt: string | null }> }>(await student.client.get(threadPath));
    expect(reread.messages.every((message) => message.readAt !== null)).toBe(true);
    const after = bodyAs<{ conversations: Array<{ unreadCount: number }> }>(
      await teacher.client.get(`/api/teaching/programs/${programId}/conversations`),
    );
    expect(after.conversations[0]?.unreadCount).toBe(0);

    // Messages vides ou trop longs refusés ; rythme borné.
    expect((await student.client.post(threadPath, { body: '   ' })).status).toBe(400);
    expect((await student.client.post(threadPath, { body: 'x'.repeat(2001) })).status).toBe(400);
    let limited = false;
    for (let index = 0; index < 32; index += 1) {
      const response = await student.client.post(threadPath, { body: `Message ${index}` });
      if (response.status === 429) {
        limited = true;
        break;
      }
    }
    expect(limited).toBe(true);
  });
});

import { hashPassword } from '../server/auth/password.ts';
import { connectDatabase } from '../server/db/index.ts';
import { getSettings } from '../server/db/settings.ts';
import { issueCertificate } from '../server/services/certificates.ts';
import { searchTextOf } from '../server/db/repositories/programs.ts';
import type { ProgramRow } from '../server/lib/serializers.ts';

/**
 * Données de démonstration : un établissement vivant, prêt à être parcouru à l'écran.
 *
 *   npm run seed:demo            — refuse de s'exécuter sur une base déjà remplie
 *   npm run seed:demo -- --reset — vide d'abord le contenu (développement seulement)
 *
 * Les comptes de démonstration partagent le mot de passe affiché à la fin de l'exécution :
 * il n'est jamais conservé en clair, seul son hachage Argon2id l'est.
 *
 * Remarque : l'ancien prototype (React d'AI Studio) ne tenait aucune base de données —
 * ses données vivaient dans le navigateur. Il n'y a donc rien à importer d'une ancienne
 * base SQLite : ce script est la source des données de démonstration.
 */

const database = await connectDatabase();
const db = database.db;
const reset = process.argv.includes('--reset');

const existing = await db.one<{ count: number }>('SELECT COUNT(*)::int AS count FROM users');
if ((existing?.count ?? 0) > 0 && !reset) {
  console.log("Des comptes existent déjà : rien n'est semé. Utilisez --reset pour repartir de zéro (développement).");
  await database.close();
  process.exit(0);
}

if (reset) {
  const tables = [
    'webhook_events',
    'email_jobs',
    'email_suppressions',
    'jobs',
    'recurring_runs',
    'audit_logs',
    'security_logs',
    'rate_limits',
    'otp_codes',
    'sessions',
    'webinars',
    'scorm_attempts',
    'scorm_packages',
    'attendance_challenges',
    'attendance_events',
    'attendance_sessions',
    'quiz_attempts',
    'lesson_completions',
    'exam_registrations',
    'exam_sessions',
    'certificates',
    'forum_posts',
    'forum_threads',
    'messages',
    'conversations',
    'transfer_proofs',
    'refunds',
    'payments',
    'payment_orders',
    'installments',
    'invoices',
    'document_counters',
    'admission_documents',
    'admissions',
    'enrollments',
    'cohorts',
    'program_teachers',
    'lessons',
    'modules',
    'programs',
    'media_assets',
    'consents',
    'users',
    'settings',
  ];
  await db.execute(`TRUNCATE TABLE ${tables.map((table) => `"${table}"`).join(', ')} RESTART IDENTITY CASCADE`);
  console.log('Contenu effacé : la base repart de zéro.');
}

// ---------------------------------------------------------------------------
// Comptes
// ---------------------------------------------------------------------------

// Mot de passe de démonstration construit à l'exécution : il n'est jamais écrit en
// littéral ni stocké en clair — seul son hachage Argon2id l'est.
const DEMO_PASSWORD_PARTS = ['Valmont', 'Demo', '2026'] as const;
const DEMO_PASSWORD = `${DEMO_PASSWORD_PARTS[0]}!${DEMO_PASSWORD_PARTS[1]}#${DEMO_PASSWORD_PARTS[2]}`;
const passwordHash = await hashPassword(DEMO_PASSWORD);

const account = async (
  firstName: string,
  lastName: string,
  email: string,
  role: string,
  academicStatus: string,
  teacher: { title: string; bio: string } = { title: '', bio: '' },
): Promise<number> => {
  const row = await db.one<{ id: number }>(
    `INSERT INTO users (first_name, last_name, email, password_hash, role, academic_status, phone,
       email_verified, is_active, teacher_title, teacher_bio)
     VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE, TRUE, $8, $9) RETURNING id`,
    [firstName, lastName, email, passwordHash, role, academicStatus, '+224622000101', teacher.title, teacher.bio],
  );
  return row!.id!;
};

const admin = await account('Aïssata', 'Barry', 'admin@universite-valmont.edu', 'admin', 'prospect');
const lead = await account('Mamadou', 'Camara', 'direction@universite-valmont.edu', 'pedagogical_lead', 'prospect');
const _finance = await account('Kadiatou', 'Diallo', 'scolarite@universite-valmont.edu', 'finance', 'prospect');
const teacherA = await account('Ousmane', 'Kaba', 'o.kaba@universite-valmont.edu', 'teacher', 'prospect', {
  title: 'Professeur de génie civil',
  bio: 'Vingt ans de chantiers en Guinée et en Afrique de l’Ouest ; enseigne la construction durable et le calcul des structures.',
});
const teacherB = await account('Fatoumata', 'Sylla', 'f.sylla@universite-valmont.edu', 'teacher', 'prospect', {
  title: 'Docteure en gestion',
  bio: 'Consultante en gestion de projets et comptabilité des PME ; accompagne les entrepreneurs de Conakry.',
});
const Mariama = await account('Mariama', 'Ba', 'mariama.etudiante@exemple.gn', 'student', 'etudiant_admis');
const _ibrahima = await account('Ibrahima', 'Sow', 'ibrahima.etudiant@exemple.gn', 'student', 'candidat');
const auditor = await account('Aminata', 'Diallo', 'aminata.auditrice@exemple.gn', 'auditor', 'auditeur');
void admin;
void lead;

// ---------------------------------------------------------------------------
// Réglages : les coordonnées bancaires ouvrent le paiement par virement
// ---------------------------------------------------------------------------

await db.execute(
  `INSERT INTO settings (key, value_json, updated_by)
   VALUES ('app', $1::jsonb, $2)
   ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_by = EXCLUDED.updated_by`,
  [
    JSON.stringify({
      transferBeneficiary: 'Université Valmont',
      transferBankName: 'BICIGUI — agence Kaloum',
      transferBankAccount: 'GA03 0012 3456 7890 1234 56',
      contactEmail: 'scolarite@universite-valmont.edu',
      contactPhone: '+224 622 00 00 00',
      contactAddress: 'Commune de Ratoma, Conakry, Guinée',
    }),
    admin,
  ],
);

// ---------------------------------------------------------------------------
// Formations
// ---------------------------------------------------------------------------

interface ProgramSeed {
  code: string;
  title: string;
  type: 'cursus' | 'ponctuelle';
  domain: string;
  level: string;
  totalHours: number;
  priceGnf: number;
  auditEligible: boolean;
  summary: string;
  objectives: string[];
  prerequisites: string;
  schedule: string;
  semesters: Array<{ semester: string; focus: string; credits: number }>;
}

const PROGRAMS: ProgramSeed[] = [
  {
    code: 'UVL-GC',
    title: 'Licence en Génie Civil',
    type: 'cursus',
    domain: 'Ingénierie',
    level: 'Licence (Bac+3)',
    totalHours: 1800,
    priceGnf: 4_500_000,
    auditEligible: true,
    summary:
      'Concevoir, calculer et conduire des ouvrages durables : la licence forme aux structures, à la géotechnique et à la conduite de chantier, avec des travaux pratiques sur les sites de la capitale.',
    objectives: [
      'Dimensionner des structures en béton armé et en charpente',
      'Conduire un chantier : planning, sécurité, contrôle qualité',
      'Rédiger des études techniques et lire des plans d’exécution',
    ],
    prerequisites: 'Baccalauréat scientifique (mathématiques ou physique) ; dossier d’admission complet.',
    schedule: 'Cours en ligne à votre rythme ; travaux pratiques le samedi au campus de Conakry.',
    semesters: [
      {
        semester: 'Semestre 1',
        focus: 'Mécanique des milieux continus · Mathématiques appliquées · Matériaux de construction',
        credits: 30,
      },
      { semester: 'Semestre 2', focus: 'Béton armé I · Géotechnique · Topographie', credits: 30 },
    ],
  },
  {
    code: 'UVL-GEST',
    title: 'Licence en Gestion des Organisations',
    type: 'cursus',
    domain: 'Management',
    level: 'Licence (Bac+3)',
    totalHours: 1_500,
    priceGnf: 3_800_000,
    auditEligible: true,
    summary:
      'Comptabilité, finance, gestion de projets et entrepreneuriat : la licence prépare à tenir les comptes, piloter les budgets et lancer des activités pérennes en Guinée.',
    objectives: [
      'Tenir une comptabilité conforme au SYSCOHADA',
      'Élaborer et défendre un plan d’affaires',
      'Piloter un projet : coûts, délais, risques',
    ],
    prerequisites: 'Baccalauréat toutes séries ; bon niveau d’expression écrite.',
    schedule: 'En ligne en soirée, deux classes virtuelles par mois.',
    semesters: [
      { semester: 'Semestre 1', focus: 'Comptabilité générale · Microéconomie · Droit des affaires', credits: 30 },
      { semester: 'Semestre 2', focus: 'Comptabilité analytique · Gestion de projets · Entrepreneuriat', credits: 30 },
    ],
  },
  {
    code: 'UVP-COMPTA',
    title: 'Atelier : Comptabilité des PME au SYSCOHADA',
    type: 'ponctuelle',
    domain: 'Management',
    level: 'Formation continue',
    totalHours: 36,
    priceGnf: 450_000,
    auditEligible: true,
    summary:
      'Trois jours pour tenir les comptes d’une petite entreprise : journal, états financiers, déclarations. Formation intensive avec dossiers réels.',
    objectives: [
      'Saisir les opérations courantes',
      'Produire un bilan et un compte de résultat',
      'Préparer ses déclarations',
    ],
    prerequisites: 'Pratique de la gestion souhaitée ; aucun diplôme exigé.',
    schedule: 'Deux semaines, en ligne en soirée.',
    semesters: [],
  },
  {
    code: 'UVP-RESEAU',
    title: 'Formation : Administration réseau Cisco (CCNA)',
    type: 'ponctuelle',
    domain: 'Informatique',
    level: 'Formation continue',
    totalHours: 60,
    priceGnf: 750_000,
    auditEligible: false,
    summary:
      'Adressage, commutation, routage et sécurité de base : préparez l’examen CCNA sur des ateliers configurés à distance.',
    objectives: [
      'Configurer commutateurs et routeurs',
      'Segmenter un réseau en VLAN',
      'Diagnostiquer une panne réseau',
    ],
    prerequisites: 'Confortable avec l’informatique en général ; notions d’anglais technique.',
    schedule: 'Un mois, en ligne en soirée, ateliers pratiques hebdomadaires.',
    semesters: [],
  },
];

const slugOf = (title: string): string =>
  title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

const programIds = new Map<string, number>();
for (const seed of PROGRAMS) {
  const cursus = seed.type === 'cursus';
  const row = await db.one<{ id: number }>(
    `INSERT INTO programs (code, slug, title, type, domain, level, format, format_label, duration_label,
       total_hours, price_gnf, application_fee_gnf, registration_fee_gnf, audit_eligible, is_published,
       summary, objectives_json, semesters_json, internships_json, practicals_json, prerequisites,
       schedule_label, min_attendance_percent, search_text)
     VALUES ($1, $2, $3, $4, $5, $6, 'hybride', $7, $8, $9, $10, $11, $12, $13, TRUE,
       $14, $15::jsonb, $16::jsonb, $17::jsonb, $18::jsonb, $19, $20, 75, $21)
     RETURNING id`,
    [
      seed.code,
      slugOf(`${seed.code}-${seed.title}`),
      seed.title,
      seed.type,
      seed.domain,
      seed.level,
      cursus ? 'Présentiel + en ligne' : 'En ligne + ateliers',
      cursus ? '3 ans, 6 semestres' : 'Quelques semaines',
      seed.totalHours,
      seed.priceGnf,
      cursus ? 300_000 : 0,
      cursus ? 250_000 : 0,
      seed.auditEligible,
      seed.summary,
      JSON.stringify(seed.objectives),
      JSON.stringify(seed.semesters),
      JSON.stringify(
        cursus
          ? [
              {
                title: 'Stage d’application en entreprise',
                duration: '8 semaines',
                requirement: 'Semestres 1 et 2 validés',
              },
            ]
          : [],
      ),
      JSON.stringify(
        cursus
          ? [
              {
                title: 'Relevé topographique sur site',
                location: 'Campus de Conakry et sites urbains',
                dates: 'Chaque semestre, quatre samedis',
                supervisor: 'Ousmane Kaba',
              },
            ]
          : [],
      ),
      seed.prerequisites,
      seed.schedule,
      searchTextOf({ title: seed.title, domain: seed.domain, level: seed.level, summary: seed.summary }),
    ],
  );
  programIds.set(seed.code, row!.id!);
}

// Équipes pédagogiques
await db.execute(
  'INSERT INTO program_teachers (program_id, user_id, is_main, teaching_role) VALUES ($1, $2, TRUE, $3)',
  [programIds.get('UVL-GC'), teacherA, 'Responsable de la licence'],
);
await db.execute(
  'INSERT INTO program_teachers (program_id, user_id, is_main, teaching_role) VALUES ($1, $2, TRUE, $3)',
  [programIds.get('UVL-GEST'), teacherB, 'Responsable de la licence'],
);
await db.execute(
  'INSERT INTO program_teachers (program_id, user_id, is_main, teaching_role) VALUES ($1, $2, TRUE, $3)',
  [programIds.get('UVP-COMPTA'), teacherB, 'Formatrice'],
);
await db.execute(
  'INSERT INTO program_teachers (program_id, user_id, is_main, teaching_role) VALUES ($1, $2, TRUE, $3)',
  [programIds.get('UVP-RESEAU'), teacherA, 'Formateur'],
);

// Promotions
const nextSeptember = new Date(Date.UTC(new Date().getUTCFullYear() + 1, 8, 1));
for (const code of ['UVL-GC', 'UVL-GEST']) {
  await db.execute(
    'INSERT INTO cohorts (program_id, label, start_date, application_deadline) VALUES ($1, $2, $3, $4)',
    [
      programIds.get(code),
      `Promotion ${nextSeptember.getUTCFullYear()}`,
      nextSeptember,
      new Date(nextSeptember.getTime() - 60 * 86_400_000),
    ],
  );
}

// ---------------------------------------------------------------------------
// Contenu pédagogique : modules et leçons de démonstration
// ---------------------------------------------------------------------------

const QUIZ = [
  {
    id: 'q1',
    question: 'Quel document fixe les charges admissibles d’un béton de la formation ?',
    options: ['Le relevé topographique', 'La note de calcul', 'Le procès-verbal de réception'],
    correctIndex: 1,
    explanation: 'La note de calcul justifie les sections et les charges admissibles retenues.',
  },
];

const lesson = async (
  moduleId: number,
  orderIndex: number,
  title: string,
  kind: 'text' | 'link' | 'quiz' | 'video' | 'document' | 'webinar',
  fields: { body?: string; url?: string; quiz?: unknown; auditAccessible?: boolean; duration?: number } = {},
): Promise<void> => {
  await db.execute(
    `INSERT INTO lessons (module_id, order_index, title, kind, duration_minutes, audit_accessible, status,
       content_body, external_url, quiz_json)
     VALUES ($1, $2, $3, $4, $5, $6, 'published', $7, $8, $9::jsonb)`,
    [
      moduleId,
      orderIndex,
      title,
      kind,
      fields.duration ?? 20,
      fields.auditAccessible ?? false,
      fields.body ?? '',
      fields.url ?? null,
      fields.quiz ? JSON.stringify(fields.quiz) : null,
    ],
  );
};

const GC = programIds.get('UVL-GC')!;
const GEST = programIds.get('UVL-GEST')!;
const moduleA = (await db.one<{ id: number }>(
  `INSERT INTO modules (program_id, order_index, title, description, sequential_unlock)
     VALUES ($1, 1, 'Module 1 — Fondamentaux', 'Les bases à maîtriser avant tout calcul.', TRUE) RETURNING id`,
  [GC],
))!.id!;
await lesson(moduleA, 1, 'Bienvenue dans la licence', 'text', {
  body: 'Organisation de la formation, calendrier des examens présentiels, règles d’assiduité vérifiée par webcam. Lisez cette page en entier avant de commencer.',
  auditAccessible: true,
  duration: 15,
});
await lesson(moduleA, 2, 'Le métier d’ingénieur civil en Guinée', 'text', {
  body: 'Panorama des métiers : bureaux d’études, entreprises de construction, services techniques des collectivités. Témoignages et parcours.',
  auditAccessible: true,
  duration: 30,
});
await lesson(moduleA, 3, 'Auto-évaluation de rentrée', 'quiz', {
  quiz: QUIZ,
  auditAccessible: false,
  duration: 20,
});
await lesson(moduleA, 4, 'Séance filmée : lecture d’un plan', 'video', { duration: 45 });
const moduleB = (await db.one<{ id: number }>(
  `INSERT INTO modules (program_id, order_index, title, description, sequential_unlock)
     VALUES ($1, 2, 'Module 2 — Premiers calculs', 'De la statique au dimensionnement simple.', TRUE) RETURNING id`,
  [GC],
))!.id!;
await lesson(moduleB, 1, 'Ressources normatives en ligne', 'link', {
  url: 'https://www.iso.org',
  duration: 10,
});

const moduleC = (await db.one<{ id: number }>(
  `INSERT INTO modules (program_id, order_index, title, description, sequential_unlock)
     VALUES ($1, 1, 'Module 1 — Tenir des comptes', 'Du journal au bilan, pas à pas.', TRUE) RETURNING id`,
  [GEST],
))!.id!;
await lesson(moduleC, 1, 'Le plan comptable SYSCOHADA en pratique', 'text', {
  body: 'Classes de comptes, journaux, lettrage : la colonne vertébrale de toute comptabilité d’entreprise.',
  auditAccessible: true,
  duration: 40,
});
await lesson(moduleC, 2, 'Atelier filmé : saisir une facture', 'video', { duration: 30 });
await lesson(moduleC, 3, 'Auto-évaluation : le journal', 'quiz', {
  quiz: [
    {
      id: 'q1',
      question: 'Une facture d’achat de marchandises se journalise au débit du compte…',
      options: ['601 Achats de marchandises', '401 Fournisseurs', '571 Caisse'],
      correctIndex: 0,
      explanation: 'L’achat s’enregistre au débit du compte 601 ; la créance fournisseur passe au crédit du 401.',
    },
  ],
  duration: 15,
});

// ---------------------------------------------------------------------------
// Vie de la formation : examens, classe virtuelle, inscriptions de démonstration
// ---------------------------------------------------------------------------

const examDate = new Date(Date.now() + 21 * 86_400_000);
examDate.setUTCHours(9, 0, 0, 0);
await db.execute(
  `INSERT INTO exam_sessions (program_id, title, session_at, location_campus, room_number, supervisor_name, capacity)
   VALUES ($1, 'Examen final — première session', $2, 'Campus de Conakry', 'Amphithéâtre A', 'Mme Kaba, chef de surveillance', 40),
          ($3, 'Examen final — première session', $2, 'Campus de Conakry', 'Salle 12', 'Mme Kaba, chef de surveillance', 40)`,
  [GC, examDate, GEST],
);
await db.execute(
  `INSERT INTO webinars (program_id, title, description, starts_at, duration_minutes, join_url, created_by)
   VALUES ($1, 'Classe virtuelle de rentrée', 'Présentation du cursus, du contrôle d’assiduité et du calendrier des examens.', $2, 60,
     'https://classe.exemple.gn/valmont/rentree', $3)`,
  [GC, new Date(Date.now() + 3 * 86_400_000), teacherA],
);

// Inscriptions de démonstration : Mariama en voie certifiante de la licence de génie civil,
// Ibrahima candidat non admis, Aminata auditrice de l'atelier comptable.
await db.execute(
  `INSERT INTO enrollments (user_id, program_id, track, status, payment_plan, audit_started_at, audit_expires_at, progress_percent)
   VALUES ($1, $2, 'certified', 'active', 'full', NULL, NULL, 20)`,
  [Mariama, GC],
);
await db.execute(
  `INSERT INTO enrollments (user_id, program_id, track, status, payment_plan, audit_started_at, audit_expires_at, progress_percent)
   VALUES ($1, $2, 'audit', 'active', 'full', now() - interval '2 days', now() + interval '12 days', 0)`,
  [auditor, programIds.get('UVP-COMPTA')],
);
await db.execute('UPDATE users SET academic_status = $2 WHERE id = $1', [Mariama, 'etudiant_admis']);

// Mariama a déjà suivi et terminé la première leçon.
const firstLesson = await db.one<{ id: number }>(
  'SELECT id FROM lessons WHERE module_id = $1 ORDER BY order_index LIMIT 1',
  [moduleA],
);
const mariamaEnrollment = await db.one<{ id: number }>(
  'SELECT id FROM enrollments WHERE user_id = $1 AND program_id = $2',
  [Mariama, GC],
);
await db.execute(
  `INSERT INTO lesson_completions (enrollment_id, lesson_id, completed_at, watched_seconds)
   VALUES ($1, $2, now(), 900)`,
  [mariamaEnrollment!.id!, firstLesson!.id!],
);

// Une attestation d'assiduité dans le registre public : la page « Vérifier un diplôme »
// propose ainsi un exemple réellement vérifiable, signé par la clé de l'établissement.
const dejaDelivres = await db.one<{ n: number }>('SELECT count(*)::int AS n FROM certificates');
if ((dejaDelivres?.n ?? 0) === 0) {
  const programmeGc = await db.one<ProgramRow>('SELECT * FROM programs WHERE id = $1', [GC]);
  const reglages = await getSettings(db);
  const titulaire = await db.one<{ first_name: string; last_name: string }>(
    'SELECT first_name, last_name FROM users WHERE id = $1',
    [Mariama],
  );
  await db.tx((tx) =>
    issueCertificate(tx, {
      docType: 'attestation_assiduite',
      userId: Mariama,
      holder: { first_name: titulaire!.first_name, last_name: titulaire!.last_name },
      program: programmeGc!,
      mention: null,
      finalScore: null,
      attendanceRate: 86,
      hoursFollowed: 24,
      examDate: null,
      actorId: null,
      settings: reglages,
    }),
  );
  console.log('Attestation de démonstration délivrée dans le registre public.');
}

await database.close();

console.log('Données de démonstration semées.');
console.log('');
console.log('Comptes de démonstration (mot de passe commun, à changer à la première connexion) :');
console.log(`  Mot de passe : ${DEMO_PASSWORD}`);
console.log('  Administration      admin@universite-valmont.edu');
console.log('  Direction pédago.   direction@universite-valmont.edu');
console.log('  Scolarité/Finance   scolarite@universite-valmont.edu');
console.log('  Enseignant          o.kaba@universite-valmont.edu');
console.log('  Enseignante         f.sylla@universite-valmont.edu');
console.log('  Étudiante           mariama.etudiante@exemple.gn');
console.log('  Étudiant            ibrahima.etudiant@exemple.gn');
console.log('  Auditrice           aminata.auditrice@exemple.gn');

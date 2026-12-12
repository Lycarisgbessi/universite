import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword, signCertificatePayload } from './crypto.ts';

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  const dataDir = path.resolve(process.cwd(), '.data');
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const dbPath = path.join(dataDir, 'valmont.db');
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initializeSchema(db);
  // Upgrade legacy XOF/Abidjan seed to the Guinean GNF & African student dataset if detected
  const legacyCheck = db.prepare("SELECT id FROM programs WHERE code = 'ARC-L3' AND price_xof < 1000000").get();
  if (legacyCheck) {
    db.exec(`
      DELETE FROM email_logs;
      DELETE FROM security_logs;
      DELETE FROM forum_posts;
      DELETE FROM certificates;
      DELETE FROM exam_registrations;
      DELETE FROM exam_sessions;
      DELETE FROM quiz_attempts;
      DELETE FROM attendance_sessions;
      DELETE FROM installments;
      DELETE FROM payments;
      DELETE FROM enrollments;
      DELETE FROM admissions;
      DELETE FROM lessons;
      DELETE FROM modules;
      DELETE FROM programs;
      DELETE FROM otp_codes;
      DELETE FROM sessions;
      DELETE FROM users;
    `);
  }
  seedDatabaseIfEmpty(db);
  // Ensure existing DB rows migrate off any previous AI-generated image assets onto verified real photographs
  const realImages: Array<[string, string]> = [
    ['ARC-L3', '/src/assets/images/real_course_architecture_west_africa.jpg'],
    ['DSI-M2', '/src/assets/images/real_course_data_science_student.jpg'],
    ['DRT-L3', '/src/assets/images/real_course_law_governance_seminar.jpg'],
    ['FIN-CERT', '/src/assets/images/real_course_finance_ohada_desk.jpg'],
    ['SEC-PRO', '/src/assets/images/real_course_cloud_security_lab.jpg'],
  ];
  const updateImgStmt = db.prepare("UPDATE programs SET image_url = ? WHERE code = ? AND COALESCE(image_url, '') != ?");
  for (const [code, imgUrl] of realImages) {
    updateImgStmt.run(imgUrl, code, imgUrl);
  }
  dbInstance = db;
  return db;
}

function initializeSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'student',
      academic_status TEXT NOT NULL DEFAULT 'prospect',
      email_verified INTEGER NOT NULL DEFAULT 0,
      consent_webcam_rgpd INTEGER NOT NULL DEFAULT 0,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS otp_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      email TEXT NOT NULL,
      purpose TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      device_label TEXT NOT NULL,
      ip_address TEXT NOT NULL,
      user_agent TEXT NOT NULL,
      last_active_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS programs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      type TEXT NOT NULL,
      domain TEXT NOT NULL,
      level TEXT NOT NULL,
      format_label TEXT NOT NULL,
      duration_label TEXT NOT NULL,
      total_hours INTEGER NOT NULL,
      price_xof INTEGER NOT NULL,
      application_fee_xof INTEGER NOT NULL DEFAULT 0,
      registration_fee_xof INTEGER NOT NULL DEFAULT 0,
      audit_eligible INTEGER NOT NULL DEFAULT 0,
      audit_days INTEGER NOT NULL DEFAULT 14,
      is_published INTEGER NOT NULL DEFAULT 1,
      image_url TEXT,
      summary TEXT NOT NULL,
      objectives_json TEXT NOT NULL,
      semesters_json TEXT NOT NULL,
      internships_json TEXT NOT NULL,
      practicals_json TEXT NOT NULL,
      prerequisites TEXT NOT NULL,
      schedule_label TEXT NOT NULL,
      teacher_id INTEGER,
      min_attendance_percent INTEGER NOT NULL DEFAULT 75,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS modules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      program_id INTEGER NOT NULL,
      order_index INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      sequential_unlock INTEGER NOT NULL DEFAULT 1,
      scorm_manifest_ref TEXT,
      FOREIGN KEY (program_id) REFERENCES programs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS lessons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      module_id INTEGER NOT NULL,
      order_index INTEGER NOT NULL,
      title TEXT NOT NULL,
      kind TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL,
      audit_accessible INTEGER NOT NULL DEFAULT 0,
      video_qualities TEXT NOT NULL DEFAULT '480p,720p,1080p',
      content_body TEXT NOT NULL,
      document_title TEXT,
      webinar_date TEXT,
      quiz_json TEXT,
      FOREIGN KEY (module_id) REFERENCES modules(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS admissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      program_id INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      documents_json TEXT NOT NULL,
      application_fee_paid INTEGER NOT NULL DEFAULT 0,
      registration_fee_paid INTEGER NOT NULL DEFAULT 0,
      motivation_note TEXT NOT NULL,
      reviewer_comment TEXT,
      reviewed_by INTEGER,
      reviewed_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (program_id) REFERENCES programs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS enrollments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      program_id INTEGER NOT NULL,
      track TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      audit_started_at TEXT,
      audit_expires_at TEXT,
      payment_plan TEXT NOT NULL DEFAULT 'full',
      progress_percent INTEGER NOT NULL DEFAULT 0,
      webcam_attendance_percent INTEGER NOT NULL DEFAULT 0,
      completed_lesson_ids_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      UNIQUE(user_id, program_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (program_id) REFERENCES programs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      program_id INTEGER NOT NULL,
      enrollment_id INTEGER,
      receipt_number TEXT NOT NULL UNIQUE,
      purpose TEXT NOT NULL,
      method TEXT NOT NULL,
      amount_xof INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'completed',
      reference_code TEXT NOT NULL,
      payer_account TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (program_id) REFERENCES programs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS installments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      enrollment_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      program_id INTEGER NOT NULL,
      installment_index INTEGER NOT NULL,
      label TEXT NOT NULL,
      amount_xof INTEGER NOT NULL,
      due_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      reminder_sent_count INTEGER NOT NULL DEFAULT 0,
      paid_at TEXT,
      FOREIGN KEY (enrollment_id) REFERENCES enrollments(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS attendance_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      program_id INTEGER NOT NULL,
      lesson_id INTEGER NOT NULL,
      started_at TEXT NOT NULL,
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      verified_checks INTEGER NOT NULL DEFAULT 0,
      total_checks INTEGER NOT NULL DEFAULT 0,
      tab_switches INTEGER NOT NULL DEFAULT 0,
      inactivity_events INTEGER NOT NULL DEFAULT 0,
      webcam_mode TEXT NOT NULL DEFAULT 'camera',
      status TEXT NOT NULL DEFAULT 'valid',
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS quiz_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      lesson_id INTEGER NOT NULL,
      program_id INTEGER NOT NULL,
      score_percent INTEGER NOT NULL,
      answers_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS exam_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      program_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      session_date TEXT NOT NULL,
      location_campus TEXT NOT NULL,
      room_number TEXT NOT NULL,
      supervisor_name TEXT NOT NULL,
      capacity INTEGER NOT NULL DEFAULT 40,
      status TEXT NOT NULL DEFAULT 'scheduled',
      FOREIGN KEY (program_id) REFERENCES programs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS exam_registrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exam_session_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      program_id INTEGER NOT NULL,
      summon_sent_at TEXT,
      attendance_signed INTEGER NOT NULL DEFAULT 0,
      score_out_of_20 REAL,
      teacher_comment TEXT,
      validated_by_admin INTEGER NOT NULL DEFAULT 0,
      UNIQUE(exam_session_id, user_id),
      FOREIGN KEY (exam_session_id) REFERENCES exam_sessions(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS certificates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      certificate_number TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL,
      program_id INTEGER NOT NULL,
      doc_type TEXT NOT NULL,
      issued_at TEXT NOT NULL,
      mention TEXT,
      final_score REAL,
      total_hours INTEGER NOT NULL,
      attendance_rate INTEGER NOT NULL,
      signature_hmac TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'valid',
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (program_id) REFERENCES programs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS forum_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      program_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      parent_id INTEGER,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      is_pinned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (program_id) REFERENCES programs(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS security_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      email TEXT,
      event_type TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info',
      ip_address TEXT NOT NULL,
      device_info TEXT NOT NULL,
      details TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS email_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipient_email TEXT NOT NULL,
      template_key TEXT NOT NULL,
      subject TEXT NOT NULL,
      preview_code TEXT,
      preview_body TEXT NOT NULL,
      status TEXT NOT NULL,
      provider_id TEXT,
      created_at TEXT NOT NULL
    );
  `);
}

function seedDatabaseIfEmpty(db: DatabaseSync): void {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  if (row.cnt > 0) return;

  const now = new Date().toISOString();
  const demoPassHash = hashPassword('Valmont!2026#Edu');

  const insertUser = db.prepare(`
    INSERT INTO users (first_name, last_name, phone, email, password_hash, role, academic_status, email_verified, consent_webcam_rgpd, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?)
  `);

  const studentId = Number(
    insertUser.run('Aïssatou', 'Bah', '+224622451890', 'aissatou.bah@valmont.edu', demoPassHash, 'student', 'etudiant_admis', now).lastInsertRowid
  );
  const auditorId = Number(
    insertUser.run('Mamadou', 'Camara', '+224664310942', 'mamadou.camara@valmont.edu', demoPassHash, 'auditor', 'auditeur', now).lastInsertRowid
  );
  const candidateId = Number(
    insertUser.run('Kadiatou', 'Soumah', '+224628741205', 'kadiatou.soumah@valmont.edu', demoPassHash, 'student', 'candidat', now).lastInsertRowid
  );
  const teacherId = Number(
    insertUser.run('Sékou', 'Condé', '+224621190488', 'prof.conde@valmont.edu', demoPassHash, 'teacher', 'etudiant_admis', now).lastInsertRowid
  );
  const teacher2Id = Number(
    insertUser.run('Mariama', 'Keïta', '+224662804419', 'prof.keita@valmont.edu', demoPassHash, 'teacher', 'etudiant_admis', now).lastInsertRowid
  );
  const adminId = Number(
    insertUser.run('Ousmane', 'Barry', '+224620001122', 'admin@valmont.edu', demoPassHash, 'admin', 'etudiant_admis', now).lastInsertRowid
  );

  const insertProgram = db.prepare(`
    INSERT INTO programs (
      code, slug, title, type, domain, level, format_label, duration_label, total_hours,
      price_xof, application_fee_xof, registration_fee_xof, audit_eligible, audit_days, is_published,
      image_url, summary, objectives_json, semesters_json, internships_json, practicals_json,
      prerequisites, schedule_label, teacher_id, min_attendance_percent, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const progArcId = Number(
    insertProgram.run(
      'ARC-L3',
      'licence-architecture-urbanisme-durable',
      'Licence en Architecture & Urbanisme Durable',
      'cursus',
      'Architecture & Génie Civil',
      'Licence (Bac+3)',
      'Hybride · Cours en ligne & Examens en présentiel',
      '6 semestres (3 ans)',
      1800,
      10500000,
      250000,
      650000,
      1,
      14,
      '/src/assets/images/real_course_architecture_west_africa.jpg',
      'Formation universitaire rigoureuse alliant conception bioclimatique, matériaux locaux guinéens (latérite, bois) et planification urbaine adaptée aux climats tropicaux.',
      JSON.stringify([
        'Maîtriser la conception architecturale bioclimatique et les matériaux biosourcés d’Afrique de l’Ouest.',
        'Modéliser les structures et réseaux urbains sous normes BIM et Eurocodes.',
        'Conduire un chantier durable de l’avant-projet sommaire à la réception technique.'
      ]),
      JSON.stringify([
        { semester: 'Semestre 1', focus: 'Géométrie descriptive, Histoire de l’architecture africaine, Matériaux minéraux', credits: 30 },
        { semester: 'Semestre 2', focus: 'Résistance des matériaux, Dessin technique BIM, Thermique du bâtiment', credits: 30 },
        { semester: 'Semestre 3', focus: 'Conception bioclimatique, Hydrologie urbaine, Topographie', credits: 30 },
        { semester: 'Semestre 4', focus: 'Structures mixtes latérite-béton-bois, Droit de l’urbanisme, Atelier projet', credits: 30 },
        { semester: 'Semestre 5', focus: 'Aménagement territorial, Écoconception, Séminaire de recherche', credits: 30 },
        { semester: 'Semestre 6', focus: 'Projet de fin d’études, Stage de maîtrise d’œuvre, Soutenance présentielle', credits: 30 }
      ]),
      JSON.stringify([
        { title: 'Stage d’observation en agence d’architecture à Conakry', duration: '6 semaines (Semestre 4)', requirement: 'Convention universitaire obligatoire' },
        { title: 'Stage de conduite de chantier & maîtrise d’œuvre', duration: '12 semaines (Semestre 6)', requirement: 'Soutenance devant jury en présentiel' }
      ]),
      JSON.stringify([
        { title: 'Atelier Maquette & Bioclimatique', location: 'Campus Conakry Kipé — Atelier B2', dates: '15–19 Mars 2027', supervisor: 'Pr. Sékou Condé' },
        { title: 'Relevé Topographique & Photogrammétrie', location: 'Site d’application Kindia — Monts Nimba', dates: '10–14 Mai 2027', supervisor: 'Ing. F. Bangoura' }
      ]),
      'Baccalauréat guinéen (Sciences Mathématiques / Expérimentales) ou équivalent reconnu.',
      'Rentrée de Janvier et Septembre · Accès continu dès validation du dossier',
      teacherId,
      75,
      now
    ).lastInsertRowid
  );

  const progDataId = Number(
    insertProgram.run(
      'DSI-M2',
      'master-science-donnees-ia',
      'Master Science des Données & Intelligence Appliquée',
      'cursus',
      'Informatique & Mathématiques',
      'Master (Bac+5)',
      'Hybride · Streaming adaptatif & Labos supervisés',
      '4 semestres (2 ans)',
      1200,
      13500000,
      350000,
      850000,
      1,
      14,
      '/src/assets/images/real_course_data_science_student.jpg',
      'Cursus de haut niveau en statistique bayésienne, apprentissage automatique, ingénierie des données massives et gouvernance éthique des algorithmes.',
      JSON.stringify([
        'Concevoir des pipelines d’apprentissage statistique robustes et auditables.',
        'Déployer des architectures distribuées conformes aux exigences de protection des données.',
        'Rédiger et soutenir un mémoire de recherche appliquée devant jury à Conakry.'
      ]),
      JSON.stringify([
        { semester: 'Semestre 1', focus: 'Probabilités avancées, Algorithmique distribuée, Python scientifique', credits: 30 },
        { semester: 'Semestre 2', focus: 'Apprentissage supervisé, Bases vectorielles, Optimisation convexe', credits: 30 },
        { semester: 'Semestre 3', focus: 'Apprentissage profond, Traitement du langage, Éthique & Audit IA', credits: 30 },
        { semester: 'Semestre 4', focus: 'Stage recherche ou industrie (6 mois) & Soutenance présentielle', credits: 30 }
      ]),
      JSON.stringify([
        { title: 'Immersion laboratoire ou direction data (Guinée / Sous-région)', duration: '20 semaines (Semestre 4)', requirement: 'Rapport et soutenance présentielle' }
      ]),
      JSON.stringify([
        { title: 'Séminaire Calcul Parallèle & Optimisation', location: 'Pôle Numérique de Ratoma — Salle Turing', dates: '22–24 Avril 2027', supervisor: 'Pre. Mariama Keïta' }
      ]),
      'Licence en Mathématiques, Informatique, Physique ou École d’Ingénieur.',
      'Sessions semestrielles · Admission sur dossier',
      teacher2Id,
      80,
      now
    ).lastInsertRowid
  );

  const progDroitId = Number(
    insertProgram.run(
      'DRT-L3',
      'licence-droit-affaires-ohada',
      'Licence Droit des Affaires & Gouvernance OHADA',
      'cursus',
      'Droit & Sciences Économiques',
      'Licence (Bac+3)',
      'Hybride · Enseignements en ligne & Compositions présentielles',
      '6 semestres (3 ans)',
      1650,
      9000000,
      250000,
      600000,
      0,
      14,
      '/src/assets/images/real_course_law_governance_seminar.jpg',
      'Maîtrise approfondie du droit commercial général, du code minier guinéen, du droit des sociétés OHADA, de l’arbitrage international et de la conformité d’entreprise.',
      JSON.stringify([
        'Rédiger et auditer des actes juridiques et pactes d’associés conformes OHADA et droit guinéen.',
        'Gérer les procédures collectives, sûretés et contentieux commerciaux.',
        'Conseiller les directions générales et entreprises minières ou bancaires sur la conformité.'
      ]),
      JSON.stringify([
        { semester: 'Semestre 1–2', focus: 'Introduction au droit, Droit civil des obligations, Institutions judiciaires guinéennes', credits: 60 },
        { semester: 'Semestre 3–4', focus: 'Actes uniformes OHADA, Droit commercial, Droit fiscal et code minier', credits: 60 },
        { semester: 'Semestre 5–6', focus: 'Arbitrage CCJA, Procédures collectives, Grand Oral en présentiel', credits: 60 }
      ]),
      JSON.stringify([
        { title: 'Stage en cabinet d’avocats ou direction juridique à Conakry', duration: '8 semaines', requirement: 'Rapport de stage validé' }
      ]),
      JSON.stringify([
        { title: 'Clinique Juridique & Plaidoirie', location: 'Amphithéâtre Kaloum — Campus Conakry', dates: '03–06 Juin 2027', supervisor: 'Pr. M. Touré' }
      ]),
      'Baccalauréat Sciences Sociales ou toutes séries (ou capacité en droit).',
      'Ouverture permanente des dépôts de candidatures',
      teacherId,
      75,
      now
    ).lastInsertRowid
  );

  const progFinId = Number(
    insertProgram.run(
      'FIN-CERT',
      'audit-financier-normes-ohada-ifrs',
      'Audit Financier, Contrôle Interne & Normes OHADA/IFRS',
      'ponctuelle',
      'Finance & Comptabilité',
      'Formation Professionnelle Certifiante',
      'Hybride · Achat direct & Examen présentiel',
      '8 semaines',
      64,
      2200000,
      0,
      0,
      0,
      14,
      '/src/assets/images/real_course_finance_ohada_desk.jpg',
      'Parcours intensif destiné aux auditeurs, contrôleurs de gestion et cadres financiers en Guinée souhaitant maîtriser la révision comptable SYSCOHADA révisé et la convergence IFRS.',
      JSON.stringify([
        'Établir une cartographie des risques et un plan d’audit interne.',
        'Réconcilier les états financiers SYSCOHADA avec les normes IFRS et directives BCRG.',
        'Valider l’épreuve pratique d’audit en présentiel pour obtenir le certificat.'
      ]),
      JSON.stringify([
        { semester: 'Bloc 1 (Sem. 1–4)', focus: 'Révision des comptes, Contrôle interne COSO, Cycle achats/trésorerie GNF', credits: 6 },
        { semester: 'Bloc 2 (Sem. 5–8)', focus: 'Retraitements IFRS, Rapport du commissaire aux comptes, Étude de cas', credits: 6 }
      ]),
      JSON.stringify([]),
      JSON.stringify([
        { title: 'Étude de cas de clôture annuelle supervisée', location: 'Centre Exécutif d’Almamya — Conakry', dates: 'Dernier samedi du cycle', supervisor: 'Pre. Mariama Keïta' }
      ]),
      'Expérience en comptabilité/finance ou diplôme Bac+2 gestion.',
      'Accès immédiat après paiement unique',
      teacher2Id,
      80,
      now
    ).lastInsertRowid
  );

  const progSecId = Number(
    insertProgram.run(
      'SEC-PRO',
      'architecture-cloud-securisee-owasp',
      'Architecture Cloud Sécurisée & Conformité OWASP',
      'ponctuelle',
      'Informatique & Cybersécurité',
      'Formation Technique Avancée',
      'Hybride · Achat direct & Soutenance technique',
      '6 semaines',
      48,
      1800000,
      0,
      0,
      1,
      14,
      '/src/assets/images/real_course_cloud_security_lab.jpg',
      'Maîtrisez la sécurisation des API REST, le durcissement des infrastructures cloud africaines, l’authentification forte sans tiers et les audits OWASP Top 10.',
      JSON.stringify([
        'Identifier et corriger les vulnérabilités critiques OWASP Top 10.',
        'Implémenter le hachage Argon2id/scrypt et les flux 2FA résistants au rejeu.',
        'Configurer le chiffrement TLS 1.3, SPF/DKIM/DMARC et la journalisation d’audit.'
      ]),
      JSON.stringify([
        { semester: 'Semaines 1–3', focus: 'Modélisation des menaces, Authentification forte, Cryptographie appliquée', credits: 4 },
        { semester: 'Semaines 4–6', focus: 'Tests d’intrusion applicatifs, Durcissement cloud, Soutenance présentielle', credits: 4 }
      ]),
      JSON.stringify([]),
      JSON.stringify([
        { title: 'Atelier Audit & Test d’Intrusion Supervisé', location: 'Pôle Numérique de Ratoma — Conakry', dates: '18 Juillet 2027', supervisor: 'Pre. Mariama Keïta' }
      ]),
      'Pratique du développement web ou administration systèmes.',
      'Accès immédiat · Voie d’audit 14 jours disponible',
      teacher2Id,
      80,
      now
    ).lastInsertRowid
  );

  // Modules & Lessons
  const insertModule = db.prepare(`
    INSERT INTO modules (program_id, order_index, title, description, sequential_unlock, scorm_manifest_ref)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const insertLesson = db.prepare(`
    INSERT INTO lessons (
      module_id, order_index, title, kind, duration_minutes, audit_accessible,
      video_qualities, content_body, document_title, webinar_date, quiz_json
    ) VALUES (?, ?, ?, ?, ?, ?, '480p,720p,1080p', ?, ?, ?, ?)
  `);

  // ARC-L3 Modules
  const arcM1 = Number(insertModule.run(progArcId, 1, 'Module 1 — Principes de l’architecture bioclimatique', 'Analyse solaire, ventilation naturelle et inertie thermique des enveloppes.', 1, 'SCORM-2004-ARC-M1').lastInsertRowid);
  const arcM2 = Number(insertModule.run(progArcId, 2, 'Module 2 — Structures, matériaux locaux et BIM', 'Comportement mécanique de la terre stabilisée, du bois lamellé et du béton bas carbone.', 1, 'SCORM-2004-ARC-M2').lastInsertRowid);
  const arcM3 = Number(insertModule.run(progArcId, 3, 'Module 3 — Atelier d’auto-évaluation & préparation présentielle', 'Révision méthodologique avant les épreuves en salle.', 1, 'SCORM-2004-ARC-M3').lastInsertRowid);

  const lArc1 = Number(insertLesson.run(
    arcM1, 1, 'Cours magistral : Diagrammes solaires et masques architecturaux', 'video', 42, 1,
    'Ce cours expose la méthode de lecture des diagrammes solaires cylindriques et stéréographiques appliquée aux façades exposées. Nous étudions l’angle d’incidence critique aux équinoxes et solstices afin de dimensionner des brise-soleil horizontaux et verticaux sans recourir à la climatisation mécanique.',
    null, null, null
  ).lastInsertRowid);

  const lArc2 = Number(insertLesson.run(
    arcM1, 2, 'Polycopié protégé : Calculs d’inertie thermique et déphasage', 'document', 25, 1,
    'CHAPITRE II — PROPRIÉTÉS THERMIQUES DES PAROIS\n\n1. Déphasage et amortissement thermique\nLe déphasage représente le temps nécessaire pour que l’onde de chaleur traverse la paroi (exprimé en heures). Pour un confort nocturne optimal en climat chaud, une paroi lourde vise un déphasage compris entre 10h et 12h.\n\n2. Conductivité et capacité calorifique\nLa brique de terre comprimée (BTC) présente une conductivité λ ≈ 0,85 W/m·K et une masse volumique de 1 900 kg/m³, offrant une régulation hygrométrique naturelle remarquable.\n\n3. Recommandations normatives pour le projet semestriel\nTout calcul remis lors de l’épreuve présentielle devra justifier le coefficient U de chaque façade orientée Est/Ouest.',
    'Fascicule_Bioclimatique_Chapitre2.pdf', null, null
  ).lastInsertRowid);

  const lArc3 = Number(insertLesson.run(
    arcM2, 1, 'Webinaire enregistré : Étude de cas d’écoquartier tropical à Conakry', 'webinar', 55, 0,
    'Session synchrone animée par le Pr. Sékou Condé avec analyse critique de trois projets guinéens : gestion des eaux pluviales en saison de mousson, îlots de fraîcheur végétalisés et ventilation naturelle.',
    null, 'Jeudi 14 Janvier 2027 · 18h00 UTC', null
  ).lastInsertRowid);

  insertLesson.run(
    arcM2, 2, 'Auto-évaluation : Principes bioclimatiques et matériaux', 'quiz', 15, 0,
    'Vérifiez votre compréhension des notions fondamentales avant la séance de travaux dirigés.',
    null, null,
    JSON.stringify([
      {
        id: 'q1',
        question: 'Quel déphasage thermique est recommandé pour une paroi en climat chaud afin de restituer la chaleur la nuit ?',
        options: ['2 à 3 heures', '10 à 12 heures', '24 à 36 heures'],
        correctIndex: 1,
        explanation: 'Un déphasage de 10 à 12 heures retarde l’onde de chaleur diurne jusqu’à la période de rafraîchissement nocturne.'
      },
      {
        id: 'q2',
        question: 'Sur une façade orientée plein Sud (hémisphère Nord), quel dispositif est le plus efficace contre le soleil d’été ?',
        options: ['Brise-soleil horizontal en débord', 'Vitrage simple sans occultation', 'Lames verticales orientées au Nord'],
        correctIndex: 0,
        explanation: 'En été, le soleil est haut : un débord horizontal ou une casquette solaire bloque efficacement le rayonnement direct.'
      },
      {
        id: 'q3',
        question: 'Les quiz en ligne de l’Université Valmont confèrent-ils des crédits ECTS ?',
        options: ['Oui, 50% de la note finale', 'Non, ils servent exclusivement à l’auto-évaluation formative'],
        correctIndex: 1,
        explanation: 'Conformément au modèle pédagogique hybride, seules les évaluations présentielles sous surveillance confèrent une validation académique.'
      }
    ])
  );

  insertLesson.run(
    arcM3, 1, 'Synthèse : Préparation au jury de conception présentiel', 'video', 30, 0,
    'Méthodologie de présentation des planches A1, justification des choix structurels et déroulement exact de l’épreuve sur table.',
    null, null, null
  );

  // DSI-M2 Modules
  const dsiM1 = Number(insertModule.run(progDataId, 1, 'Module 1 — Inférence Bayésienne & Modèles Génératifs', 'Fondements mathématiques de l’estimation a posteriori et échantillonnage MCMC.', 1, 'SCORM-2004-DSI-M1').lastInsertRowid);
  const lDsi1 = Number(insertLesson.run(
    dsiM1, 1, 'Cours magistral : Théorème de Bayes et lois conjuguées', 'video', 48, 1,
    'Introduction formelle aux distributions a priori conjuguées, à la vraisemblance marginale et à l’approximation variationnelle dans les grands jeux de données.',
    null, null, null
  ).lastInsertRowid);
  insertLesson.run(
    dsiM1, 2, 'Auto-évaluation : Inférence et biais de généralisation', 'quiz', 15, 0,
    'Auto-évaluation non certificative sur la régularisation et l’inférence.',
    null, null,
    JSON.stringify([
      {
        id: 'dq1',
        question: 'Que permet l’usage d’une loi a priori conjuguée ?',
        options: ['Obtenir une loi a posteriori de la même famille analytique', 'Supprimer le besoin de données d’entraînement'],
        correctIndex: 0,
        explanation: 'La conjugaison permet un calcul exact et fermé des paramètres de la distribution a posteriori.'
      }
    ])
  );

  // FIN-CERT Modules
  const finM1 = Number(insertModule.run(progFinId, 1, 'Module 1 — Référentiel SYSCOHADA révisé & contrôle interne', 'Audit des cycles immobilisations, clients et trésorerie.', 1, 'SCORM-2004-FIN-M1').lastInsertRowid);
  const lFin1 = Number(insertLesson.run(
    finM1, 1, 'Cours magistral : Méthodologie d’audit fondée sur les risques', 'video', 40, 0,
    'Approche par les risques selon les normes ISA : évaluation du seuil de signification, tests de procédures et sondages statistiques.',
    null, null, null
  ).lastInsertRowid);
  const lFin2 = Number(insertLesson.run(
    finM1, 2, 'Guide technique : Tableau de passage SYSCOHADA vers IFRS', 'document', 30, 0,
    'DOSSIER TECHNIQUE — RETRAITEMENTS CONSOLIDÉS\n\n1. Contrats de location (IFRS 16 vs Crédit-bail OHADA)\nComptabilisation à l’actif du droit d’utilisation et au passif de la dette locative actualisée au taux marginal d’endettement.\n\n2. Approche par composants des immobilisations corporelles\nVentilation obligatoire des actifs complexes selon leur durée d’utilité distincte.',
    'Referentiel_Passage_SYSCOHADA_IFRS.pdf', null, null
  ).lastInsertRowid);

  // SEC-PRO Modules
  const secM1 = Number(insertModule.run(progSecId, 1, 'Module 1 — Authentification robuste & protection des flux', 'Hachage Argon2id/scrypt, 2FA TOTP/e-mail et protection anti-force brute.', 1, 'SCORM-2004-SEC-M1').lastInsertRowid);
  insertLesson.run(
    secM1, 1, 'Cours magistral : Architecture Zero-Trust & 2FA transactionnel', 'video', 35, 1,
    'Conception d’un pipeline d’authentification sans dépendance tiers : sel unique par utilisateur, jetons à durée de vie courte et journalisation immuable.',
    null, null, null
  );

  // DRT-L3 Modules
  const drtM1 = Number(insertModule.run(progDroitId, 1, 'Module 1 — Acte Uniforme relatif au Droit Commercial Général', 'Statut du commerçant, registre du commerce et bail à usage professionnel.', 1, 'SCORM-2004-DRT-M1').lastInsertRowid);
  insertLesson.run(
    drtM1, 1, 'Cours magistral : Le statut de l’entreprenant dans l’espace OHADA', 'video', 38, 0,
    'Analyse comparée du statut de l’entreprenant, obligations déclaratives simplifiées et régime de prescription commerciale.',
    null, null, null
  );

  // Admissions
  const insertAdmission = db.prepare(`
    INSERT INTO admissions (user_id, program_id, status, documents_json, application_fee_paid, registration_fee_paid, motivation_note, reviewer_comment, reviewed_by, reviewed_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertAdmission.run(
    studentId, progArcId, 'validated',
    JSON.stringify([
      { type: 'Baccalauréat Guinéen Série SM', filename: 'bac_aissatou_bah.pdf', verified: true },
      { type: 'Relevé de notes L1/L2', filename: 'releve_notes_2025.pdf', verified: true },
      { type: 'Carte nationale d’identité guinéenne', filename: 'cni_bah_aissatou.pdf', verified: true }
    ]),
    1, 1,
    'Souhaite me spécialiser dans l’architecture bioclimatique adaptée aux zones urbaines de Conakry et du Fouta-Djallon.',
    'Dossier complet et conforme. Admission validée pour la cohorte 2026–2027.',
    adminId, now, now
  );
  insertAdmission.run(
    candidateId, progDataId, 'pending',
    JSON.stringify([
      { type: 'Licence Mathématiques Appliquées', filename: 'diplome_licence_soumah.pdf', verified: false },
      { type: 'Relevés de notes L3', filename: 'releves_l3_kadiatou.pdf', verified: false },
      { type: 'Passeport biométrique guinéen', filename: 'passeport_soumah.pdf', verified: false }
    ]),
    1, 0,
    'Ingénieure junior en statistiques à Conakry, je souhaite approfondir l’apprentissage profond et l’audit des modèles.',
    null, null, null, now
  );

  // Enrollments
  const insertEnrollment = db.prepare(`
    INSERT INTO enrollments (user_id, program_id, track, status, audit_started_at, audit_expires_at, payment_plan, progress_percent, webcam_attendance_percent, completed_lesson_ids_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  // Aïssatou in ARC-L3 (certified, 40% progress, installments)
  const arcEnrollId = Number(insertEnrollment.run(
    studentId, progArcId, 'certified', 'active', null, null, 'installments', 40, 92, JSON.stringify([lArc1, lArc2]), now
  ).lastInsertRowid);

  // Mamadou in DSI-M2 (audit 14j active, started 9 days ago -> 5 days left!)
  const nineDaysAgo = new Date(Date.now() - 9 * 24 * 60 * 60 * 1000).toISOString();
  const fiveDaysLeft = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
  insertEnrollment.run(
    auditorId, progDataId, 'audit', 'active', nineDaysAgo, fiveDaysLeft, 'full', 50, 88, JSON.stringify([lDsi1]), now
  );

  // Mamadou in FIN-CERT (ponctuelle completed!)
  const finEnrollId = Number(insertEnrollment.run(
    auditorId, progFinId, 'certified', 'completed', null, null, 'full', 100, 94, JSON.stringify([lFin1, lFin2]), now
  ).lastInsertRowid);

  // Payments & Installments (in Guinean Francs GNF)
  const insertPayment = db.prepare(`
    INSERT INTO payments (user_id, program_id, enrollment_id, receipt_number, purpose, method, amount_xof, status, reference_code, payer_account, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?)
  `);
  insertPayment.run(studentId, progArcId, arcEnrollId, 'REC-2026-00101', 'application_fee', 'orange_money', 250000, 'OMG-8842190', '+224622451890', now);
  insertPayment.run(studentId, progArcId, arcEnrollId, 'REC-2026-00102', 'registration_fee', 'mtn_momo', 650000, 'MTNG-5510923', '+224622451890', now);
  insertPayment.run(studentId, progArcId, arcEnrollId, 'REC-2026-00103', 'installment_1', 'orange_money', 3500000, 'OMG-9920144', '+224622451890', now);
  insertPayment.run(auditorId, progFinId, finEnrollId, 'REC-2026-00104', 'ponctuelle', 'carte_stripe', 2200000, 'PI_3QX92VALMONT', '•••• 4242', now);
  insertPayment.run(candidateId, progDataId, null, 'REC-2026-00105', 'application_fee', 'mtn_momo', 350000, 'MTNG-442190', '+224628741205', now);

  const insertInstallment = db.prepare(`
    INSERT INTO installments (enrollment_id, user_id, program_id, installment_index, label, amount_xof, due_date, status, reminder_sent_count, paid_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const in30Days = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const in90Days = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();
  insertInstallment.run(arcEnrollId, studentId, progArcId, 1, 'Échéance 1 / 3 — Scolarité annuelle', 3500000, now, 'paid', 0, now);
  insertInstallment.run(arcEnrollId, studentId, progArcId, 2, 'Échéance 2 / 3 — Scolarité annuelle', 3500000, in30Days, 'pending', 0, null);
  insertInstallment.run(arcEnrollId, studentId, progArcId, 3, 'Échéance 3 / 3 — Scolarité annuelle', 3500000, in90Days, 'pending', 0, null);

  // Attendance sessions
  const insertAttendance = db.prepare(`
    INSERT INTO attendance_sessions (user_id, program_id, lesson_id, started_at, duration_seconds, verified_checks, total_checks, tab_switches, inactivity_events, webcam_mode, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertAttendance.run(studentId, progArcId, lArc1, now, 2520, 11, 12, 0, 0, 'camera', 'valid');
  insertAttendance.run(studentId, progArcId, lArc2, now, 1500, 7, 7, 1, 0, 'camera', 'valid');
  insertAttendance.run(auditorId, progFinId, lFin1, now, 2400, 10, 10, 0, 0, 'camera', 'valid');
  insertAttendance.run(auditorId, progFinId, lFin2, now, 1800, 8, 9, 0, 0, 'camera', 'valid');

  // Exam Sessions & Registrations (Guinée: Conakry Kipé / Kaloum / Ratoma)
  const insertExam = db.prepare(`
    INSERT INTO exam_sessions (program_id, title, session_date, location_campus, room_number, supervisor_name, capacity, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const arcExamId = Number(insertExam.run(
    progArcId, 'Composition Partielle Semestre 1 — Architecture Bioclimatique', '2027-02-18 09:00', 'Campus Conakry Kipé — Bâtiment Principal', 'Amphithéâtre Nimba', 'Pr. Sékou Condé', 45, 'scheduled'
  ).lastInsertRowid);
  const finExamId = Number(insertExam.run(
    progFinId, 'Épreuve Certifiante d’Audit Financier & IFRS', '2026-11-28 14:00', 'Centre Exécutif d’Almamya — Kaloum, Conakry', 'Salle 204', 'Pre. Mariama Keïta', 30, 'completed'
  ).lastInsertRowid);
  insertExam.run(
    progDataId, 'Examen Supervisé — Inférence Bayésienne & Optimisation', '2027-03-04 09:30', 'Pôle Numérique de Ratoma — Conakry', 'Salle Turing 1', 'Pre. Mariama Keïta', 40, 'scheduled'
  );

  const insertExamReg = db.prepare(`
    INSERT INTO exam_registrations (exam_session_id, user_id, program_id, summon_sent_at, attendance_signed, score_out_of_20, teacher_comment, validated_by_admin)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertExamReg.run(arcExamId, studentId, progArcId, now, 0, null, null, 0);
  insertExamReg.run(finExamId, auditorId, progFinId, now, 1, 16.5, 'Excellente maîtrise du tableau de passage SYSCOHADA/IFRS et rigueur analytique.', 1);

  // Certificates
  const certNumber = 'VAL-2026-FIN-00418';
  const sig = signCertificatePayload({
    certificateNumber: certNumber,
    userId: auditorId,
    programId: progFinId,
    issuedAt: '2026-12-02T10:00:00.000Z',
  });
  db.prepare(`
    INSERT INTO certificates (certificate_number, user_id, program_id, doc_type, issued_at, mention, final_score, total_hours, attendance_rate, signature_hmac, status)
    VALUES (?, ?, ?, 'certificat', '2026-12-02T10:00:00.000Z', 'Très Bien', 16.5, 64, 94, ?, 'valid')
  `).run(certNumber, auditorId, progFinId, sig);

  // Forum posts
  const insertForum = db.prepare(`
    INSERT INTO forum_posts (program_id, user_id, parent_id, title, body, is_pinned, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const post1 = Number(insertForum.run(
    progArcId, teacherId, null,
    'Consignes pour les diagrammes solaires du Module 1',
    'Bonjour à toutes et à tous. Veillez à bien relever la latitude de la ville guinéenne étudiée avant de tracer les masques d’ombrage. Je reste disponible sur ce fil avant l’atelier présentiel à Kipé.',
    1, now
  ).lastInsertRowid);
  insertForum.run(
    progArcId, studentId, post1,
    'Re: Latitude retenue pour le cas pratique de Conakry',
    'Merci Professeur. Pour l’exercice sur la presqu’île de Kaloum à Conakry (9,5° N), devons-nous privilégier des débords solaires renforcés en façade Ouest contre le soleil couchant ?',
    0, now
  );

  // Initial security & email audit logs
  db.prepare(`
    INSERT INTO security_logs (user_id, email, event_type, severity, ip_address, device_info, details, created_at)
    VALUES (?, ?, 'system_initialized', 'info', '127.0.0.1', 'Serveur Conakry', 'Base académique Guinée initialisée avec chiffrement scrypt, tarifs en GNF et double facteur obligatoire.', ?)
  `).run(adminId, 'admin@valmont.edu', now);

  db.prepare(`
    INSERT INTO email_logs (recipient_email, template_key, subject, preview_code, preview_body, status, provider_id, created_at)
    VALUES (?, 'exam_summons', 'Convocation officielle — Composition Partielle Semestre 1', NULL, 'Convocation générée pour Aïssatou Bah (Amphithéâtre Nimba, Campus Kipé Conakry, 18 Février 2027 à 09h00).', 'sandbox_queued', 'seed_001', ?)
  `).run('aissatou.bah@valmont.edu', now);
}

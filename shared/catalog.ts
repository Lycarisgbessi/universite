export const PROGRAM_TYPES = ['cursus', 'ponctuelle'] as const;
export type ProgramType = (typeof PROGRAM_TYPES)[number];

export const LESSON_KINDS = ['video', 'document', 'webinar', 'quiz', 'text', 'link'] as const;
export type LessonKind = (typeof LESSON_KINDS)[number];

export const LESSON_KIND_LABELS: Record<LessonKind, string> = {
  video: 'Cours vidéo',
  document: 'Document protégé',
  webinar: 'Classe virtuelle',
  quiz: 'Auto-évaluation',
  text: 'Lecture en ligne',
  link: 'Ressource externe',
};

export const ENROLLMENT_TRACKS = ['audit', 'certified'] as const;
export type EnrollmentTrack = (typeof ENROLLMENT_TRACKS)[number];

export const ENROLLMENT_STATUSES = ['active', 'blocked_payment', 'completed', 'archived'] as const;
export type EnrollmentStatus = (typeof ENROLLMENT_STATUSES)[number];

export const ADMISSION_STATUSES = ['pending', 'incomplete', 'validated', 'rejected'] as const;
export type AdmissionStatus = (typeof ADMISSION_STATUSES)[number];

export const DOCUMENT_TYPES = ['diplome', 'releves', 'identite', 'autre'] as const;
export type AdmissionDocumentType = (typeof DOCUMENT_TYPES)[number];

export const ADMISSION_DOCUMENT_LABELS: Record<AdmissionDocumentType, string> = {
  diplome: 'Dernier diplôme obtenu',
  releves: 'Relevés de notes certifiés',
  identite: 'Pièce d’identité en cours de validité',
  autre: 'Document complémentaire',
};

/** Chaque dossier doit contenir au moins une pièce de ces trois types. */
export const REQUIRED_ADMISSION_DOCUMENTS: readonly AdmissionDocumentType[] = ['diplome', 'releves', 'identite'];

export const CREDENTIAL_DOC_TYPES = ['diplome', 'certificat', 'attestation_assiduite'] as const;
export type CredentialDocType = (typeof CREDENTIAL_DOC_TYPES)[number];

export const CREDENTIAL_DOC_LABELS: Record<CredentialDocType, string> = {
  diplome: 'Diplôme Universitaire',
  certificat: 'Certificat Universitaire de Formation',
  attestation_assiduite: 'Attestation d’Assiduité Vérifiée',
};

export const VIDEO_QUALITIES = ['480p', '720p', '1080p'] as const;
export type VideoQuality = (typeof VIDEO_QUALITIES)[number];

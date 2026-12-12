export const ROLES = ['student', 'auditor', 'teacher', 'pedagogical_lead', 'finance', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export const ACADEMIC_STATUSES = ['prospect', 'candidat', 'etudiant_admis', 'auditeur', 'diplome'] as const;
export type AcademicStatus = (typeof ACADEMIC_STATUSES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  student: 'Étudiant',
  auditor: 'Auditeur',
  teacher: 'Enseignant',
  pedagogical_lead: 'Responsable pédagogique',
  finance: 'Service financier',
  admin: 'Administrateur',
};

export const ACADEMIC_STATUS_LABELS: Record<AcademicStatus, string> = {
  prospect: 'Prospect',
  candidat: 'Candidat en cours d’admission',
  etudiant_admis: 'Étudiant admis',
  auditeur: 'Auditeur',
  diplome: 'Diplômé',
};

import type { Role } from './roles.ts';

/**
 * Droits applicatifs. Une seule source de vérité : le serveur les vérifie sur chaque
 * endpoint, l'interface les utilise uniquement pour afficher ou masquer les actions.
 */
export const PERMISSIONS = [
  'catalog:manage',
  'courses:edit_own',
  'courses:edit_all',
  'students:read_own',
  'students:read_all',
  'attendance:read_own',
  'attendance:read_all',
  'grades:edit_own',
  'grades:edit_all',
  'exams:manage',
  'admissions:read',
  'admissions:decide',
  'finance:read',
  'finance:export',
  'finance:confirm_transfer',
  'enrollments:block',
  'certificates:issue',
  'certificates:revoke',
  'users:read',
  'users:manage',
  'settings:manage',
  'logs:security:read',
  'logs:email:read',
  'audit:read',
  'forum:moderate',
  'messaging:read_program',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const NONE: readonly Permission[] = [];

const TEACHER: readonly Permission[] = [
  'courses:edit_own',
  'students:read_own',
  'attendance:read_own',
  'grades:edit_own',
  'forum:moderate',
  'messaging:read_program',
];

const PEDAGOGICAL_LEAD: readonly Permission[] = [
  'catalog:manage',
  'courses:edit_own',
  'courses:edit_all',
  'students:read_own',
  'students:read_all',
  'attendance:read_own',
  'attendance:read_all',
  'grades:edit_own',
  'grades:edit_all',
  'exams:manage',
  'admissions:read',
  'admissions:decide',
  'certificates:issue',
  'users:read',
  'forum:moderate',
  'messaging:read_program',
];

const FINANCE: readonly Permission[] = [
  'finance:read',
  'finance:export',
  'finance:confirm_transfer',
  'enrollments:block',
];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  student: NONE,
  auditor: NONE,
  teacher: TEACHER,
  pedagogical_lead: PEDAGOGICAL_LEAD,
  finance: FINANCE,
  admin: PERMISSIONS,
};

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

/** Un rôle « propriétaire de tout » voit et agit sur tous les programmes. */
export function ownsAllPrograms(role: Role): boolean {
  return role === 'admin' || role === 'pedagogical_lead';
}

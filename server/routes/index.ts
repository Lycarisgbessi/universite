import type { Router } from 'express';
import type { ApiLimiters } from '../http/security.ts';
import type { RouteRecord } from '../http/router.ts';
import { mountAccountRoutes } from './account.ts';
import { mountAdminDashboardRoutes } from './admin-dashboard.ts';
import { mountAdminLogRoutes } from './admin-logs.ts';
import { mountAdminSettingsRoutes } from './admin-settings.ts';
import { mountAdminUserRoutes } from './admin-users.ts';
import { mountAdmissionRoutes } from './admissions.ts';
import { mountAttendanceRoutes } from './attendance.ts';
import { mountAuthRoutes } from './auth.ts';
import { mountEnrollmentRoutes } from './enrollments.ts';
import { mountExamRoutes } from './exams.ts';
import { mountFinanceRoutes } from './finance.ts';
import { mountForumRoutes } from './forum.ts';
import { mountLmsContentRoutes } from './lms-content.ts';
import { mountLmsRoutes } from './lms.ts';
import { mountPaymentRoutes } from './payments.ts';
import { mountProgramRoutes } from './programs.ts';
import { mountTeachingRoutes } from './teaching.ts';
import { mountUploadsRoutes } from './uploads.ts';
import { mountWebhookRoutes } from './webhooks.ts';

/**
 * Assemble toute l'API. Chaque domaine déclare ses routes avec leur chemin complet et leur
 * niveau d'accès : cette déclaration sert à la fois au branchement et à la documentation OpenAPI.
 */
export function mountApiRoutes(api: Router, records: RouteRecord[], limiters: ApiLimiters): void {
  // Limitations de débit par famille de routes ; les sondes de santé restent hors compteur.
  api.use('/api', limiters.global);
  api.use('/api/lms/attendance/sessions', limiters.presence);
  api.use('/api/auth', limiters.auth);
  api.use('/api/verify', limiters.publicVerify);
  api.use('/api/uploads', limiters.upload);
  api.use('/api/webhooks', limiters.webhook);

  mountAuthRoutes(api, records);
  mountProgramRoutes(api, records);
  mountAccountRoutes(api, records);
  mountEnrollmentRoutes(api, records);
  mountAdmissionRoutes(api, records);
  mountPaymentRoutes(api, records);
  mountFinanceRoutes(api, records);
  mountLmsRoutes(api, records);
  mountLmsContentRoutes(api, records);
  mountTeachingRoutes(api, records);
  mountForumRoutes(api, records);
  mountAttendanceRoutes(api, records);
  mountExamRoutes(api, records);
  mountAdminUserRoutes(api, records);
  mountAdminSettingsRoutes(api, records);
  mountAdminLogRoutes(api, records);
  mountAdminDashboardRoutes(api, records);
  mountUploadsRoutes(api, records);
  mountWebhookRoutes(api, records);
}

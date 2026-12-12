import type { AcademicStatus, Role } from '../../shared/roles.ts';

declare global {
  namespace Express {
    interface AuthUser {
      id: number;
      firstName: string;
      lastName: string;
      phone: string;
      email: string;
      role: Role;
      academicStatus: AcademicStatus;
      emailVerified: boolean;
      sessionId: number;
      csrfToken: string;
    }

    interface Request {
      /** Utilisateur authentifié, renseigné par le middleware requireAuth. */
      authUser?: AuthUser;
      /** Données validées par les schémas zod de chaque route. */
      validated: {
        body?: unknown;
        query?: unknown;
        params?: unknown;
      };
      /** Corps brut, utile à la vérification des signatures de webhook. */
      rawBody?: Buffer;
    }

    interface Locals {
      requestId: string;
    }
  }
}

export {};

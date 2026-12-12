import type { RequestHandler } from 'express';
import { z, type ZodType } from 'zod';
import { ApiError } from '../errors.ts';

// Messages de validation en français pour toute l'application.
z.config(z.locales.fr());

export type ValidationTarget = 'body' | 'query' | 'params';

export interface ValidationIssue {
  field: string;
  message: string;
}

export function toValidationIssues(error: z.ZodError, target: ValidationTarget): ValidationIssue[] {
  return error.issues.map((issue) => ({
    field: issue.path.length > 0 ? issue.path.join('.') : target,
    message: issue.message,
  }));
}

export function toApiError(error: z.ZodError, target: ValidationTarget): ApiError {
  const details = toValidationIssues(error, target);
  const summary = details.map((issue) => `${issue.field} : ${issue.message}`).join(' ; ');
  const first = details[0]?.message ?? 'Requête invalide.';
  return new ApiError(
    400,
    details.length === 1 ? first : `Requête invalide (${summary}).`,
    'VALIDATION_ERROR',
    details,
  );
}

/**
 * Valide une partie de la requête avec un schéma zod. En cas d'échec, répond en 400
 * avec le détail des champs en erreur ; sinon range les données typées dans req.validated.
 */
export function validate<T extends ZodType>(target: ValidationTarget, schema: T): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req[target]);
    if (!result.success) {
      next(toApiError(result.error, target));
      return;
    }
    req.validated = { ...req.validated, [target]: result.data };
    next();
  };
}

export const IdParams = z.object({ id: z.coerce.number().int().positive() });

export const SlugParams = z.object({ slug: z.string().min(1).max(200) });

export const PageQuery = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(20),
});

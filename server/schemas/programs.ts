import { z } from 'zod';
import { PROGRAM_TYPES } from '../../shared/catalog.ts';

const required = (max: number) => z.string().trim().min(1, 'Ce champ est obligatoire.').max(max);
const optional = (max: number) => z.string().trim().max(max);

export const PROGRAM_FORMATS = ['presentiel', 'en_ligne', 'hybride'] as const;

export const SemesterSchema = z.object({
  semester: required(60),
  focus: required(600),
  credits: z.number().int().min(0).max(240),
});

export const InternshipSchema = z.object({
  title: required(200),
  duration: required(120),
  requirement: required(300),
});

export const PracticalSchema = z.object({
  title: required(200),
  location: required(200),
  dates: required(120),
  supervisor: required(120),
});

/** Montant en francs guinéens : toujours un nombre entier positif. */
const AmountGnf = z.number({ error: 'Montant invalide.' }).int().min(0).max(200_000_000);

const ProgramFields = {
  code: z
    .string()
    .trim()
    .toUpperCase()
    .min(2, 'Le code doit comporter au moins 2 caractères.')
    .max(20)
    .regex(/^[A-Z0-9][A-Z0-9-]*$/, 'Code : lettres, chiffres et tirets uniquement (ex. ARC-L3).'),
  title: required(200),
  type: z.enum(PROGRAM_TYPES, { error: 'Type de formation invalide.' }),
  domain: required(100),
  level: required(100),
  format: z.enum(PROGRAM_FORMATS, { error: 'Format de formation invalide.' }),
  formatLabel: required(150),
  durationLabel: required(100),
  totalHours: z.number({ error: 'Durée invalide.' }).int().min(1).max(20_000),
  priceGnf: AmountGnf,
  applicationFeeGnf: AmountGnf,
  registrationFeeGnf: AmountGnf,
  auditEligible: z.boolean(),
  auditDays: z.number({ error: 'Durée invalide.' }).int().min(1).max(90),
  isPublished: z.boolean(),
  summary: required(2000),
  objectives: z.array(required(300)).max(30),
  semesters: z.array(SemesterSchema).max(30),
  internships: z.array(InternshipSchema).max(30),
  practicals: z.array(PracticalSchema).max(30),
  prerequisites: required(1000),
  scheduleLabel: required(200),
  minAttendancePercent: z.number({ error: 'Taux invalide.' }).int().min(0).max(100),
  teacherIds: z.array(z.number().int().positive()).max(12),
};

export const ProgramCreateSchema = z.object(ProgramFields);
export type ProgramCreateInput = z.infer<typeof ProgramCreateSchema>;

/** Toute modification est partielle : seuls les champs fournis sont appliqués. */
export const ProgramUpdateSchema = ProgramCreateSchema.partial().refine(
  (value) => Object.values(value).some((field) => field !== undefined),
  { error: 'Aucune modification fournie.', path: [] },
);
export type ProgramUpdateInput = z.infer<typeof ProgramUpdateSchema>;

export const CohortCreateSchema = z.object({
  label: required(80),
  startDate: z.iso.date('Date de début invalide (format AAAA-MM-JJ).'),
  applicationDeadline: z.iso.date('Date limite invalide (format AAAA-MM-JJ).').optional(),
});
export type CohortCreateInput = z.infer<typeof CohortCreateSchema>;

export const ProgramSlugParams = z.object({
  slug: z
    .string()
    .min(1)
    .max(120)
    .regex(/^[a-zA-Z0-9-]+$/, 'Identifiant de formation invalide.'),
});

export const IdParams = z.object({ id: z.coerce.number().int().positive() });

export const CATALOG_DURATIONS = ['courte', 'moyenne', 'longue'] as const;

export const CatalogQuerySchema = z.object({
  type: z.enum(PROGRAM_TYPES).optional(),
  format: z.enum(PROGRAM_FORMATS).optional(),
  domain: optional(100).min(1).optional(),
  level: optional(100).min(1).optional(),
  duration: z.enum(CATALOG_DURATIONS).optional(),
  auditOnly: z.enum(['1']).optional(),
  minPrice: z.coerce.number().int().min(0).optional(),
  maxPrice: z.coerce.number().int().min(0).optional(),
  q: optional(100).optional(),
  sort: z.enum(['relevance', 'price_asc', 'price_desc', 'title']).default('relevance'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type CatalogQuery = z.infer<typeof CatalogQuerySchema>;

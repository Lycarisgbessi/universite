import { z } from 'zod';

/**
 * Réglages métier modifiables depuis le back-office.
 * Une seule source de vérité : valeurs par défaut, bornes et types.
 */
/**
 * Paliers de relance, en jours avant l'échéance : de l'échéance la plus lointaine à la plus
 * proche, sans doublon. Un tableau vide coupe les relances.
 */
const reminderDays = (max: number) =>
  z
    .array(z.number().int().min(0).max(max))
    .refine((days) => days.every((day, index) => index === 0 || day < (days[index - 1] ?? 0)), {
      message: 'Les paliers de relance vont du plus lointain au plus proche, sans doublon (ex. : 14, 7).',
    });

/** Jalons d'échéance, en jours après l'inscription : du plus proche au plus lointain, sans doublon. */
const dueDays = z
  .array(z.number().int().min(0).max(365))
  .length(3, 'Trois jalons d’échéance sont requis.')
  .refine((days) => days.every((day, index) => index === 0 || day > (days[index - 1] ?? -1)), {
    message: 'Les jalons d’échéance vont du plus proche au plus lointain, sans doublon (ex. : 0, 45, 90).',
  });

const contactEmail = z
  .email('Adresse e-mail de contact invalide.')
  .max(160)
  .default('scolarite@universite-valmont.edu');

export const SettingsFieldsSchema = z.object({
  // Échéanciers
  installmentsDueDays: dueDays.default([0, 45, 90]),
  installmentGraceDays: z.number().int().min(0).max(90).default(7),
  installmentReminderDays: reminderDays(60).default([7, 3, 0]),

  // Voie d'audit
  auditDefaultDays: z.number().int().min(1).max(90).default(14),
  auditReminderDays: reminderDays(30).default([3, 1, 0]),

  // Examens
  examSummonDays: reminderDays(60).default([14, 7]),
  examRegistrationClosesHours: z.number().int().min(1).max(336).default(48),

  // Assiduité
  heartbeatIntervalSec: z.number().int().min(5).max(60).default(15),
  challengeIntervalMinSec: z.number().int().min(30).max(600).default(60),
  challengeIntervalMaxSec: z.number().int().min(30).max(900).default(180),
  attendanceCapturePolicy: z.enum(['anomaly', 'none', 'all']).default('anomaly'),
  captureRetentionDays: z.number().int().min(1).max(365).default(90),
  lessonWatchRatioPercent: z.number().int().min(50).max(100).default(80),

  // Sessions
  sessionIdleMinutes: z.number().int().min(5).max(1440).default(60),
  sessionMaxHours: z.number().int().min(1).max(168).default(12),
  sessionMaxActive: z.number().int().min(1).max(10).default(3),

  // Rétention et paiements
  logRetentionMonths: z.number().int().min(12).max(120).default(12),
  paymentOrderTtlMinutes: z.number().int().min(5).max(1440).default(30),
  certificateAutoIssue: z.boolean().default(true),

  // Établissement (en-têtes des documents, en-têtes et pieds de page des e-mails)
  organizationName: z.string().trim().min(1).max(120).default('Université Valmont'),
  organizationTagline: z.string().trim().max(120).default('Campus numérique Guinée'),
  contactEmail,
  contactPhone: z.string().trim().max(40).default(''),
  contactAddress: z.string().trim().max(300).default('Conakry, Guinée'),

  // Virement bancaire (instructions remises à l'étudiant)
  transferBeneficiary: z.string().trim().max(120).default('Université Valmont'),
  transferBankName: z.string().trim().max(120).default(''),
  transferBankAccount: z.string().trim().max(120).default(''),
});

export const SettingsSchema = SettingsFieldsSchema.refine(
  (s) => s.challengeIntervalMinSec < s.challengeIntervalMaxSec,
  {
    message: 'L’intervalle minimal de contrôle doit être inférieur à l’intervalle maximal.',
    path: ['challengeIntervalMaxSec'],
  },
).refine((s) => s.sessionIdleMinutes <= s.sessionMaxHours * 60, {
  message: 'L’expiration après inactivité ne peut dépasser la durée maximale d’une session.',
  path: ['sessionIdleMinutes'],
});

export type Settings = z.infer<typeof SettingsSchema>;
export type SettingsInput = z.input<typeof SettingsSchema>;

export const DEFAULT_SETTINGS: Settings = SettingsSchema.parse({});

/**
 * Formulaire de modification partielle. Chaque réglage y est validé comme dans le schéma
 * complet, mais jamais rempli par sa valeur par défaut : modifier un réglage ne touche
 * pas aux autres. Tout réglage inconnu est refusé.
 */
export const SettingsPatchSchema: z.ZodType<SettingsInput> = patchableOf(SettingsFieldsSchema.shape);
/** Réglages envoyés par un formulaire ; absents du formulaire, ils restent intacts. */
export type SettingsPatch = SettingsInput;

function patchableOf(shape: z.ZodRawShape): z.ZodType<SettingsInput> {
  const entries = Object.keys(shape).map((key) => {
    const field: z.ZodType = shape[key] as z.ZodType;
    return [key, z.optional(field instanceof z.ZodDefault ? field.removeDefault() : field)];
  });
  return z.strictObject(Object.fromEntries(entries)) as unknown as z.ZodType<SettingsInput>;
}

export const SETTING_GROUPS: Array<{ key: keyof Settings; label: string; group: string; unit?: string }> = [
  { key: 'installmentsDueDays', label: 'Jalons des échéances (jours)', group: 'Échéanciers' },
  { key: 'installmentGraceDays', label: 'Délai de grâce avant blocage', group: 'Échéanciers', unit: 'jours' },
  { key: 'installmentReminderDays', label: 'Relances avant échéance (jours)', group: 'Échéanciers' },
  { key: 'auditDefaultDays', label: 'Durée de la voie d’audit', group: 'Voie d’audit', unit: 'jours' },
  { key: 'auditReminderDays', label: 'Relances avant expiration (jours)', group: 'Voie d’audit' },
  { key: 'examSummonDays', label: 'Convocations avant l’examen (jours)', group: 'Examens' },
  {
    key: 'examRegistrationClosesHours',
    label: 'Clôture des inscriptions avant l’examen',
    group: 'Examens',
    unit: 'h',
  },
  { key: 'heartbeatIntervalSec', label: 'Intervalle des signaux de présence', group: 'Assiduité', unit: 's' },
  { key: 'challengeIntervalMinSec', label: 'Contrôles aléatoires : intervalle minimal', group: 'Assiduité', unit: 's' },
  { key: 'challengeIntervalMaxSec', label: 'Contrôles aléatoires : intervalle maximal', group: 'Assiduité', unit: 's' },
  {
    key: 'attendanceCapturePolicy',
    label: 'Conservation des images de contrôle',
    group: 'Assiduité',
  },
  { key: 'captureRetentionDays', label: 'Durée de conservation des images', group: 'Assiduité', unit: 'jours' },
  { key: 'lessonWatchRatioPercent', label: 'Suivi minimum pour valider une leçon', group: 'Assiduité', unit: '%' },
  { key: 'sessionIdleMinutes', label: 'Expiration après inactivité', group: 'Sessions', unit: 'min' },
  { key: 'sessionMaxHours', label: 'Durée maximale d’une session', group: 'Sessions', unit: 'h' },
  { key: 'sessionMaxActive', label: 'Appareils connectés simultanément', group: 'Sessions', unit: 'appareils' },
  { key: 'logRetentionMonths', label: 'Conservation des journaux', group: 'Sécurité et paiements', unit: 'mois' },
  {
    key: 'paymentOrderTtlMinutes',
    label: 'Durée de validité d’une commande',
    group: 'Sécurité et paiements',
    unit: 'min',
  },
  { key: 'certificateAutoIssue', label: 'Émission automatique des certificats', group: 'Sécurité et paiements' },
  { key: 'organizationName', label: 'Nom de l’établissement', group: 'Établissement' },
  { key: 'organizationTagline', label: 'Mention sous le nom (pieds de page)', group: 'Établissement' },
  { key: 'contactEmail', label: 'Adresse e-mail de contact', group: 'Établissement' },
  { key: 'contactPhone', label: 'Téléphone de contact', group: 'Établissement' },
  { key: 'contactAddress', label: 'Adresse postale', group: 'Établissement' },
  { key: 'transferBeneficiary', label: 'Bénéficiaire du virement', group: 'Établissement' },
  { key: 'transferBankName', label: 'Banque de l’établissement', group: 'Établissement' },
  { key: 'transferBankAccount', label: 'RIB ou IBAN de l’établissement', group: 'Établissement' },
];

export const CAPTURE_POLICY_LABELS: Record<Settings['attendanceCapturePolicy'], string> = {
  anomaly: 'Uniquement en cas d’anomalie',
  none: 'Aucune image conservée',
  all: 'Toutes les images de contrôle',
};

/** Nature de chaque réglage, pour que l'interface propose le bon champ et borne la saisie. */
export type SettingValueType = 'integer' | 'integerList' | 'boolean' | 'enum' | 'text' | 'email';

export interface SettingValueTypeSpec {
  type: SettingValueType;
  min?: number;
  max?: number;
  /** Pour une liste : nombre exact d'éléments (aucun s'il est libre). */
  length?: number;
  options?: ReadonlyArray<{ value: string; label: string }>;
}

const integer = (min: number, max: number): SettingValueTypeSpec => ({ type: 'integer', min, max });

export const SETTING_FIELD_TYPES: Record<keyof Settings, SettingValueTypeSpec> = {
  installmentsDueDays: { type: 'integerList', min: 0, max: 365, length: 3 },
  installmentGraceDays: integer(0, 90),
  installmentReminderDays: { type: 'integerList', min: 0, max: 60 },
  auditDefaultDays: integer(1, 90),
  auditReminderDays: { type: 'integerList', min: 0, max: 30 },
  examSummonDays: { type: 'integerList', min: 0, max: 60 },
  examRegistrationClosesHours: integer(1, 336),
  heartbeatIntervalSec: integer(5, 60),
  challengeIntervalMinSec: integer(30, 600),
  challengeIntervalMaxSec: integer(30, 900),
  attendanceCapturePolicy: {
    type: 'enum',
    options: (Object.keys(CAPTURE_POLICY_LABELS) as Settings['attendanceCapturePolicy'][]).map((value) => ({
      value,
      label: CAPTURE_POLICY_LABELS[value],
    })),
  },
  captureRetentionDays: integer(1, 365),
  lessonWatchRatioPercent: integer(50, 100),
  sessionIdleMinutes: integer(5, 1440),
  sessionMaxHours: integer(1, 168),
  sessionMaxActive: integer(1, 10),
  logRetentionMonths: integer(12, 120),
  paymentOrderTtlMinutes: integer(5, 1440),
  certificateAutoIssue: { type: 'boolean' },
  organizationName: { type: 'text', max: 120 },
  organizationTagline: { type: 'text', max: 120 },
  contactEmail: { type: 'email', max: 160 },
  contactPhone: { type: 'text', max: 40 },
  contactAddress: { type: 'text', max: 300 },
  transferBeneficiary: { type: 'text', max: 120 },
  transferBankName: { type: 'text', max: 120 },
  transferBankAccount: { type: 'text', max: 120 },
};

/** Un réglage par entrée du formulaire, avec sa nature : l'interface n'a rien à deviner. */
export const SETTING_FORM: Array<(typeof SETTING_GROUPS)[number] & { value: SettingValueTypeSpec }> =
  SETTING_GROUPS.map((entry) => ({ ...entry, value: SETTING_FIELD_TYPES[entry.key] }));

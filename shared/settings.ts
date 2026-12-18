import { z } from 'zod';

/**
 * Réglages métier modifiables depuis le back-office.
 * Une seule source de vérité : valeurs par défaut, bornes et types.
 */
export const SettingsSchema = z
  .object({
    // Échéanciers
    installmentsDueDays: z.array(z.number().int().min(0).max(365)).length(3).default([0, 45, 90]),
    installmentGraceDays: z.number().int().min(0).max(90).default(7),
    installmentReminderDays: z.array(z.number().int().min(0).max(60)).default([7, 3, 0]),

    // Voie d'audit
    auditDefaultDays: z.number().int().min(1).max(90).default(14),
    auditReminderDays: z.array(z.number().int().min(0).max(30)).default([3, 1, 0]),

    // Examens
    examSummonDays: z.array(z.number().int().min(0).max(60)).default([14, 7]),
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

    // Établissement (en-têtes des documents, pieds de page des e-mails)
    organizationName: z.string().trim().min(1).max(120).default('Université Valmont'),
    contactEmail: z.string().trim().max(160).default('scolarite@universite-valmont.edu'),
    contactPhone: z.string().trim().max(40).default(''),
    contactAddress: z.string().trim().max(300).default('Conakry, Guinée'),

    // Virement bancaire (instructions remises à l'étudiant)
    transferBeneficiary: z.string().trim().max(120).default('Université Valmont'),
    transferBankName: z.string().trim().max(120).default(''),
    transferBankAccount: z.string().trim().max(120).default(''),
  })
  .refine((s) => s.challengeIntervalMinSec < s.challengeIntervalMaxSec, {
    message: 'L’intervalle minimal de contrôle doit être inférieur à l’intervalle maximal.',
    path: ['challengeIntervalMaxSec'],
  });

export type Settings = z.infer<typeof SettingsSchema>;
export type SettingsInput = z.input<typeof SettingsSchema>;

export const DEFAULT_SETTINGS: Settings = SettingsSchema.parse({});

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

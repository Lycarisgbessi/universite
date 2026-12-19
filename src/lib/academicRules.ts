/**
 * Pont de migration : les règles métier vivent dans le dossier partagé (le serveur les
 * lit aussi). Les vues pas encore adaptées importent les anciens noms ici ; chaque
 * adaptation retire le pont au profit de l'import direct depuis @shared.
 */
export {
  formatCurrencyGnf as formatCurrencyXof,
  formatPaymentMethodLabel,
  validateInternationalPhone,
  validatePasswordPolicy,
  formatScoreOutOf20,
} from '../../shared/academicRules.ts';
export type { PaymentMethod } from '../../shared/payments.ts';
export type { ProgramType } from '../../shared/catalog.ts';

import { DEFAULT_SETTINGS, type Settings } from '../../shared/settings.ts';

/**
 * Identité de l'établissement telle que les réglages la fixent : nom, mention, contact.
 * Tout ce qui s'affiche hors de l'écran — en-têtes et pieds de page d'e-mails, documents
 * PDF — la lit ici, jamais en dur : l'établissement qui déploie la plateforme y met son nom.
 */

export interface Brand {
  name: string;
  tagline: string;
  contactEmail: string;
}

type BrandSettings = Pick<Settings, 'organizationName' | 'organizationTagline' | 'contactEmail'>;

const brandOf = (settings: BrandSettings): Brand => ({
  name: settings.organizationName.trim(),
  tagline: settings.organizationTagline.trim(),
  contactEmail: settings.contactEmail.trim(),
});

let current: Brand = brandOf(DEFAULT_SETTINGS);

export function brand(): Brand {
  return current;
}

/** Applique l'identité d'un jeu de réglages ; à chaque (re)chargement des réglages. */
export function applyBrand(settings: BrandSettings): void {
  current = brandOf(settings);
}

export function resetBrand(): void {
  current = brandOf(DEFAULT_SETTINGS);
}

/** Nom et mention, tels qu'ils signent un message : « Université Valmont — Campus numérique Guinée ». */
export function brandSignature(value: Brand = current): string {
  return value.tagline ? `${value.name} — ${value.tagline}` : value.name;
}

import { z } from 'zod';

// Briques de validation partagées par plusieurs domaines.

/** Identifiant interne strict : un nombre entier positif, jamais converti depuis du texte. */
export const PositiveId = z.number({ error: 'Identifiant invalide.' }).int().positive();

/**
 * Clé publique d'une commande de paiement : tirage aléatoire de 128 bits.
 * Elle sert de référence au prestataire et à l'étudiant, sans exposer de numéro de suite.
 */
export const PUBLIC_ID_PATTERN = /^[A-Za-z0-9_-]{16,32}$/;

export const PublicIdParams = z.object({
  publicId: z.string().regex(PUBLIC_ID_PATTERN, 'Référence de commande invalide.'),
});

/** Identifiant d'URL nommé « programId » : entier positif, converti depuis le segment du chemin. */
export const ProgramIdParams = z.object({
  programId: z.coerce.number().int().positive(),
});

export const required = (max: number) => z.string().trim().min(1, 'Ce champ est obligatoire.').max(max);

export const optional = (max: number) => z.string().trim().max(max);

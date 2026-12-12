import { z } from 'zod';
import { PositiveId } from './common.ts';

/** Retour à la ligne et tabulation admis ; les autres caractères de contrôle sont refusés. */
function hasControlCharacters(value: string): boolean {
  return [...value].some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 && character !== '\n' && character !== '\r' && character !== '\t';
  });
}

const forumText = (label: string, max: number) =>
  z
    .string()
    .trim()
    .min(2, `${label} trop court.`)
    .max(max, `${label} trop long (${max} caractères au maximum).`)
    .refine((value) => !hasControlCharacters(value), 'Certains caractères ne sont pas autorisés.');

export const ThreadCreateSchema = z
  .object({
    title: forumText('Titre', 120),
    body: forumText('Message', 5000),
  })
  .strict();
export type ThreadCreateInput = z.infer<typeof ThreadCreateSchema>;

export const PostCreateSchema = z
  .object({
    body: forumText('Message', 5000),
    /** Message auquel il est répondu (dans la même discussion). */
    parentId: PositiveId.optional(),
  })
  .strict();
export type PostCreateInput = z.infer<typeof PostCreateSchema>;

export const PostEditSchema = z.object({ body: forumText('Message', 5000) }).strict();
export type PostEditInput = z.infer<typeof PostEditSchema>;

export const ThreadModerationSchema = z
  .object({
    pinned: z.boolean().optional(),
    locked: z.boolean().optional(),
  })
  .strict()
  .refine((value) => value.pinned !== undefined || value.locked !== undefined, {
    error: 'Aucune modification fournie.',
    path: [],
  });
export type ThreadModerationInput = z.infer<typeof ThreadModerationSchema>;

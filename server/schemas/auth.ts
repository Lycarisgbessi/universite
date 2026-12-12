import { z } from 'zod';
import { validatePasswordPolicy, validateInternationalPhone } from '../../shared/academicRules.ts';
import type { AcademicStatus, Role } from '../../shared/roles.ts';

export const EmailSchema = z.email('Adresse e-mail invalide.').transform((value) => value.trim().toLowerCase());

const phoneMessage = 'Numéro de téléphone invalide. Format international requis (ex. +224 622 45 18 90).';

export const PhoneSchema = z.string().trim().refine(validateInternationalPhone, phoneMessage);

export const PasswordSchema = z
  .string()
  .min(1, 'Mot de passe requis.')
  .max(128)
  .refine(
    (value) => validatePasswordPolicy(value).valid,
    'Le mot de passe doit comporter au moins 12 caractères, avec majuscule, minuscule, chiffre et caractère spécial, et ne doit pas être un mot de passe courant.',
  );

export const RegisterSchema = z.object({
  firstName: z.string().trim().min(1, 'Prénom requis.').max(80),
  lastName: z.string().trim().min(1, 'Nom requis.').max(80),
  phone: PhoneSchema,
  email: EmailSchema,
  password: PasswordSchema,
  accountIntent: z.enum(['student', 'auditor']).default('student'),
  consentWebcamRgpd: z.literal(true, {
    error: 'Le consentement au contrôle d’assiduité par webcam est obligatoire pour s’inscrire.',
  }),
});
export type RegisterInput = z.infer<typeof RegisterSchema>;

export const LoginSchema = z.object({
  email: EmailSchema,
  password: z.string().min(1, 'Mot de passe requis.').max(128),
});
export type LoginInput = z.infer<typeof LoginSchema>;

export const VerifyOtpSchema = z.object({
  email: EmailSchema,
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Le code doit comporter exactement 6 chiffres.'),
  purpose: z.enum(['register', 'login_2fa']),
});
export type VerifyOtpInput = z.infer<typeof VerifyOtpSchema>;

export const ResendOtpSchema = z.object({
  email: EmailSchema,
  purpose: z.enum(['register', 'login_2fa', 'password_reset']),
});

export const ForgotPasswordSchema = z.object({ email: EmailSchema });

export const ResetPasswordSchema = z.object({
  email: EmailSchema,
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Le code doit comporter exactement 6 chiffres.'),
  newPassword: PasswordSchema,
});
export type ResetPasswordInput = z.infer<typeof ResetPasswordSchema>;

/** Profil public d'un utilisateur, tel que renvoyé par l'API. */
export interface UserDto {
  id: number;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  role: Role;
  academicStatus: AcademicStatus;
  emailVerified: boolean;
  isActive: boolean;
  createdAt?: string;
}

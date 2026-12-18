import type { LessonKind } from '../catalog.ts';

/**
 * Contenu pédagogique : éditeur des enseignants, streaming signé, SCORM, webinaires,
 * messagerie avec l'équipe pédagogique. Tout ce qui se diffuse l'est à un titulaire
 * identifié, avec un filigrane à son nom.
 */

// ---------------------------------------------------------------------------
// Éditeur (portail enseignant)
// ---------------------------------------------------------------------------

export interface TeachingModuleDto {
  id: number;
  programId: number;
  orderIndex: number;
  title: string;
  description: string;
  sequentialUnlock: boolean;
  scormPackageId: number | null;
  lessons: TeachingLessonDto[];
}

export interface TeachingLessonDto {
  id: number;
  moduleId: number;
  orderIndex: number;
  title: string;
  kind: LessonKind;
  durationMinutes: number;
  auditAccessible: boolean;
  status: 'draft' | 'published';
  contentBody: string;
  documentTitle: string | null;
  hasVideo: boolean;
  hasDocument: boolean;
  externalUrl: string | null;
  webinarDate: string | null;
  quizQuestionCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface TeachingProgramDto {
  program: { id: number; code: string; title: string; type: string };
  modules: TeachingModuleDto[];
  orphanLessons: TeachingLessonDto[];
}

// ---------------------------------------------------------------------------
// Streaming signé
// ---------------------------------------------------------------------------

/** Billet de diffusion : URL signée à durée de vie courte, avec filigrane du titulaire. */
export interface StreamTicketDto {
  url: string;
  expiresAt: string;
  /** Texte superposé par le lecteur : identité du titulaire de la session. */
  watermark: string;
}

// ---------------------------------------------------------------------------
// SCORM
// ---------------------------------------------------------------------------

export interface ScormPackageDto {
  id: number;
  programId: number;
  title: string;
  version: '1.2' | '2004';
  originalName: string;
  launchUrl: string;
  itemCount: number;
  moduleId: number | null;
  uploadedBy: number | null;
  createdAt: string;
}

export interface ScormAttemptDto {
  packageId: number;
  userId: number;
  studentName: string;
  status: string;
  scorePercent: number | null;
  lastAccessAt: string;
}

/** Ce que le lecteur SCORM lit et écrit, restreint aux clés du modèle attendu. */
export interface ScormRuntimeDto {
  status: string;
  scorePercent: number | null;
  runtime: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Webinaires
// ---------------------------------------------------------------------------

export type WebinarStatus = 'scheduled' | 'live' | 'completed' | 'cancelled';

export interface WebinarDto {
  id: number;
  programId: number;
  moduleId: number | null;
  title: string;
  description: string;
  startsAt: string;
  durationMinutes: number;
  joinUrl: string;
  status: WebinarStatus;
  hasRecording: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Webinaire vu d'un inscrit : l'adresse de connexion n'apparaît qu'à l'approche de la séance. */
export interface StudentWebinarDto {
  id: number;
  title: string;
  description: string;
  startsAt: string;
  durationMinutes: number;
  status: WebinarStatus;
  /** Adresse de connexion, révélée un quart d'heure avant la séance. */
  joinUrl: string | null;
  joinOpensAt: string;
  recording: StreamTicketDto | null;
}

// ---------------------------------------------------------------------------
// Messagerie
// ---------------------------------------------------------------------------

export interface MessageDto {
  id: number;
  senderId: number;
  senderName: string;
  senderIsStaff: boolean;
  body: string;
  readAt: string | null;
  createdAt: string;
}

export interface ConversationDto {
  programId: number;
  programTitle: string;
  programCode: string;
  studentId: number;
  studentName: string;
  studentEmail: string;
  lastMessageAt: string;
  unreadCount: number;
}

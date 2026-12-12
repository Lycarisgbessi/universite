import type { AdmissionDocumentType, AdmissionStatus } from '../catalog.ts';

/** Dossier d'admission à un cursus diplômant, tel que l'API le renvoie. */

export type AdmissionDocumentStatus = 'pending' | 'valid' | 'rejected';

export interface AdmissionDocumentDto {
  id: number;
  docType: AdmissionDocumentType;
  status: AdmissionDocumentStatus;
  fileName: string;
  reviewComment: string | null;
  uploadedAt: string;
  reviewedAt: string | null;
}

export interface AdmissionDto {
  id: number;
  programId: number;
  programTitle: string;
  programCode: string;
  programSlug: string;
  status: AdmissionStatus;
  motivationNote: string;
  reviewerComment: string | null;
  applicationFeeGnf: number;
  applicationFeePaid: boolean;
  registrationFeeGnf: number;
  registrationFeePaid: boolean;
  documents: AdmissionDocumentDto[];
  /** Types de pièces encore manquants pour que le dossier soit complet. */
  missingDocumentTypes: AdmissionDocumentType[];
  createdAt: string;
  reviewedAt: string | null;
}

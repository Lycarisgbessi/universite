import type { PaymentMethod, ProgramType } from './lib/academicRules';

export interface UserProfile {
  id: number;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  role: 'student' | 'auditor' | 'teacher' | 'pedagogical_lead' | 'finance' | 'admin';
  academicStatus: string;
  emailVerified?: boolean;
  consentWebcamRgpd?: boolean;
}

export interface ProgramItem {
  id: number;
  code: string;
  slug: string;
  title: string;
  type: ProgramType;
  domain: string;
  level: string;
  formatLabel: string;
  durationLabel: string;
  totalHours: number;
  priceXof: number;
  applicationFeeXof: number;
  registrationFeeXof: number;
  auditEligible: boolean;
  auditDays: number;
  isPublished: boolean;
  imageUrl: string | null;
  summary: string;
  objectives: string[];
  semesters: Array<{ semester: string; focus: string; credits: number }>;
  internships: Array<{ title: string; duration: string; requirement: string }>;
  practicals: Array<{ title: string; location: string; dates: string; supervisor: string }>;
  prerequisites: string;
  scheduleLabel: string;
  teacherId: number | null;
  teacherName: string;
  minAttendancePercent: number;
}

export interface LessonSummary {
  id: number;
  moduleId?: number;
  title: string;
  kind: 'video' | 'document' | 'webinar' | 'quiz';
  durationMinutes: number;
  auditAccessible: boolean;
  lockedReason?: string | null;
  contentBody?: string;
  documentTitle?: string | null;
  webinarDate?: string | null;
  quiz?: Array<{
    id: string;
    question: string;
    options: string[];
    correctIndex: number;
    explanation: string;
  }> | null;
}

export interface ModuleItem {
  id: number;
  orderIndex: number;
  title: string;
  description: string;
  sequentialUnlock: boolean;
  scormManifestRef: string | null;
  lessons: LessonSummary[];
}

export interface AdmissionRecord {
  id: number;
  programId: number;
  programTitle: string;
  programCode: string;
  programSlug: string;
  status: 'pending' | 'validated' | 'rejected';
  documents: Array<{ type: string; filename: string; verified?: boolean }>;
  applicationFeePaid: boolean;
  registrationFeePaid: boolean;
  priceXof: number;
  applicationFeeXof: number;
  registrationFeeXof: number;
  motivationNote: string;
  reviewerComment: string | null;
  createdAt: string;
}

export interface InstallmentRecord {
  id: number;
  index: number;
  label: string;
  amountXof: number;
  dueDate: string;
  status: 'paid' | 'pending' | 'overdue';
  paidAt: string | null;
}

export interface EnrollmentRecord {
  id: number;
  programId: number;
  programTitle: string;
  programCode: string;
  programSlug: string;
  programType: ProgramType;
  priceXof: number;
  totalHours: number;
  minAttendancePercent: number;
  track: 'audit' | 'certified';
  status: 'active' | 'expired' | 'blocked_payment' | 'completed';
  auditInfo: {
    isActive: boolean;
    isExpired: boolean;
    daysRemaining: number;
    expiresAtIso: string;
  } | null;
  paymentPlan: 'full' | 'installments';
  progressPercent: number;
  webcamAttendancePercent: number;
  completedLessonIds: number[];
  installments: InstallmentRecord[];
}

export interface PaymentRecord {
  id: number;
  receiptNumber: string;
  programTitle: string;
  purpose: string;
  method: PaymentMethod;
  amountXof: number;
  status: string;
  referenceCode: string;
  payerAccount: string;
  createdAt: string;
}

export interface ExamRegistrationRecord {
  id: number;
  examTitle: string;
  programTitle: string;
  sessionDate: string;
  locationCampus: string;
  roomNumber: string;
  supervisorName: string;
  attendanceSigned: boolean;
  scoreOutOf20: number | null;
  teacherComment: string | null;
  validatedByAdmin: boolean;
}

export interface CertificateRecord {
  id?: number;
  certificateNumber: string;
  holderName?: string;
  programTitle: string;
  programCode: string;
  programLevel?: string;
  docType: 'diplome' | 'certificat' | 'attestation_assiduite';
  issuedAt: string;
  mention: string | null;
  finalScore: number | null;
  totalHours: number;
  attendanceRate: number;
  signatureHmac: string;
  status: string;
}

export interface PersonalOverview {
  user: UserProfile;
  admissions: AdmissionRecord[];
  enrollments: EnrollmentRecord[];
  payments: PaymentRecord[];
  examRegistrations: ExamRegistrationRecord[];
  certificates: CertificateRecord[];
}

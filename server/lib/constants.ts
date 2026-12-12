export const CURRENCY = 'GNF';

/** Code à usage unique. */
export const OTP_TTL_MINUTES = 10;
export const OTP_MAX_ATTEMPTS_PER_CODE = 5;
export const OTP_RATE_LIMIT_MAX = 3;
export const OTP_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

/** Verrouillage progressif du compte. */
export const ACCOUNT_LOCKOUT_FAILURES = 5;

/** Jetons de flux vidéo signés. */
export const STREAM_TOKEN_TTL_SECONDS = 600;

/** Tailles maximales de versement (octets). */
export const UPLOAD_LIMITS = {
  admissionDocument: 5 * 1024 * 1024,
  programImage: 5 * 1024 * 1024,
  lessonDocument: 50 * 1024 * 1024,
  video: 2 * 1024 * 1024 * 1024,
  scormPackage: 200 * 1024 * 1024,
  transferProof: 5 * 1024 * 1024,
  attendanceCapture: 200 * 1024,
} as const;

export const SESSION_COOKIE_NAME = 'valmont_session';
export const CSRF_HEADER = 'x-csrf-token';

/** Chemins exclusés de la vérification CSRF : ils s'authentifient par signature de prestataire. */
export const CSRF_EXEMPT_PREFIXES = ['/api/webhooks/'];

export const RENDITIONS = [
  { name: '480p', height: 480, bitrate: '1200k', audioBitrate: '96k' },
  { name: '720p', height: 720, bitrate: '2800k', audioBitrate: '128k' },
  { name: '1080p', height: 1080, bitrate: '5200k', audioBitrate: '160k' },
] as const;

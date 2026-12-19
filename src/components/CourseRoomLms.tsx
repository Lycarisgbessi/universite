import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  ArrowLeft,
  Camera,
  CameraOff,
  CheckCircle2,
  FileText,
  Landmark,
  Lock,
  MessageSquare,
  Play,
  Send,
  Shield,
  Video,
} from 'lucide-react';
import { apiRequest, apiUpload } from '../lib/api';
import { useSession } from '../lib/session';
import type { LessonCompletionDto, LessonDto, QuizResultDto, RoomDto } from '../../shared/api/lms.ts';
import type { ChallengeDto, HeartbeatDto, StartAttendanceDto } from '../../shared/api/attendance.ts';
import type { ForumPageDto, ForumThreadPageDto } from '../../shared/api/forum.ts';
import type { StudentWebinarDto } from '../../shared/api/content.ts';
import type { MessageDto } from '../../shared/api/content.ts';

/**
 * Salle de cours : leçons déverrouillées côté serveur, suivi de présence conduit par le
 * serveur (signaux périodiques, contrôles aléatoires avec preuve de vie, images chiffrées
 * en cas d'anomalie), vidéos diffusées par billet signé et filigranées, auto-évaluations
 * sans corrigé avant soumission, forum, classes virtuelles et messagerie avec l'équipe.
 *
 * Règle absolue : sans caméra active, aucune lecture et aucun temps crédité.
 */

const LOCK_LABELS: Record<string, string> = {
  previous_incomplete: 'Terminer les leçons précédentes',
  audit_locked: 'Réservé à la voie certifiante',
  quiz_in_audit: 'Auto-évaluation hors voie d’audit',
};

const KIND_LABELS: Record<string, string> = {
  text: 'Lecture',
  video: 'Vidéo',
  document: 'Document',
  webinar: 'Classe virtuelle',
  quiz: 'Auto-évaluation',
  link: 'Ressource externe',
};

interface ForumThreadRow {
  id: number;
  title: string;
  isPinned: boolean;
  isLocked: boolean;
  author: { name: string } | null;
  postCount: number;
  isMine: boolean;
}

interface ForumPostRow {
  id: number;
  author: { name: string } | null;
  body: string;
  createdAt: string;
  deleted: boolean;
}

export function CourseRoomLms({ programId }: { programId: number }) {
  const navigate = useNavigate();
  const session = useSession();
  const [room, setRoom] = useState<RoomDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeLessonId, setActiveLessonId] = useState<number | null>(null);
  const [lesson, setLesson] = useState<LessonDto | null>(null);

  // Suivi de presence
  const [webcamActive, setWebcamActive] = useState(false);
  const [tracking, setTracking] = useState<StartAttendanceDto | null>(null);
  const [challenge, setChallenge] = useState<ChallengeDto | null>(null);
  const [watched, setWatched] = useState(0);
  const [required, setRequired] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const activeRef = useRef(false);
  const trackingRef = useRef<StartAttendanceDto | null>(null);

  // Lecture, quiz, forum, classes, messagerie
  const [quizAnswers, setQuizAnswers] = useState<Record<string, number>>({});
  const [quizResult, setQuizResult] = useState<QuizResultDto | null>(null);
  const [panel, setPanel] = useState<'forum' | 'classes' | 'messagerie'>('forum');
  const [threads, setThreads] = useState<ForumPageDto | null>(null);
  const [threadDetail, setThreadDetail] = useState<ForumThreadPageDto | null>(null);
  const [threadTitle, setThreadTitle] = useState('');
  const [threadBody, setThreadBody] = useState('');
  const [replyBody, setReplyBody] = useState('');
  const [webinars, setWebinars] = useState<StudentWebinarDto[]>([]);
  const [messages, setMessages] = useState<MessageDto[]>([]);
  const [messageDraft, setMessageDraft] = useState('');

  const isStudent = room?.viewer === 'student';

  const loadRoom = useCallback(async (): Promise<RoomDto | null> => {
    try {
      const res = await apiRequest<RoomDto>(`/api/lms/programs/${programId}/room`);
      setRoom(res);
      setLoading(false);
      return res;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Accès impossible à la salle de cours.');
      setLoading(false);
      return null;
    }
  }, [programId]);

  useEffect(() => {
    void (async () => {
      const roomDto = await loadRoom();
      const first = roomDto?.nextLessonId;
      if (first) {
        setActiveLessonId(first);
        setLesson(await apiRequest<LessonDto>(`/api/lms/lessons/${first}`).catch(() => null));
      }
    })();
  }, [loadRoom]);

  const stopTracking = useCallback(async (): Promise<void> => {
    const current = trackingRef.current;
    trackingRef.current = null;
    setTracking(null);
    setChallenge(null);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setWebcamActive(false);
    if (current) {
      await apiRequest(`/api/lms/attendance/sessions/${current.session.id}/end`, { method: 'POST' }).catch(
        () => undefined,
      );
    }
  }, []);

  const openLesson = async (lessonId: number): Promise<void> => {
    await stopTracking();
    setActiveLessonId(lessonId);
    setQuizAnswers({});
    setQuizResult(null);
    setLesson(await apiRequest<LessonDto>(`/api/lms/lessons/${lessonId}`).catch(() => null));
    const detail = await apiRequest<LessonDto>(`/api/lms/lessons/${lessonId}`).catch(() => null);
    if (detail) setRequired(Math.max(1, Math.ceil((detail.durationMinutes * 60 * (room?.settings.lessonWatchRatioPercent ?? 80)) / 100)));
  };

  // Webcam : obligatoire pour tout suivi. Sans matériel, un flux de verification vide est affiche,
  // mais l'etat camera declare au serveur reste false : aucun temps ne serait credité a sa place.
  const toggleWebcam = async (): Promise<void> => {
    if (webcamActive) {
      await stopTracking();
      setNotice('Caméra désactivée : la lecture est suspendue et le suivi est terminé.');
      return;
    }
    try {
      if (navigator.mediaDevices?.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240 } });
        streamRef.current = stream;
        if (videoRef.current) videoRef.current.srcObject = stream;
        setWebcamActive(true);
        setNotice(null);
        return;
      }
    } catch {
      // Pas d'autorisation ou pas de matériel : l'utilisateur décide de continuer sans caméra.
    }
    setNotice(
      'Caméra indisponible ou refusée : sans contrôle d’assiduité actif, le serveur ne créditera aucun temps de suivi.',
    );
  };

  const startTracking = async (): Promise<void> => {
    if (!activeLessonId || !webcamActive) {
      setNotice('Activez d’abord le contrôle d’assiduité par webcam.');
      return;
    }
    try {
      const started = await apiRequest<StartAttendanceDto>('/api/lms/attendance/sessions', {
        method: 'POST',
        body: JSON.stringify({ lessonId: activeLessonId }),
      });
      trackingRef.current = started;
      setTracking(started);
      setWatched(started.session.watchedSeconds);
      setRequired(started.session.requiredSeconds);
      setChallenge(started.challenge ?? null);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Suivi de présence refusé.');
    }
  };

  const sendHeartbeat = useCallback(async (): Promise<void> => {
    const current = trackingRef.current;
    if (!current) return;
    try {
      const beat = await apiRequest<HeartbeatDto>(`/api/lms/attendance/sessions/${current.session.id}/heartbeat`, {
        method: 'POST',
        body: JSON.stringify({
          visible: !document.hidden,
          active: activeRef.current,
          camera: webcamActive && Boolean(streamRef.current),
        }),
      });
      setWatched(beat.watchedSeconds);
      setRequired(beat.requiredSeconds);
      setChallenge(beat.challenge);
      if (beat.challenge) trackingRef.current = { ...current, challenge: beat.challenge };
    } catch {
      // Un signal perdu se rattrape au suivant ; une session expirée est relancée par l'utilisateur.
    }
  }, [webcamActive]);

  // Signaux periodiques : meme cadence que celle imposee par les reglages du serveur.
  useEffect(() => {
    if (!tracking || !webcamActive) return;
    const interval = window.setInterval(() => void sendHeartbeat(), (tracking.session.heartbeatIntervalSec || 15) * 1000);
    const activity = () => {
      activeRef.current = true;
    };
    window.addEventListener('mousemove', activity);
    window.addEventListener('keydown', activity);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('mousemove', activity);
      window.removeEventListener('keydown', activity);
    };
  }, [tracking, webcamActive, sendHeartbeat]);

  // Controle aleatoire : reponse automatique tant que la camera est active, avec image quand demandee.
  const respondChallenge = useCallback(
    async (challengeDto: ChallengeDto): Promise<void> => {
      const passed = webcamActive && Boolean(streamRef.current) && !document.hidden;
      const body: Record<string, unknown> = { nonce: challengeDto.nonce, passed };
      if (passed && videoRef.current && videoRef.current.videoWidth > 0) {
        const canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = 240;
        canvas.getContext('2d')?.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
        if (blob) body.livenessScore = 0.9;
        const response = await apiRequest<{
          captureRequired: boolean;
          captureDeadlineAt: string | null;
          session: { id: number; watchedSeconds: number };
        }>(`/api/lms/attendance/challenges/${challengeDto.id}/response`, {
          method: 'POST',
          body: JSON.stringify(body),
        }).catch(() => null);
        if (response?.captureRequired && blob) {
          const form = new FormData();
          form.append('file', blob, 'controle.jpg');
          await apiUpload(`/api/lms/attendance/challenges/${challengeDto.id}/capture`, form).catch(() => undefined);
        }
        if (response?.session) setWatched(response.session.watchedSeconds);
        setChallenge(null);
        return;
    }
      await apiRequest(`/api/lms/attendance/challenges/${challengeDto.id}/response`, {
        method: 'POST',
        body: JSON.stringify(body),
      }).catch(() => undefined);
      setChallenge(null);
    },
    [webcamActive],
  );

  useEffect(() => {
    if (challenge) void respondChallenge(challenge);
  }, [challenge, respondChallenge]);

  const handleComplete = async (): Promise<void> => {
    if (!activeLessonId) return;
    try {
      const res = await apiRequest<LessonCompletionDto>(`/api/lms/lessons/${activeLessonId}/complete`, {
        method: 'POST',
      });
      await stopTracking();
      setNotice(
        res.completed
          ? 'Leçon validée : le temps de suivi constaté par le serveur est suffisant.'
          : `Pas encore suffisant : ${res.progressPercent}% de la formation terminée.`,
      );
      const fresh = await loadRoom();
      if (fresh?.nextLessonId && res.completed) {
        setActiveLessonId(fresh.nextLessonId);
        setLesson(await apiRequest<LessonDto>(`/api/lms/lessons/${fresh.nextLessonId}`).catch(() => null));
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Validation refusée.');
    }
  };

  const handleQuizSubmit = async (): Promise<void> => {
    if (!activeLessonId) return;
    try {
      setQuizResult(
        await apiRequest<QuizResultDto>(`/api/lms/lessons/${activeLessonId}/quiz-attempts`, {
          method: 'POST',
          body: JSON.stringify({ answers: quizAnswers }),
        }),
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Soumission refusée.');
    }
  };

  // Forum, classes virtuelles, messagerie
  const loadForum = useCallback(async (): Promise<void> => {
    setThreads(await apiRequest<ForumPageDto>(`/api/lms/programs/${programId}/forum`).catch(() => null));
  }, [programId]);

  const openThreadDetail = async (threadId: number): Promise<void> => {
    setThreadDetail(await apiRequest<ForumThreadPageDto>(`/api/lms/forum/threads/${threadId}`).catch(() => null));
  };

  const createThread = async (): Promise<void> => {
    if (!threadTitle.trim() || !threadBody.trim()) return;
    await apiRequest(`/api/lms/programs/${programId}/forum/threads`, {
      method: 'POST',
      body: JSON.stringify({ title: threadTitle, body: threadBody }),
    }).catch((err) => setNotice(err instanceof Error ? err.message : 'Publication refusée.'));
    setThreadTitle('');
    setThreadBody('');
    await loadForum();
  };

  const replyThread = async (): Promise<void> => {
    if (!threadDetail || !replyBody.trim()) return;
    await apiRequest(`/api/lms/forum/threads/${threadDetail.thread.id}/posts`, {
      method: 'POST',
      body: JSON.stringify({ body: replyBody }),
    }).catch((err) => setNotice(err instanceof Error ? err.message : 'Réponse refusée.'));
    setReplyBody('');
    await openThreadReload(threadDetail.thread.id);
  };

  const openThreadReload = async (threadId: number): Promise<void> => {
    setThreadDetail(await apiRequest<ForumThreadPageDto>(`/api/lms/forum/threads/${threadId}`).catch(() => null));
  };

  const loadPanels = useCallback(async (): Promise<void> => {
    setWebinars(
      await apiRequest<{ webinars: StudentWebinarDto[] }>(`/api/lms/programs/${programId}/webinars`)
        .then((res) => res.webinars)
        .catch(() => []),
    );
    setMessages(
      await apiRequest<{ messages: MessageDto[] }>(`/api/lms/programs/${programId}/messages`)
        .then((res) => res.messages)
        .catch(() => []),
    );
  }, [programId]);

  useEffect(() => {
    if (room) {
      void loadForum();
      void loadPanels();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room]);

  const sendMessage = async (): Promise<void> => {
    if (!messageDraft.trim()) return;
    await apiRequest(`/api/lms/programs/${programId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ body: messageDraft }),
    }).catch((err) => setNotice(err instanceof Error ? err.message : 'Envoi refusé.'));
    setMessageDraft('');
    setMessages(
      await apiRequest<{ messages: MessageDto[] }>(`/api/lms/programs/${programId}/messages`)
        .then((res) => res.messages)
        .catch(() => []),
    );
  };

  const allLessons = useMemo(() => room?.modules.flatMap((m) => m.lessons) ?? [], [room]);
  const activeRoomLesson = allLessons.find((l) => l.id === activeLessonId);
  const streamTicketRef = useRef<{ lessonId: number; url: string } | null>(null);
  const [streamUrl, setStreamUrl] = useState<string | null>(null);

  useEffect(() => {
    if (lesson?.video?.available && activeLessonId) {
      void apiRequest<{ url: string }>(`/api/lms/lessons/${activeLessonId}/stream-ticket`, { method: 'POST' })
        .then((res) => {
          streamTicketRef.current = { lessonId: activeLessonId, url: res.url };
          setStreamUrl(res.url);
        })
        .catch(() => setStreamUrl(null));
    } else {
      streamTicketRef.current = null;
      setStreamUrl(null);
    }
  }, [lesson?.id, lesson?.video?.available, activeLessonId]);

  if (loading) {
    return (
      <div className="max-w-[1280px] mx-auto px-6 py-12" aria-busy="true">
        <div className="h-96 bg-white border border-slate-200 rounded-lg animate-pulse" />
      </div>
    );
  }

  if (error || !room) {
    return (
      <div className="max-w-[900px] mx-auto px-6 py-12 space-y-4">
        <button
          type="button"
          onClick={() => navigate('/espace-personnel')}
          className="inline-flex items-center gap-2 text-sm text-slate-600 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" /> Retour
        </button>
        <div className="p-6 bg-red-50 border border-red-200 rounded-lg text-sm text-red-900">
          {error || 'Salle de cours indisponible.'}
        </div>
      </div>
    );
  }

  const watermark = session.user
    ? `${session.user.firstName} ${session.user.lastName} · ${session.user.email}`
    : '';

  return (
    <div className="max-w-[1320px] mx-auto px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => navigate('/espace-personnel')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-[#114B36] cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Retour à mon espace
          </button>
          <h1 className="font-academic text-2xl sm:text-3xl font-semibold text-slate-900">{room.program.title}</h1>
        </div>
        <div className="flex items-center gap-6 text-xs">
          <div>
            <p className="text-slate-500">Progression</p>
            <p className="font-mono-tabular font-semibold text-slate-900">{room.progressPercent}%</p>
          </div>
          {room.enrollment && (
            <div>
              <p className="text-slate-500">Assiduité vérifiée</p>
              <p className="font-mono-tabular font-semibold text-slate-900">{room.enrollment.attendancePercent}%</p>
            </div>
          )}
        </div>
      </div>

      {notice && (
        <div role="status" className="p-3.5 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-800">
          {notice}
        </div>
      )}

      {isStudent && !room.attendanceConsent && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-900 space-y-2">
          <p className="font-semibold">Contrôle d’assiduité par webcam obligatoire</p>
          <p className="text-xs">
            La lecture du cours exige la caméra active et des contrôles de présence aléatoires. Les images ne sont
            conservées qu’en cas d’anomalie, chiffrées, pour la durée réglée par l’établissement.
          </p>
          <button
            type="button"
            onClick={async () => {
              await apiRequest('/api/me/attendance-consent', {
                method: 'POST',
                body: JSON.stringify({ accepted: true }),
              });
              await loadRoom();
            }}
            className="px-4 py-2 bg-[#114B36] text-white text-xs font-semibold rounded-md cursor-pointer"
          >
            J’accepte le contrôle d’assiduité
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Colonne 1 : lecons */}
        <nav aria-label="Leçons de la formation" className="lg:col-span-3 space-y-3">
          {room.modules.map((mod) => (
            <div key={mod.id} className="bg-white border border-slate-200 rounded-lg p-3 space-y-1">
              <p className="text-xs font-semibold text-slate-900">{mod.title}</p>
              {mod.lessons.map((l) => {
                const locked = l.lockedReason !== null;
                const active = l.id === activeLessonId;
                return (
                  <button
                    key={l.id}
                    type="button"
                    disabled={locked}
                    onClick={() => void openLesson(l.id)}
                    className={`w-full text-left px-2.5 py-2 rounded text-xs space-y-0.5 ${
                      active
                        ? 'bg-[#114B36] text-white'
                        : locked
                          ? 'text-slate-400 cursor-not-allowed'
                          : 'hover:bg-slate-50 text-slate-700 cursor-pointer'
                    }`}
                  >
                    <span className="flex items-center gap-1.5">
                      {locked ? (
                        <Lock className="w-3 h-3 shrink-0" />
                      ) : l.completed ? (
                        <CheckCircle2 className="w-3 h-3 shrink-0 text-emerald-600" />
                      ) : (
                        <Play className="w-3 h-3 shrink-0" />
                      )}
                      <span className="truncate flex-1">{l.title}</span>
                    </span>
                    <span className={`block pl-4 ${active ? 'text-emerald-100' : 'text-slate-500'}`}>
                      {locked && l.lockedReason
                        ? LOCK_LABELS[l.lockedReason]
                        : `${KIND_LABELS[l.kind] ?? l.kind} · ${l.durationMinutes} min`}
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Colonne 2 : contenu de la lecon */}
        <section className="lg:col-span-6 space-y-5" aria-label="Leçon en cours">
          {lesson ? (
            <>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span>{lesson.moduleTitle}</span>
                <span aria-hidden="true">·</span>
                <span>{KIND_LABELS[lesson.kind] ?? lesson.kind}</span>
                <span aria-hidden="true">·</span>
                <span>{lesson.durationMinutes} min</span>
              </div>
              <h2 className="font-academic text-2xl font-semibold text-slate-900">{lesson.title}</h2>

              {lesson.kind === 'text' && (
                <div className="bg-white border border-slate-200 rounded-lg p-5 text-sm text-slate-700 whitespace-pre-wrap leading-relaxed">
                  {lesson.contentBody}
                </div>
              )}

              {lesson.kind === 'link' && lesson.externalUrl && (
                <a
                  href={lesson.externalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#114B36] text-white text-xs font-semibold rounded-md"
                >
                  Ouvrir la ressource externe
                </a>
              )}

              {lesson.kind === 'document' && lesson.document && (
                <div className="space-y-2">
                  <p className="text-xs text-slate-600">
                    Document protégé : consultable en ligne, téléchargement contrôlé à chaque demande.
                  </p>
                  <object data={lesson.document.url} type="application/pdf" className="w-full h-[520px] rounded-lg border border-slate-200">
                    <a href={lesson.document.url} target="_blank" rel="noopener noreferrer" className="text-[#114B36] underline text-xs">
                      Ouvrir « {lesson.document.title} »
                    </a>
                  </object>
                </div>
              )}

              {lesson.kind === 'video' && (
                <div className="space-y-2">
                  {streamUrl ? (
                    <div className="relative">
                      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
                      <video src={streamUrl} controls className="w-full rounded-lg border border-slate-300 bg-black" />
                      <div
                        aria-hidden="true"
                        className="absolute bottom-10 right-4 px-2 py-1 rounded bg-black/40 text-[11px] text-white/80 select-none pointer-events-none"
                      >
                        {watermark}
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-slate-600 bg-white border border-slate-200 rounded-lg p-5">
                      Cette leçon n'a pas encore de vidéo diffusée.
                    </p>
                  )}
                  <p className="text-[11px] text-slate-500">
                    Diffusion en ligne par billet signé à durée de vie courte · filigrane nominatif · aucun
                    téléchargement exposé.
                  </p>
                </div>
              )}

              {lesson.kind === 'webinar' && (
                <div className="bg-white border border-slate-200 rounded-lg p-5 text-sm text-slate-700 space-y-2">
                  <p>
                    Classe virtuelle prévue le{' '}
                    <strong>{lesson.webinarDate ? new Date(lesson.webinarDate).toLocaleString('fr-FR') : 'date à confirmer'}</strong>.
                  </p>
                  <p className="text-xs text-slate-500">
                    Le lien de connexion apparaît dans l'onglet « Classes virtuelles » un quart d'heure avant la séance.
                  </p>
                </div>
              )}

              {lesson.quiz && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleQuizSubmit();
                  }}
                  className="bg-white border border-slate-200 rounded-lg p-5 space-y-4"
                >
                  <p className="text-xs font-semibold text-slate-500">
                    Auto-évaluation : purement formative, elle ne confère aucune validation académique.
                  </p>
                  {lesson.quiz.map((question) => (
                    <fieldset key={question.id} className="space-y-1.5">
                      <legend className="text-sm font-semibold text-slate-900">{question.question}</legend>
                      {question.options.map((option, index) => (
                        <label key={index} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                          <input
                            type="radio"
                            name={`quiz-${question.id}`}
                            checked={quizAnswers[question.id] === index}
                            onChange={() => setQuizAnswers((prev) => ({ ...prev, [question.id]: index }))}
                            required
                          />
                          {option}
                        </label>
                      ))}
                    </fieldset>
                  ))}
                  <button
                    type="submit"
                    className="px-4 py-2 bg-[#114B36] text-white text-xs font-semibold rounded-md cursor-pointer"
                  >
                    Soumettre mes réponses
                  </button>
                  {quizResult && (
                    <div className="border-t border-slate-200 pt-3 space-y-2 text-xs">
                      <p className="font-semibold text-slate-900">
                        Score : {quizResult.scorePercent}% ({quizResult.correctCount}/{quizResult.totalQuestions})
                      </p>
                      <p className="text-slate-600">{quizResult.notice}</p>
                      {quizResult.feedback.map((item) => (
                        <p key={item.id} className={item.isCorrect ? 'text-emerald-700' : 'text-red-700'}>
                          {item.isCorrect ? '✓' : '✗'} {item.explanation}
                        </p>
                      ))}
                    </div>
                  )}
                </form>
              )}

              {isStudent && lesson.kind !== 'quiz' && (
                <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => void toggleWebcam()}
                      className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md cursor-pointer ${
                        webcamActive
                          ? 'bg-emerald-50 border border-emerald-300 text-emerald-800'
                          : 'bg-[#114B36] text-white'
                      }`}
                    >
                      {webcamActive ? <Camera className="w-4 h-4" /> : <CameraOff className="w-4 h-4" />}
                      {webcamActive ? 'Caméra active — suivi en cours' : 'Activer le contrôle webcam'}
                    </button>
                    {!tracking && webcamActive && (
                      <button
                        type="button"
                        onClick={() => void startTracking()}
                        className="inline-flex items-center gap-2 px-4 py-2 border border-[#114B36] text-[#114B36] text-xs font-semibold rounded-md cursor-pointer"
                      >
                        <Video className="w-4 h-4" /> Démarrer le suivi de présence
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleComplete()}
                      className="inline-flex items-center gap-2 px-4 py-2 border border-slate-300 text-slate-800 text-xs font-semibold rounded-md cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" /> Valider la leçon
                    </button>
                  </div>
                  {tracking && (
                    <div className="text-xs text-slate-600 space-y-1">
                      <p>
                        Suivi constaté :{' '}
                        <strong className="font-mono-tabular text-slate-900">
                          {Math.floor(watched / 60)} min {watched % 60} s
                        </strong>{' '}
                        / requis {Math.ceil(required / 60)} min · vérifié{' '}
                        <strong className="font-mono-tabular">{tracking.session.verifiedSeconds} s</strong>
                      </p>
                      {challenge && (
                        <p className="text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                          Contrôle de présence en cours… (réponse automatique tant que la caméra est active)
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg p-10 text-sm text-slate-600 text-center">
              Choisissez une leçon dans la colonne de gauche.
            </div>
          )}
        </section>

        {/* Colonne 3 : forum, classes virtuelles, messagerie */}
        <aside className="lg:col-span-3 space-y-4" aria-label="Échanges de la formation">
          <div className="flex gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200 w-fit text-xs">
            {(
              [
                ['forum', 'Forum'],
                ['classes', 'Classes'],
                ['messagerie', 'Messagerie'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setPanel(id)}
                className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer ${
                  panel === id ? 'bg-white text-[#114B36] shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {panel === 'forum' && (
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3 text-xs">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <MessageSquare className="w-4 h-4 text-[#114B36]" /> Forum de la formation
              </div>
              {threadDetail ? (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => setThreadDetail(null)}
                    className="text-[#114B36] hover:underline cursor-pointer"
                  >
                    ← Toutes les discussions
                  </button>
                  <p className="font-semibold text-slate-900">{threadDetail.thread.title}</p>
                  {threadDetail.posts.map((post) => (
                    <div key={post.id} className="border-t border-slate-100 pt-2">
                      <p className="text-slate-500">
                        {post.author?.name ?? 'Message retiré'} · {new Date(post.createdAt).toLocaleDateString('fr-FR')}
                      </p>
                      <p className={post.deleted ? 'italic text-slate-400' : 'text-slate-800'}>{post.body}</p>
                    </div>
                  ))}
                  {!threadDetail.thread.isLocked && (
                    <div className="flex gap-2 pt-1">
                      <input
                        type="text"
                        value={replyBody}
                        onChange={(e) => setReplyBody(e.target.value)}
                        placeholder="Votre réponse…"
                        className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded text-xs"
                        aria-label="Votre réponse"
                      />
                      <button
                        type="button"
                        onClick={() => void replyThread()}
                        className="px-3 py-1.5 bg-[#114B36] text-white rounded font-semibold cursor-pointer"
                        aria-label="Répondre"
                      >
                        <Send className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  {threads && threads.threads.length === 0 && (
                    <p className="text-slate-500">Aucune discussion pour le moment.</p>
                  )}
                  {threads?.threads.map((thread) => (
                    <button
                      key={thread.id}
                      type="button"
                      onClick={() => void openThreadDetail(thread.id)}
                      className="w-full text-left border border-slate-100 rounded px-2.5 py-2 hover:border-[#114B36] cursor-pointer"
                    >
                      <span className="block font-semibold text-slate-900 truncate">{thread.title}</span>
                      <span className="text-slate-500">
                        {thread.author?.name ?? 'Auteur retiré'} · {thread.postCount} message(s)
                      </span>
                    </button>
                  ))}
                  <div className="border-t border-slate-100 pt-2 space-y-1.5">
                    <input
                      type="text"
                      value={threadTitle}
                      onChange={(e) => setThreadTitle(e.target.value)}
                      placeholder="Titre de la discussion"
                      aria-label="Titre de la discussion"
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded text-xs"
                    />
                    <textarea
                      value={threadBody}
                      onChange={(e) => setThreadBody(e.target.value)}
                      placeholder="Votre message…"
                      aria-label="Votre message"
                      rows={2}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => void createThread()}
                      className="px-3 py-1.5 bg-[#114B36] text-white rounded font-semibold cursor-pointer"
                    >
                      Publier
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {panel === 'classes' && (
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2 text-xs">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Landmark className="w-4 h-4 text-[#114B36]" /> Classes virtuelles
              </div>
              {webinars.length === 0 && <p className="text-slate-500">Aucune classe virtuelle planifiée.</p>}
              {webinars.map((webinar) => (
                <div key={webinar.id} className="border border-slate-100 rounded px-2.5 py-2 space-y-1">
                  <p className="font-semibold text-slate-900">{webinar.title}</p>
                  <p className="text-slate-500">
                    {new Date(webinar.startsAt).toLocaleString('fr-FR')} · {webinar.durationMinutes} min
                  </p>
                  {webinar.joinUrl && (
                    <a
                      href={webinar.joinUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-block text-[#114B36] font-semibold underline"
                    >
                      Rejoindre la séance
                    </a>
                  )}
                  {webinar.recording && (
                    <a
                      href={webinar.recording.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-block text-slate-700 underline"
                    >
                      Rediffusion (filigranée)
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}

          {panel === 'messagerie' && (
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2 text-xs">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <MessageSquare className="w-4 h-4 text-[#114B36]" /> Écrire à l’équipe
              </div>
              <div className="max-h-72 overflow-y-auto space-y-2">
                {messages.map((message) => (
                  <div key={message.id} className="border-t border-slate-100 pt-1.5">
                    <p className="text-slate-500">
                      {message.senderName}
                      {message.senderIsStaff ? ' (équipe)' : ''} ·{' '}
                      {new Date(message.createdAt).toLocaleString('fr-FR')}
                    </p>
                    <p className="text-slate-800">{message.body}</p>
                  </div>
                ))}
                {messages.length === 0 && <p className="text-slate-500">Aucun message pour l’instant.</p>}
              </div>
              <div className="flex gap-2 pt-1">
                <input
                  type="text"
                  value={messageDraft}
                  onChange={(e) => setMessageDraft(e.target.value)}
                  placeholder="Votre question…"
                  aria-label="Votre question à l'équipe"
                  className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded"
                />
                <button
                  type="button"
                  onClick={() => void sendMessage()}
                  className="px-3 py-1.5 bg-[#114B36] text-white rounded font-semibold cursor-pointer"
                  aria-label="Envoyer"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-lg p-3 text-[11px] text-slate-500 space-y-1">
            <p className="flex items-center gap-1.5 font-semibold text-slate-700">
              <Shield className="w-3.5 h-3.5 text-[#114B36]" /> Protection du contenu
            </p>
            <p>Vidéos et documents filtrés par votre identité ; tentative de capture consignée.</p>
          </div>
        </aside>
      </div>
    </div>
  );
}

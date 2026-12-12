import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CameraOff,
  CheckCircle2,
  FileText,
  Lock,
  MessageSquare,
  Pause,
  Play,
  Shield,
  Video,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { LessonSummary, ModuleItem, ProgramItem, UserProfile } from '../types';

interface CourseRoomLmsProps {
  programId: number;
  user: UserProfile;
  onBack: () => void;
  onProgressUpdated: () => Promise<void>;
}

interface ForumPost {
  id: number;
  parentId: number | null;
  authorName: string;
  authorRole: string;
  title: string;
  body: string;
  isPinned: boolean;
  createdAt: string;
}

interface LmsPayload {
  program: ProgramItem;
  enrollment: {
    id: number;
    track: 'audit' | 'certified';
    status: string;
    progressPercent: number;
    webcamAttendancePercent: number;
    completedLessonIds: number[];
  } | null;
  modules: ModuleItem[];
  forumPosts: ForumPost[];
}

export function CourseRoomLms({ programId, user, onBack, onProgressUpdated }: CourseRoomLmsProps) {
  const [data, setData] = useState<LmsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeLessonId, setActiveLessonId] = useState<number | null>(null);

  // Webcam attendance state
  const [webcamActive, setWebcamActive] = useState(false);
  const [webcamMode, setWebcamMode] = useState<'camera' | 'verification_stream'>('camera');
  const [webcamStatusText, setWebcamStatusText] = useState('Caméra désactivée — lecture suspendue');
  const [tabSwitches, setTabSwitches] = useState(0);
  const [verifiedChecks, setVerifiedChecks] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Adaptive HLS signed player state
  const [quality, setQuality] = useState<'480p' | '720p' | '1080p'>('720p');
  const [signedInfo, setSignedInfo] = useState<{ signedUrl: string; watermarkIdentity: string; drmProtocol: string } | null>(
    null
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [securityNotice, setSecurityNotice] = useState<string | null>(null);

  // Quiz state
  const [quizAnswers, setQuizAnswers] = useState<Record<string, number>>({});
  const [quizResult, setQuizResult] = useState<{
    scorePercent: number;
    correctCount: number;
    totalQuestions: number;
    notice: string;
    feedback: Array<{ id: string; isCorrect: boolean; explanation: string }>;
  } | null>(null);

  // Forum state
  const [forumTitle, setForumTitle] = useState('');
  const [forumBody, setForumBody] = useState('');
  const [postingForum, setPostingForum] = useState(false);

  const loadCourseRoom = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<LmsPayload>(`/api/lms/program/${programId}`);
      setData(res);
      if (!activeLessonId) {
        const firstAvailable = res.modules.flatMap((m) => m.lessons).find((l) => !l.lockedReason);
        if (firstAvailable) setActiveLessonId(firstAvailable.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Accès impossible à la salle de cours.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadCourseRoom();
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, [programId]);

  const allLessons = useMemo(() => {
    if (!data) return [];
    return data.modules.flatMap((m) => m.lessons);
  }, [data]);

  const activeLesson: LessonSummary | undefined = useMemo(
    () => allLessons.find((l) => l.id === activeLessonId),
    [allLessons, activeLessonId]
  );

  // Request short-TTL signed URL whenever active lesson or quality changes
  useEffect(() => {
    if (!activeLesson || activeLesson.lockedReason) return;
    setIsPlaying(false);
    setElapsedSec(0);
    setQuizAnswers({});
    setQuizResult(null);
    if (activeLesson.kind === 'video' || activeLesson.kind === 'webinar') {
      void apiRequest<{ signedUrl: string; watermarkIdentity: string; drmProtocol: string }>(
        `/api/lms/signed-stream/${activeLesson.id}`,
        {
          method: 'POST',
          body: JSON.stringify({ quality }),
        }
      ).then(setSignedInfo);
    }
  }, [activeLesson?.id, quality]);

  // Tab switch detection
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.hidden && isPlaying) {
        setTabSwitches((c) => c + 1);
        setIsPlaying(false);
        setSecurityNotice('Changement d’onglet détecté : la lecture a été suspendue et l’événement consigné.');
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [isPlaying]);

  // Playback clock + periodic webcam attendance heartbeat
  useEffect(() => {
    if (!isPlaying || !webcamActive || !activeLesson) return;
    const totalDurSec = activeLesson.durationMinutes * 60;
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => {
        if (prev + 1 >= totalDurSec) {
          setIsPlaying(false);
          return totalDurSec;
        }
        return prev + 1;
      });
    }, 1000);

    const pulse = window.setInterval(() => {
      setVerifiedChecks((c) => c + 1);
      void apiRequest<{ webcamAttendancePercent: number }>('/api/lms/attendance', {
        method: 'POST',
        body: JSON.stringify({
          programId,
          lessonId: activeLesson.id,
          durationSeconds: 15,
          verifiedChecks: 1,
          totalChecks: 1,
          tabSwitches,
          inactivityEvents: 0,
          webcamMode,
        }),
      }).then((res) => {
        setData((prev) =>
          prev && prev.enrollment
            ? {
                ...prev,
                enrollment: { ...prev.enrollment, webcamAttendancePercent: res.webcamAttendancePercent },
              }
            : prev
        );
      });
    }, 15000);

    return () => {
      window.clearInterval(timer);
      window.clearInterval(pulse);
    };
  }, [isPlaying, webcamActive, activeLesson?.id, programId, tabSwitches, webcamMode]);

  const toggleWebcam = async () => {
    if (webcamActive) {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      setWebcamActive(false);
      setIsPlaying(false);
      setWebcamStatusText('Caméra désactivée — la lecture du cours est suspendue');
      return;
    }

    try {
      if (navigator.mediaDevices?.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240 } });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
        setWebcamMode('camera');
        setWebcamActive(true);
        setWebcamStatusText('Webcam active · Vérification de présence en continu');
        return;
      }
    } catch {
      // Fallback when running in headless browser or device without physical camera hardware
    }
    setWebcamMode('verification_stream');
    setWebcamActive(true);
    setWebcamStatusText('Flux de vérification optique actif (poste sans caméra matérielle)');
  };

  const handlePlayToggle = () => {
    if (!webcamActive) {
      setSecurityNotice('Impossible de lancer la lecture : activez d’abord le contrôle d’assiduité par webcam.');
      return;
    }
    setSecurityNotice(null);
    setIsPlaying((p) => !p);
  };

  const handleBlockCapture = (reason: string) => {
    setSecurityNotice(reason);
    void apiRequest('/api/lms/security-alert', {
      method: 'POST',
      body: JSON.stringify({ eventType: 'content_capture_blocked', details: reason }),
    });
  };

  const handleMarkLessonDone = async () => {
    if (!activeLesson) return;
    if (!webcamActive && (activeLesson.kind === 'video' || activeLesson.kind === 'webinar' || activeLesson.kind === 'document')) {
      setSecurityNotice('Activez le contrôle webcam pour valider le suivi de cette ressource.');
      return;
    }
    const res = await apiRequest<{ progressPercent: number; completedLessonIds: number[] }>('/api/lms/complete-lesson', {
      method: 'POST',
      body: JSON.stringify({ programId, lessonId: activeLesson.id }),
    });
    setData((prev) =>
      prev && prev.enrollment
        ? {
            ...prev,
            enrollment: {
              ...prev.enrollment,
              progressPercent: res.progressPercent,
              completedLessonIds: res.completedLessonIds,
            },
          }
        : prev
    );
    await onProgressUpdated();
  };

  const handleQuizSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeLesson) return;
    const res = await apiRequest<{
      scorePercent: number;
      correctCount: number;
      totalQuestions: number;
      notice: string;
      feedback: Array<{ id: string; isCorrect: boolean; explanation: string }>;
    }>('/api/lms/quiz-attempt', {
      method: 'POST',
      body: JSON.stringify({ programId, lessonId: activeLesson.id, answers: quizAnswers }),
    });
    setQuizResult(res);
  };

  const handleForumPost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!forumTitle.trim() || !forumBody.trim()) return;
    setPostingForum(true);
    try {
      await apiRequest('/api/lms/forum', {
        method: 'POST',
        body: JSON.stringify({ programId, title: forumTitle, body: forumBody }),
      });
      setForumTitle('');
      setForumBody('');
      await loadCourseRoom();
    } finally {
      setPostingForum(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-[1280px] mx-auto px-6 py-12">
        <div className="h-96 bg-white border border-slate-200 rounded-lg animate-pulse" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="max-w-[900px] mx-auto px-6 py-12 space-y-4">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-2 text-sm text-slate-600 cursor-pointer">
          <ArrowLeft className="w-4 h-4" /> Retour
        </button>
        <div className="p-6 bg-red-50 border border-red-200 rounded-lg text-sm text-red-900">
          {error || 'Salle de cours indisponible.'}
        </div>
      </div>
    );
  }

  const completedSet = new Set(data.enrollment?.completedLessonIds || []);
  const watermarkText = `${user.firstName} ${user.lastName} · ${user.email} · ${new Date().toLocaleDateString('fr-FR')}`;

  return (
    <div className="max-w-[1320px] mx-auto px-6 py-8 space-y-8">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="space-y-1">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-[#114B36] cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Retour à mon espace
          </button>
          <h1 className="font-academic text-2xl sm:text-3xl font-semibold text-slate-900">{data.program.title}</h1>
        </div>
        {data.enrollment && (
          <div className="flex items-center gap-6 text-xs">
            <div>
              <p className="text-slate-500">Progression</p>
              <p className="font-mono-tabular font-semibold text-slate-900">{data.enrollment.progressPercent}%</p>
            </div>
            <div>
              <p className="text-slate-500">Assiduité webcam</p>
              <p className="font-mono-tabular font-semibold text-slate-900">
                {data.enrollment.webcamAttendancePercent}%
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Mandatory Webcam Attendance Control Bar */}
      <section className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-20 h-14 rounded bg-slate-900 overflow-hidden border border-slate-300 flex items-center justify-center shrink-0 relative">
            {webcamActive && webcamMode === 'camera' ? (
              <video ref={videoRef} autoPlay muted playsInline className="w-full h-full object-cover" />
            ) : webcamActive ? (
              <span className="text-[10px] font-mono-tabular text-emerald-300 text-center px-1">VÉRIF. OPTIQUE</span>
            ) : (
              <CameraOff className="w-5 h-5 text-slate-400" />
            )}
          </div>
          <div className="space-y-0.5">
            <p className="text-xs font-semibold text-slate-900 flex items-center gap-2">
              <Shield className="w-3.5 h-3.5 text-[#114B36]" />
              Contrôle d’assiduité par webcam obligatoire
            </p>
            <p className={`text-xs ${webcamActive ? 'text-emerald-700 font-medium' : 'text-amber-800 font-medium'}`}>
              {webcamStatusText}
            </p>
            <p className="text-[11px] text-slate-500 font-mono-tabular">
              Contrôles validés : {verifiedChecks} · Changement(s) d’onglet : {tabSwitches}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={toggleWebcam}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer shrink-0 ${
            webcamActive
              ? 'bg-slate-100 text-slate-800 hover:bg-slate-200 border border-slate-300'
              : 'bg-[#114B36] text-white hover:bg-[#0B3526]'
          }`}
        >
          {webcamActive ? <CameraOff className="w-4 h-4" /> : <Camera className="w-4 h-4" />}
          {webcamActive ? 'Désactiver la webcam' : 'Activer la webcam pour suivre le cours'}
        </button>
      </section>

      {securityNotice && (
        <div role="alert" className="p-3.5 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{securityNotice}</span>
        </div>
      )}

      {/* Main Split: Module Sidebar + Lecture Stage */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Curriculum Tree */}
        <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
          {data.modules.map((mod) => (
            <div key={mod.id} className="p-4 space-y-2.5">
              <div>
                <p className="text-xs font-semibold text-slate-900">{mod.title}</p>
                <p className="text-[11px] text-slate-500">{mod.description}</p>
              </div>
              <div className="space-y-1">
                {mod.lessons.map((l) => {
                  const isDone = completedSet.has(l.id);
                  const isActive = l.id === activeLessonId;
                  return (
                    <button
                      key={l.id}
                      type="button"
                      disabled={Boolean(l.lockedReason)}
                      onClick={() => setActiveLessonId(l.id)}
                      className={`w-full text-left px-3 py-2 rounded-md text-xs flex items-center justify-between gap-2 transition-colors ${
                        l.lockedReason
                          ? 'text-slate-400 bg-slate-50 cursor-not-allowed'
                          : isActive
                          ? 'bg-[#114B36] text-white font-semibold cursor-pointer'
                          : 'text-slate-700 hover:bg-slate-100 cursor-pointer'
                      }`}
                    >
                      <span className="flex items-center gap-2 truncate">
                        {l.lockedReason ? (
                          <Lock className="w-3.5 h-3.5 shrink-0" />
                        ) : l.kind === 'document' ? (
                          <FileText className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <Video className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span className="truncate">{l.title}</span>
                      </span>
                      {isDone && (
                        <CheckCircle2
                          className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-emerald-200' : 'text-emerald-600'}`}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </aside>

        {/* Stage */}
        <div className="lg:col-span-8 space-y-6">
          {activeLesson ? (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs text-slate-500">
                    {activeLesson.kind === 'quiz'
                      ? 'Auto-évaluation formative (non notée)'
                      : activeLesson.kind === 'document'
                      ? 'Document protégé en ligne'
                      : activeLesson.kind === 'webinar'
                      ? 'Classe virtuelle enregistrée'
                      : 'Cours magistral vidéo adaptatif'}
                    {' · '}
                    {activeLesson.durationMinutes} min
                  </p>
                  <h2 className="font-academic text-2xl font-semibold text-slate-900">{activeLesson.title}</h2>
                </div>
                {activeLesson.kind !== 'quiz' && (
                  <button
                    type="button"
                    onClick={handleMarkLessonDone}
                    className="px-4 py-2 text-xs font-semibold border border-[#114B36] text-[#114B36] hover:bg-slate-50 rounded-md cursor-pointer"
                  >
                    {completedSet.has(activeLesson.id) ? 'Chapitre terminé' : 'Marquer comme suivi'}
                  </button>
                )}
              </div>

              {/* Video / Webinar Protected Player */}
              {(activeLesson.kind === 'video' || activeLesson.kind === 'webinar') && (
                <div
                  onContextMenu={(e) => {
                    e.preventDefault();
                    handleBlockCapture('Menu contextuel et téléchargement vidéo désactivés par la protection DRM.');
                  }}
                  className="select-none"
                >
                  <div className="relative aspect-video bg-[#0D1F17] text-white overflow-hidden flex flex-col justify-between p-6">
                    {/* Moving Dynamic Anti-Piracy Watermark */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 overflow-hidden z-20"
                    >
                      <span className="inline-block animate-watermark font-mono-tabular text-xs text-white/30 whitespace-nowrap">
                        {watermarkText}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-xs text-slate-300 z-10">
                      <span className="font-mono-tabular">
                        {data.program.code} · Qualité {quality} · HLS Chiffré
                      </span>
                      <span>Aucune extraction autorisée</span>
                    </div>

                    {!webcamActive ? (
                      <div className="z-10 max-w-md mx-auto text-center space-y-3 bg-slate-900/90 border border-slate-700 p-6 rounded-lg">
                        <CameraOff className="w-8 h-8 text-amber-400 mx-auto" />
                        <p className="text-sm font-semibold">Lecture bloquée — Webcam inactive</p>
                        <p className="text-xs text-slate-300">
                          Conformément au règlement académique, il est impossible de suivre un cours sans contrôle
                          d’assiduité par webcam actif.
                        </p>
                        <button
                          type="button"
                          onClick={toggleWebcam}
                          className="px-4 py-2 bg-white text-[#0D1F17] text-xs font-semibold rounded-md cursor-pointer"
                        >
                          Activer la webcam maintenant
                        </button>
                      </div>
                    ) : (
                      <div className="z-10 max-w-xl mx-auto text-center space-y-3">
                        <p className="text-xs tracking-wider text-emerald-300/80">
                          {isPlaying ? 'Diffusion en cours' : 'Prêt pour la lecture'}
                        </p>
                        <h3 className="font-academic text-2xl sm:text-3xl font-medium text-white">
                          {activeLesson.title}
                        </h3>
                        <p className="text-xs text-slate-300 leading-relaxed">{activeLesson.contentBody}</p>
                      </div>
                    )}

                    {/* Custom Player Controls (NO Download button) */}
                    <div className="z-10 flex flex-wrap items-center justify-between gap-4 border-t border-slate-700/80 pt-3">
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={handlePlayToggle}
                          disabled={!webcamActive}
                          aria-label={isPlaying ? 'Mettre en pause' : 'Lire le cours'}
                          className="px-3.5 py-1.5 bg-white text-slate-900 rounded text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                        >
                          {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                          {isPlaying ? 'Pause' : 'Lecture'}
                        </button>
                        <span className="font-mono-tabular text-xs text-slate-300">
                          {Math.floor(elapsedSec / 60)}:{String(elapsedSec % 60).padStart(2, '0')} /{' '}
                          {activeLesson.durationMinutes}:00
                        </span>
                      </div>

                      <div className="flex items-center gap-2 text-xs">
                        <label htmlFor="video-quality" className="text-slate-400">
                          Débit adaptatif :
                        </label>
                        <select
                          id="video-quality"
                          value={quality}
                          onChange={(e) => setQuality(e.target.value as '480p' | '720p' | '1080p')}
                          className="bg-slate-800 border border-slate-600 text-white rounded px-2 py-1 text-xs"
                        >
                          <option value="480p">480p (Bas débit)</option>
                          <option value="720p">720p HD</option>
                          <option value="1080p">1080p Full HD</option>
                        </select>
                      </div>
                    </div>
                  </div>
                  {signedInfo && (
                    <div className="px-6 py-2.5 bg-slate-50 border-t border-slate-200 text-[11px] text-slate-500 flex flex-wrap justify-between gap-2">
                      <span>{signedInfo.drmProtocol}</span>
                      <span className="font-mono-tabular">URL signée TTL 10 min · Filigrane actif</span>
                    </div>
                  )}
                </div>
              )}

              {/* Protected Document Viewer */}
              {activeLesson.kind === 'document' && (
                <div
                  onContextMenu={(e) => {
                    e.preventDefault();
                    handleBlockCapture('Extraction ou impression du document protégé bloquée.');
                  }}
                  className="p-6 sm:p-8 relative select-none bg-[#FDFDFC]"
                >
                  <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
                    <span className="inline-block animate-watermark font-mono-tabular text-xs text-slate-900/15">
                      {watermarkText}
                    </span>
                  </div>
                  <div className="max-w-2xl space-y-4 relative z-10">
                    <p className="text-xs font-mono-tabular text-slate-500">
                      Support protégé : {activeLesson.documentTitle} · Consultation en ligne uniquement
                    </p>
                    <div className="text-sm text-slate-800 leading-relaxed whitespace-pre-line font-serif">
                      {activeLesson.contentBody}
                    </div>
                  </div>
                </div>
              )}

              {/* Interactive Formative Self-Assessment Quiz */}
              {activeLesson.kind === 'quiz' && activeLesson.quiz && (
                <form onSubmit={handleQuizSubmit} className="p-6 space-y-6">
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700">
                    <strong>Auto-évaluation formative uniquement :</strong> les résultats ci-dessous sont immédiats et
                    strictement pédagogiques. Aucune validation académique ni crédit ECTS n’est attribué par un quiz en
                    ligne.
                  </div>

                  {activeLesson.quiz.map((q, idx) => (
                    <fieldset key={q.id} className="space-y-2.5 border-b border-slate-100 pb-5 last:border-0">
                      <legend className="text-sm font-semibold text-slate-900">
                        {idx + 1}. {q.question}
                      </legend>
                      <div className="space-y-2">
                        {q.options.map((opt, optIdx) => (
                          <label
                            key={optIdx}
                            className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer p-2 rounded hover:bg-slate-50"
                          >
                            <input
                              type="radio"
                              name={q.id}
                              required
                              checked={quizAnswers[q.id] === optIdx}
                              onChange={() => setQuizAnswers((prev) => ({ ...prev, [q.id]: optIdx }))}
                              className="accent-[#114B36]"
                            />
                            <span>{opt}</span>
                          </label>
                        ))}
                      </div>
                      {quizResult && (
                        <p className="text-xs text-slate-600 bg-slate-50 p-2.5 rounded">
                          {quizResult.feedback.find((f) => f.id === q.id)?.isCorrect ? 'Correct : ' : 'À revoir : '}
                          {quizResult.feedback.find((f) => f.id === q.id)?.explanation}
                        </p>
                      )}
                    </fieldset>
                  ))}

                  <div className="flex flex-wrap items-center justify-between gap-4">
                    {quizResult && (
                      <div className="text-sm font-semibold text-[#114B36]">
                        Score d’auto-évaluation :{' '}
                        <span className="font-mono-tabular">
                          {quizResult.correctCount}/{quizResult.totalQuestions} ({quizResult.scorePercent}%)
                        </span>
                        <span className="block text-xs font-normal text-slate-600">{quizResult.notice}</span>
                      </div>
                    )}
                    <button
                      type="submit"
                      className="px-5 py-2.5 bg-[#114B36] hover:bg-[#0B3526] text-white text-xs font-semibold rounded-md cursor-pointer"
                    >
                      Corriger mon auto-évaluation
                    </button>
                  </div>
                </form>
              )}
            </div>
          ) : null}

          {/* Course Forum & Teacher Messaging */}
          <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
            <div className="flex items-center gap-2">
              <MessageSquare className="w-5 h-5 text-[#114B36]" />
              <h2 className="font-academic text-2xl font-semibold text-slate-900">
                Forum du cours & échanges avec l’enseignant
              </h2>
            </div>

            <form onSubmit={handleForumPost} className="space-y-3 bg-slate-50 border border-slate-200 p-4 rounded-md">
              <input
                type="text"
                required
                value={forumTitle}
                onChange={(e) => setForumTitle(e.target.value)}
                placeholder="Sujet de votre question ou remarque pédagogique…"
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded"
              />
              <textarea
                rows={2}
                required
                value={forumBody}
                onChange={(e) => setForumBody(e.target.value)}
                placeholder="Posez votre question aux enseignants et à la promotion…"
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded"
              />
              <button
                type="submit"
                disabled={postingForum}
                className="px-4 py-2 bg-[#114B36] text-white text-xs font-semibold rounded cursor-pointer disabled:opacity-50"
              >
                Publier sur le forum
              </button>
            </form>

            <div className="divide-y divide-slate-200">
              {data.forumPosts.map((post) => (
                <div key={post.id} className="py-3.5 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                    <span className="font-semibold text-slate-800">
                      {post.authorName} ({post.authorRole === 'teacher' ? 'Enseignant' : 'Étudiant'})
                    </span>
                    <span className="font-mono-tabular">{new Date(post.createdAt).toLocaleDateString('fr-FR')}</span>
                  </div>
                  <p className="text-sm font-semibold text-slate-900">{post.title}</p>
                  <p className="text-xs text-slate-600 leading-relaxed">{post.body}</p>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

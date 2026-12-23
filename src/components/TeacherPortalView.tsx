import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { BookOpen, Calendar, FileText, GraduationCap, Video } from 'lucide-react';
import { apiRequest, apiUpload, apiDownload, uploadDirect, type DirectUploadProgress } from '../lib/api';
import { useSession } from '../lib/session';
import type { ProgramDto } from '../../shared/api/programs.ts';
import type { TeachingProgramDto, TeachingLessonDto, WebinarDto } from '../../shared/api/content.ts';
import type { ExamSessionDto } from '../../shared/api/exams.ts';
import type { ConversationDto, MessageDto } from '../../shared/api/content.ts';

/**
 * Portail enseignant : édition structurée de ses formations (modules, leçons, vidéos et
 * documents chiffrés), sessions d'examen, classes virtuelles et messagerie des étudiants.
 */

const LESSON_KINDS = ['text', 'video', 'document', 'link', 'quiz', 'webinar'] as const;

/**
 * Plafond du versement « inline » (dans le corps de la requête) : au-delà, le fichier part
 * en téléversement direct chiffré, hors de la fonction serverless (limite Vercel ~4,5 Mo).
 */
const INLINE_LIMIT = 4 * 1024 * 1024;

const describeProgress = (progress: DirectUploadProgress): string => {
  if (progress.phase === 'encrypting') return 'Chiffrement du fichier…';
  if (progress.phase === 'uploading') return `Envoi du fichier… ${Math.round(progress.percentage)} %`;
  return 'Finalisation du média…';
};

export function TeacherPortalView() {
  const navigate = useNavigate();
  const session = useSession();
  const [programs, setPrograms] = useState<ProgramDto[]>([]);
  const [activeProgramId, setActiveProgramId] = useState<number | null>(null);
  const [teaching, setTeaching] = useState<TeachingProgramDto | null>(null);
  const [examSessions, setExamSessions] = useState<ExamSessionDto[]>([]);
  const [webinars, setWebinars] = useState<WebinarDto[]>([]);
  const [conversations, setConversations] = useState<ConversationDto[]>([]);
  const [threadStudentId, setThreadStudentId] = useState<number | null>(null);
  const [threadMessages, setThreadMessages] = useState<MessageDto[]>([]);
  const [reply, setReply] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [tab, setTab] = useState<'contenu' | 'examens' | 'classes' | 'messagerie'>('contenu');

  const isTeacher = session.user && session.hasPermission('courses:edit_own');
  if (session.user && !isTeacher && !session.hasPermission('courses:edit_all')) {
    navigate('/connexion');
  }

  const loadTeaching = useCallback(async (programId: number): Promise<void> => {
    setTeaching(await apiRequest<TeachingProgramDto>(`/api/teaching/programs/${programId}`).catch(() => null));
  }, []);

  const loadProgramData = useCallback(async (programId: number): Promise<void> => {
    await Promise.all([
      apiRequest<TeachingProgramDto>(`/api/teaching/programs/${programId}`).then(setTeaching).catch(() => undefined),
      apiRequest<{ sessions: ExamSessionDto[] }>(`/api/exam/sessions?programId=${programId}&limit=20`)
        .then((res) => setExamSessions(res.sessions))
        .catch(() => undefined),
      apiRequest<{ webinars: WebinarDto[] }>(`/api/teaching/programs/${programId}/webinars`)
        .then((res) => setWebinars(res.webinars))
        .catch(() => undefined),
      apiRequest<{ conversations: ConversationDto[] }>(`/api/teaching/programs/${programId}/conversations`)
        .then((res) => setConversations(res.conversations))
        .catch(() => undefined),
    ]);
  }, []);

  useEffect(() => {
    void (async () => {
      const res = await apiRequest<{ programs: ProgramDto[] }>('/api/programs?limit=100');
      // Les formations dont le compte est membre de l'équipe (la liste publique ne les montre toutes que si publiées).
      const mine = res.programs;
      setPrograms(mine);
      if (mine.length > 0) {
        setActiveProgramId(mine[0]!.id);
        await loadProgramData(mine[0]!.id);
      }
    })();
  }, [loadProgramData]);

  const selectProgram = async (programId: number): Promise<void> => {
    setActiveProgramId(programId);
    await loadProgramData(programId);
  };

  const addModule = async (): Promise<void> => {
    if (!activeProgramId) return;
    const title = window.prompt('Titre du nouveau module :');
    if (!title) return;
    const created = await apiRequest<{ id: number }>(`/api/teaching/programs/${activeProgramId}/modules`, {
      method: 'POST',
      body: JSON.stringify({ title }),
    }).catch((err) => {
      setNotice(err instanceof Error ? err.message : 'Module refusé.');
      return null;
    });
    if (created) await loadTeaching(activeProgramId);
  };

  const addLesson = async (moduleId: number): Promise<void> => {
    const title = window.prompt('Titre de la nouvelle leçon :');
    if (!title) return;
    const kind = window.prompt('Nature (text, video, document, link, quiz, webinar) :', 'text');
    if (!kind || !(LESSON_KINDS as readonly string[]).includes(kind)) return;
    const created = await apiRequest<TeachingLessonDto>(`/api/teaching/modules/${moduleId}/lessons`, {
      method: 'POST',
      body: JSON.stringify({ title, kind }),
    }).catch((err) => {
      setNotice(err instanceof Error ? err.message : 'Leçon refusée.');
      return null;
    });
    if (created && activeProgramId) await loadTeaching(activeProgramId);
  };

  const patchLesson = async (lessonId: number, body: Record<string, unknown>): Promise<void> => {
    await apiRequest(`/api/teaching/lessons/${lessonId}`, { method: 'PATCH', body: JSON.stringify(body) }).catch(
      (err) => setNotice(err instanceof Error ? err.message : 'Modification refusée.'),
    );
    if (activeProgramId) await loadTeaching(activeProgramId);
  };

  const deleteLesson = async (lessonId: number): Promise<void> => {
    if (!window.confirm('Supprimer cette leçon ?')) return;
    await apiRequest(`/api/teaching/lessons/${lessonId}`, { method: 'DELETE' }).catch((err) =>
      setNotice(err instanceof Error ? err.message : 'Suppression refusée.'),
    );
    if (activeProgramId) await loadTeaching(activeProgramId);
  };

  const uploadLessonMedia = async (lessonId: number, which: 'video' | 'document'): Promise<void> => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = which === 'video' ? 'video/mp4' : 'application/pdf';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      if (file.size > INLINE_LIMIT) {
        // Gros fichier : versement direct chiffré, hors de la fonction serverless,
        // puis rattachement à la leçon depuis l'identifiant du média créé.
        try {
          const media = await uploadDirect(which, file, (progress) => setUploadStatus(describeProgress(progress)));
          setUploadStatus('Rattachement à la leçon…');
          await apiRequest(`/api/teaching/lessons/${lessonId}/${which}-from-media`, {
            method: 'POST',
            body: JSON.stringify({ mediaId: media.id }),
          });
          setUploadStatus(null);
          setNotice(
            `« ${media.originalName} » a été versé et chiffré (${Math.round(media.sizeBytes / (1024 * 1024))} Mo).`,
          );
        } catch (err) {
          setUploadStatus(null);
          setNotice(err instanceof Error ? err.message : 'Versement direct refusé.');
        }
        return;
      }
      const form = new FormData();
      form.append('file', file);
      const res = await apiUpload<{ hasVideo?: boolean; hasDocument?: boolean }>(
        `/api/teaching/lessons/${lessonId}/${which}`,
        form,
      ).catch((err) => {
        setNotice(err instanceof Error ? err.message : 'Versement refusé.');
        return null;
      });
      if (res && activeProgramId) await loadTeaching(activeProgramId);
    };
    input.click();
  };

  const uploadScormPackage = async (): Promise<void> => {
    if (!activeProgramId) return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.zip,application/zip';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      const title = window.prompt('Titre du contenu SCORM :', file.name.replace(/\.zip$/i, ''));
      if (!title) return;
      try {
        if (file.size > INLINE_LIMIT) {
          // Gros colis : versement direct chiffré, puis création du colis depuis le média.
          const media = await uploadDirect('scorm', file, (progress) => setUploadStatus(describeProgress(progress)));
          await apiRequest('/api/uploads/scorm/from-media', {
            method: 'POST',
            body: JSON.stringify({ programId: activeProgramId, mediaId: media.id, title }),
          });
        } else {
          const form = new FormData();
          form.append('file', file);
          await apiUpload(`/api/teaching/programs/${activeProgramId}/scorm`, form);
        }
        setUploadStatus(null);
        setNotice('Contenu SCORM versé.');
        await loadTeaching(activeProgramId);
      } catch (err) {
        setUploadStatus(null);
        setNotice(err instanceof Error ? err.message : 'Versement SCORM refusé.');
      }
    };
    input.click();
  };

  const createExamSession = async (): Promise<void> => {
    if (!activeProgramId) return;
    const title = window.prompt("Titre de la session d'examen :");
    if (!title) return;
    const when = window.prompt('Date et heure (ISO, ex. 2027-06-15T09:00:00Z) :');
    if (!when) return;
    const res = await apiRequest<ExamSessionDto>(`/api/exam/sessions`, {
      method: 'POST',
      body: JSON.stringify({
        programId: activeProgramId,
        title,
        sessionAt: when,
        locationCampus: window.prompt('Campus :', 'Campus de Conakry') ?? 'Campus de Conakry',
        supervisorName: window.prompt('Surveillant :', 'Mme Kaba') ?? 'Mme Kaba',
      }),
    }).catch((err) => {
      setNotice(err instanceof Error ? err.message : 'Planification refusée.');
      return null;
    });
    if (res) await loadProgramData(activeProgramId);
  };

  const examAction = async (sessionId: number, path: string, body?: Record<string, unknown>): Promise<void> => {
    const res = await apiRequest<{ message?: string }>(path, {
      method: 'POST',
      body: JSON.stringify(body ?? {}),
    }).catch((err) => {
      setNotice(err instanceof Error ? err.message : 'Action refusée.');
      return null;
    });
    if (res?.message) setNotice(res.message);
    if (activeProgramId) await loadProgramData(activeProgramId);
  };

  const createWebinar = async (): Promise<void> => {
    if (!activeProgramId) return;
    const title = window.prompt('Titre de la classe virtuelle :');
    if (!title) return;
    const startsAt = window.prompt('Début (ISO, ex. 2027-01-20T14:00:00Z) :');
    if (!startsAt) return;
    const joinUrl = window.prompt('Lien de connexion (HTTPS) :', '') ?? '';
    await apiRequest(`/api/teaching/programs/${activeProgramId}/webinars`, {
      method: 'POST',
      body: JSON.stringify({ title, startsAt, joinUrl }),
    }).catch((err) => setNotice(err instanceof Error ? err.message : 'Planification refusée.'));
    await loadProgramData(activeProgramId);
  };

  const openThread = async (studentId: number): Promise<void> => {
    if (!activeProgramId) return;
    setThreadStudentId(studentId);
    setThreadMessages(
      await apiRequest<{ messages: MessageDto[] }>(
        `/api/teaching/programs/${activeProgramId}/conversations/${studentId}`,
      )
        .then((res) => res.messages)
        .catch(() => []),
    );
  };

  const sendReply = async (): Promise<void> => {
    if (!activeProgramId || !threadStudentId || !reply.trim()) return;
    await apiRequest(`/api/teaching/programs/${activeProgramId}/conversations/${threadStudentId}`, {
      method: 'POST',
      body: JSON.stringify({ body: reply }),
    }).catch((err) => setNotice(err instanceof Error ? err.message : 'Réponse refusée.'));
    setReply('');
    await openThread(threadStudentId);
  };

  if (!session.user) {
    navigate('/connexion');
    return null;
  }

  return (
    <div className="max-w-[1280px] mx-auto px-6 py-10 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <p className="text-xs text-slate-500">Portail enseignant</p>
          <h1 className="font-academic text-3xl font-semibold text-slate-900">Mes formations</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {programs.map((program) => (
            <button
              key={program.id}
              type="button"
              onClick={() => void selectProgram(program.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                activeProgramId === program.id
                  ? 'bg-[#114B36] text-white'
                  : 'border border-slate-300 text-slate-700 hover:border-slate-400'
              }`}
            >
              {program.code}
            </button>
          ))}
        </div>
      </div>

      {notice && (
        <div role="status" className="p-3.5 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-800">
          {notice}
        </div>
      )}

      {uploadStatus && (
        <div role="status" className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900">
          {uploadStatus}
        </div>
      )}

      <div className="flex gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200 w-fit text-xs">
        {(
          [
            ['contenu', 'Contenu du cours'],
            ['examens', "Sessions d'examen"],
            ['classes', 'Classes virtuelles'],
            ['messagerie', 'Messagerie'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`px-3.5 py-2 rounded-md font-semibold cursor-pointer ${
              tab === id ? 'bg-white text-[#114B36] shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'contenu' && teaching && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void addModule()}
              className="px-4 py-2 bg-[#114B36] text-white text-xs font-semibold rounded-md cursor-pointer"
            >
              Ajouter un module
            </button>
            <button
              type="button"
              onClick={() => void uploadScormPackage()}
              className="px-4 py-2 border border-[#114B36] text-[#114B36] text-xs font-semibold rounded-md cursor-pointer"
            >
              Verser un contenu SCORM (zip)
            </button>
          </div>
          {teaching.modules.map((module) => (
            <div key={module.id} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-academic text-xl font-semibold text-slate-900">
                  <BookOpen className="inline w-4 h-4 mr-2 text-[#114B36]" />
                  {module.title}
                </h2>
                {module.scormPackageId && (
                  <span className="text-xs text-slate-500">Contenu SCORM attaché</span>
                )}
              </div>
              <div className="space-y-2">
                {module.lessons.map((lesson: TeachingLessonDto) => (
                  <div
                    key={lesson.id}
                    className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2 text-xs"
                  >
                    <div className="space-y-0.5">
                      <p className="font-semibold text-slate-900">
                        {lesson.title}{' '}
                        <span className={`ml-1 font-normal ${lesson.status === 'published' ? 'text-emerald-700' : 'text-amber-700'}`}>
                          {lesson.status === 'published' ? 'publiée' : 'brouillon'}
                        </span>
                      </p>
                      <p className="text-slate-500">
                        {lesson.kind} · {lesson.durationMinutes} min
                        {lesson.hasVideo ? ' · vidéo ✓' : ''}
                        {lesson.hasDocument ? ' · document ✓' : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void patchLesson(lesson.id, { status: lesson.status === 'draft' ? 'published' : 'draft' })}
                        className="px-2.5 py-1 border border-slate-300 rounded hover:border-[#114B36] cursor-pointer"
                      >
                        {lesson.status === 'draft' ? 'Publier' : 'Dépublier'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void uploadLessonMedia(lesson.id, 'video')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 rounded hover:border-[#114B36] cursor-pointer"
                      >
                        <Video className="w-3 h-3" /> Vidéo MP4
                      </button>
                      <button
                        type="button"
                        onClick={() => void uploadLessonMedia(lesson.id, 'document')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-300 rounded hover:border-[#114B36] cursor-pointer"
                      >
                        <FileText className="w-3 h-3" /> Document PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteLesson(lesson.id)}
                        className="px-2.5 py-1 border border-red-200 text-red-700 rounded hover:bg-red-50 cursor-pointer"
                      >
                        Supprimer
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() => void addLesson(module.id)}
                className="px-3 py-1.5 border border-[#114B36] text-[#114B36] text-xs font-semibold rounded-md cursor-pointer"
              >
                Ajouter une leçon
              </button>
            </div>
          ))}
        </div>
      )}

      {tab === 'examens' && (
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => void createExamSession()}
            className="inline-flex items-center gap-2 px-4 py-2 bg-[#114B36] text-white text-xs font-semibold rounded-md cursor-pointer"
          >
            <GraduationCap className="w-4 h-4" /> Planifier une session
          </button>
          {examSessions.map((sessionExam) => (
            <div key={sessionExam.id} className="bg-white border border-slate-200 rounded-lg p-5 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold text-slate-900">{sessionExam.title}</p>
                <span
                  className={`px-2.5 py-1 rounded border font-semibold ${
                    sessionExam.status === 'scheduled'
                      ? 'border-amber-200 bg-amber-50 text-amber-800'
                      : sessionExam.status === 'completed'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 bg-slate-50 text-slate-600'
                  }`}
                >
                  {sessionExam.status}
                </span>
              </div>
              <p className="text-slate-600">
                {new Date(sessionExam.sessionAt).toLocaleString('fr-FR')} · {sessionExam.locationCampus} ·{' '}
                {sessionExam.seatsTaken}/{sessionExam.capacity} inscrits · présents {sessionExam.counts.present} ·
                notés {sessionExam.counts.graded} · validés {sessionExam.counts.validated}
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void examAction(sessionExam.id, `/api/exam/sessions/${sessionExam.id}/status`, { status: 'ongoing' })}
                  className="px-2.5 py-1 border border-slate-300 rounded hover:border-[#114B36] cursor-pointer"
                >
                  Ouvrir l'épreuve
                </button>
                <button
                  type="button"
                  onClick={() => void examAction(sessionExam.id, `/api/exam/sessions/${sessionExam.id}/status`, { status: 'completed' })}
                  className="px-2.5 py-1 border border-slate-300 rounded hover:border-[#114B36] cursor-pointer"
                >
                  Clôturer
                </button>
                <button
                  type="button"
                  onClick={() => void examAction(sessionExam.id, `/api/exam/sessions/${sessionExam.id}/publish`)}
                  className="px-2.5 py-1 border border-[#114B36] text-[#114B36] rounded hover:bg-slate-50 cursor-pointer"
                >
                  Publier les résultats
                </button>
                <button
                  type="button"
                  onClick={() => void examAction(sessionExam.id, `/api/exam/sessions/${sessionExam.id}/status`, { status: 'cancelled' })}
                  className="px-2.5 py-1 border border-red-200 text-red-700 rounded hover:bg-red-50 cursor-pointer"
                >
                  Annuler
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'classes' && (
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => void createWebinar()}
            className="inline-flex items-center gap-2 px-4 py-2 bg-[#114B36] text-white text-xs font-semibold rounded-md cursor-pointer"
          >
            <Calendar className="w-4 h-4" /> Planifier une classe virtuelle
          </button>
          {webinars.map((webinar) => (
            <div key={webinar.id} className="bg-white border border-slate-200 rounded-lg p-5 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold text-slate-900">{webinar.title}</p>
                <span className="text-slate-500">{webinar.status}</span>
              </div>
              <p className="text-slate-600">
                {new Date(webinar.startsAt).toLocaleString('fr-FR')} · {webinar.durationMinutes} min
                {webinar.joinUrl ? ` · ${webinar.joinUrl}` : ''}
              </p>
              {webinar.status !== 'completed' && webinar.status !== 'cancelled' && (
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      void apiRequest(`/api/teaching/webinars/${webinar.id}`, {
                        method: 'PATCH',
                        body: JSON.stringify({ status: webinar.status === 'scheduled' ? 'live' : 'completed' }),
                      }).then(() => loadProgramData(activeProgramId!))
                    }
                    className="px-2.5 py-1 border border-slate-300 rounded hover:border-[#114B36] cursor-pointer"
                  >
                    {webinar.status === 'scheduled' ? "Passer en direct" : 'Clôturer'}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {tab === 'messagerie' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2 text-xs">
            <p className="text-sm font-semibold text-slate-900">Étudiants</p>
            {conversations.length === 0 && <p className="text-slate-500">Aucune messagerie ouverte.</p>}
            {conversations.map((conversation) => (
              <button
                key={conversation.studentId}
                type="button"
                onClick={() => void openThread(conversation.studentId)}
                className={`w-full text-left px-2.5 py-2 rounded border cursor-pointer ${
                  threadStudentId === conversation.studentId
                    ? 'border-[#114B36] bg-slate-50'
                    : 'border-slate-100 hover:border-slate-300'
                }`}
              >
                <span className="block font-semibold text-slate-900">{conversation.studentName}</span>
                <span className="text-slate-500">
                  {conversation.unreadCount} non lu(s) · dernière activité{' '}
                  {new Date(conversation.lastMessageAt).toLocaleDateString('fr-FR')}
                </span>
              </button>
            ))}
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2 text-xs">
            <p className="text-sm font-semibold text-slate-900">Fil de discussion</p>
            {threadStudentId === null ? (
              <p className="text-slate-500">Sélectionnez un étudiant à gauche.</p>
            ) : (
              <>
                <div className="max-h-72 overflow-y-auto space-y-2">
                  {threadMessages.map((message) => (
                    <div key={message.id} className="border-t border-slate-100 pt-1.5">
                      <p className="text-slate-500">
                        {message.senderName}
                        {message.senderIsStaff ? ' (équipe)' : ''} ·{' '}
                        {new Date(message.createdAt).toLocaleString('fr-FR')}
                      </p>
                      <p className="text-slate-800">{message.body}</p>
                    </div>
                  ))}
                </div>
                <div className="flex gap-2 pt-1">
                  <input
                    type="text"
                    value={reply}
                    onChange={(e) => setReply(e.target.value)}
                    placeholder="Votre réponse…"
                    aria-label="Votre réponse à l'étudiant"
                    className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded"
                  />
                  <button
                    type="button"
                    onClick={() => void sendReply()}
                    className="px-3 py-1.5 bg-[#114B36] text-white rounded font-semibold cursor-pointer"
                    aria-label="Envoyer la réponse"
                  >
                    Répondre
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

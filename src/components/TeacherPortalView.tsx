import { useEffect, useState } from 'react';
import { BookOpen, GraduationCap, Plus, Users } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { ModuleItem, ProgramItem } from '../types';

interface TeacherDashboardPayload {
  programs: Array<ProgramItem & { modules: ModuleItem[] }>;
  studentFollowUp: Array<{
    enrollmentId: number;
    userId: number;
    studentName: string;
    email: string;
    programId: number;
    programTitle: string;
    programCode: string;
    track: string;
    progressPercent: number;
    webcamAttendancePercent: number;
  }>;
  examRegistrations: Array<{
    id: number;
    studentName: string;
    email: string;
    examTitle: string;
    programTitle: string;
    sessionDate: string;
    attendanceSigned: boolean;
    scoreOutOf20: number | null;
    teacherComment: string;
    validatedByAdmin: boolean;
  }>;
}

export function TeacherPortalView() {
  const [data, setData] = useState<TeacherDashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'editor' | 'students' | 'grading'>('editor');
  const [selectedProgramId, setSelectedProgramId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Module form
  const [modTitle, setModTitle] = useState('');
  const [modDesc, setModDesc] = useState('');
  const [modScorm, setModScorm] = useState('SCORM-2004-NEW');
  const [modSequential, setModSequential] = useState(true);

  // Lesson form
  const [lessonModuleId, setLessonModuleId] = useState<number | null>(null);
  const [lessonTitle, setLessonTitle] = useState('');
  const [lessonKind, setLessonKind] = useState<'video' | 'document' | 'quiz'>('video');
  const [lessonDuration, setLessonDuration] = useState(35);
  const [lessonAudit, setLessonAudit] = useState(true);
  const [lessonContent, setLessonContent] = useState('');

  // Grading local drafts
  const [gradeDrafts, setGradeDrafts] = useState<Record<number, { score: string; comment: string; signed: boolean }>>({});

  const loadData = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<TeacherDashboardPayload>('/api/teacher/dashboard');
      setData(res);
      const first = res.programs[0];
      if (first && !selectedProgramId) {
        setSelectedProgramId(first.id);
        const firstModule = first.modules[0];
        if (firstModule) setLessonModuleId(firstModule.id);
      }
      const drafts: Record<number, { score: string; comment: string; signed: boolean }> = {};
      for (const er of res.examRegistrations) {
        drafts[er.id] = {
          score: er.scoreOutOf20 !== null ? String(er.scoreOutOf20) : '',
          comment: er.teacherComment || '',
          signed: er.attendanceSigned,
        };
      }
      setGradeDrafts(drafts);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const currentProgram = data?.programs.find((p) => p.id === selectedProgramId) || data?.programs[0];

  const handleAddModule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentProgram) return;
    await apiRequest('/api/teacher/modules', {
      method: 'POST',
      body: JSON.stringify({
        programId: currentProgram.id,
        title: modTitle,
        description: modDesc,
        sequentialUnlock: modSequential,
        scormManifestRef: modScorm,
      }),
    });
    setModTitle('');
    setModDesc('');
    setFeedback('Nouveau module ajouté au cursus.');
    await loadData();
  };

  const handleAddLesson = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetModId = lessonModuleId || currentProgram?.modules[0]?.id;
    if (!targetModId) return;
    await apiRequest('/api/teacher/lessons', {
      method: 'POST',
      body: JSON.stringify({
        moduleId: targetModId,
        title: lessonTitle,
        kind: lessonKind,
        durationMinutes: lessonDuration,
        auditAccessible: lessonAudit,
        contentBody: lessonContent || 'Support pédagogique rédigé par le corps enseignant.',
      }),
    });
    setLessonTitle('');
    setLessonContent('');
    setFeedback('Nouvelle ressource pédagogique publiée.');
    await loadData();
  };

  const handleSaveGrade = async (registrationId: number) => {
    const draft = gradeDrafts[registrationId];
    if (!draft) return;
    await apiRequest('/api/teacher/grades', {
      method: 'POST',
      body: JSON.stringify({
        registrationId,
        attendanceSigned: draft.signed,
        scoreOutOf20: Number(draft.score),
        teacherComment: draft.comment,
      }),
    });
    setFeedback('Note présentielle et émargement enregistrés.');
    await loadData();
  };

  if (loading || !data) {
    return (
      <div className="max-w-[1280px] mx-auto px-6 py-12">
        <div className="h-64 bg-white border border-slate-200 rounded-lg animate-pulse" />
      </div>
    );
  }

  return (
    <div className="max-w-[1280px] mx-auto px-6 py-10 space-y-8">
      <div className="border-b border-slate-200 pb-6 flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#114B36]">Portail enseignant</p>
          <h1 className="font-academic text-3xl sm:text-4xl font-semibold text-slate-900 mt-1">
            Ingénierie pédagogique & suivi des promotions
          </h1>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
          <button
            type="button"
            onClick={() => setTab('editor')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
              tab === 'editor' ? 'bg-white text-[#114B36] shadow-xs' : 'text-slate-600'
            }`}
          >
            Éditeur de cours & SCORM
          </button>
          <button
            type="button"
            onClick={() => setTab('students')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
              tab === 'students' ? 'bg-white text-[#114B36] shadow-xs' : 'text-slate-600'
            }`}
          >
            Suivi & assiduité
          </button>
          <button
            type="button"
            onClick={() => setTab('grading')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
              tab === 'grading' ? 'bg-white text-[#114B36] shadow-xs' : 'text-slate-600'
            }`}
          >
            Notes d’examens présentiels
          </button>
        </div>
      </div>

      {feedback && (
        <div role="status" className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900">
          {feedback}
        </div>
      )}

      {tab === 'editor' && currentProgram && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-7 space-y-6">
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label htmlFor="teacher-prog-select" className="text-xs font-semibold text-slate-700">
                  Enseignement sélectionné
                </label>
                <select
                  id="teacher-prog-select"
                  value={currentProgram.id}
                  onChange={(e) => setSelectedProgramId(Number(e.target.value))}
                  className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  {data.programs.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.title}
                    </option>
                  ))}
                </select>
              </div>

              <div className="divide-y divide-slate-200 border-t border-slate-200">
                {currentProgram.modules.map((m) => (
                  <div key={m.id} className="py-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-slate-900">{m.title}</p>
                      <span className="font-mono-tabular text-[11px] text-slate-500">
                        {m.scormManifestRef || 'Natif'} · {m.sequentialUnlock ? 'Déverrouillage séquentiel' : 'Libre'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">{m.description}</p>
                    <ul className="space-y-1 pl-3 border-l border-slate-200 text-xs text-slate-700">
                      {m.lessons.map((l) => (
                        <li key={l.id} className="flex items-center justify-between">
                          <span>
                            {l.title} ({l.kind})
                          </span>
                          <span className="font-mono-tabular text-slate-500">{l.durationMinutes} min</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 space-y-6">
            <form onSubmit={handleAddModule} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <h2 className="font-academic text-xl font-semibold text-slate-900 flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[#114B36]" /> Ajouter un module
              </h2>
              <input
                type="text"
                required
                value={modTitle}
                onChange={(e) => setModTitle(e.target.value)}
                placeholder="Titre du module (ex. Module 4 — Normes parasismiques)"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded"
              />
              <input
                type="text"
                value={modDesc}
                onChange={(e) => setModDesc(e.target.value)}
                placeholder="Objectif résumé du module"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded"
              />
              <input
                type="text"
                value={modScorm}
                onChange={(e) => setModScorm(e.target.value)}
                placeholder="Référence manifeste SCORM 1.2/2004"
                className="w-full px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded"
              />
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={modSequential}
                  onChange={(e) => setModSequential(e.target.checked)}
                  className="accent-[#114B36]"
                />
                Déverrouillage séquentiel activé
              </label>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#114B36] text-white text-xs font-semibold rounded cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Créer le module
              </button>
            </form>

            {currentProgram.modules.length > 0 && (
              <form onSubmit={handleAddLesson} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
                <h2 className="font-academic text-xl font-semibold text-slate-900">Ajouter un chapitre / quiz</h2>
                <select
                  value={lessonModuleId || (currentProgram.modules[0]?.id ?? '')}
                  onChange={(e) => setLessonModuleId(Number(e.target.value))}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded bg-white"
                >
                  {currentProgram.modules.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.title}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  required
                  value={lessonTitle}
                  onChange={(e) => setLessonTitle(e.target.value)}
                  placeholder="Titre du cours ou document"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded"
                />
                <div className="grid grid-cols-2 gap-3">
                  <select
                    value={lessonKind}
                    onChange={(e) => setLessonKind(e.target.value as 'video' | 'document' | 'quiz')}
                    className="px-3 py-2 text-xs border border-slate-300 rounded bg-white"
                  >
                    <option value="video">Cours vidéo HLS</option>
                    <option value="document">Polycopié PDF protégé</option>
                    <option value="quiz">Quiz d’auto-évaluation</option>
                  </select>
                  <input
                    type="number"
                    min={5}
                    value={lessonDuration}
                    onChange={(e) => setLessonDuration(Number(e.target.value))}
                    className="px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded"
                  />
                </div>
                <textarea
                  rows={3}
                  value={lessonContent}
                  onChange={(e) => setLessonContent(e.target.value)}
                  placeholder="Synopsis ou contenu textuel protégé…"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded"
                />
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={lessonAudit}
                    onChange={(e) => setLessonAudit(e.target.checked)}
                    className="accent-[#114B36]"
                  />
                  Accessible en voie d’audit gratuite (14 j)
                </label>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#114B36] text-white text-xs font-semibold rounded cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Publier la ressource
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {tab === 'students' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="font-academic text-xl font-semibold text-slate-900">
              Suivi de progression et d’assiduité webcam
            </h2>
            <Users className="w-4 h-4 text-[#114B36]" />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-3 px-6 font-semibold">Apprenant</th>
                  <th className="py-3 px-6 font-semibold">Programme</th>
                  <th className="py-3 px-6 font-semibold">Voie</th>
                  <th className="py-3 px-6 font-semibold text-right">Progression</th>
                  <th className="py-3 px-6 font-semibold text-right">Assiduité webcam</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-slate-700">
                {data.studentFollowUp.map((s) => (
                  <tr key={s.enrollmentId}>
                    <td className="py-3 px-6">
                      <span className="font-semibold text-slate-900 block">{s.studentName}</span>
                      <span className="text-slate-500">{s.email}</span>
                    </td>
                    <td className="py-3 px-6">
                      {s.programCode} · {s.programTitle}
                    </td>
                    <td className="py-3 px-6">{s.track === 'audit' ? 'Audit gratuit' : 'Certifiant'}</td>
                    <td className="py-3 px-6 font-mono-tabular font-semibold text-right">{s.progressPercent}%</td>
                    <td className="py-3 px-6 font-mono-tabular font-semibold text-right">
                      {s.webcamAttendancePercent}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'grading' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="font-academic text-xl font-semibold text-slate-900">
              Feuilles d’émargement et saisie des notes présentielles
            </h2>
            <GraduationCap className="w-4 h-4 text-[#114B36]" />
          </div>
          <div className="divide-y divide-slate-200">
            {data.examRegistrations.map((er) => {
              const draft = gradeDrafts[er.id] || { score: '', comment: '', signed: false };
              return (
                <div key={er.id} className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center text-xs">
                  <div className="lg:col-span-4 space-y-0.5">
                    <p className="font-semibold text-sm text-slate-900">{er.studentName}</p>
                    <p className="text-slate-600">{er.examTitle}</p>
                    <p className="font-mono-tabular text-slate-500">{er.sessionDate}</p>
                  </div>
                  <div className="lg:col-span-2">
                    <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.signed}
                        onChange={(e) =>
                          setGradeDrafts((prev) => ({
                            ...prev,
                            [er.id]: { ...draft, signed: e.target.checked },
                          }))
                        }
                        className="accent-[#114B36]"
                      />
                      Présence émargée
                    </label>
                  </div>
                  <div className="lg:col-span-2">
                    <label className="sr-only">Note sur 20</label>
                    <input
                      type="number"
                      step="0.5"
                      min={0}
                      max={20}
                      placeholder="Note /20"
                      value={draft.score}
                      onChange={(e) =>
                        setGradeDrafts((prev) => ({
                          ...prev,
                          [er.id]: { ...draft, score: e.target.value },
                        }))
                      }
                      className="w-full px-3 py-2 font-mono-tabular border border-slate-300 rounded"
                    />
                  </div>
                  <div className="lg:col-span-2">
                    <input
                      type="text"
                      placeholder="Appréciation du jury"
                      value={draft.comment}
                      onChange={(e) =>
                        setGradeDrafts((prev) => ({
                          ...prev,
                          [er.id]: { ...draft, comment: e.target.value },
                        }))
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded"
                    />
                  </div>
                  <div className="lg:col-span-2 text-right">
                    <button
                      type="button"
                      onClick={() => handleSaveGrade(er.id)}
                      className="px-4 py-2 bg-[#114B36] text-white font-semibold rounded cursor-pointer"
                    >
                      Enregistrer
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

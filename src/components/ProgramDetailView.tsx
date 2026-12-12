import { useEffect, useState } from 'react';
import { ArrowLeft, Calendar, CheckCircle2, Clock, FileText, MapPin, Shield, UserCheck } from 'lucide-react';
import { formatCurrencyXof, formatPaymentMethodLabel, type PaymentMethod } from '../lib/academicRules';
import type { ModuleItem, ProgramItem, UserProfile } from '../types';

interface ProgramDetailViewProps {
  program: ProgramItem;
  modules: ModuleItem[];
  user: UserProfile | null;
  enrollmentTrack: 'none' | 'audit' | 'certified';
  admissionStatus: 'none' | 'pending' | 'validated' | 'rejected';
  openAdmissionTrigger?: number;
  onBack: () => void;
  onRequireAuth: () => void;
  onOpenPersonalSpace: () => void;
  onStartAudit: (programId: number) => Promise<void>;
  onOpenDirectCheckout: (program: ProgramItem) => void;
  onSubmitAdmission: (payload: {
    programId: number;
    motivationNote: string;
    documents: Array<{ type: string; filename: string }>;
    paymentMethod: PaymentMethod;
    payerAccount: string;
  }) => Promise<void>;
  onOpenLms: (programId: number) => void;
}

export function ProgramDetailView({
  program,
  modules,
  user,
  enrollmentTrack,
  admissionStatus,
  openAdmissionTrigger = 0,
  onBack,
  onRequireAuth,
  onOpenPersonalSpace,
  onStartAudit,
  onOpenDirectCheckout,
  onSubmitAdmission,
  onOpenLms,
}: ProgramDetailViewProps) {
  const [showAdmissionForm, setShowAdmissionForm] = useState(openAdmissionTrigger > 0);
  const [motivation, setMotivation] = useState('');
  const [diplomaFile, setDiplomaFile] = useState('diplome_bac_ou_licence.pdf');
  const [transcriptFile, setTranscriptFile] = useState('releves_notes_officiels.pdf');
  const [idFile, setIdFile] = useState('piece_identite_nationale.pdf');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('orange_money');
  const [payerAccount, setPayerAccount] = useState(user?.phone || '+224622451890');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setShowAdmissionForm(openAdmissionTrigger > 0);
    setFeedback(null);
  }, [program.id, openAdmissionTrigger]);

  const handleAudit = async () => {
    if (!user) {
      onRequireAuth();
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      await onStartAudit(program.id);
      setFeedback({ type: 'ok', text: `Voie d’audit gratuite activée pour ${program.auditDays} jours.` });
    } catch (e) {
      setFeedback({ type: 'err', text: e instanceof Error ? e.message : 'Erreur lors de l’activation.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdmissionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      await onSubmitAdmission({
        programId: program.id,
        motivationNote: motivation,
        documents: [
          { type: 'Dernier diplôme obtenu', filename: diplomaFile },
          { type: 'Relevés de notes certifiés', filename: transcriptFile },
          { type: 'Pièce d’identité en cours de validité', filename: idFile },
        ],
        paymentMethod: payMethod,
        payerAccount,
      });
      setShowAdmissionForm(false);
      setFeedback({
        type: 'ok',
        text: 'Dossier d’admission déposé et frais de dossier acquittés. Suivez son traitement dans « Mon espace ».',
      });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Erreur lors du dépôt.' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-[1280px] mx-auto px-6 py-10 space-y-10">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-[#114B36] cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" />
        Retour au catalogue
      </button>

      {feedback && (
        <div
          role="status"
          className={`p-4 rounded-md border text-sm ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Program Header + Action Card */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
        <div className="lg:col-span-8 space-y-6">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-mono-tabular font-semibold text-[#114B36]">{program.code}</span>
              <span aria-hidden="true">·</span>
              <span>{program.type === 'cursus' ? 'Cursus diplômant' : 'Formation ponctuelle'}</span>
              <span aria-hidden="true">·</span>
              <span>{program.domain}</span>
              <span aria-hidden="true">·</span>
              <span>{program.level}</span>
            </div>
            <h1 className="font-academic text-4xl sm:text-5xl font-semibold text-slate-900 text-balance">
              {program.title}
            </h1>
            <p className="text-base text-slate-600 leading-relaxed">{program.summary}</p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-5 border-y border-slate-200 text-sm">
            <div>
              <p className="text-xs text-slate-500">Durée</p>
              <p className="font-semibold text-slate-900 mt-0.5">{program.durationLabel}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Volume horaire</p>
              <p className="font-mono-tabular font-semibold text-slate-900 mt-0.5">{program.totalHours} h</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Intervenant principal</p>
              <p className="font-semibold text-slate-900 mt-0.5">{program.teacherName}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Assiduité requise</p>
              <p className="font-mono-tabular font-semibold text-slate-900 mt-0.5">{program.minAttendancePercent}% min.</p>
            </div>
          </div>

          {/* Objectives */}
          <section className="space-y-3">
            <h2 className="font-academic text-2xl font-semibold text-slate-900">Objectifs pédagogiques</h2>
            <ul className="space-y-2 text-sm text-slate-700">
              {program.objectives.map((obj, idx) => (
                <li key={idx} className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-[#114B36] mt-0.5 shrink-0" />
                  <span>{obj}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* Semester / Module Breakdown */}
          <section className="space-y-4">
            <h2 className="font-academic text-2xl font-semibold text-slate-900">
              Programme semestre par semestre & ressources
            </h2>
            <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
              {program.semesters.map((sem, idx) => (
                <div key={idx} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{sem.semester}</p>
                    <p className="text-sm text-slate-600">{sem.focus}</p>
                  </div>
                  <span className="font-mono-tabular text-xs font-medium text-slate-500 shrink-0">
                    {sem.credits} crédits ECTS
                  </span>
                </div>
              ))}
            </div>

            {modules.length > 0 && (
              <div className="space-y-3 pt-2">
                <h3 className="text-sm font-semibold text-slate-900">Aperçu des modules en ligne</h3>
                {modules.map((mod) => (
                  <div key={mod.id} className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-slate-900">{mod.title}</p>
                      {mod.scormManifestRef && (
                        <span className="font-mono-tabular text-xs text-slate-500">{mod.scormManifestRef}</span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600">{mod.description}</p>
                    <ul className="pt-1 space-y-1 text-xs text-slate-700">
                      {mod.lessons.map((l) => (
                        <li key={l.id} className="flex items-center justify-between py-1 border-t border-slate-100">
                          <span>
                            {l.title} ({l.kind === 'quiz' ? 'Auto-évaluation' : l.kind})
                          </span>
                          <span className="font-mono-tabular text-slate-500">
                            {l.auditAccessible ? 'Audit gratuit · ' : ''}
                            {l.durationMinutes} min
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Internships & Practicals */}
          {(program.internships.length > 0 || program.practicals.length > 0) && (
            <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {program.internships.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
                  <h3 className="font-academic text-xl font-semibold text-slate-900">Stages associés</h3>
                  {program.internships.map((st, i) => (
                    <div key={i} className="text-sm space-y-0.5 pt-2 border-t border-slate-100 first:border-0 first:pt-0">
                      <p className="font-semibold text-slate-900">{st.title}</p>
                      <p className="text-xs text-slate-600">
                        {st.duration} · {st.requirement}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {program.practicals.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
                  <h3 className="font-academic text-xl font-semibold text-slate-900">Travaux pratiques présentiels</h3>
                  {program.practicals.map((tp, i) => (
                    <div key={i} className="text-sm space-y-1 pt-2 border-t border-slate-100 first:border-0 first:pt-0">
                      <p className="font-semibold text-slate-900">{tp.title}</p>
                      <p className="text-xs text-slate-600 flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5" /> {tp.location}
                      </p>
                      <p className="text-xs text-slate-600 flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5" /> {tp.dates} · Encadrant : {tp.supervisor}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>

        {/* Sticky Sidebar Enrollment & Fees */}
        <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-6 space-y-6 lg:sticky lg:top-24">
          {program.imageUrl && (
            <div className="aspect-[4/3] rounded-md overflow-hidden border border-slate-200">
              <img
                src={program.imageUrl}
                alt={program.title}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
          )}

          <div className="space-y-2">
            <p className="text-xs text-slate-500">
              {program.type === 'cursus' ? 'Frais annuels du cursus' : 'Tarif unique de la formation'}
            </p>
            <p className="font-mono-tabular text-2xl font-semibold text-slate-900">
              {formatCurrencyXof(program.priceXof)}
            </p>
            {program.type === 'cursus' && (
              <p className="text-xs text-slate-600">
                Frais de dossier : {formatCurrencyXof(program.applicationFeeXof)} · Inscription annuelle :{' '}
                {formatCurrencyXof(program.registrationFeeXof)} (échéancier 3 tranches disponible)
              </p>
            )}
          </div>

          <div className="space-y-2 text-xs text-slate-600 border-t border-slate-200 pt-4">
            <p className="flex items-start gap-2">
              <Clock className="w-4 h-4 text-[#114B36] shrink-0" />
              <span>{program.scheduleLabel}</span>
            </p>
            <p className="flex items-start gap-2">
              <UserCheck className="w-4 h-4 text-[#114B36] shrink-0" />
              <span>Prérequis : {program.prerequisites}</span>
            </p>
            <p className="flex items-start gap-2">
              <Shield className="w-4 h-4 text-[#114B36] shrink-0" />
              <span>Évaluation finale obligatoire en présentiel sous surveillance</span>
            </p>
          </div>

          <div className="space-y-3 pt-2">
            {enrollmentTrack !== 'none' && (
              <button
                type="button"
                onClick={() => onOpenLms(program.id)}
                className="w-full py-3 px-4 bg-[#114B36] hover:bg-[#0B3526] text-white text-sm font-semibold rounded-md transition-colors cursor-pointer"
              >
                Accéder à la salle de cours
              </button>
            )}

            {enrollmentTrack !== 'certified' && (
              <>
                {program.type === 'cursus' ? (
                  admissionStatus === 'pending' ? (
                    <button
                      type="button"
                      onClick={onOpenPersonalSpace}
                      className="w-full py-2.5 px-4 border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 text-xs font-semibold rounded-md transition-colors cursor-pointer"
                    >
                      Dossier d’admission en cours d’examen — Voir mon espace
                    </button>
                  ) : admissionStatus === 'validated' ? (
                    <button
                      type="button"
                      onClick={onOpenPersonalSpace}
                      className="w-full py-3 px-4 border border-[#114B36] text-[#114B36] hover:bg-slate-50 text-sm font-semibold rounded-md transition-colors cursor-pointer"
                    >
                      Admission validée — Finaliser l’inscription certifiante
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        if (!user) onRequireAuth();
                        else setShowAdmissionForm((v) => !v);
                      }}
                      className={`w-full py-3 px-4 text-sm font-semibold rounded-md transition-colors cursor-pointer ${
                        enrollmentTrack === 'audit'
                          ? 'border border-[#114B36] text-[#114B36] hover:bg-slate-50'
                          : 'bg-[#114B36] hover:bg-[#0B3526] text-white'
                      }`}
                    >
                      {enrollmentTrack === 'audit'
                        ? 'Déposer un dossier d’admission (voie certifiante)'
                        : 'Déposer un dossier d’admission'}
                    </button>
                  )
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      if (!user) onRequireAuth();
                      else onOpenDirectCheckout(program);
                    }}
                    className={`w-full py-3 px-4 text-sm font-semibold rounded-md transition-colors cursor-pointer ${
                      enrollmentTrack === 'audit'
                        ? 'border border-[#114B36] text-[#114B36] hover:bg-slate-50'
                        : 'bg-[#114B36] hover:bg-[#0B3526] text-white'
                    }`}
                  >
                    {enrollmentTrack === 'audit'
                      ? `Passer en voie certifiante (${formatCurrencyXof(program.priceXof)})`
                      : 'Acheter et accéder immédiatement'}
                  </button>
                )}

                {enrollmentTrack === 'none' && program.auditEligible && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleAudit}
                    className="w-full py-2.5 px-4 border border-[#114B36] text-[#114B36] hover:bg-slate-50 text-xs font-semibold rounded-md transition-colors cursor-pointer disabled:opacity-50"
                  >
                    Démarrer la voie d’audit gratuite ({program.auditDays} jours)
                  </button>
                )}
              </>
            )}
          </div>

          {/* Inline Admission Dossier Form */}
          {showAdmissionForm && (
            <form onSubmit={handleAdmissionSubmit} className="border-t border-slate-200 pt-5 space-y-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <FileText className="w-4 h-4 text-[#114B36]" />
                <span>Dépôt du dossier d’admission</span>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Pièce 1 — Dernier diplôme</label>
                <input
                  type="text"
                  required
                  value={diplomaFile}
                  onChange={(e) => setDiplomaFile(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Pièce 2 — Relevés de notes</label>
                <input
                  type="text"
                  required
                  value={transcriptFile}
                  onChange={(e) => setTranscriptFile(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Pièce 3 — Pièce d’identité</label>
                <input
                  type="text"
                  required
                  value={idFile}
                  onChange={(e) => setIdFile(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Lettre de motivation</label>
                <textarea
                  required
                  rows={3}
                  value={motivation}
                  onChange={(e) => setMotivation(e.target.value)}
                  placeholder="Précisez votre parcours et votre projet académique…"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Moyen de paiement des frais de dossier ({formatCurrencyXof(program.applicationFeeXof)})
                </label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
                >
                  {(['orange_money', 'mtn_momo', 'moov_money', 'wave', 'virement', 'carte_stripe'] as PaymentMethod[]).map(
                    (m) => (
                      <option key={m} value={m}>
                        {formatPaymentMethodLabel(m)}
                      </option>
                    )
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Numéro Mobile Money / Référence</label>
                <input
                  type="text"
                  required
                  value={payerAccount}
                  onChange={(e) => setPayerAccount(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 bg-[#114B36] hover:bg-[#0B3526] text-white text-xs font-semibold rounded-md cursor-pointer disabled:opacity-50"
              >
                {submitting ? 'Transmission en cours…' : 'Transmettre le dossier et régler les frais'}
              </button>
            </form>
          )}
        </aside>
      </div>
    </div>
  );
}

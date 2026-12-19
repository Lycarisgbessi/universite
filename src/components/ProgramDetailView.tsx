import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ArrowLeft, Calendar, CheckCircle2, Clock, FileText, MapPin, Shield, UserCheck } from 'lucide-react';
import { apiRequest, apiUpload } from '../lib/api';
import { useSession } from '../lib/session';
import { formatCurrencyGnf, formatPaymentMethodLabel, type PaymentMethod } from '../../shared/academicRules.ts';
import type { ModuleOutlineDto, ProgramDto } from '../../shared/api/programs.ts';
import type { OrderDto } from '../../shared/api/payments.ts';
import { CheckoutModal, type CheckoutContext } from './CheckoutModal';

/**
 * Fiche d'une formation : tout se charge depuis l'adresse, y compris les actions
 * personnelles — audit gratuit, dépôt du dossier d'admission à pièces chiffrées,
 * commande de règlement dont le montant est fixé par le serveur.
 */

interface LoadedProgram {
  program: ProgramDto;
  modules: ModuleOutlineDto[];
}

interface Overview {
  admissions: Array<{ programId: number; status: string }>;
  enrollments: Array<{ programId: number; track: string }>;
}

type FeeMethod = Extract<PaymentMethod, 'virement' | 'carte_bancaire'>;

const FEE_METHODS: FeeMethod[] = ['carte_bancaire', 'virement'];

export function ProgramDetailView() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const session = useSession();
  const user = session.user;

  const [data, setData] = useState<LoadedProgram | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [showAdmissionForm, setShowAdmissionForm] = useState(false);
  const [motivation, setMotivation] = useState('');
  const [diplomaFile, setDiplomaFile] = useState<File | null>(null);
  const [transcriptFile, setTranscriptFile] = useState<File | null>(null);
  const [idFile, setIdFile] = useState<File | null>(null);
  const [payMethod, setPayMethod] = useState<FeeMethod>('carte_bancaire');
  const [payerAccount, setPayerAccount] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [checkout, setCheckout] = useState<CheckoutContext | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const program = data?.program;
  const modules = data?.modules ?? [];

  const loadStatus = useCallback(async (): Promise<void> => {
    if (!session.user) {
      setOverview(null);
      return;
    }
    try {
      setOverview(await apiRequest<Overview>('/api/me/overview'));
    } catch {
      setOverview(null);
    }
  }, [session.user]);

  useEffect(() => {
    let cancelled = false;
    if (!slug) return;
    setData(null);
    setLoadError(null);
    setShowAdmissionForm(false);
    setFeedback(null);
    apiRequest<{ program: ProgramDto; modules: ModuleOutlineDto[] }>(`/api/programs/${encodeURIComponent(slug)}`)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((e) => {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : 'Formation introuvable.');
      });
    return () => {
      cancelled = true;
    };
  }, [slug]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleAudit = async (): Promise<void> => {
    if (!program) return;
    if (!user) {
      navigate('/connexion');
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiRequest('/api/enrollments/audit', {
        method: 'POST',
        body: JSON.stringify({ programId: program.id }),
      });
      await loadStatus();
      setFeedback({ type: 'ok', text: `Voie d’audit gratuite activée pour ${program.auditDays} jours.` });
    } catch (e) {
      setFeedback({ type: 'err', text: e instanceof Error ? e.message : 'Erreur lors de l’activation.' });
    } finally {
      setSubmitting(false);
    }
  };

  const openCheckout = (purpose: CheckoutContext['purpose'], amountGnf: number, installments = false): void => {
    if (!program) return;
    if (!user) {
      navigate('/connexion');
      return;
    }
    setCheckout({
      programId: program.id,
      programTitle: program.title,
      purpose,
      amountGnf,
      defaultPhone: user.phone,
      installmentsAllowed: installments,
    });
  };

  const handleConfirmPayment = async (payload: {
    programId: number;
    purpose: CheckoutContext['purpose'];
    method: FeeMethod;
    payerAccount?: string;
    paymentPlan: 'full' | 'installments';
  }): Promise<{ order: OrderDto }> => {
    const res = await apiRequest<{ order: OrderDto; reused: boolean }>('/api/me/orders', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    void loadStatus();
    return res;
  };

  const handleAdmissionSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!program || !user) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const documents: Array<{ docType: 'diplome' | 'releves' | 'identite'; mediaId: number }> = [];
      const pieces: Array<{ docType: 'diplome' | 'releves' | 'identite'; file: File | null; label: string }> = [
        { docType: 'diplome', file: diplomaFile, label: 'dernier diplôme' },
        { docType: 'releves', file: transcriptFile, label: 'relevés de notes' },
        { docType: 'identite', file: idFile, label: 'pièce d’identité' },
      ];
      for (const piece of pieces) {
        if (!piece.file) throw new Error(`Ajoutez la pièce « ${piece.label} » (PDF, JPEG ou PNG).`);
        const form = new FormData();
        form.append('file', piece.file);
        const uploaded = await apiUpload<{ mediaId: number }>('/api/uploads/admission-document', form);
        documents.push({ docType: piece.docType, mediaId: uploaded.mediaId });
      }
      await apiRequest('/api/me/admissions', {
        method: 'POST',
        body: JSON.stringify({ programId: program.id, motivationNote: motivation, documents }),
      });
      setShowAdmissionForm(false);
      setMotivation('');
      setDiplomaFile(null);
      setTranscriptFile(null);
      setIdFile(null);
      if (formRef.current) formRef.current.reset();
      await loadStatus();
      setFeedback({
        type: 'ok',
        text: 'Dossier déposé. Réglez maintenant les frais de dossier pour qu’il soit examiné.',
      });
      openCheckout('application_fee', program.applicationFeeGnf);
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Erreur lors du dépôt du dossier.' });
    } finally {
      setSubmitting(false);
    }
  };

  if (loadError) {
    return (
      <div className="max-w-[720px] mx-auto px-6 py-20 text-center space-y-4">
        <h1 className="font-academic text-3xl font-semibold text-slate-900">Formation introuvable</h1>
        <p className="text-sm text-slate-600">{loadError}</p>
        <Link to="/" className="inline-block text-sm font-semibold text-[#114B36] underline">
          Retour au catalogue
        </Link>
      </div>
    );
  }

  if (!program) {
    return (
      <div className="max-w-[1280px] mx-auto px-6 py-20" aria-busy="true">
        <p className="text-sm text-slate-500">Chargement de la formation…</p>
      </div>
    );
  }

  const mainTeacher = program.teachers.find((teacher) => teacher.isMain) ?? program.teachers[0];
  const matchedEnrollment = overview?.enrollments.find((e) => e.programId === program.id);
  const matchedAdmission = overview?.admissions.find(
    (a) => a.programId === program.id && a.status !== 'rejected',
  );
  const enrollmentTrack: 'none' | 'audit' | 'certified' = matchedEnrollment
    ? (matchedEnrollment.track as 'audit' | 'certified')
    : 'none';
  const admissionStatus: 'none' | 'pending' | 'incomplete' | 'validated' | 'rejected' =
    (matchedAdmission?.status as 'pending' | 'incomplete' | 'validated' | 'rejected' | undefined) ?? 'none';

  return (
    <div className="max-w-[1280px] mx-auto px-6 py-10 space-y-10">
      <Link
        to="/"
        className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-[#114B36]"
      >
        <ArrowLeft className="w-4 h-4" />
        Retour au catalogue
      </Link>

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
              <p className="font-semibold text-slate-900 mt-0.5">
                {mainTeacher ? `${mainTeacher.title ? `${mainTeacher.title} ` : ''}${mainTeacher.firstName} ${mainTeacher.lastName}` : 'Équipe pédagogique'}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Assiduité requise</p>
              <p className="font-mono-tabular font-semibold text-slate-900 mt-0.5">
                {program.minAttendancePercent}% min.
              </p>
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
              Programme semestre par semestre &amp; ressources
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
                      {mod.sequentialUnlock && (
                        <span className="text-xs text-slate-500">Déverrouillage séquentiel</span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600">{mod.description}</p>
                    <ul className="pt-1 space-y-1 text-xs text-slate-700">
                      {mod.lessons.map((lesson) => (
                        <li
                          key={lesson.id}
                          className="flex items-center justify-between py-1 border-t border-slate-100"
                        >
                          <span>
                            {lesson.title} ({lesson.kind === 'quiz' ? 'Auto-évaluation' : lesson.kind})
                          </span>
                          <span className="font-mono-tabular text-slate-500">
                            {lesson.auditAccessible ? 'Audit gratuit · ' : ''}
                            {lesson.durationMinutes} min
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
                    <div
                      key={i}
                      className="text-sm space-y-0.5 pt-2 border-t border-slate-100 first:border-0 first:pt-0"
                    >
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
                  <h3 className="font-academic text-xl font-semibold text-slate-900">
                    Travaux pratiques présentiels
                  </h3>
                  {program.practicals.map((tp, i) => (
                    <div
                      key={i}
                      className="text-sm space-y-1 pt-2 border-t border-slate-100 first:border-0 first:pt-0"
                    >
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
              {formatCurrencyGnf(program.priceGnf)}
            </p>
            {program.type === 'cursus' && (
              <p className="text-xs text-slate-600">
                Frais de dossier : {formatCurrencyGnf(program.applicationFeeGnf)} · Inscription annuelle :{' '}
                {formatCurrencyGnf(program.registrationFeeGnf)} (échéancier 3 tranches disponible)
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
                onClick={() => navigate(`/salle/${program.id}`)}
                className="w-full py-3 px-4 bg-[#114B36] hover:bg-[#0B3526] text-white text-sm font-semibold rounded-md transition-colors cursor-pointer"
              >
                Accéder à la salle de cours
              </button>
            )}

            {enrollmentTrack !== 'certified' && (
              <>
                {program.type === 'cursus' ? (
                  admissionStatus === 'pending' || admissionStatus === 'incomplete' ? (
                    <Link
                      to="/espace-personnel"
                      className="block w-full py-2.5 px-4 border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 text-xs font-semibold rounded-md transition-colors text-center"
                    >
                      Dossier d’admission en cours d’examen — Voir mon espace
                    </Link>
                  ) : admissionStatus === 'validated' ? (
                    <button
                      type="button"
                      onClick={() =>
                        openCheckout('registration_fee', program.registrationFeeGnf)
                      }
                      className="w-full py-3 px-4 border border-[#114B36] text-[#114B36] hover:bg-slate-50 text-sm font-semibold rounded-md transition-colors cursor-pointer"
                    >
                      Admission validée — Finaliser l’inscription certifiante
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        if (!user) {
                          navigate('/connexion');
                          return;
                        }
                        setShowAdmissionForm((v) => !v);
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
                    onClick={() => openCheckout('ponctuelle', program.priceGnf)}
                    className={`w-full py-3 px-4 text-sm font-semibold rounded-md transition-colors cursor-pointer ${
                      enrollmentTrack === 'audit'
                        ? 'border border-[#114B36] text-[#114B36] hover:bg-slate-50'
                        : 'bg-[#114B36] hover:bg-[#0B3526] text-white'
                    }`}
                  >
                    {enrollmentTrack === 'audit'
                      ? `Passer en voie certifiante (${formatCurrencyGnf(program.priceGnf)})`
                      : 'Acheter et accéder immédiatement'}
                  </button>
                )}

                {enrollmentTrack === 'none' && program.auditEligible && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleAudit()}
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
            <form
              ref={formRef}
              onSubmit={(e) => void handleAdmissionSubmit(e)}
              className="border-t border-slate-200 pt-5 space-y-4"
            >
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <FileText className="w-4 h-4 text-[#114B36]" />
                <span>Dépôt du dossier d’admission</span>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="admission-diploma">
                  Pièce 1 — Dernier diplôme (PDF, JPEG, PNG · 5 Mo)
                </label>
                <input
                  id="admission-diploma"
                  type="file"
                  required
                  accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                  onChange={(e) => setDiplomaFile(e.target.files?.[0] ?? null)}
                  className="w-full text-xs text-slate-700 file:mr-3 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:border file:border-slate-300 file:rounded-md file:bg-white file:cursor-pointer"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="admission-transcript">
                  Pièce 2 — Relevés de notes
                </label>
                <input
                  id="admission-transcript"
                  type="file"
                  required
                  accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                  onChange={(e) => setTranscriptFile(e.target.files?.[0] ?? null)}
                  className="w-full text-xs text-slate-700 file:mr-3 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:border file:border-slate-300 file:rounded-md file:bg-white file:cursor-pointer"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="admission-id">
                  Pièce 3 — Pièce d’identité
                </label>
                <input
                  id="admission-id"
                  type="file"
                  required
                  accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                  onChange={(e) => setIdFile(e.target.files?.[0] ?? null)}
                  className="w-full text-xs text-slate-700 file:mr-3 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:border file:border-slate-300 file:rounded-md file:bg-white file:cursor-pointer"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="admission-motivation">
                  Lettre de motivation (30 caractères au minimum)
                </label>
                <textarea
                  id="admission-motivation"
                  required
                  rows={3}
                  minLength={30}
                  value={motivation}
                  onChange={(e) => setMotivation(e.target.value)}
                  placeholder="Précisez votre parcours et votre projet académique…"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="admission-pay-method">
                  Moyen de règlement des frais de dossier ({formatCurrencyGnf(program.applicationFeeGnf)})
                </label>
                <select
                  id="admission-pay-method"
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as FeeMethod)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
                >
                  {FEE_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {formatPaymentMethodLabel(m)}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-slate-500 mt-1">
                  Mobile money ouvrira à l'activation des comptes professionnels de l'établissement.
                </p>
              </div>
              {payMethod === 'carte_bancaire' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1" htmlFor="admission-payer">
                    Titulaire / référence de la carte (à saisir sur la page sécurisée)
                  </label>
                  <input
                    id="admission-payer"
                    type="text"
                    value={payerAccount}
                    onChange={(e) => setPayerAccount(e.target.value)}
                    placeholder="Optionnel en démonstration"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                  />
                </div>
              )}
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 bg-[#114B36] hover:bg-[#0B3526] text-white text-xs font-semibold rounded-md cursor-pointer disabled:opacity-50"
              >
                {submitting ? 'Transmission en cours…' : 'Déposer le dossier, puis régler les frais'}
              </button>
            </form>
          )}
        </aside>
      </div>

      {checkout && (
        <CheckoutModal
          context={checkout}
          onClose={() => {
            setCheckout(null);
            void loadStatus();
          }}
          onConfirmPayment={handleConfirmPayment}
        />
      )}
    </div>
  );
}

import { useEffect, useState } from 'react';
import { Award, Calendar, CheckCircle2, CreditCard, FileText, Laptop, Lock, Play, Shield } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatCurrencyXof, formatPaymentMethodLabel } from '../lib/academicRules';
import type { PersonalOverview } from '../types';
import type { CheckoutContext } from './CheckoutModal';

interface PersonalSpaceViewProps {
  overview: PersonalOverview | null;
  loading: boolean;
  onRefresh: () => Promise<void>;
  onOpenLms: (programId: number) => void;
  onOpenCheckout: (ctx: CheckoutContext) => void;
  onVerifyCertificate: (certNumber: string) => void;
  onNavigateToAdmission: (programId: number) => void;
}

interface SessionItem {
  id: number;
  deviceLabel: string;
  ipAddress: string;
  lastActiveAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

export function PersonalSpaceView({
  overview,
  loading,
  onRefresh,
  onOpenLms,
  onOpenCheckout,
  onVerifyCertificate,
  onNavigateToAdmission,
}: PersonalSpaceViewProps) {
  const [activeTab, setActiveTab] = useState<'courses' | 'admissions' | 'payments' | 'exams' | 'sessions'>('courses');
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const loadSessions = async () => {
    try {
      const res = await apiRequest<{ sessions: SessionItem[] }>('/api/auth/sessions');
      setSessions(res.sessions);
    } catch {
      // ignore if unauthenticated
    }
  };

  useEffect(() => {
    if (activeTab === 'sessions') {
      void loadSessions();
    }
  }, [activeTab]);

  const handleRevokeSession = async (sessionId: number) => {
    await apiRequest(`/api/auth/sessions/${sessionId}`, { method: 'DELETE' });
    setActionMsg('Session révoquée immédiatement.');
    await loadSessions();
  };

  const handleIssueAttendanceAttestation = async (programId: number) => {
    setActionMsg(null);
    try {
      const res = await apiRequest<{ certificateNumber: string }>('/api/certificates/issue-attendance', {
        method: 'POST',
        body: JSON.stringify({ programId }),
      });
      await onRefresh();
      setActionMsg(`Attestation d’assiduité générée : ${res.certificateNumber}`);
      setActiveTab('exams');
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Impossible de générer l’attestation.');
    }
  };

  if (loading || !overview) {
    return (
      <div className="max-w-[1280px] mx-auto px-6 py-12">
        <div className="h-48 bg-white border border-slate-200 rounded-lg animate-pulse" />
      </div>
    );
  }

  const statusLabel = (s: string) => {
    const map: Record<string, string> = {
      prospect: 'Prospect',
      candidat: 'Candidat en cours d’admission',
      etudiant_admis: 'Étudiant admis',
      auditeur: 'Auditeur',
      diplome: 'Diplômé',
    };
    return map[s] || s;
  };

  return (
    <div className="max-w-[1280px] mx-auto px-6 py-10 space-y-8">
      {/* Header Summary */}
      <div className="bg-white border border-slate-200 rounded-lg p-6 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div>
          <p className="text-xs text-slate-500">
            Espace personnel · {statusLabel(overview.user.academicStatus)} · {overview.user.email}
          </p>
          <h1 className="font-academic text-3xl font-semibold text-slate-900 mt-1">
            {overview.user.firstName} {overview.user.lastName}
          </h1>
        </div>
        <div className="grid grid-cols-3 gap-6 text-right">
          <div>
            <p className="text-xs text-slate-500">Formations</p>
            <p className="font-mono-tabular text-xl font-semibold text-slate-900">{overview.enrollments.length}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Candidatures</p>
            <p className="font-mono-tabular text-xl font-semibold text-slate-900">{overview.admissions.length}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Certificats</p>
            <p className="font-mono-tabular text-xl font-semibold text-slate-900">{overview.certificates.length}</p>
          </div>
        </div>
      </div>

      {actionMsg && (
        <div role="status" className="p-3.5 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-800">
          {actionMsg}
        </div>
      )}

      {/* Segmented Workspace Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200 w-fit">
        {(
          [
            ['courses', 'Mes formations & Audit'],
            ['admissions', 'Dossiers d’admission'],
            ['payments', 'Paiements & Échéanciers'],
            ['exams', 'Examens & Certificats'],
            ['sessions', 'Sécurité & Sessions'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === id ? 'bg-white text-[#114B36] shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Tab 1: Courses & Audit */}
      {activeTab === 'courses' && (
        <div className="space-y-5">
          {overview.enrollments.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg p-10 text-center text-sm text-slate-600">
              Aucune inscription ou voie d’audit active pour le moment. Explorez le catalogue pour démarrer.
            </div>
          ) : (
            overview.enrollments.map((enr) => (
              <div
                key={enr.id}
                className="bg-white border border-slate-200 rounded-lg p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6"
              >
                <div className="space-y-2 max-w-2xl">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="font-mono-tabular font-semibold text-[#114B36]">{enr.programCode}</span>
                    <span aria-hidden="true">·</span>
                    <span>{enr.track === 'audit' ? 'Voie d’audit gratuite (14 j)' : 'Parcours certifiant'}</span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={`font-semibold ${
                        enr.status === 'active' || enr.status === 'completed' ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {enr.status === 'blocked_payment'
                        ? 'Accès bloqué (retard échéancier)'
                        : enr.status === 'expired'
                        ? 'Audit expiré'
                        : enr.status === 'completed'
                        ? 'Parcours terminé'
                        : 'Accès actif'}
                    </span>
                  </div>

                  <h2 className="font-academic text-2xl font-semibold text-slate-900">{enr.programTitle}</h2>

                  <div className="flex flex-wrap items-center gap-6 pt-1 text-xs text-slate-600">
                    <span>
                      Progression :{' '}
                      <strong className="font-mono-tabular text-slate-900">{enr.progressPercent}%</strong>
                    </span>
                    <span>
                      Assiduité webcam vérifiée :{' '}
                      <strong className="font-mono-tabular text-slate-900">{enr.webcamAttendancePercent}%</strong> (min.{' '}
                      {enr.minAttendancePercent}%)
                    </span>
                  </div>

                  {/* Audit countdown banner */}
                  {enr.track === 'audit' && enr.auditInfo && (() => {
                    const matchingAdm = overview.admissions.find(
                      (a) => a.programId === enr.programId && a.status !== 'rejected'
                    );
                    return (
                      <div className="mt-2 p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900 flex flex-wrap items-center justify-between gap-3">
                        <span>
                          {enr.auditInfo.isExpired
                            ? 'Votre audit gratuit de 14 jours est expiré. Passez en voie certifiante en conservant vos ' +
                              enr.progressPercent +
                              '% d’avancement.'
                            : `Audit gratuit : il reste ${enr.auditInfo.daysRemaining} jour(s). Votre progression (${enr.progressPercent}%) est conservée lors du passage en voie certifiante.`}
                        </span>
                        {enr.programType === 'ponctuelle' ? (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenCheckout({
                                programId: enr.programId,
                                programTitle: enr.programTitle,
                                programType: 'ponctuelle',
                                purpose: 'ponctuelle',
                                amountXof: enr.priceXof,
                                defaultPhone: overview.user.phone,
                              })
                            }
                            className="px-3 py-1.5 bg-[#114B36] text-white font-semibold rounded cursor-pointer shrink-0"
                          >
                            Passer en voie certifiante
                          </button>
                        ) : !matchingAdm ? (
                          <button
                            type="button"
                            onClick={() => onNavigateToAdmission(enr.programId)}
                            className="px-3 py-1.5 bg-[#114B36] text-white font-semibold rounded cursor-pointer shrink-0"
                          >
                            Déposer un dossier d’admission
                          </button>
                        ) : matchingAdm.status === 'pending' ? (
                          <button
                            type="button"
                            onClick={() => setActiveTab('admissions')}
                            className="px-3 py-1.5 border border-amber-400 bg-white text-amber-900 font-semibold rounded cursor-pointer shrink-0"
                          >
                            Dossier en cours d’examen
                          </button>
                        ) : !matchingAdm.registrationFeePaid ? (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenCheckout({
                                programId: enr.programId,
                                programTitle: enr.programTitle,
                                programType: 'cursus',
                                purpose: 'registration_fee',
                                amountXof: matchingAdm.registrationFeeXof,
                                defaultPhone: overview.user.phone,
                              })
                            }
                            className="px-3 py-1.5 bg-[#114B36] text-white font-semibold rounded cursor-pointer shrink-0"
                          >
                            Régler l’inscription annuelle
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenCheckout({
                                programId: enr.programId,
                                programTitle: enr.programTitle,
                                programType: 'cursus',
                                purpose: 'tuition',
                                amountXof: enr.priceXof,
                                defaultPhone: overview.user.phone,
                              })
                            }
                            className="px-3 py-1.5 bg-[#114B36] text-white font-semibold rounded cursor-pointer shrink-0"
                          >
                            Passer en voie certifiante
                          </button>
                        )}
                      </div>
                    );
                  })()}
                </div>

                <div className="flex flex-wrap items-center gap-3 shrink-0">
                  {enr.programType === 'ponctuelle' && enr.track === 'certified' && (
                    <button
                      type="button"
                      onClick={() => handleIssueAttendanceAttestation(enr.programId)}
                      className="px-4 py-2.5 border border-slate-300 text-slate-800 hover:bg-slate-50 text-xs font-semibold rounded-md cursor-pointer"
                    >
                      Attestation d’assiduité
                    </button>
                  )}

                  {enr.status === 'blocked_payment' || enr.status === 'expired' ? (
                    <span className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-slate-100 text-slate-500 text-xs font-semibold rounded-md">
                      <Lock className="w-4 h-4" /> Accès verrouillé
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onOpenLms(enr.programId)}
                      className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#114B36] hover:bg-[#0B3526] text-white text-xs font-semibold rounded-md cursor-pointer"
                    >
                      <Play className="w-4 h-4" />
                      Ouvrir la salle de cours
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Tab 2: Admissions */}
      {activeTab === 'admissions' && (
        <div className="space-y-4">
          {overview.admissions.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-lg p-10 text-center text-sm text-slate-600">
              Aucun dossier d’admission déposé. Les formations ponctuelles ne nécessitent pas de dossier d’admission.
            </div>
          ) : (
            overview.admissions.map((adm) => (
              <div key={adm.id} className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <p className="text-xs font-mono-tabular text-slate-500">
                      {adm.programCode} · Déposé le {new Date(adm.createdAt).toLocaleDateString('fr-FR')}
                    </p>
                    <h2 className="font-academic text-2xl font-semibold text-slate-900">{adm.programTitle}</h2>
                  </div>
                  <span
                    className={`text-xs font-semibold px-3 py-1 rounded border ${
                      adm.status === 'validated'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : adm.status === 'rejected'
                        ? 'bg-red-50 border-red-200 text-red-800'
                        : 'bg-amber-50 border-amber-200 text-amber-800'
                    }`}
                  >
                    {adm.status === 'validated'
                      ? 'Admission validée'
                      : adm.status === 'rejected'
                      ? 'Dossier non retenu'
                      : 'En attente de validation'}
                  </span>
                </div>

                <div className="text-xs text-slate-600 space-y-1">
                  <p className="font-semibold text-slate-800">Pièces justificatives transmises :</p>
                  <div className="flex flex-wrap gap-4">
                    {adm.documents.map((d, i) => (
                      <span key={i} className="inline-flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5 text-[#114B36]" />
                        {d.type} ({d.filename})
                      </span>
                    ))}
                  </div>
                </div>

                {adm.reviewerComment && (
                  <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 p-3 rounded-md">
                    <strong>Décision administrative :</strong> {adm.reviewerComment}
                  </p>
                )}

                {adm.status === 'validated' && (
                  <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100">
                    {!adm.registrationFeePaid ? (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            onOpenCheckout({
                              programId: adm.programId,
                              programTitle: adm.programTitle,
                              programType: 'cursus',
                              purpose: 'registration_fee',
                              amountXof: adm.registrationFeeXof,
                              defaultPhone: overview.user.phone,
                            })
                          }
                          className="px-4 py-2 bg-[#114B36] text-white text-xs font-semibold rounded-md cursor-pointer"
                        >
                          Régler les frais d’inscription annuels ({formatCurrencyXof(adm.registrationFeeXof)})
                        </button>
                        <span className="text-xs text-slate-500">
                          Étape suivante : règlement des frais de cursus dès confirmation de l’inscription annuelle.
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                          <CheckCircle2 className="w-4 h-4" /> Frais d’inscription réglés
                        </span>
                        {!overview.enrollments.some((e) => e.programId === adm.programId && e.track === 'certified') && (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenCheckout({
                                programId: adm.programId,
                                programTitle: adm.programTitle,
                                programType: 'cursus',
                                purpose: 'tuition',
                                amountXof: adm.priceXof,
                                defaultPhone: overview.user.phone,
                              })
                            }
                            className="px-4 py-2 bg-[#114B36] hover:bg-[#0B3526] text-white text-xs font-semibold rounded-md cursor-pointer"
                          >
                            Régler les frais de cursus (intégral ou 3 tranches)
                          </button>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* Tab 3: Payments & Installments */}
      {activeTab === 'payments' && (
        <div className="space-y-8">
          {/* Installments */}
          {overview.enrollments.some((e) => e.installments.length > 0) && (
            <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
                <h2 className="font-academic text-xl font-semibold text-slate-900">Échéanciers de scolarité</h2>
                <CreditCard className="w-4 h-4 text-[#114B36]" />
              </div>
              <div className="divide-y divide-slate-200">
                {overview.enrollments.flatMap((e) =>
                  e.installments.map((inst) => (
                    <div key={inst.id} className="px-6 py-4 flex flex-wrap items-center justify-between gap-4 text-sm">
                      <div>
                        <p className="font-semibold text-slate-900">
                          {e.programCode} — {inst.label}
                        </p>
                        <p className="text-xs text-slate-500">
                          Échéance : {new Date(inst.dueDate).toLocaleDateString('fr-FR')}
                        </p>
                      </div>
                      <div className="flex items-center gap-4">
                        <span className="font-mono-tabular font-semibold text-slate-900">
                          {formatCurrencyXof(inst.amountXof)}
                        </span>
                        {inst.status === 'paid' ? (
                          <span className="text-xs font-semibold text-emerald-700">Payée</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenCheckout({
                                programId: e.programId,
                                programTitle: `${e.programTitle} (${inst.label})`,
                                programType: e.programType,
                                purpose: 'installment_pay',
                                amountXof: inst.amountXof,
                                installmentId: inst.id,
                                defaultPhone: overview.user.phone,
                              })
                            }
                            className="px-3.5 py-1.5 bg-[#114B36] text-white text-xs font-semibold rounded cursor-pointer"
                          >
                            Régler l’échéance
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>
          )}

          {/* Receipts History */}
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="font-academic text-xl font-semibold text-slate-900">Historique des reçus et factures</h2>
              <button
                type="button"
                onClick={() => window.print()}
                className="text-xs font-semibold text-[#114B36] hover:underline cursor-pointer"
              >
                Imprimer le relevé
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-3 px-6 font-semibold">N° Reçu</th>
                    <th className="py-3 px-6 font-semibold">Date</th>
                    <th className="py-3 px-6 font-semibold">Formation</th>
                    <th className="py-3 px-6 font-semibold">Moyen</th>
                    <th className="py-3 px-6 font-semibold text-right">Montant</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-slate-700">
                  {overview.payments.map((p) => (
                    <tr key={p.id}>
                      <td className="py-3 px-6 font-mono-tabular font-semibold text-slate-900">{p.receiptNumber}</td>
                      <td className="py-3 px-6 font-mono-tabular">
                        {new Date(p.createdAt).toLocaleDateString('fr-FR')}
                      </td>
                      <td className="py-3 px-6">{p.programTitle}</td>
                      <td className="py-3 px-6">{formatPaymentMethodLabel(p.method)}</td>
                      <td className="py-3 px-6 font-mono-tabular font-semibold text-right text-slate-900">
                        {formatCurrencyXof(p.amountXof)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* Tab 4: Exams & Certificates */}
      {activeTab === 'exams' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-academic text-2xl font-semibold text-slate-900">Évaluations présentielles</h2>
              <Calendar className="w-5 h-5 text-[#114B36]" />
            </div>
            {overview.examRegistrations.length === 0 ? (
              <p className="text-sm text-slate-600">Aucune convocation d’examen planifiée pour le moment.</p>
            ) : (
              overview.examRegistrations.map((er) => (
                <div key={er.id} className="p-4 border border-slate-200 rounded-md space-y-2 text-xs">
                  <p className="text-sm font-semibold text-slate-900">{er.examTitle}</p>
                  <p className="text-slate-600">
                    {er.programTitle} · Date : <strong className="font-mono-tabular">{er.sessionDate}</strong>
                  </p>
                  <p className="text-slate-600">
                    Lieu : {er.locationCampus} — {er.roomNumber} · Surveillant : {er.supervisorName}
                  </p>
                  {er.scoreOutOf20 !== null && (
                    <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                      <span className="font-semibold text-[#114B36]">
                        Note présentielle : <span className="font-mono-tabular">{er.scoreOutOf20}/20</span>
                      </span>
                      <span className="text-emerald-700 font-semibold">
                        {er.validatedByAdmin ? 'Résultat validé' : 'En cours de délibération'}
                      </span>
                    </div>
                  )}
                </div>
              ))
            )}
          </section>

          <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-academic text-2xl font-semibold text-slate-900">Certificats & Attestations</h2>
              <Award className="w-5 h-5 text-amber-700" />
            </div>
            {overview.certificates.length === 0 ? (
              <p className="text-sm text-slate-600">
                Aucun certificat délivré pour le moment. Les diplômes et certificats sont émis après validation de
                l’épreuve présentielle.
              </p>
            ) : (
              overview.certificates.map((cert) => (
                <div key={cert.certificateNumber} className="p-4 border border-slate-200 rounded-md space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-tabular text-xs font-semibold text-[#114B36]">
                      {cert.certificateNumber}
                    </span>
                    <span className="text-xs text-slate-500">
                      {new Date(cert.issuedAt).toLocaleDateString('fr-FR')}
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-slate-900">{cert.programTitle}</p>
                  <p className="text-xs text-slate-600">
                    Mention : {cert.mention || 'Validé'} · Assiduité : {cert.attendanceRate}% · {cert.totalHours} h
                  </p>
                  <button
                    type="button"
                    onClick={() => onVerifyCertificate(cert.certificateNumber)}
                    className="mt-1 text-xs font-semibold text-[#114B36] hover:underline cursor-pointer"
                  >
                    Ouvrir le certificat & QR Code vérifiable
                  </button>
                </div>
              ))
            )}
          </section>
        </div>
      )}

      {/* Tab 5: Active Sessions */}
      {activeTab === 'sessions' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h2 className="font-academic text-xl font-semibold text-slate-900">Sessions actives du compte</h2>
              <p className="text-xs text-slate-600">
                Limitation d’appareils simultanés et révocation immédiate des accès actifs.
              </p>
            </div>
            <Shield className="w-5 h-5 text-[#114B36]" />
          </div>
          <div className="divide-y divide-slate-200">
            {sessions.map((s) => (
              <div key={s.id} className="px-6 py-4 flex flex-wrap items-center justify-between gap-4 text-xs">
                <div className="flex items-center gap-3">
                  <Laptop className="w-4 h-4 text-slate-500" />
                  <div>
                    <p className="font-semibold text-slate-900">
                      {s.deviceLabel} {s.isCurrent ? '(Session actuelle)' : ''}
                    </p>
                    <p className="text-slate-500 font-mono-tabular">
                      IP : {s.ipAddress} · Dernière activité : {new Date(s.lastActiveAt).toLocaleString('fr-FR')}
                    </p>
                  </div>
                </div>
                {!s.isCurrent && (
                  <button
                    type="button"
                    onClick={() => handleRevokeSession(s.id)}
                    className="px-3 py-1.5 border border-red-200 text-red-700 rounded hover:bg-red-50 font-semibold cursor-pointer"
                  >
                    Révoquer
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

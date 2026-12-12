import { useEffect, useState } from 'react';
import { Award, Download, Mail, ShieldCheck } from 'lucide-react';
import { apiRequest, getAuthToken } from '../lib/api';
import { formatCurrencyXof, formatPaymentMethodLabel, type PaymentMethod } from '../lib/academicRules';

interface AdminDashboardData {
  kpis: {
    totalRevenueXof: number;
    totalEnrollments: number;
    avgProgressPercent: number;
    avgWebcamAttendancePercent: number;
    pendingAdmissionsCount: number;
  };
  revenueByMethod: Array<{ method: PaymentMethod; total: number; count: number }>;
  programBreakdown: Array<{
    id: number;
    code: string;
    title: string;
    type: string;
    isPublished: boolean;
    auditEligible: boolean;
    priceXof: number;
    enrolledCount: number;
    avgProgress: number;
    avgAttendance: number;
  }>;
  admissions: Array<{
    id: number;
    studentName: string;
    email: string;
    phone: string;
    programTitle: string;
    programCode: string;
    status: 'pending' | 'validated' | 'rejected';
    documents: Array<{ type: string; filename: string }>;
    motivationNote: string;
    reviewerComment: string | null;
    createdAt: string;
  }>;
  installments: Array<{
    id: number;
    enrollmentId: number;
    studentName: string;
    email: string;
    programTitle: string;
    label: string;
    amountXof: number;
    dueDate: string;
    status: string;
    reminderSentCount: number;
    enrollmentStatus: string;
  }>;
  examRegistrations: Array<{
    id: number;
    studentName: string;
    examTitle: string;
    programTitle: string;
    sessionDate: string;
    attendanceSigned: boolean;
    scoreOutOf20: number | null;
    validatedByAdmin: boolean;
    canIssueCertificate: boolean;
    suggestedMention: string | null;
  }>;
  certificates: Array<{
    id: number;
    certificateNumber: string;
    holderName: string;
    programTitle: string;
    docType: string;
    issuedAt: string;
    mention: string | null;
  }>;
  securityLogs: Array<{
    id: number;
    email: string | null;
    event_type: string;
    severity: string;
    ip_address: string;
    details: string;
    created_at: string;
  }>;
  emailLogs: Array<{
    id: number;
    recipient_email: string;
    template_key: string;
    subject: string;
    status: string;
    created_at: string;
  }>;
}

export function AdminBackOfficeView({ onCatalogMutated }: { onCatalogMutated: () => Promise<void> }) {
  const [data, setData] = useState<AdminDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'overview' | 'admissions' | 'catalog' | 'finance' | 'exams' | 'logs'>('overview');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [decisionNotes, setDecisionNotes] = useState<Record<number, string>>({});

  // New program form
  const [newCode, setNewCode] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newType, setNewType] = useState<'cursus' | 'ponctuelle'>('ponctuelle');
  const [newDomain, setNewDomain] = useState('Gestion & Management');
  const [newPrice, setNewPrice] = useState(1500000);
  const [newHours, setNewHours] = useState(40);
  const [newAudit, setNewAudit] = useState(true);

  const loadDashboard = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<AdminDashboardData>('/api/admin/dashboard');
      setData(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDashboard();
  }, []);

  const handleAdmissionDecision = async (id: number, decision: 'validated' | 'rejected') => {
    const comment = decisionNotes[id] || (decision === 'validated' ? 'Dossier complet et conforme.' : '');
    try {
      await apiRequest(`/api/admin/admissions/${id}/decision`, {
        method: 'POST',
        body: JSON.stringify({ decision, comment }),
      });
      setFeedback(
        decision === 'validated'
          ? 'Admission validée et notification envoyée via Resend.'
          : 'Dossier refusé avec motif transmis via Resend.'
      );
      await loadDashboard();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Erreur lors du traitement.');
    }
  };

  const handleTogglePublish = async (programId: number) => {
    await apiRequest(`/api/admin/programs/${programId}/toggle`, { method: 'PATCH' });
    await loadDashboard();
    await onCatalogMutated();
  };

  const handleCreateProgram = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/api/admin/programs', {
      method: 'POST',
      body: JSON.stringify({
        code: newCode,
        title: newTitle,
        type: newType,
        domain: newDomain,
        priceXof: newPrice,
        totalHours: newHours,
        auditEligible: newAudit,
      }),
    });
    setNewCode('');
    setNewTitle('');
    setFeedback('Nouvelle formation publiée dans le catalogue.');
    await loadDashboard();
    await onCatalogMutated();
  };

  const handleSendReminder = async (installmentId: number) => {
    await apiRequest(`/api/admin/installments/${installmentId}/remind`, { method: 'POST' });
    setFeedback('Relance d’échéancier envoyée par e-mail via Resend.');
    await loadDashboard();
  };

  const handleToggleBlock = async (enrollmentId: number) => {
    await apiRequest(`/api/admin/enrollments/${enrollmentId}/block-toggle`, { method: 'POST' });
    setFeedback('Statut d’accès mis à jour.');
    await loadDashboard();
  };

  const handleIssueCertificate = async (registrationId: number) => {
    try {
      const res = await apiRequest<{ certificateNumber: string }>('/api/admin/certificates/issue', {
        method: 'POST',
        body: JSON.stringify({ registrationId }),
      });
      setFeedback(`Certificat signé émis : ${res.certificateNumber}`);
      await loadDashboard();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Impossible d’émettre le certificat.');
    }
  };

  const handleDownloadCsv = async () => {
    const token = getAuthToken();
    const res = await fetch('/api/admin/exports/finance.csv', {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'valmont-export-financier.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading || !data) {
    return (
      <div className="max-w-[1280px] mx-auto px-6 py-12">
        <div className="h-72 bg-white border border-slate-200 rounded-lg animate-pulse" />
      </div>
    );
  }

  return (
    <div className="max-w-[1320px] mx-auto px-6 py-10 space-y-8">
      <div className="border-b border-slate-200 pb-6 space-y-5">
        <div>
          <p className="text-xs font-medium text-[#114B36]">
            Back-office administratif & direction
          </p>
          <h1 className="font-academic text-3xl sm:text-4xl font-semibold text-slate-900 mt-1">
            Pilotage académique, financier et sécurité
          </h1>
        </div>
        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200 max-w-full overflow-x-auto">
          {(
            [
              ['overview', 'Tableau de bord'],
              ['admissions', `Admissions (${data.kpis.pendingAdmissionsCount})`],
              ['catalog', 'Catalogue'],
              ['finance', 'Finances & Échéanciers'],
              ['exams', 'Examens & Certificats'],
              ['logs', 'Sécurité & Resend'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md cursor-pointer whitespace-nowrap shrink-0 ${
                tab === id ? 'bg-white text-[#114B36] shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {feedback && (
        <div role="status" className="p-3.5 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-900">
          {feedback}
        </div>
      )}

      {/* Overview KPIs */}
      {tab === 'overview' && (
        <div className="space-y-8">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs text-slate-500">Revenus encaissés</p>
              <p className="font-mono-tabular text-2xl font-semibold text-slate-900 mt-1">
                {formatCurrencyXof(data.kpis.totalRevenueXof)}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs text-slate-500">Inscriptions actives</p>
              <p className="font-mono-tabular text-2xl font-semibold text-slate-900 mt-1">
                {data.kpis.totalEnrollments}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs text-slate-500">Assiduité webcam moyenne</p>
              <p className="font-mono-tabular text-2xl font-semibold text-slate-900 mt-1">
                {data.kpis.avgWebcamAttendancePercent}%
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs text-slate-500">Progression moyenne</p>
              <p className="font-mono-tabular text-2xl font-semibold text-slate-900 mt-1">
                {data.kpis.avgProgressPercent}%
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200">
                <h2 className="font-academic text-xl font-semibold text-slate-900">
                  Performance par formation
                </h2>
              </div>
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-3 px-5 font-semibold">Programme</th>
                    <th className="py-3 px-5 font-semibold text-right">Inscrits</th>
                    <th className="py-3 px-5 font-semibold text-right">Progression</th>
                    <th className="py-3 px-5 font-semibold text-right">Assiduité</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-slate-700">
                  {data.programBreakdown.map((pb) => (
                    <tr key={pb.id}>
                      <td className="py-3 px-5 font-medium text-slate-900">
                        {pb.code} — {pb.title}
                      </td>
                      <td className="py-3 px-5 font-mono-tabular text-right">{pb.enrolledCount}</td>
                      <td className="py-3 px-5 font-mono-tabular text-right">{pb.avgProgress}%</td>
                      <td className="py-3 px-5 font-mono-tabular text-right">{pb.avgAttendance}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200">
                <h2 className="font-academic text-xl font-semibold text-slate-900">
                  Répartition par moyen de paiement
                </h2>
              </div>
              <div className="divide-y divide-slate-200">
                {data.revenueByMethod.map((rm) => (
                  <div key={rm.method} className="px-6 py-3.5 flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-800">
                      {formatPaymentMethodLabel(rm.method)} ({rm.count})
                    </span>
                    <span className="font-mono-tabular font-semibold text-slate-900">
                      {formatCurrencyXof(rm.total)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Admissions Workflow */}
      {tab === 'admissions' && (
        <div className="space-y-4">
          {data.admissions.map((adm) => (
            <div key={adm.id} className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-xs text-slate-500">
                    {adm.programCode} · {adm.programTitle}
                  </p>
                  <h2 className="font-academic text-2xl font-semibold text-slate-900">{adm.studentName}</h2>
                  <p className="text-xs text-slate-600">
                    {adm.email} · {adm.phone}
                  </p>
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
                  {adm.status === 'validated' ? 'Admis' : adm.status === 'rejected' ? 'Rejeté' : 'À instruire'}
                </span>
              </div>

              <p className="text-xs text-slate-700 bg-slate-50 p-3 rounded border border-slate-200">
                <strong>Motivation :</strong> {adm.motivationNote}
              </p>

              <div className="text-xs text-slate-600">
                <strong>Pièces :</strong> {adm.documents.map((d) => `${d.type} (${d.filename})`).join(' · ')}
              </div>

              {adm.status === 'pending' && (
                <div className="flex flex-col sm:flex-row gap-3 pt-2 border-t border-slate-100">
                  <input
                    type="text"
                    placeholder="Commentaire ou motif de décision (obligatoire en cas de rejet)"
                    value={decisionNotes[adm.id] || ''}
                    onChange={(e) => setDecisionNotes((prev) => ({ ...prev, [adm.id]: e.target.value }))}
                    className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded"
                  />
                  <button
                    type="button"
                    onClick={() => handleAdmissionDecision(adm.id, 'validated')}
                    className="px-4 py-2 bg-[#114B36] text-white text-xs font-semibold rounded cursor-pointer"
                  >
                    Valider l’admission
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAdmissionDecision(adm.id, 'rejected')}
                    className="px-4 py-2 border border-red-300 text-red-700 text-xs font-semibold rounded hover:bg-red-50 cursor-pointer"
                  >
                    Rejeter
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Catalog Management */}
      {tab === 'catalog' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="font-academic text-xl font-semibold text-slate-900">Offres publiées & retraits</h2>
            </div>
            <div className="divide-y divide-slate-200">
              {data.programBreakdown.map((p) => (
                <div key={p.id} className="px-6 py-4 flex items-center justify-between gap-4 text-xs">
                  <div>
                    <p className="font-semibold text-sm text-slate-900">
                      {p.code} — {p.title}
                    </p>
                    <p className="text-slate-500">
                      {p.type === 'cursus' ? 'Cursus diplômant' : 'Formation ponctuelle'} ·{' '}
                      {formatCurrencyXof(p.priceXof)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleTogglePublish(p.id)}
                    className={`px-3.5 py-1.5 font-semibold rounded border cursor-pointer ${
                      p.isPublished
                        ? 'border-emerald-300 text-emerald-800 bg-emerald-50'
                        : 'border-slate-300 text-slate-600 bg-slate-100'
                    }`}
                  >
                    {p.isPublished ? 'Publiée (Retirer)' : 'Retirée (Publier)'}
                  </button>
                </div>
              ))}
            </div>
          </div>

          <form onSubmit={handleCreateProgram} className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-6 space-y-3">
            <h2 className="font-academic text-xl font-semibold text-slate-900">Publier une nouvelle offre</h2>
            <input
              type="text"
              required
              value={newCode}
              onChange={(e) => setNewCode(e.target.value)}
              placeholder="Code unique (ex. MGT-101)"
              className="w-full px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded"
            />
            <input
              type="text"
              required
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Intitulé complet de la formation"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded"
            />
            <div className="grid grid-cols-2 gap-3">
              <select
                value={newType}
                onChange={(e) => setNewType(e.target.value as 'cursus' | 'ponctuelle')}
                className="px-3 py-2 text-xs border border-slate-300 rounded bg-white"
              >
                <option value="ponctuelle">Formation ponctuelle</option>
                <option value="cursus">Cursus diplômant</option>
              </select>
              <input
                type="text"
                required
                value={newDomain}
                onChange={(e) => setNewDomain(e.target.value)}
                placeholder="Domaine"
                className="px-3 py-2 text-xs border border-slate-300 rounded"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="number"
                required
                value={newPrice}
                onChange={(e) => setNewPrice(Number(e.target.value))}
                placeholder="Tarif (GNF)"
                className="px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded"
              />
              <input
                type="number"
                required
                value={newHours}
                onChange={(e) => setNewHours(Number(e.target.value))}
                placeholder="Volume horaire"
                className="px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={newAudit}
                onChange={(e) => setNewAudit(e.target.checked)}
                className="accent-[#114B36]"
              />
              Ouvrir la voie d’audit gratuite (14 jours)
            </label>
            <button
              type="submit"
              className="w-full py-2.5 bg-[#114B36] text-white text-xs font-semibold rounded cursor-pointer"
            >
              Publier dans le catalogue
            </button>
          </form>
        </div>
      )}

      {/* Finance & Installments */}
      {tab === 'finance' && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <h2 className="font-academic text-2xl font-semibold text-slate-900">
              Suivi des échéanciers et relances automatiques
            </h2>
            <button
              type="button"
              onClick={handleDownloadCsv}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#114B36] text-white text-xs font-semibold rounded-md cursor-pointer"
            >
              <Download className="w-4 h-4" /> Exporter comptabilité (CSV)
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-3 px-5 font-semibold">Étudiant</th>
                  <th className="py-3 px-5 font-semibold">Échéance</th>
                  <th className="py-3 px-5 font-semibold text-right">Montant</th>
                  <th className="py-3 px-5 font-semibold">Statut</th>
                  <th className="py-3 px-5 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-slate-700">
                {data.installments.map((inst) => (
                  <tr key={inst.id}>
                    <td className="py-3 px-5">
                      <span className="font-semibold text-slate-900 block">{inst.studentName}</span>
                      <span className="text-slate-500">{inst.programTitle}</span>
                    </td>
                    <td className="py-3 px-5 font-mono-tabular">
                      {inst.label} ({new Date(inst.dueDate).toLocaleDateString('fr-FR')})
                    </td>
                    <td className="py-3 px-5 font-mono-tabular font-semibold text-right">
                      {formatCurrencyXof(inst.amountXof)}
                    </td>
                    <td className="py-3 px-5">
                      {inst.status === 'paid' ? 'Réglée' : `En attente (${inst.reminderSentCount} relance)`}
                    </td>
                    <td className="py-3 px-5 text-right space-x-2">
                      {inst.status !== 'paid' && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleSendReminder(inst.id)}
                            className="px-3 py-1 border border-slate-300 rounded hover:bg-slate-50 font-semibold cursor-pointer"
                          >
                            Relancer
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleBlock(inst.enrollmentId)}
                            className="px-3 py-1 border border-red-200 text-red-700 rounded hover:bg-red-50 font-semibold cursor-pointer"
                          >
                            {inst.enrollmentStatus === 'blocked_payment' ? 'Débloquer' : 'Bloquer accès'}
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Exams & Certificates */}
      {tab === 'exams' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="font-academic text-xl font-semibold text-slate-900">
                Validation des évaluations présentielles
              </h2>
            </div>
            <div className="divide-y divide-slate-200">
              {data.examRegistrations.map((er) => (
                <div key={er.id} className="px-6 py-4 flex flex-wrap items-center justify-between gap-4 text-xs">
                  <div>
                    <p className="font-semibold text-sm text-slate-900">{er.studentName}</p>
                    <p className="text-slate-600">{er.examTitle}</p>
                    <p className="font-mono-tabular text-slate-500">
                      Note : {er.scoreOutOf20 !== null ? `${er.scoreOutOf20}/20` : 'En attente de saisie enseignant'}
                    </p>
                  </div>
                  <div>
                    {er.validatedByAdmin ? (
                      <span className="text-emerald-700 font-semibold">Validé & Certifié</span>
                    ) : er.canIssueCertificate ? (
                      <button
                        type="button"
                        onClick={() => handleIssueCertificate(er.id)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#114B36] text-white font-semibold rounded cursor-pointer"
                      >
                        <Award className="w-3.5 h-3.5" /> Émettre le certificat ({er.suggestedMention})
                      </button>
                    ) : (
                      <span className="text-slate-500">Conditions présentielles non réunies</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="font-academic text-xl font-semibold text-slate-900">Certificats délivrés</h2>
            </div>
            <div className="divide-y divide-slate-200">
              {data.certificates.map((c) => (
                <div key={c.id} className="px-6 py-3.5 text-xs space-y-0.5">
                  <p className="font-mono-tabular font-semibold text-[#114B36]">{c.certificateNumber}</p>
                  <p className="font-semibold text-slate-900">{c.holderName}</p>
                  <p className="text-slate-600">
                    {c.programTitle} · {c.mention || 'Validé'}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Security & Resend Transactional Logs */}
      {tab === 'logs' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="font-academic text-xl font-semibold text-slate-900">Journaux d’accès & sécurité</h2>
              <ShieldCheck className="w-4 h-4 text-[#114B36]" />
            </div>
            <div className="divide-y divide-slate-200 max-h-[460px] overflow-y-auto">
              {data.securityLogs.map((log) => (
                <div key={log.id} className="px-5 py-3 text-xs space-y-0.5">
                  <div className="flex items-center justify-between text-slate-500 font-mono-tabular">
                    <span>{log.event_type}</span>
                    <span>{new Date(log.created_at).toLocaleString('fr-FR')}</span>
                  </div>
                  <p className="text-slate-800">{log.details}</p>
                  <p className="text-[11px] text-slate-500">
                    {log.email || 'Anonyme'} · IP {log.ip_address}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="font-academic text-xl font-semibold text-slate-900">
                Messagerie transactionnelle (Resend)
              </h2>
              <Mail className="w-4 h-4 text-[#114B36]" />
            </div>
            <div className="divide-y divide-slate-200 max-h-[460px] overflow-y-auto">
              {data.emailLogs.map((em) => (
                <div key={em.id} className="px-5 py-3 text-xs space-y-0.5">
                  <div className="flex items-center justify-between text-slate-500 font-mono-tabular">
                    <span>{em.template_key}</span>
                    <span>{em.status}</span>
                  </div>
                  <p className="font-semibold text-slate-900">{em.subject}</p>
                  <p className="text-[11px] text-slate-500">
                    À : {em.recipient_email} · {new Date(em.created_at).toLocaleString('fr-FR')}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

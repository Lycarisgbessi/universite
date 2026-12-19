import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Download, FileText, Landmark, RefreshCw, Shield, Users } from 'lucide-react';
import { apiRequest, apiDownload } from '../lib/api';
import { useSession } from '../lib/session';
import { formatCurrencyGnf } from '../../shared/academicRules.ts';
import type { DashboardDto } from '../../shared/api/admin.ts';
import type { AdminUserPageDto, AdminUserDetailDto, AdminSettingsDto } from '../../shared/api/admin.ts';
import type { AuditLogPageDto, SecurityLogPageDto, EmailJobPageDto } from '../../shared/api/admin.ts';

/**
 * Back-office : tableau de bord en temps réel, comptes, réglages, journaux, exports.
 * Chaque onglet se charge depuis l'API de son domaine ; les écritures journalisent.
 */

type Tab = 'dashboard' | 'comptes' | 'admissions' | 'reglages' | 'journaux';

export function AdminBackOfficeView() {
  const navigate = useNavigate();
  const session = useSession();
  const [tab, setTab] = useState<Tab>('dashboard');
  const [dashboard, setDashboard] = useState<DashboardDto | null>(null);
  const [users, setUsers] = useState<AdminUserPageDto | null>(null);
  const [userQuery, setUserQuery] = useState('');
  const [userDetail, setUserDetail] = useState<AdminUserDetailDto | null>(null);
  const [settings, setSettings] = useState<AdminSettingsDto | null>(null);
  const [graceInput, setGraceInput] = useState('');
  const [audit, setAudit] = useState<AuditLogPageDto | null>(null);
  const [security, setSecurity] = useState<SecurityLogPageDto | null>(null);
  const [emails, setEmails] = useState<EmailJobPageDto | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadDashboard = useCallback(async (): Promise<void> => {
    setDashboard(await apiRequest<DashboardDto>('/api/admin/dashboard').catch(() => null));
  }, []);

  const loadUsers = useCallback(async (search = ''): Promise<void> => {
    setUsers(
      await apiRequest<AdminUserPageDto>(`/api/admin/users?limit=20${search ? `&search=${encodeURIComponent(search)}` : ''}`).catch(
        () => null,
      ),
    );
  }, []);

  const loadLogs = useCallback(async (): Promise<void> => {
    const [auditRes, securityRes, emailsRes] = await Promise.all([
      apiRequest<AuditLogPageDto>('/api/admin/audit-logs?limit=30').catch(() => null),
      apiRequest<SecurityLogPageDto>('/api/admin/security-logs?limit=30').catch(() => null),
      apiRequest<EmailJobPageDto>('/api/admin/email-jobs?limit=30').catch(() => null),
    ]);
    setAudit(auditRes);
    setSecurity(securityRes);
    setEmails(emailsRes);
  }, []);

  const loadSettings = useCallback(async (): Promise<void> => {
    const res = await apiRequest<AdminSettingsDto>('/api/admin/settings').catch(() => null);
    setSettings(res);
    if (res) setGraceInput(String(res.settings.installmentGraceDays));
  }, []);

  useEffect(() => {
    if (!session.user) return;
    void (async () => {
      if (tab === 'dashboard') await loadDashboard();
      if (tab === 'comptes') await loadUsers();
      if (tab === 'reglages') await loadSettings();
      if (tab === 'journaux') await loadLogs();
    })();
  }, [tab, session.user, loadDashboard, loadUsers, loadSettings, loadLogs]);

  if (session.loading) {
    return (
      <div className="max-w-[1280px] mx-auto px-6 py-12" aria-busy="true">
        <div className="h-96 bg-white border border-slate-200 rounded-lg animate-pulse" />
      </div>
    );
  }

  if (!session.user) {
    navigate('/connexion');
    return null;
  }

  const canSettings = session.hasPermission('settings:manage');
  const canUsers = session.hasPermission('users:read');
  const canLogs = session.hasPermission('audit:read');

  const tabs: Array<[Tab, string]> = [
    ['dashboard', 'Tableau de bord'],
    ...(canUsers ? ([['comptes', 'Comptes']] as Array<[Tab, string]>) : []),
    ['admissions', 'Dossiers & examens'],
    ...(canSettings ? ([['reglages', 'Réglages']] as Array<[Tab, string]>) : []),
    ...(canLogs ? ([['journaux', 'Journaux']] as Array<[Tab, string]>) : []),
  ];

  return (
    <div className="max-w-[1280px] mx-auto px-6 py-10 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <p className="text-xs text-slate-500">Back-office administratif</p>
          <h1 className="font-academic text-3xl font-semibold text-slate-900">Administration</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void apiDownload('/api/admin/exports/payments.csv', 'encaissements.csv')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-300 text-slate-800 text-xs font-semibold rounded-md hover:border-[#114B36] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Encaissements CSV
          </button>
          <button
            type="button"
            onClick={() => void apiDownload('/api/admin/dashboard.pdf', 'tableau-de-bord.pdf')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-300 text-slate-800 text-xs font-semibold rounded-md hover:border-[#114B36] cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" /> Synthèse PDF
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200 w-fit text-xs">
        {tabs.map(([id, label]) => (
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

      {notice && (
        <div role="status" className="p-3.5 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-800">
          {notice}
        </div>
      )}

      {tab === 'dashboard' && dashboard && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-2 text-sm">
            <h2 className="font-academic text-lg font-semibold text-slate-900 flex items-center gap-2">
              <Landmark className="w-4 h-4 text-[#114B36]" /> Revenus
            </h2>
            <p>
              Encaissé au total : <strong className="font-mono-tabular">{formatCurrencyGnf(dashboard.revenue.totalGnf)}</strong>{' '}
              ({dashboard.revenue.paymentsCount} encaissements)
            </p>
            <p>
              Ce mois : <strong className="font-mono-tabular">{formatCurrencyGnf(dashboard.revenue.monthGnf)}</strong>
            </p>
            <p>
              Commandes en attente : {dashboard.revenue.pendingOrders} · Justificatifs à examiner :{' '}
              {dashboard.revenue.proofsToReview}
            </p>
          </section>
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-2 text-sm">
            <h2 className="font-academic text-lg font-semibold text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-[#114B36]" /> Inscriptions
            </h2>
            <p>
              Actives : <strong>{dashboard.enrollments.active}</strong> · Terminées : {dashboard.enrollments.completed} ·
              Audit : {dashboard.enrollments.auditors}
            </p>
            <p>Progression moyenne : {dashboard.enrollments.averageProgressPercent} %</p>
            {dashboard.enrollments.byProgram.map((line) => (
              <p key={line.programId} className="text-xs text-slate-600">
                {line.code} — {line.students} inscrit(s), {line.averageProgressPercent} %
              </p>
            ))}
          </section>
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-2 text-sm">
            <h2 className="font-academic text-lg font-semibold text-slate-900 flex items-center gap-2">
              <Shield className="w-4 h-4 text-[#114B36]" /> Assiduité vérifiée
            </h2>
            <p>
              Taux tous suivis : <strong>{dashboard.attendance.averageVerifiedPercent} %</strong>
            </p>
            <p>
              Séances en cours : {dashboard.attendance.liveSessions} · contrôles en attente :{' '}
              {dashboard.attendance.pendingChallenges} · séances suspectes : {dashboard.attendance.flaggedSessions}
            </p>
          </section>
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-2 text-sm">
            <h2 className="font-academic text-lg font-semibold text-slate-900">Activité</h2>
            <p>
              Comptes : {dashboard.activity.users} (dont {dashboard.activity.staff} membres d'équipe) · nouveaux ce
              mois : {dashboard.activity.newThisMonth}
            </p>
            <p>
              Examens à venir : {dashboard.activity.upcomingExamSessions} · copies attendues :{' '}
              {dashboard.activity.registrationsAwaitingGrade} · documents en vigueur :{' '}
              {dashboard.activity.certificatesIssued}
            </p>
            <p>
              E-mails : {dashboard.activity.emailsQueued} en attente, {dashboard.activity.emailsFailed} en échec
            </p>
          </section>
        </div>
      )}

      {tab === 'comptes' && (
        <div className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadUsers(userQuery);
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={userQuery}
              onChange={(e) => setUserQuery(e.target.value)}
              placeholder="Nom, adresse ou téléphone…"
              aria-label="Recherche de compte"
              className="flex-1 max-w-sm px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
            <button
              type="submit"
              className="px-3 py-2 bg-[#114B36] text-white text-xs font-semibold rounded-md cursor-pointer"
            >
              Rechercher
            </button>
          </form>
          {users && (
            <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs">
              {users.users.map((user) => (
                <div key={user.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-semibold text-slate-900">
                      {user.displayName}{' '}
                      <span className="font-normal text-slate-500">
                        {user.email || 'adresse effacée'} · {user.role}
                      </span>
                    </p>
                    <p className="text-slate-500">
                      {user.academicStatus} · {user.enrollmentsCount} inscription(s)
                      {!user.isActive ? ` · désactivé (${user.deactivationReason ?? 'sans motif'})` : ''}
                      {user.anonymizedAt ? ' · anonymisé' : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        setUserDetail(await apiRequest<AdminUserDetailDto>(`/api/admin/users/${user.id}`).catch(() => null));
                      }}
                      className="px-2.5 py-1 border border-slate-300 rounded hover:border-[#114B36] cursor-pointer"
                    >
                      Fiche
                    </button>
                    {session.hasPermission('users:manage') && (
                      <>
                        <button
                          type="button"
                          onClick={async () => {
                            const reason = window.prompt("Motif de désactivation :");
                            if (reason === null) return;
                            const res = await apiRequest(`/api/admin/users/${user.id}/status`, {
                              method: 'POST',
                              body: JSON.stringify({ isActive: user.isActive ? false : true, reason }),
                            }).catch((err) => {
                              setNotice(err instanceof Error ? err.message : 'Action refusée.');
                              return null;
                            });
                            if (res) await loadUsers(userQuery);
                          }}
                          className="px-2.5 py-1 border border-slate-300 rounded hover:border-[#114B36] cursor-pointer"
                        >
                          {user.isActive ? 'Désactiver' : 'Réactiver'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            if (!window.confirm('Anonymiser ce compte de façon irréversible ? Saisissez CONFIRMER :')) return;
                            const res = await apiRequest(`/api/admin/users/${user.id}/anonymize`, {
                              method: 'POST',
                              body: JSON.stringify({ confirmEmail: user.email }),
                            }).catch((err) => {
                              setNotice(err instanceof Error ? err.message : 'Anonymisation refusée.');
                              return null;
                            });
                            if (res) {
                              setNotice('Compte anonymisé.');
                              await loadUsers(userQuery);
                            }
                          }}
                          className="px-2.5 py-1 border border-red-200 text-red-700 rounded hover:bg-red-50 cursor-pointer"
                        >
                          Anonymiser
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          {userDetail && (
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="font-academic text-lg font-semibold text-slate-900">
                  Fiche de {userDetail.displayName}
                </h3>
                <button
                  type="button"
                  onClick={() => setUserDetail(null)}
                  className="text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  Fermer
                </button>
              </div>
              <p>
                Rôle : {userDetail.role} · statut : {userDetail.academicStatus} · sessions actives :{' '}
                {userDetail.activeSessions} · mot de passe choisi : {userDetail.passwordSet ? 'oui' : 'non'}
              </p>
              {userDetail.payments && (
                <p>
                  Encaissements : {userDetail.payments.count} pour{' '}
                  {formatCurrencyGnf(userDetail.payments.totalGnf)}
                </p>
              )}
              {userDetail.enrollments.map((enrollment) => (
                <p key={enrollment.id} className="text-slate-600">
                  {enrollment.program.title} — {enrollment.track} · {enrollment.status} · progression{' '}
                  {enrollment.progressPercent} % · assiduité {enrollment.attendancePercent} %
                </p>
              ))}
              {userDetail.certificates.map((certificate) => (
                <p key={certificate.id} className="text-slate-600">
                  {certificate.certificateNumber} — {certificate.docTitle} ({certificate.status})
                </p>
              ))}
              <button
                type="button"
                onClick={async () => {
                  await apiDownload(`/api/admin/exports/enrollments.csv`, 'inscriptions.csv');
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 border border-slate-300 rounded hover:border-[#114B36] cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" /> Exporter les inscriptions (CSV)
              </button>
            </div>
          )}
        </div>
      )}

      {tab === 'admissions' && (
        <div className="space-y-4 text-xs text-slate-600">
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
            <h2 className="font-academic text-lg font-semibold text-slate-900">Dossiers d'admission</h2>
            <p>
              Les dossiers se traitent dans l'API (<code>PATCH /api/admin/admission-documents/:id</code> et{' '}
              <code>POST /api/admin/admissions/:id/decision</code>) ; l'écran dédié arrive avec la consolidation de
              l'interface.
            </p>
            <button
              type="button"
              onClick={() => void apiDownload('/api/admin/exports/enrollments.csv', 'inscriptions.csv')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-300 text-slate-800 rounded hover:border-[#114B36] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Inscriptions CSV
            </button>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
            <h2 className="font-academic text-lg font-semibold text-slate-900">Examens et documents signés</h2>
            <p>
              Sessions d'examen, émargement, notes et publication sont pilotés par la direction pédagogique depuis le
              portail enseignant ; le registre des documents signés se consulte par formation (
              <code>GET /api/certificates?programId=…</code>) et le retrait se fait avec motif.
            </p>
          </div>
        </div>
      )}

      {tab === 'reglages' && settings && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 max-w-xl">
          <h2 className="font-academic text-lg font-semibold text-slate-900 flex items-center gap-2">
            <RefreshCw className="w-4 h-4 text-[#114B36]" /> Réglages (version du {settings.updatedAt ?? 'jamais modifié'})
          </h2>
          <label className="block text-xs text-slate-700" htmlFor="setting-grace">
            Délai de grâce avant blocage (jours, 0–90)
          </label>
          <input
            id="setting-grace"
            type="number"
            min={0}
            max={90}
            value={graceInput}
            onChange={(e) => setGraceInput(e.target.value)}
            className="w-32 px-3 py-2 text-xs border border-slate-300 rounded-md"
          />
          <button
            type="button"
            onClick={async () => {
              const res = await apiRequest<AdminSettingsDto>('/api/admin/settings', {
                method: 'PATCH',
                body: JSON.stringify({
                  settings: { installmentGraceDays: Number(graceInput) },
                  expectedUpdatedAt: settings.updatedAt,
                }),
              }).catch((err) => {
                setNotice(err instanceof Error ? err.message : 'Modification refusée.');
                return null;
              });
              if (res) {
                setSettings(res);
                setNotice('Réglages mis à jour.');
              }
            }}
            className="px-4 py-2 bg-[#114B36] text-white text-xs font-semibold rounded-md cursor-pointer"
          >
            Enregistrer
          </button>
        </div>
      )}

      {tab === 'journaux' && (
        <div className="space-y-6 text-xs">
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
            <h2 className="font-academic text-lg font-semibold text-slate-900">Actions d'administration</h2>
            {audit?.entries.map((entry) => (
              <p key={entry.id} className="text-slate-600 border-t border-slate-100 pt-1">
                {new Date(entry.at).toLocaleString('fr-FR')} · {entry.actor?.name ?? 'système'} · {entry.action}{' '}
                {entry.targetType ? `(${entry.targetType} ${entry.targetId})` : ''}
              </p>
            ))}
          </section>
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
            <h2 className="font-academic text-lg font-semibold text-slate-900">Événements de sécurité</h2>
            {security?.entries.map((entry) => (
              <p
                key={entry.id}
                className={`border-t border-slate-100 pt-1 ${
                  entry.severity === 'critical' ? 'text-red-700' : entry.severity === 'warning' ? 'text-amber-800' : 'text-slate-600'
                }`}
              >
                {new Date(entry.at).toLocaleString('fr-FR')} · {entry.eventType} · {entry.details}
              </p>
            ))}
          </section>
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
            <h2 className="font-academic text-lg font-semibold text-slate-900">File d'envoi des e-mails</h2>
            {emails?.jobs.map((job) => (
              <div key={job.id} className="border-t border-slate-100 pt-1 flex flex-wrap items-center justify-between gap-2">
                <p className="text-slate-600">
                  {new Date(job.at).toLocaleString('fr-FR')} · {job.templateKey} → {job.recipientEmail} ·{' '}
                  <span
                    className={
                      job.status === 'failed' ? 'text-red-700' : job.status === 'sent' ? 'text-emerald-700' : 'text-slate-600'
                    }
                  >
                    {job.status}
                  </span>
                  {job.error ? ` (${job.error})` : ''}
                </p>
                {(job.status === 'failed' || job.status === 'cancelled') && (
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await apiRequest<{ job: { status: string } }>(`/api/admin/email-jobs/${job.id}/retry`, {
                        method: 'POST',
                        body: JSON.stringify({}),
                      }).catch((err) => {
                        setNotice(err instanceof Error ? err.message : 'Relance refusée.');
                        return null;
                      });
                      if (res) {
                        setNotice('Message remis en file.');
                        await loadLogs();
                      }
                    }}
                    className="px-2.5 py-1 border border-slate-300 rounded hover:border-[#114B36] cursor-pointer"
                  >
                    Relancer
                  </button>
                )}
              </div>
            ))}
          </section>
        </div>
      )}
    </div>
  );
}

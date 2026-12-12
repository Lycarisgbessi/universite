import { useEffect, useState } from 'react';
import { apiRequest, setAuthToken } from './lib/api';
import type { PaymentMethod } from './lib/academicRules';
import type { ModuleItem, PersonalOverview, ProgramItem, UserProfile } from './types';
import { TopBar, type AppRoute } from './components/TopBar';
import { CatalogView } from './components/CatalogView';
import { ProgramDetailView } from './components/ProgramDetailView';
import { AuthView } from './components/AuthView';
import { CheckoutModal, type CheckoutContext } from './components/CheckoutModal';
import { PersonalSpaceView } from './components/PersonalSpaceView';
import { CourseRoomLms } from './components/CourseRoomLms';
import { VerifyCertificateView } from './components/VerifyCertificateView';
import { TeacherPortalView } from './components/TeacherPortalView';
import { AdminBackOfficeView } from './components/AdminBackOfficeView';

export default function App() {
  const [route, setRoute] = useState<AppRoute>('catalog');
  const [programs, setPrograms] = useState<ProgramItem[]>([]);
  const [loadingPrograms, setLoadingPrograms] = useState(true);
  const [selectedProgram, setSelectedProgram] = useState<ProgramItem | null>(null);
  const [selectedProgramModules, setSelectedProgramModules] = useState<ModuleItem[]>([]);

  const [user, setUser] = useState<UserProfile | null>(null);
  const [overview, setOverview] = useState<PersonalOverview | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);

  const [activeLmsProgramId, setActiveLmsProgramId] = useState<number | null>(null);
  const [checkoutContext, setCheckoutContext] = useState<CheckoutContext | null>(null);
  const [verifyCode, setVerifyCode] = useState<string>('');
  const [openAdmissionTrigger, setOpenAdmissionTrigger] = useState(0);

  const loadPrograms = async () => {
    setLoadingPrograms(true);
    try {
      const res = await apiRequest<{ programs: ProgramItem[] }>('/api/programs');
      setPrograms(res.programs);
    } finally {
      setLoadingPrograms(false);
    }
  };

  const loadPersonalOverview = async () => {
    setLoadingOverview(true);
    try {
      const res = await apiRequest<PersonalOverview>('/api/me/overview');
      setOverview(res);
    } finally {
      setLoadingOverview(false);
    }
  };

  useEffect(() => {
    void loadPrograms();
    const params = new URLSearchParams(window.location.search);
    const verifyParam = params.get('verify');
    if (verifyParam) {
      setVerifyCode(verifyParam);
      setRoute('verify');
    }
  }, []);

  const handleNavigate = (nextRoute: AppRoute, sectionId?: string) => {
    setRoute(nextRoute);
    if (sectionId) {
      window.setTimeout(() => {
        document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' });
      }, 60);
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleSelectProgram = async (prog: ProgramItem, openAdmission = false) => {
    setSelectedProgram(prog);
    setSelectedProgramModules([]);
    setOpenAdmissionTrigger(openAdmission ? Date.now() : 0);
    setRoute('program_detail');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    const res = await apiRequest<{ program: ProgramItem; modules: ModuleItem[] }>(`/api/programs/${prog.slug}`);
    setSelectedProgram(res.program);
    setSelectedProgramModules(res.modules);
  };

  const handleNavigateToAdmission = async (programId: number) => {
    const target = programs.find((p) => p.id === programId);
    if (target) {
      await handleSelectProgram(target, true);
    }
  };

  const handleAuthSuccess = async (authedUser: UserProfile) => {
    setUser(authedUser);
    await loadPersonalOverview();
    if (authedUser.role === 'admin' || authedUser.role === 'finance') {
      setRoute('admin');
    } else if (authedUser.role === 'teacher') {
      setRoute('teacher');
    } else {
      setRoute('personal');
    }
  };

  const handleLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore if already expired
    }
    setAuthToken(null);
    setUser(null);
    setOverview(null);
    setActiveLmsProgramId(null);
    setRoute('catalog');
  };

  const handleStartAudit = async (programId: number) => {
    await apiRequest('/api/enrollments/audit', {
      method: 'POST',
      body: JSON.stringify({ programId }),
    });
    await loadPersonalOverview();
  };

  const handleSubmitAdmission = async (payload: {
    programId: number;
    motivationNote: string;
    documents: Array<{ type: string; filename: string }>;
    paymentMethod: PaymentMethod;
    payerAccount: string;
  }) => {
    await apiRequest('/api/admissions', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    await loadPersonalOverview();
  };

  const handleConfirmCheckout = async (payload: {
    programId: number;
    purpose: string;
    method: PaymentMethod;
    payerAccount: string;
    paymentPlan: 'full' | 'installments';
    installmentId?: number;
  }) => {
    const res = await apiRequest<{ receiptNumber: string; amountXof: number }>('/api/payments/checkout', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    await loadPersonalOverview();
    return res;
  };

  const handleOpenLms = (programId: number) => {
    setActiveLmsProgramId(programId);
    setRoute('lms');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF9F5] text-[#131B16]">
      <TopBar currentRoute={route} user={user} onNavigate={handleNavigate} onLogout={handleLogout} />

      <main className="flex-1">
        {route === 'catalog' && (
          <CatalogView
            programs={programs}
            loading={loadingPrograms}
            onSelectProgram={handleSelectProgram}
            onOpenVerify={() => handleNavigate('verify')}
          />
        )}

        {route === 'program_detail' && selectedProgram && (() => {
          const matchedEnrollment = overview?.enrollments.find((e) => e.programId === selectedProgram.id);
          const matchedAdmission = overview?.admissions.find(
            (a) => a.programId === selectedProgram.id && a.status !== 'rejected'
          );
          const enrollmentTrack: 'none' | 'audit' | 'certified' = matchedEnrollment
            ? matchedEnrollment.track
            : 'none';
          const admissionStatus: 'none' | 'pending' | 'validated' | 'rejected' = matchedAdmission
            ? matchedAdmission.status
            : 'none';

          return (
            <ProgramDetailView
              program={selectedProgram}
              modules={selectedProgramModules}
              user={user}
              enrollmentTrack={enrollmentTrack}
              admissionStatus={admissionStatus}
              openAdmissionTrigger={openAdmissionTrigger}
              onBack={() => handleNavigate('catalog')}
              onRequireAuth={() => handleNavigate('auth')}
              onOpenPersonalSpace={() => handleNavigate('personal')}
              onStartAudit={handleStartAudit}
              onOpenDirectCheckout={(prog) =>
                setCheckoutContext({
                  programId: prog.id,
                  programTitle: prog.title,
                  programType: prog.type,
                  purpose: prog.type === 'ponctuelle' ? 'ponctuelle' : 'tuition',
                  amountXof: prog.priceXof,
                  defaultPhone: user?.phone,
                })
              }
              onSubmitAdmission={handleSubmitAdmission}
              onOpenLms={handleOpenLms}
            />
          );
        })()}

        {route === 'auth' && <AuthView onSuccess={handleAuthSuccess} />}

        {route === 'verify' && <VerifyCertificateView initialCode={verifyCode} />}

        {route === 'personal' && user && (
          <PersonalSpaceView
            overview={overview}
            loading={loadingOverview}
            onRefresh={loadPersonalOverview}
            onOpenLms={handleOpenLms}
            onOpenCheckout={(ctx) => setCheckoutContext(ctx)}
            onVerifyCertificate={(certNum) => {
              setVerifyCode(certNum);
              handleNavigate('verify');
            }}
            onNavigateToAdmission={(programId) => {
              void handleNavigateToAdmission(programId);
            }}
          />
        )}

        {route === 'lms' && user && activeLmsProgramId && (
          <CourseRoomLms
            programId={activeLmsProgramId}
            user={user}
            onBack={() => handleNavigate('personal')}
            onProgressUpdated={loadPersonalOverview}
          />
        )}

        {route === 'teacher' && user && ['teacher', 'pedagogical_lead', 'admin'].includes(user.role) && (
          <TeacherPortalView />
        )}

        {route === 'admin' && user && ['admin', 'finance', 'pedagogical_lead'].includes(user.role) && (
          <AdminBackOfficeView onCatalogMutated={loadPrograms} />
        )}
      </main>

      {checkoutContext && (
        <CheckoutModal
          context={checkoutContext}
          onClose={() => setCheckoutContext(null)}
          onConfirmPayment={handleConfirmCheckout}
        />
      )}

      <footer className="border-t border-slate-200 bg-white mt-auto no-print">
        <div className="h-[2px] w-full grid grid-cols-3" aria-hidden="true">
          <div className="bg-[#A82820]" />
          <div className="bg-[#C48B1A]" />
          <div className="bg-[#114B36]" />
        </div>
        <div className="max-w-[1280px] mx-auto px-6 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-slate-500">
          <div>
            <p className="font-academic text-base font-semibold text-[#114B36]">Université Valmont · Guinée</p>
            <p className="mt-0.5">
              Campus numérique à Conakry (Kipé & Kaloum) · Tarifs en francs guinéens (GNF) · Évaluations présentielles en Guinée
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <button type="button" onClick={() => handleNavigate('catalog')} className="hover:text-slate-900 cursor-pointer">
              Catalogue
            </button>
            <button type="button" onClick={() => handleNavigate('verify')} className="hover:text-slate-900 cursor-pointer">
              Vérifier un diplôme
            </button>
            <button type="button" onClick={() => handleNavigate('auth')} className="hover:text-slate-900 cursor-pointer">
              Espace sécurisé
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}

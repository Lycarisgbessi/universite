import { useEffect, useState } from 'react';
import { Link, Route, Routes, useLocation, useParams, useSearchParams } from 'react-router';
import { apiRequest } from './lib/api';
import { SessionProvider, useSession } from './lib/session';
import type { ProgramDto } from '../shared/api/programs.ts';
import { TopBar } from './components/TopBar';
import { CatalogView } from './components/CatalogView';
import { VerifyCertificateView } from './components/VerifyCertificateView';
import { AuthView } from './components/AuthView';
import { ProgramDetailView } from './components/ProgramDetailView';
import { PersonalSpaceView } from './components/PersonalSpaceView';
import { SandboxPaymentView } from './components/SandboxPaymentView';
import { CourseRoomLms } from './components/CourseRoomLms';
import { TeacherPortalView } from './components/TeacherPortalView';
import { AdminBackOfficeView } from './components/AdminBackOfficeView';
import { useNavigate } from 'react-router';

/** Route paramétrée : extrait l'identifiant de la formation pour la salle de cours. */
function CourseRoomRoute() {
  const params = useParams();
  return <CourseRoomLms programId={Number(params.programId) || 0} />;
}

/** Connexion : après ouverture de session, chacun rejoint son écran selon son rôle. */
function AuthRedirect({ onSuccess }: { onSuccess: () => void }) {
  const navigate = useNavigate();
  const session = useSession();
  return (
    <AuthView
      onSuccess={() => {
        const role = session.user?.role;
        if (role === 'admin' || role === 'finance' || role === 'pedagogical_lead') {
          navigate('/administration');
        } else if (role === 'teacher') {
          navigate('/enseignant');
        } else {
          onSuccess();
        }
      }}
    />
  );
}

/**
 * Application : routeur par URL (chaque page a son adresse, le retour arrière marche),
 * session lue au serveur à l'ouverture, et l'adresse publique reflète l'écran affiché.
 */

function PlaceholderPage({ title }: { title: string }) {
  return (
    <div className="max-w-[720px] mx-auto px-6 py-20 text-center space-y-3">
      <h1 className="font-academic text-3xl font-semibold text-slate-900">{title}</h1>
      <p className="text-sm text-slate-600">
        Cet espace s'ouvre dans la prochaine étape d'adaptation de l'interface.
      </p>
      <Link to="/" className="inline-block text-sm font-semibold text-[#114B36] underline">
        Retour au catalogue
      </Link>
    </div>
  );
}

function Shell() {
  const searchParams = useSearchParams()[0];
  const verifyCode = searchParams.get('code') ?? '';
  const session = useSession();
  const location = useLocation();
  const [programs, setPrograms] = useState<ProgramDto[]>([]);
  const [loadingPrograms, setLoadingPrograms] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoadingPrograms(true);
    apiRequest<{ programs: ProgramDto[] }>('/api/programs')
      .then((res) => {
        if (!cancelled) setPrograms(res.programs);
      })
      .catch(() => {
        if (!cancelled) setPrograms([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingPrograms(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Un changement d'écran ramène la lecture en haut de page : chaque adresse est un écran.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [location.pathname]);

  const logout = async (): Promise<void> => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Session déjà close : la déconnexion est dans tous les cas acquise pour le navigateur.
    }
    session.clear();
    window.location.href = '/';
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF9F5] text-[#131B16]">
      <TopBar user={session.user} onLogout={() => void logout()} />

      <main className="flex-1">
        <Routes>
          <Route path="/" element={<CatalogView programs={programs} loading={loadingPrograms} />} />
          <Route path="/formations/:slug" element={<ProgramDetailView />} />
          <Route path="/verifier" element={<VerifyCertificateView initialCode={verifyCode} />} />
          <Route
            path="/connexion"
            element={
              <AuthRedirect onSuccess={() => {
                window.location.href = '/espace-personnel';
              }} />
            }
          />
          <Route path="/espace-personnel" element={<PersonalSpaceView />} />
          <Route path="/salle/:programId" element={<CourseRoomRoute />} />
          <Route path="/paiement/essai/:publicId" element={<SandboxPaymentView />} />
          <Route path="/enseignant" element={<TeacherPortalView />} />
          <Route path="/administration" element={<AdminBackOfficeView />} />
          <Route path="*" element={<PlaceholderPage title="Page introuvable" />} />
        </Routes>
      </main>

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
              Campus numérique à Conakry (Kipé &amp; Kaloum) · Tarifs en francs guinéens (GNF) · Évaluations
              présentielles en Guinée
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <Link to="/" className="hover:text-slate-900">
              Catalogue
            </Link>
            <Link to="/verifier" className="hover:text-slate-900">
              Vérifier un diplôme
            </Link>
            <Link to="/connexion" className="hover:text-slate-900">
              Espace sécurisé
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <SessionProvider>
      <Shell />
    </SessionProvider>
  );
}

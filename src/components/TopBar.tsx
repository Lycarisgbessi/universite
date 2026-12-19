import { Link, useLocation } from 'react-router';
import type { SessionUser } from '../lib/session';

interface TopBarProps {
  user: SessionUser | null;
  onLogout: () => void;
}

/** Barre de navigation : chaque lien mène à une adresse réelle, l'écran courant y répond. */
export function TopBar({ user, onLogout }: TopBarProps) {
  const { pathname } = useLocation();
  const isTeacher = user && ['teacher', 'pedagogical_lead'].includes(user.role);
  const isAdmin = user && ['admin', 'finance', 'pedagogical_lead'].includes(user.role);

  const linkClass = (active: boolean): string =>
    `whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
      active ? 'text-[#114B36] border-b border-[#114B36]' : 'hover:text-slate-900'
    }`;

  return (
    <header className="sticky top-0 z-40 bg-[#FFFFFF]/95 backdrop-blur-sm border-b border-slate-200 no-print">
      <div className="max-w-[1280px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
        <Link
          to="/"
          className="font-academic text-2xl font-semibold tracking-tight text-[#114B36] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#114B36]"
        >
          Université Valmont
        </Link>

        <nav
          aria-label="Navigation principale"
          className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600"
        >
          <Link to="/" className={linkClass(pathname === '/' || pathname.startsWith('/formations'))}>
            Catalogue
          </Link>
          <Link to="/#modele-hybride" className="whitespace-nowrap shrink-0 pb-0.5 hover:text-slate-900 transition-colors">
            Modèle hybride
          </Link>
          <Link to="/verifier" className={linkClass(pathname === '/verifier')}>
            Vérifier un diplôme
          </Link>
          {user && (
            <Link to="/espace-personnel" className={linkClass(pathname.startsWith('/espace-personnel') || pathname.startsWith('/salle/'))}>
              Mon espace
            </Link>
          )}
          {isTeacher && (
            <Link to="/enseignant" className={linkClass(pathname === '/enseignant')}>
              Portail enseignant
            </Link>
          )}
          {isAdmin && (
            <Link to="/administration" className={linkClass(pathname === '/administration')}>
              Administration
            </Link>
          )}
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          {user && (
            <span className="hidden lg:inline text-xs text-slate-500">
              {user.firstName} {user.lastName}
            </span>
          )}
          {user ? (
            <button
              type="button"
              onClick={onLogout}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Déconnexion
            </button>
          ) : (
            <Link
              to="/connexion"
              className="px-5 py-2 text-xs font-semibold text-white bg-[#114B36] hover:bg-[#0B3526] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              Se connecter
            </Link>
          )}
        </div>
      </div>

      <div className="md:hidden border-t border-slate-100 px-4 py-2 flex items-center gap-4 overflow-x-auto text-xs font-medium text-slate-600">
        <Link to="/" className="whitespace-nowrap shrink-0">
          Catalogue
        </Link>
        <Link to="/verifier" className="whitespace-nowrap shrink-0">
          Vérifier un diplôme
        </Link>
        {user && (
          <Link to="/espace-personnel" className="whitespace-nowrap shrink-0">
            Mon espace
          </Link>
        )}
        {isTeacher && (
          <Link to="/enseignant" className="whitespace-nowrap shrink-0">
            Enseignant
          </Link>
        )}
        {isAdmin && (
          <Link to="/administration" className="whitespace-nowrap shrink-0">
            Administration
          </Link>
        )}
      </div>
    </header>
  );
}

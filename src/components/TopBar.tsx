import type { UserProfile } from '../types';

export type AppRoute =
  | 'catalog'
  | 'program_detail'
  | 'verify'
  | 'auth'
  | 'personal'
  | 'lms'
  | 'teacher'
  | 'admin';

interface TopBarProps {
  currentRoute: AppRoute;
  user: UserProfile | null;
  onNavigate: (route: AppRoute, sectionId?: string) => void;
  onLogout: () => void;
}

export function TopBar({ currentRoute, user, onNavigate, onLogout }: TopBarProps) {
  const isTeacher = user && ['teacher', 'pedagogical_lead'].includes(user.role);
  const isAdmin = user && ['admin', 'finance', 'pedagogical_lead'].includes(user.role);

  return (
    <header className="sticky top-0 z-40 bg-[#FFFFFF]/95 backdrop-blur-sm border-b border-slate-200 no-print">
      <div className="max-w-[1280px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Single-line institutional wordmark */}
        <button
          type="button"
          onClick={() => onNavigate('catalog')}
          className="font-academic text-2xl font-semibold tracking-tight text-[#114B36] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#114B36]"
        >
          Université Valmont
        </button>

        {/* Zone 2: 4-5 concise single-line navigation links */}
        <nav
          aria-label="Navigation principale"
          className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600"
        >
          <button
            type="button"
            onClick={() => onNavigate('catalog', 'catalogue')}
            className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
              currentRoute === 'catalog' || currentRoute === 'program_detail'
                ? 'text-[#114B36] border-b border-[#114B36]'
                : 'hover:text-slate-900'
            }`}
          >
            Catalogue
          </button>
          <button
            type="button"
            onClick={() => onNavigate('catalog', 'modele-hybride')}
            className="whitespace-nowrap shrink-0 pb-0.5 hover:text-slate-900 transition-colors cursor-pointer"
          >
            Modèle hybride
          </button>
          <button
            type="button"
            onClick={() => onNavigate('verify')}
            className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
              currentRoute === 'verify'
                ? 'text-[#114B36] border-b border-[#114B36]'
                : 'hover:text-slate-900'
            }`}
          >
            Vérifier un diplôme
          </button>
          {user && (
            <button
              type="button"
              onClick={() => onNavigate('personal')}
              className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
                currentRoute === 'personal' || currentRoute === 'lms'
                  ? 'text-[#114B36] border-b border-[#114B36]'
                  : 'hover:text-slate-900'
              }`}
            >
              Mon espace
            </button>
          )}
          {isTeacher && (
            <button
              type="button"
              onClick={() => onNavigate('teacher')}
              className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
                currentRoute === 'teacher'
                  ? 'text-[#114B36] border-b border-[#114B36]'
                  : 'hover:text-slate-900'
              }`}
            >
              Portail enseignant
            </button>
          )}
          {isAdmin && (
            <button
              type="button"
              onClick={() => onNavigate('admin')}
              className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
                currentRoute === 'admin'
                  ? 'text-[#114B36] border-b border-[#114B36]'
                  : 'hover:text-slate-900'
              }`}
            >
              Administration
            </button>
          )}
        </nav>

        {/* Zone 3: Single primary action button */}
        <div className="flex items-center shrink-0">
          {user ? (
            <button
              type="button"
              onClick={onLogout}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Déconnexion
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate('auth')}
              className="px-5 py-2 text-xs font-semibold text-white bg-[#114B36] hover:bg-[#0B3526] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Se connecter
            </button>
          )}
        </div>
      </div>

      {/* Compact mobile navigation row */}
      <div className="md:hidden border-t border-slate-100 px-4 py-2 flex items-center gap-4 overflow-x-auto text-xs font-medium text-slate-600">
        <button type="button" onClick={() => onNavigate('catalog')} className="whitespace-nowrap shrink-0">
          Catalogue
        </button>
        <button type="button" onClick={() => onNavigate('verify')} className="whitespace-nowrap shrink-0">
          Vérifier un diplôme
        </button>
        {user && (
          <button type="button" onClick={() => onNavigate('personal')} className="whitespace-nowrap shrink-0">
            Mon espace
          </button>
        )}
        {isTeacher && (
          <button type="button" onClick={() => onNavigate('teacher')} className="whitespace-nowrap shrink-0">
            Enseignant
          </button>
        )}
        {isAdmin && (
          <button type="button" onClick={() => onNavigate('admin')} className="whitespace-nowrap shrink-0">
            Administration
          </button>
        )}
      </div>
    </header>
  );
}

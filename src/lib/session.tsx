import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { apiRequest, setCsrfToken } from './api';
import type { Permission } from '../../shared/permissions.ts';
import type { AcademicStatus, Role } from '../../shared/roles.ts';

/**
 * Session de l'utilisateur : demandée au serveur à l'ouverture de l'application et
 * rechargeable après chaque changement. Le cookie de session est la seule mémoire :
 * recharger la page garde la session, fermer le navigateur ne la partage pas.
 */

export interface SessionUser {
  id: number;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  role: Role;
  academicStatus: AcademicStatus;
  emailVerified: boolean;
  permissions: Permission[];
  csrfToken: string;
}

interface SessionState {
  user: SessionUser | null;
  /** Vrai tant que la première lecture de session n'est pas revenue. */
  loading: boolean;
  refresh: () => Promise<SessionUser | null>;
  clear: () => void;
  hasPermission: (permission: Permission) => boolean;
}

const SessionContext = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async (): Promise<SessionUser | null> => {
    try {
      const me = await apiRequest<{ user: Omit<SessionUser, 'permissions'>; csrfToken: string; permissions: Permission[] }>(
        '/api/auth/me',
      );
      const next: SessionUser = { ...me.user, permissions: me.permissions ?? [] };
      setUser(next);
      setCsrfToken(me.csrfToken);
      return next;
    } catch {
      setUser(null);
      setCsrfToken(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const clear = useCallback((): void => {
    setUser(null);
    setCsrfToken(null);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const hasPermission = useCallback(
    (permission: Permission): boolean => user?.permissions.includes(permission) ?? false,
    [user],
  );

  const value = useMemo(() => ({ user, loading, refresh, clear, hasPermission }), [user, loading, refresh, clear, hasPermission]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionState {
  const state = useContext(SessionContext);
  if (!state) throw new Error('useSession doit être utilisé dans SessionProvider.');
  return state;
}

import type { Permission, PlatformSession, SessionInfo, Site } from '@coderog/contracts';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { api, SIGNED_OUT } from './api';

function useRequired<T>(context: React.Context<T | null>): T {
  const value = useContext(context);
  if (!value) throw new Error('A provider is missing');
  return value;
}

/** What screens for organizations and for the platform both need to know. */
const AppContext = createContext<{ kind: 'site' | 'platform'; name: string } | null>(null);
export const AppProvider = AppContext.Provider;
export const useApp = () => useRequired(AppContext);

const SiteContext = createContext<{ site: Site; refreshSite: () => Promise<void> } | null>(null);
export const useSite = () => useRequired(SiteContext);

export function SiteProvider({ initial, children }: { initial: Site; children: ReactNode }) {
  const [site, setSite] = useState(initial);
  const value = useMemo(
    () => ({ site, refreshSite: async () => setSite(await api<Site>('GET', '/site')) }),
    [site],
  );
  const app = useMemo(() => ({ kind: 'site' as const, name: site.name }), [site.name]);
  return (
    <AppProvider value={app}>
      <SiteContext value={value}>{children}</SiteContext>
    </AppProvider>
  );
}

type Session = SessionInfo | PlatformSession;
interface SessionState {
  /** `undefined` while it is not known yet, `null` when nobody is signed in. */
  session: Session | null | undefined;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
}
const SessionContext = createContext<SessionState | null>(null);
export const useSession = () => useRequired(SessionContext);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>();

  const refresh = useCallback(async () => {
    setSession(await api<Session>('GET', '/auth/session').catch(() => null));
  }, []);
  const signOut = useCallback(async () => {
    // Already signed out counts as success.
    await api('POST', '/auth/logout').catch(() => undefined);
    await refresh();
  }, [refresh]);

  useEffect(() => {
    void refresh();
    const ended = () => setSession(null);
    window.addEventListener(SIGNED_OUT, ended);
    return () => window.removeEventListener(SIGNED_OUT, ended);
  }, [refresh]);

  const value = useMemo(() => ({ session, refresh, signOut }), [session, refresh, signOut]);
  return <SessionContext value={value}>{children}</SessionContext>;
}

/** The signed-in person of an organization. */
export function useMember(): SessionInfo | null {
  const { session } = useSession();
  return session && 'permissions' in session ? session : null;
}

/** The signed-in administrator of the platform. */
export function useAdmin(): PlatformSession | null {
  const { session } = useSession();
  return session && 'role' in session ? session : null;
}

/** Only for deciding what to show. The server checks every action itself. */
export function useCan(): (permission: Permission) => boolean {
  const member = useMember();
  return (permission) => member?.permissions.includes(permission) ?? false;
}

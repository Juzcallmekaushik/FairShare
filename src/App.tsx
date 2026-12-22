import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Compass, Ticket, User } from 'lucide-react';
import { AuthView } from './components/AuthView';
import { BrandMark } from './components/BrandMark';
import { CreateRideModal } from './components/CreateRideModal';
import { HomePage } from './components/HomePage';
import { JoinCodeModal } from './components/JoinCodeModal';
import { MyRidesView } from './components/MyRidesView';
import { PaymentQrSetupView } from './components/PaymentQrSetupView';
import { ProfileView } from './components/ProfileView';
import { QrShareModal } from './components/QrShareModal';
import { RideLobbyView } from './components/RideLobbyView';
import { StopFeedView } from './components/StopFeedView';
import { useIsMobileDevice } from './hooks/useIsMobileDevice';
import { dataService } from './lib/dataService';
import { isPaymentQrImage } from './lib/utils';
import { runViewTransition, type TransitionDirection } from './lib/viewTransition';
import type {
  CreateLobbyInput,
  Direction,
  RideLobby,
  RideMessage,
  StopPulseStatus,
  StopReport,
  StudentProfile,
  ThemePreference,
} from './types';

type NavTab = 'stops' | 'rides' | 'profile';

const THEME_STORAGE_KEY = 'fairshare_theme_pref_v2';

const ROUTE_DEPTH: Record<string, number> = {
  '/': 0,
  '/login': 1,
  '/setup-qr': 1.5,
  '/app': 2,
};

const TAB_INDEX: Record<NavTab, number> = {
  stops: 0,
  rides: 1,
  profile: 2,
};

function getRouteDirection(fromPath: string, toPath: string): TransitionDirection {
  const fromDepth = ROUTE_DEPTH[fromPath] ?? 0;
  const toDepth = ROUTE_DEPTH[toPath] ?? 0;
  if (toDepth > fromDepth) return 'forward';
  if (toDepth < fromDepth) return 'backward';
  return 'fade';
}

function focusPrimaryHeading() {
  const target = document.querySelector<HTMLElement>('main h1, h1');
  if (!target) return;
  if (!target.hasAttribute('tabindex')) {
    target.setAttribute('tabindex', '-1');
  }
  target.focus({ preventScroll: true });
}

function readLocation() {
  return {
    pathname: window.location.pathname.replace(/\/+$/, '') || '/',
    search: window.location.search,
  };
}

export function App() {
  const isMobile = useIsMobileDevice();
  const [locationState, setLocationState] = useState(readLocation);
  const [user, setUser] = useState<StudentProfile | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [tab, setTab] = useState<NavTab>('stops');

  const [selectedStopId, setSelectedStopId] = useState<string>('lrt-bj');
  const [direction, setDirection] = useState<Direction>('to_apu');

  const [lobbies, setLobbies] = useState<RideLobby[]>([]);
  const [reports, setReports] = useState<StopReport[]>([]);
  const [activeLobbyId, setActiveLobbyId] = useState<string | null>(null);
  const [activeMessages, setActiveMessages] = useState<RideMessage[]>([]);

  const [createOpen, setCreateOpen] = useState(false);
  const [joinCodeOpen, setJoinCodeOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);

  const [joiningId, setJoiningId] = useState<string | null>(null);
  const [pulseJustSent, setPulseJustSent] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [pendingJoinCode, setPendingJoinCode] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('join')?.trim().toUpperCase() || null;
  });

  const [theme, setTheme] = useState<ThemePreference>(() => {
    const saved = localStorage.getItem(THEME_STORAGE_KEY) as ThemePreference | null;
    return saved === 'light' || saved === 'dark' || saved === 'system'
      ? saved
      : 'light';
  });

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', theme);
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  const lastLocationRef = useRef(locationState);

  const navigate = useCallback(
    (
      to: string,
      options?: { replace?: boolean; transition?: TransitionDirection | 'none' }
    ) => {
      const url = new URL(to, window.location.origin);
      const nextPath = url.pathname.replace(/\/+$/, '') || '/';
      const nextHref = `${url.pathname}${url.search}${url.hash}`;
      const currentHref = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      const prevPath = lastLocationRef.current.pathname;

      if (nextHref !== currentHref) {
        if (options?.replace) {
          window.history.replaceState({}, '', nextHref);
        } else {
          window.history.pushState({}, '', nextHref);
        }
      }

      lastLocationRef.current = { pathname: nextPath, search: url.search };

      const apply = () => {
        setLocationState({
          pathname: nextPath,
          search: url.search,
        });
        if (!url.hash) {
          window.scrollTo({ top: 0, behavior: 'auto' });
        }
      };

      const pathChanged = prevPath !== nextPath;
      if (options?.transition === 'none' || !pathChanged) {
        apply();
        return;
      }

      const dir = options?.transition ?? getRouteDirection(prevPath, nextPath);
      runViewTransition(apply, dir, focusPrimaryHeading);
    },
    []
  );

  useEffect(() => {
    const onPopState = () => {
      const next = readLocation();
      const prev = lastLocationRef.current;

      // Ignore hash-only changes (#how-it-works, #stops, #features, #faq) so anchor scrolling works natively
      if (next.pathname === prev.pathname && next.search === prev.search) {
        return;
      }

      lastLocationRef.current = next;
      const dir = getRouteDirection(prev.pathname, next.pathname);
      runViewTransition(
        () => {
          setLocationState(next);
          if (!window.location.hash) {
            window.scrollTo({ top: 0, behavior: 'auto' });
          }
        },
        dir,
        focusPrimaryHeading
      );
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const switchTab = useCallback(
    (nextTab: NavTab) => {
      if (nextTab === tab) return;
      const dir: TransitionDirection =
        TAB_INDEX[nextTab] > TAB_INDEX[tab] ? 'forward' : 'backward';
      runViewTransition(() => {
        setTab(nextTab);
        window.scrollTo({ top: 0, behavior: 'auto' });
      }, dir);
    },
    [tab]
  );

  const openLobby = useCallback((lobbyId: string) => {
    runViewTransition(
      () => {
        setActiveLobbyId(lobbyId);
        window.scrollTo({ top: 0, behavior: 'auto' });
      },
      'forward',
      focusPrimaryHeading
    );
  }, []);

  const closeLobby = useCallback(() => {
    runViewTransition(() => {
      setActiveLobbyId(null);
      window.scrollTo({ top: 0, behavior: 'auto' });
    }, 'backward');
  }, []);

  const isHomeRoute = locationState.pathname === '/';
  const isLoginRoute = locationState.pathname === '/login';
  const isSetupQrRoute = locationState.pathname === '/setup-qr';
  const isAppRoute = locationState.pathname === '/app';
  const needsPaymentQr = Boolean(user && !isPaymentQrImage(user.paymentHandle));

  // Keep page title accurate for each route
  useEffect(() => {
    if (isLoginRoute) {
      document.title = 'Log In — FairShare';
    } else if (isSetupQrRoute) {
      document.title = 'Upload Payment QR — FairShare';
    } else if (isAppRoute) {
      document.title = 'FairShare — Live Bukit Jalil Stops';
    } else {
      document.title = 'FairShare — APU Grab Ride Sharing';
    }
  }, [isLoginRoute, isSetupQrRoute, isAppRoute]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3000);
  }, []);

  // Redirect guards & ?join=CODE deep link routing
  useEffect(() => {
    // Laptop / desktop users can only view the main homepage (PWA is mobile-only)
    if (!isMobile) {
      if (!isHomeRoute) {
        navigate('/', { replace: true });
        showToast('FairShare is mobile-only — open it on your phone to log in.');
      }
      return;
    }

    if (initializing) return;

    if (pendingJoinCode) {
      if (!user && !isLoginRoute) {
        navigate(`/login?join=${encodeURIComponent(pendingJoinCode)}`, { replace: true });
        return;
      }
      if (user && needsPaymentQr && !isSetupQrRoute) {
        navigate('/setup-qr', { replace: true });
        return;
      }
      if (user && !needsPaymentQr && !isAppRoute) {
        navigate('/app', { replace: true });
        return;
      }
    }

    if ((isAppRoute || isSetupQrRoute) && !user) {
      navigate('/login', { replace: true });
    } else if (isAppRoute && user && needsPaymentQr) {
      navigate('/setup-qr', { replace: true });
    } else if (isSetupQrRoute && user && !needsPaymentQr) {
      navigate('/app', { replace: true });
    } else if (!isHomeRoute && !isLoginRoute && !isSetupQrRoute && !isAppRoute) {
      navigate(user ? (needsPaymentQr ? '/setup-qr' : '/app') : '/', { replace: true });
    }
  }, [
    isMobile,
    initializing,
    pendingJoinCode,
    user,
    needsPaymentQr,
    isHomeRoute,
    isLoginRoute,
    isSetupQrRoute,
    isAppRoute,
    navigate,
    showToast,
  ]);

  // Load initial auth session
  useEffect(() => {
    let active = true;
    dataService
      .getCurrentUser()
      .then((profile) => {
        if (active) setUser(profile);
      })
      .finally(() => {
        if (active) setInitializing(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const refreshData = useCallback(async () => {
    if (!user) return;
    try {
      const [nextLobbies, nextReports, freshProfile] = await Promise.all([
        dataService.fetchLobbies(),
        dataService.fetchStopReports(),
        dataService.getCurrentUser(),
      ]);
      setLobbies(nextLobbies);
      setReports(nextReports);
      if (freshProfile) setUser(freshProfile);

      if (activeLobbyId) {
        const msgs = await dataService.fetchMessages(activeLobbyId);
        setActiveMessages(msgs);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to sync rides.');
    }
  }, [user, activeLobbyId, showToast]);

  // Initial load & Realtime subscription when authenticated
  useEffect(() => {
    if (!user) return;
    void refreshData();
    const unsubscribe = dataService.subscribeRealtime(() => {
      void refreshData();
    });
    return unsubscribe;
  }, [user, refreshData]);

  // Fetch messages when entering a lobby
  useEffect(() => {
    if (!user || !activeLobbyId) {
      setActiveMessages([]);
      return;
    }
    dataService.fetchMessages(activeLobbyId).then(setActiveMessages).catch(() => {});
  }, [user, activeLobbyId]);

  const activeLobby = useMemo(
    () => lobbies.find((l) => l.id === activeLobbyId) ?? null,
    [lobbies, activeLobbyId]
  );

  // Handle ?join=CODE deep link once user & lobbies are ready
  useEffect(() => {
    if (!user || !pendingJoinCode || lobbies.length === 0) return;
    const match = lobbies.find(
      (l) => l.shortCode.toUpperCase() === pendingJoinCode
    );
    const code = pendingJoinCode;
    setPendingJoinCode(null);

    // Clean query string cleanly
    const url = new URL(window.location.href);
    url.searchParams.delete('join');
    window.history.replaceState({}, '', url.toString());

    if (!match) {
      showToast(`Ride code #${code} was not found or has ended.`);
      return;
    }

    const alreadyIn = match.participants.some((p) => p.userId === user.id);
    if (alreadyIn) {
      setActiveLobbyId(match.id);
      return;
    }

    dataService
      .joinLobby(user, match.id)
      .then(async () => {
        await refreshData();
        setActiveLobbyId(match.id);
        showToast(`Joined Grab ride #${code}!`);
      })
      .catch((err) => {
        showToast(err instanceof Error ? err.message : 'Could not join ride.');
      });
  }, [user, pendingJoinCode, lobbies, refreshData, showToast]);

  const handleJoinLobby = async (lobby: RideLobby) => {
    if (!user) return;
    setJoiningId(lobby.id);
    try {
      await dataService.joinLobby(user, lobby.id);
      await refreshData();
      openLobby(lobby.id);
      showToast(`Joined seat #${lobby.participants.length + 1}!`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to join ride.');
    } finally {
      setJoiningId(null);
    }
  };

  const handleJoinByCode = async (code: string) => {
    if (!user) return;
    const target = lobbies.find((l) => l.shortCode.toUpperCase() === code);
    if (!target) {
      throw new Error(`No active ride found with code #${code}.`);
    }
    const alreadyIn = target.participants.some((p) => p.userId === user.id);
    if (!alreadyIn) {
      await dataService.joinLobby(user, target.id);
    }
    await refreshData();
    openLobby(target.id);
    showToast(`Entered ride #${code}`);
  };

  const handleCreateLobby = async (input: CreateLobbyInput) => {
    if (!user) return;
    const created = await dataService.createLobby(user, input);
    setSelectedStopId(input.stopId);
    setDirection(input.direction);
    await refreshData();
    openLobby(created.id);
    showToast(`Lobby #${created.shortCode} is live!`);
  };

  const handleReportPulse = async (status: StopPulseStatus) => {
    if (!user) return;
    await dataService.reportStopPulse(user, selectedStopId, direction, status);
    setPulseJustSent(true);
    await refreshData();
    showToast('Thanks! Bus status shared with APU students.');
    setTimeout(() => setPulseJustSent(false), 12_000);
  };

  const handleSignOut = async () => {
    await dataService.signOut();
    setUser(null);
    setActiveLobbyId(null);
    setTab('stops');
    navigate('/', { replace: true });
  };

  const handleResetDemo = () => {
    dataService.resetDemoData();
    setActiveLobbyId(null);
    void refreshData();
    showToast('Demo lobbies reset to fresh sample data.');
  };

  const myActiveCount = useMemo(() => {
    if (!user) return 0;
    return lobbies.filter(
      (l) =>
        ['open', 'ready', 'booked', 'on_the_way'].includes(l.status) &&
        l.participants.some((p) => p.userId === user.id)
    ).length;
  }, [lobbies, user]);

  const loginInitialMode = useMemo<'signin' | 'signup'>(() => {
    const params = new URLSearchParams(locationState.search);
    return params.get('mode') === 'signup' ? 'signup' : 'signin';
  }, [locationState.search]);

  const handleHeaderHomeClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    navigate('/');
  };

  const globalToast = toast ? (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-4 left-1/2 -translate-x-1/2 z-50 w-[min(calc(100vw-2rem),390px)] px-4 py-3 rounded-2xl text-xs font-extrabold shadow-xl text-center"
      style={{
        backgroundColor: 'var(--text-primary)',
        color: 'var(--bg-surface)',
      }}
    >
      {toast}
    </div>
  ) : null;

  // On laptop/desktop always show the main homepage only; on mobile show homepage at `/`
  if (!isMobile || (isHomeRoute && !pendingJoinCode)) {
    return (
      <>
        {globalToast}
        <HomePage
          user={isMobile ? user : null}
          isMobile={isMobile}
          onNavigate={(path) => navigate(path)}
        />
      </>
    );
  }

  return (
    <div className="min-h-[100dvh] flex justify-center" style={{ backgroundColor: 'var(--bg-shell)' }}>
      <div
        className="w-full max-w-[440px] min-h-[100dvh] relative flex flex-col shadow-2xl"
        style={{ backgroundColor: 'var(--bg-canvas)' }}
      >
        {/* Global Toast */}
        {globalToast}

        {initializing ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3">
            <img
              src="/logo.png?v=3"
              alt=""
              width={56}
              height={56}
              className="fs-loading-logo w-14 h-14 object-contain"
              aria-hidden="true"
            />
          </div>
        ) : isLoginRoute || !user ? (
          <AuthView
            initialMode={loginInitialMode}
            currentUser={user}
            onContinueToApp={() => navigate(needsPaymentQr ? '/setup-qr' : '/app')}
            onNavigateHome={() => navigate('/')}
            onAuthenticated={(profile) => {
              setUser(profile);
              if (!isPaymentQrImage(profile.paymentHandle)) {
                navigate('/setup-qr');
                showToast(`Welcome, ${profile.fullName.split(' ')[0]}! Upload your Payment QR to get started.`);
              } else {
                navigate('/app');
                showToast(`Welcome, ${profile.fullName.split(' ')[0]}!`);
              }
            }}
            pendingJoinCode={pendingJoinCode}
          />
        ) : needsPaymentQr || isSetupQrRoute ? (
          <PaymentQrSetupView
            profile={user}
            onCompleted={(updated) => {
              setUser(updated);
              navigate('/app');
              showToast('Payment QR saved! You’re ready to share rides.');
            }}
            onSignOut={handleSignOut}
          />
        ) : activeLobby ? (
          <>
            <RideLobbyView
              lobby={activeLobby}
              currentUser={user}
              messages={activeMessages}
              onBack={closeLobby}
              onOpenQr={() => setQrOpen(true)}
              onRefresh={refreshData}
              onLeftLobby={() => {
                closeLobby();
                void refreshData();
                showToast('Left ride lobby.');
              }}
            />
            <QrShareModal
              open={qrOpen}
              onClose={() => setQrOpen(false)}
              lobby={activeLobby}
            />
          </>
        ) : (
          <>
            {/* Top App Header */}
            <header
              className="fs-vt-app-header sticky top-0 z-20 px-4 py-3 border-b flex items-center justify-between backdrop-blur-md"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--bg-surface) 92%, transparent)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <a
                href="/"
                onClick={handleHeaderHomeClick}
                title="View FairShare Homepage"
                className="inline-flex items-center no-underline fs-focus-ring rounded-xl"
              >
                <BrandMark
                  size="sm"
                  subtitle={
                    tab === 'stops'
                      ? 'APU Grab Pool'
                      : tab === 'rides'
                        ? 'My Shared Trips'
                        : 'Student Pass'
                  }
                />
              </a>

              <button
                type="button"
                onClick={() => switchTab('profile')}
                className="flex items-center gap-2 px-2.5 py-1.5 rounded-full border cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <span className="text-[11px] font-mono-num font-extrabold">
                  {user.tpNumber}
                </span>
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: 'var(--brand)' }}
                  aria-hidden="true"
                />
              </button>
            </header>

            {/* Main View */}
            <main className="flex-1">
              {tab === 'stops' && (
                <StopFeedView
                  currentUser={user}
                  lobbies={lobbies}
                  reports={reports}
                  selectedStopId={selectedStopId}
                  direction={direction}
                  onSelectStop={setSelectedStopId}
                  onChangeDirection={setDirection}
                  onJoinLobby={handleJoinLobby}
                  onOpenLobby={(l) => openLobby(l.id)}
                  onOpenCreate={() => setCreateOpen(true)}
                  onOpenJoinCode={() => setJoinCodeOpen(true)}
                  onReportPulse={handleReportPulse}
                  onRefresh={() => void refreshData()}
                  joiningId={joiningId}
                  pulseJustSent={pulseJustSent}
                />
              )}

              {tab === 'rides' && (
                <MyRidesView
                  currentUser={user}
                  lobbies={lobbies}
                  onOpenLobby={(l) => openLobby(l.id)}
                  onGoToStops={() => switchTab('stops')}
                />
              )}

              {tab === 'profile' && (
                <ProfileView
                  profile={user}
                  theme={theme}
                  onChangeTheme={setTheme}
                  onProfileUpdated={(next) => {
                    setUser(next);
                    void refreshData();
                  }}
                  onSignOut={handleSignOut}
                  onResetDemo={handleResetDemo}
                />
              )}
            </main>

            {/* Mobile Bottom Navigation */}
            <nav
              aria-label="Primary navigation"
              className="fs-vt-app-nav fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[440px] border-t px-4 pt-2 pb-safe z-30 backdrop-blur-md"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--bg-surface) 94%, transparent)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { id: 'stops', label: 'Bus Stops', Icon: Compass },
                    { id: 'rides', label: 'My Rides', Icon: Ticket, badge: myActiveCount },
                    { id: 'profile', label: 'Profile', Icon: User },
                  ] as const
                ).map(({ id, label, Icon, ...rest }) => {
                  const active = tab === id;
                  const badge = 'badge' in rest ? rest.badge : 0;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => switchTab(id)}
                      aria-current={active ? 'page' : undefined}
                      className="py-1.5 rounded-2xl flex flex-col items-center justify-center gap-0.5 relative cursor-pointer"
                      style={{
                        color: active ? 'var(--brand)' : 'var(--text-muted)',
                      }}
                    >
                      <div className="relative">
                        <Icon className="w-5 h-5" />
                        {badge > 0 && (
                          <span
                            className="absolute -top-1 -right-2 min-w-4 h-4 px-1 rounded-full text-[10px] font-black font-mono-num flex items-center justify-center"
                            style={{
                              backgroundColor: 'var(--brand)',
                              color: 'var(--brand-text)',
                            }}
                          >
                            {badge}
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] font-bold">{label}</span>
                    </button>
                  );
                })}
              </div>
            </nav>

            {/* Native <dialog> Modals */}
            <CreateRideModal
              open={createOpen}
              onClose={() => setCreateOpen(false)}
              currentUser={user}
              defaultStopId={selectedStopId}
              defaultDirection={direction}
              onCreate={handleCreateLobby}
            />

            <JoinCodeModal
              open={joinCodeOpen}
              onClose={() => setJoinCodeOpen(false)}
              onJoinByCode={handleJoinByCode}
            />
          </>
        )}
      </div>
    </div>
  );
}

export default App;

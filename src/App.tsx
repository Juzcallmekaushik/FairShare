import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Clock, Compass, Ticket, User } from 'lucide-react';
import { AuthView } from './components/AuthView';
import { BrandMark } from './components/BrandMark';
import { CreateRideModal } from './components/CreateRideModal';
import { ExtendRideModal } from './components/ExtendRideModal';
import { HomePage } from './components/HomePage';
import { InAppNotificationHost } from './components/InAppNotificationHost';
import { JoinCodeModal } from './components/JoinCodeModal';
import { MyRidesView } from './components/MyRidesView';
import { OnboardingView } from './components/OnboardingView';
import { ProfileView } from './components/ProfileView';
import { QrShareModal } from './components/QrShareModal';
import { RideLobbyView } from './components/RideLobbyView';
import { RiderAvatar } from './components/RiderAvatar';
import { StopFeedView } from './components/StopFeedView';
import { useIsMobileDevice } from './hooks/useIsMobileDevice';
import { dataService } from './lib/dataService';
import { notifyInApp, type InAppNotifTone } from './lib/inAppNotification';
import { dispatchMobileNotification } from './lib/mobileNotification';
import {
  buildLobbyActivitySignature,
  evaluateLobbyInactivity,
  formatCountdownMmSs,
  getLobbyLastActivityMs,
  loadStoredLobbyActivity,
  saveStoredLobbyActivity,
} from './lib/lobbyActivity';
import {
  buildBusStopAlert,
  dispatchBusStopNotification,
  findNearestBusStop,
  getNextStopAlertAtMs,
  getNotificationPermissionState,
  isStopAlertOnCooldown,
  loadStopAlertsEnabled,
  loadStopDwellState,
  markStopAlertNotified,
  saveStopAlertsEnabled,
  saveStopDwellState,
  type BrowserNotificationPermission,
  type BusStopAlertPayload,
  type StoredStopDwell,
} from './lib/stopProximityAlerts';
import { getCompletedTripSettlement, needsOnboarding } from './lib/utils';
import { runViewTransition, type TransitionDirection } from './lib/viewTransition';
import type {
  CreateLobbyInput,
  CustomSpotLocation,
  Direction,
  FareSpotQuote,
  RideLobby,
  RideMessage,
  RideProvider,
  StopPulseStatus,
  StopReport,
  StudentProfile,
  ThemePreference,
  VehicleType,
} from './types';

type NavTab = 'stops' | 'rides' | 'profile';

const THEME_STORAGE_KEY = 'fairshare_theme_pref_v2';
const SCREEN_STATE_STORAGE_KEY = 'fairshare_screen_state_v1';

interface SavedScreenState {
  tab: NavTab;
  activeLobbyId: string | null;
  selectedStopId: string;
  direction: Direction;
}

function loadSavedScreenState(): SavedScreenState {
  const defaults: SavedScreenState = {
    tab: 'stops',
    activeLobbyId: null,
    selectedStopId: 'lrt-bj',
    direction: 'to_apu',
  };

  let stored: Partial<SavedScreenState> = {};
  try {
    const raw = localStorage.getItem(SCREEN_STATE_STORAGE_KEY);
    if (raw) {
      stored = JSON.parse(raw) as Partial<SavedScreenState>;
    }
  } catch {
    // Ignore storage errors
  }

  const params = new URLSearchParams(window.location.search);
  const urlTab = params.get('tab');
  const urlLobby = params.get('lobby')?.trim() || null;
  const urlStop = params.get('stop')?.trim();
  const urlDir = params.get('dir');

  const validTab = (v: unknown): v is NavTab =>
    v === 'stops' || v === 'rides' || v === 'profile';

  const tab: NavTab = validTab(urlTab)
    ? urlTab
    : validTab(stored.tab)
      ? stored.tab
      : defaults.tab;

  const activeLobbyId =
    urlLobby ??
    (!urlTab && typeof stored.activeLobbyId === 'string' && stored.activeLobbyId.trim()
      ? stored.activeLobbyId.trim()
      : null);

  const selectedStopId =
    urlStop ||
    (typeof stored.selectedStopId === 'string' && stored.selectedStopId.trim()
      ? stored.selectedStopId.trim()
      : defaults.selectedStopId);

  const direction: Direction =
    urlDir === 'from_apu' || urlDir === 'to_apu'
      ? urlDir
      : stored.direction === 'from_apu' || stored.direction === 'to_apu'
        ? stored.direction
        : defaults.direction;

  return { tab, activeLobbyId, selectedStopId, direction };
}

function saveScreenState(state: SavedScreenState): void {
  try {
    localStorage.setItem(SCREEN_STATE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage errors
  }
}

function clearSavedScreenState(): void {
  try {
    localStorage.removeItem(SCREEN_STATE_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
const PULSE_COOLDOWN_MS = 10 * 60_000;
const PULSE_COOLDOWN_STORAGE_KEY = 'fairshare_pulse_cooldowns_v1';

function loadPulseCooldowns(): Record<string, number> {
  try {
    const raw = localStorage.getItem(PULSE_COOLDOWN_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, number>;
    const now = Date.now();
    const active: Record<string, number> = {};
    for (const [k, exp] of Object.entries(parsed)) {
      if (typeof exp === 'number' && exp > now) {
        active[k] = exp;
      }
    }
    return active;
  } catch {
    return {};
  }
}

function savePulseCooldowns(map: Record<string, number>) {
  try {
    localStorage.setItem(PULSE_COOLDOWN_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

const ROUTE_DEPTH: Record<string, number> = {
  '/': 0,
  '/login': 1,
  '/onboarding': 1.5,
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
  const [initialScreen] = useState<SavedScreenState>(() => loadSavedScreenState());
  const [user, setUser] = useState<StudentProfile | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [tab, setTab] = useState<NavTab>(initialScreen.tab);

  const [selectedStopId, setSelectedStopId] = useState<string>(initialScreen.selectedStopId);
  const [direction, setDirection] = useState<Direction>(initialScreen.direction);
  const [customSpot, setCustomSpot] = useState<CustomSpotLocation | null>(null);

  const [lobbies, setLobbies] = useState<RideLobby[]>([]);
  const [lobbiesLoaded, setLobbiesLoaded] = useState(false);
  const [reports, setReports] = useState<StopReport[]>([]);
  const [fareQuotes, setFareQuotes] = useState<FareSpotQuote[]>([]);
  const [activeLobbyId, setActiveLobbyId] = useState<string | null>(initialScreen.activeLobbyId);
  const [activeMessages, setActiveMessages] = useState<RideMessage[]>([]);
  const [activeLobbyMedia, setActiveLobbyMedia] = useState<{
    lobbyId: string;
    fareScreenshotUrl: string;
    hostPaymentHandle: string;
    receiptsByUserId: Record<string, string>;
    selfieVerifiedByUserId: Record<string, boolean>;
    lastActivityAt?: string;
  } | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [joinCodeOpen, setJoinCodeOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);

  const [joiningId, setJoiningId] = useState<string | null>(null);
  const [pulseCooldowns, setPulseCooldowns] = useState<Record<string, number>>(() =>
    loadPulseCooldowns()
  );
  const [lobbyActivityMap, setLobbyActivityMap] = useState<Record<string, number>>(() =>
    loadStoredLobbyActivity()
  );
  const [inactivityTick, setInactivityTick] = useState(() => Date.now());
  const [dismissedExtendId, setDismissedExtendId] = useState<string | null>(null);
  const [extendBusy, setExtendBusy] = useState(false);
  const lobbySignaturesRef = useRef<Record<string, string>>({});
  const autoCancellingIdsRef = useRef<Set<string>>(new Set());
  const [pendingJoinCode, setPendingJoinCode] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('join')?.trim().toUpperCase() || null;
  });
  const [pendingStopAction, setPendingStopAction] = useState<{
    stopId: string;
    direction: Direction;
    action: 'create';
  } | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const stop = params.get('stop')?.trim();
    const action = params.get('action')?.trim();
    const dir = params.get('dir') === 'from_apu' ? 'from_apu' : 'to_apu';
    if (stop && action === 'create') {
      return { stopId: stop, direction: dir, action: 'create' };
    }
    return null;
  });

  // Bus Stop Proximity Alerts (geofence + phone OS notifications after >3 min dwell)
  const [stopAlertsEnabled, setStopAlertsEnabled] = useState<boolean>(() =>
    loadStopAlertsEnabled()
  );
  const [notificationPermission, setNotificationPermission] =
    useState<BrowserNotificationPermission>(() => getNotificationPermissionState());
  const [locationAlertStatus, setLocationAlertStatus] = useState<
    'idle' | 'watching' | 'denied' | 'unsupported'
  >('idle');
  const stopDwellTimerRef = useRef<number | null>(null);
  const stopAlertsEnabledRef = useRef(stopAlertsEnabled);
  stopAlertsEnabledRef.current = stopAlertsEnabled;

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
  const isOnboardingRoute =
    locationState.pathname === '/onboarding' || locationState.pathname === '/setup-qr';
  const isAppRoute = locationState.pathname === '/app';
  const requiresOnboarding = needsOnboarding(user);

  // Keep page title accurate for each route
  useEffect(() => {
    if (isLoginRoute) {
      document.title = 'Log In — FairShare';
    } else if (isOnboardingRoute) {
      document.title = 'Complete Rider Setup — FairShare';
    } else if (isAppRoute) {
      document.title = 'FairShare — Live Bukit Jalil Stops';
    } else {
      document.title = 'FairShare — APU Ride Sharing (Grab, Bolt, inDrive, AirAsia Move, Maxim)';
    }
  }, [isLoginRoute, isOnboardingRoute, isAppRoute]);

  const showToast = useCallback(
    (msg: string, tone: InAppNotifTone = 'info', message?: string) => {
      notifyInApp({ tone, title: msg, message });
    },
    []
  );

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

    if (locationState.pathname === '/setup-qr') {
      navigate(user ? (requiresOnboarding ? '/onboarding' : '/app') : '/login', {
        replace: true,
      });
      return;
    }

    if (pendingJoinCode) {
      if (!user && !isLoginRoute) {
        navigate(`/login?join=${encodeURIComponent(pendingJoinCode)}`, { replace: true });
        return;
      }
      if (user && requiresOnboarding && !isOnboardingRoute) {
        navigate('/onboarding', { replace: true });
        return;
      }
      if (user && !requiresOnboarding && !isAppRoute) {
        navigate('/app', { replace: true });
        return;
      }
    }

    if ((isAppRoute || isOnboardingRoute) && !user) {
      navigate('/login', { replace: true });
    } else if (isAppRoute && user && requiresOnboarding) {
      navigate('/onboarding', { replace: true });
    } else if (isOnboardingRoute && user && !requiresOnboarding) {
      navigate('/app', { replace: true });
    } else if (!isHomeRoute && !isLoginRoute && !isOnboardingRoute && !isAppRoute) {
      navigate(user ? (requiresOnboarding ? '/onboarding' : '/app') : '/', { replace: true });
    }
  }, [
    isMobile,
    initializing,
    locationState.pathname,
    pendingJoinCode,
    user,
    requiresOnboarding,
    isHomeRoute,
    isLoginRoute,
    isOnboardingRoute,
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

  const userId = user?.id ?? null;
  const activeLobbyIdRef = useRef<string | null>(activeLobbyId);
  activeLobbyIdRef.current = activeLobbyId;
  const refreshInFlightRef = useRef(false);
  const refreshQueuedRef = useRef(false);

  const prevLobbiesMapRef = useRef<Map<string, RideLobby> | null>(null);
  const prevMessageIdsRef = useRef<Set<string> | null>(null);
  const prevMessagesLobbyRef = useRef<string | null>(null);

  useEffect(() => {
    prevLobbiesMapRef.current = null;
    prevMessageIdsRef.current = null;
    prevMessagesLobbyRef.current = null;
  }, [userId]);

  useEffect(() => {
    if (!userId || !lobbiesLoaded) return;

    const myCurrentLobbies = lobbies.filter((l) =>
      l.participants.some((p) => p.userId === userId)
    );
    const nextMap = new Map(myCurrentLobbies.map((l) => [l.id, l]));
    const prevMap = prevLobbiesMapRef.current;
    prevLobbiesMapRef.current = nextMap;

    if (!prevMap) return;

    const isHidden = typeof document !== 'undefined' && document.hidden;

    for (const curr of myCurrentLobbies) {
      const prev = prevMap.get(curr.id);
      if (!prev) continue;

      const isViewingLobby = activeLobbyIdRef.current === curr.id;
      const lobbyUrl = `/app?lobby=${encodeURIComponent(curr.id)}`;
      const openAction = !isViewingLobby
        ? { label: 'Open Ride', onClick: () => openLobby(curr.id) }
        : undefined;

      // 1. Participant joins / leaves
      const prevIds = new Set(prev.participants.map((p) => p.userId));
      const currIds = new Set(curr.participants.map((p) => p.userId));

      for (const p of curr.participants) {
        if (!prevIds.has(p.userId) && p.userId !== userId) {
          const isFull = curr.participants.length >= curr.maxSeats;
          const title = isFull
            ? `Ride #${curr.shortCode} is full!`
            : `${p.fullName.split(' ')[0]} joined #${curr.shortCode}`;
          const body = `${curr.participants.length}/${curr.maxSeats} seats filled${isFull ? ' — ready to book!' : '.'}`;
          notifyInApp({
            tone: isFull ? 'success' : 'info',
            title,
            message: body,
            action: openAction,
          });
          if (isHidden || isFull) {
            void dispatchMobileNotification({
              title,
              body,
              tag: `fairshare-ride-${curr.id}-join-${curr.participants.length}`,
              url: lobbyUrl,
              renotify: true,
            });
          }
        }
      }

      for (const p of prev.participants) {
        if (!currIds.has(p.userId) && p.userId !== userId) {
          const title = `${p.fullName.split(' ')[0]} left #${curr.shortCode}`;
          const body = `${curr.participants.length}/${curr.maxSeats} seats filled.`;
          notifyInApp({ tone: 'warning', title, message: body, action: openAction });
          if (isHidden) {
            void dispatchMobileNotification({
              title,
              body,
              tag: `fairshare-ride-${curr.id}-leave`,
              url: lobbyUrl,
            });
          }
        }
      }

      // 2. Ride status transitions (notify co-riders, or everyone on cancellation)
      if (prev.status !== curr.status) {
        const isHost = curr.hostId === userId;
        if (!isHost || curr.status === 'cancelled') {
          let title = '';
          let body = '';
          let tone: InAppNotifTone = 'info';

          if (curr.status === 'booked') {
            tone = 'success';
            title = `Driver booked for #${curr.shortCode}!`;
            const details = [curr.grabCarModel, curr.grabPlate, curr.grabEtaMins ? `${curr.grabEtaMins}m ETA` : '']
              .filter(Boolean)
              .join(' · ');
            body = details || 'Check the lobby for pickup details.';
          } else if (curr.status === 'on_the_way') {
            tone = 'success';
            title = `Ride #${curr.shortCode} is on the way!`;
            body = 'Meet your co-riders at the pickup point.';
          } else if (curr.status === 'completed') {
            tone = 'success';
            title = `Ride #${curr.shortCode} completed`;
            body = 'Thanks for sharing with FairShare!';
          } else if (curr.status === 'cancelled') {
            tone = 'warning';
            title = `Ride #${curr.shortCode} was cancelled`;
            body = 'You can join or open another lobby nearby.';
          }

          if (title) {
            notifyInApp({ tone, title, message: body, action: openAction });
            if (isHidden || curr.status === 'booked' || curr.status === 'on_the_way') {
              void dispatchMobileNotification({
                title,
                body,
                tag: `fairshare-ride-${curr.id}-status-${curr.status}`,
                url: lobbyUrl,
                renotify: true,
              });
            }
          }
        }
      }

      // 3. Payment confirmed for current user
      const prevMe = prev.participants.find((p) => p.userId === userId);
      const currMe = curr.participants.find((p) => p.userId === userId);
      if (prevMe && currMe && !prevMe.hasPaid && currMe.hasPaid) {
        const title = `Payment confirmed for #${curr.shortCode}`;
        const body = 'The host marked your share as paid.';
        notifyInApp({ tone: 'success', title, message: body, action: openAction });
        if (isHidden) {
          void dispatchMobileNotification({
            title,
            body,
            tag: `fairshare-ride-${curr.id}-paid`,
            url: lobbyUrl,
          });
        }
      }
    }
  }, [lobbies, lobbiesLoaded, userId, openLobby]);

  useEffect(() => {
    if (!userId || !activeLobbyId) {
      prevMessageIdsRef.current = null;
      prevMessagesLobbyRef.current = null;
      return;
    }
    if (prevMessagesLobbyRef.current !== activeLobbyId) {
      prevMessagesLobbyRef.current = activeLobbyId;
      prevMessageIdsRef.current = new Set(activeMessages.map((m) => m.id));
      return;
    }
    const prevIds = prevMessageIdsRef.current ?? new Set<string>();
    const newMsgs = activeMessages.filter((m) => !prevIds.has(m.id));
    prevMessageIdsRef.current = new Set(activeMessages.map((m) => m.id));

    if (newMsgs.length === 0) return;

    const isHidden = typeof document !== 'undefined' && document.hidden;
    if (!isHidden) return;

    const lobby = lobbies.find((l) => l.id === activeLobbyId);
    const shortCode = lobby?.shortCode ?? 'Ride';
    const lastIncoming = [...newMsgs]
      .reverse()
      .find((m) => m.userId !== userId && !m.isSystem);
    if (!lastIncoming) return;

    void dispatchMobileNotification({
      title: `${lastIncoming.senderName.split(' ')[0]} in #${shortCode}`,
      body: lastIncoming.body,
      tag: `fairshare-chat-${activeLobbyId}`,
      url: `/app?lobby=${encodeURIComponent(activeLobbyId)}`,
      renotify: true,
    });
  }, [activeMessages, activeLobbyId, lobbies, userId]);

  const refreshData = useCallback(async () => {
    if (!userId) return;
    if (refreshInFlightRef.current) {
      refreshQueuedRef.current = true;
      return;
    }
    refreshInFlightRef.current = true;
    try {
      const currentLobbyId = activeLobbyIdRef.current;
      const [nextLobbies, nextReports, nextQuotes] = await Promise.all([
        dataService.fetchLobbies(),
        dataService.fetchStopReports(),
        dataService.fetchFareQuotes(),
      ]);
      setLobbies(nextLobbies);
      setLobbiesLoaded(true);
      setReports(nextReports);
      setFareQuotes(nextQuotes);

      // Keep the signed-in student's Trips, Saved, & Unpaid status synced with completed MongoDB rides
      const myCompleted = nextLobbies.filter(
        (l) => l.status === 'completed' && l.participants.some((p) => p.userId === userId)
      );
      if (myCompleted.length > 0) {
        const settlements = myCompleted.map((l) => getCompletedTripSettlement(l, userId));
        const settledTripsCount = settlements.filter((s) => !s.userUnpaid).length;
        const unpaidTripsCount = settlements.filter((s) => s.userUnpaid).length;
        const computedSaved = Number(
          settlements.reduce((sum, s) => sum + s.realizedSavedRm, 0).toFixed(2)
        );
        setUser((prev) => {
          if (!prev || prev.id !== userId) return prev;
          const nextTrips = Math.max(prev.ridesCompleted ?? 0, settledTripsCount);
          const nextSaved = computedSaved;
          const nextUnpaidFlags = Math.max(prev.unpaidFlags ?? 0, unpaidTripsCount);
          if (
            nextTrips === prev.ridesCompleted &&
            nextSaved === prev.totalSavedRm &&
            nextUnpaidFlags === (prev.unpaidFlags ?? 0)
          ) {
            return prev;
          }
          if (nextTrips > (prev.ridesCompleted ?? 0) || nextSaved > (prev.totalSavedRm ?? 0)) {
            void dataService.syncProfileRideStats(
              userId,
              nextTrips,
              Math.max(prev.totalSavedRm ?? 0, nextSaved)
            );
          }
          return {
            ...prev,
            ridesCompleted: nextTrips,
            totalSavedRm: nextSaved,
            unpaidFlags: nextUnpaidFlags,
          };
        });
      }

      if (currentLobbyId) {
        const matchedLobby = nextLobbies.find((l) => l.id === currentLobbyId);
        const isEnded =
          matchedLobby?.status === 'completed' || matchedLobby?.status === 'cancelled';
        const [msgs, media] = await Promise.all([
          isEnded ? Promise.resolve([]) : dataService.fetchMessages(currentLobbyId),
          dataService.fetchLobbyMedia(currentLobbyId),
        ]);
        setActiveMessages(msgs);
        setActiveLobbyMedia({ lobbyId: currentLobbyId, ...media });
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to sync rides.');
    } finally {
      refreshInFlightRef.current = false;
      if (refreshQueuedRef.current) {
        refreshQueuedRef.current = false;
        void refreshData();
      }
    }
  }, [userId, showToast]);

  // Persist current screen state (tab, opened lobby, selected stop, direction) so page reloads
  // return the student to the exact screen they were viewing.
  useEffect(() => {
    saveScreenState({ tab, activeLobbyId, selectedStopId, direction });
    if (!isAppRoute || pendingJoinCode || pendingStopAction) return;

    const params = new URLSearchParams();
    if (activeLobbyId) {
      params.set('lobby', activeLobbyId);
    } else {
      if (tab !== 'stops') params.set('tab', tab);
      if (tab === 'stops' && selectedStopId !== 'lrt-bj') params.set('stop', selectedStopId);
      if (tab === 'stops' && direction !== 'to_apu') params.set('dir', direction);
    }
    const nextSearch = params.toString() ? `?${params.toString()}` : '';
    const nextHref = `/app${nextSearch}`;
    const currentHref = `${window.location.pathname}${window.location.search}`;
    if (nextHref !== currentHref) {
      window.history.replaceState(null, '', nextHref);
      const nextLoc = readLocation();
      lastLocationRef.current = nextLoc;
      setLocationState(nextLoc);
    }
  }, [tab, activeLobbyId, selectedStopId, direction, isAppRoute, pendingJoinCode, pendingStopAction]);

  // If a restored lobby no longer exists after initial load (e.g. cancelled while away), clear it cleanly
  useEffect(() => {
    if (lobbiesLoaded && activeLobbyId && !lobbies.some((l) => l.id === activeLobbyId)) {
      setActiveLobbyId(null);
    }
  }, [lobbiesLoaded, activeLobbyId, lobbies]);

  // Initial load, debounced Realtime subscription, and mobile resume (visibility/focus/online) sync
  useEffect(() => {
    if (!userId) return;
    void refreshData();
    let debounceTimer: number | null = null;
    const scheduleRefresh = () => {
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        void refreshData();
      }, 150);
    };

    const unsubscribe = dataService.subscribeRealtime(scheduleRefresh);

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void refreshData();
      }
    };
    const handleOnline = () => {
      void refreshData();
    };
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);
    window.addEventListener('online', handleOnline);

    return () => {
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      window.removeEventListener('online', handleOnline);
      unsubscribe();
    };
  }, [userId, refreshData]);

  const activeLobbyStatus = useMemo(
    () => lobbies.find((l) => l.id === activeLobbyId)?.status ?? null,
    [lobbies, activeLobbyId]
  );
  const isActiveLobbyEnded =
    activeLobbyStatus === 'completed' || activeLobbyStatus === 'cancelled';

  // Fetch messages & heavy media (screenshot, host QR, receipts) ONLY for the single opened lobby;
  // skip chat fetch & Realtime subscription once a ride is completed or cancelled.
  useEffect(() => {
    if (!userId || !activeLobbyId) {
      setActiveMessages([]);
      setActiveLobbyMedia(null);
      return;
    }
    let cancelled = false;
    Promise.all([
      isActiveLobbyEnded ? Promise.resolve([]) : dataService.fetchMessages(activeLobbyId),
      dataService.fetchLobbyMedia(activeLobbyId),
    ])
      .then(([msgs, media]) => {
        if (cancelled) return;
        setActiveMessages(msgs);
        setActiveLobbyMedia({ lobbyId: activeLobbyId, ...media });
      })
      .catch(() => {});

    if (isActiveLobbyEnded) {
      return () => {
        cancelled = true;
      };
    }

    let chatDebounce: number | null = null;
    const unsubscribeChat = dataService.subscribeLobbyMessages(activeLobbyId, () => {
      if (chatDebounce !== null) window.clearTimeout(chatDebounce);
      chatDebounce = window.setTimeout(() => {
        chatDebounce = null;
        dataService
          .fetchMessages(activeLobbyId)
          .then((msgs) => {
            if (!cancelled) {
              setActiveMessages(msgs);
              // System messages indicate rider actions (join/leave/receipt/booking) — refresh lobby state too
              const latest = msgs[msgs.length - 1];
              if (latest?.isSystem) {
                void refreshData();
              }
            }
          })
          .catch(() => {});
      }, 150);
    });

    // Lightweight 8s safety-net poll ONLY while viewing an active lobby in the foreground
    // (covers flaky mobile Wi-Fi/4G networks where WebSockets drop silently)
    const fallbackPollId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshData();
      }
    }, 8000);

    return () => {
      cancelled = true;
      if (chatDebounce !== null) window.clearTimeout(chatDebounce);
      window.clearInterval(fallbackPollId);
      unsubscribeChat();
    };
  }, [userId, activeLobbyId, isActiveLobbyEnded, refreshData]);

  const activeLobby = useMemo(() => {
    const base = lobbies.find((l) => l.id === activeLobbyId) ?? null;
    if (!base) return null;
    if (!activeLobbyMedia || activeLobbyMedia.lobbyId !== base.id) return base;
    return {
      ...base,
      fareScreenshotUrl: activeLobbyMedia.fareScreenshotUrl || base.fareScreenshotUrl,
      lastActivityAt: activeLobbyMedia.lastActivityAt || base.lastActivityAt,
      participants: base.participants.map((p) => ({
        ...p,
        paymentHandle: p.isHost
          ? activeLobbyMedia.hostPaymentHandle || p.paymentHandle
          : p.paymentHandle,
        paymentReceiptUrl:
          activeLobbyMedia.receiptsByUserId[p.userId] || p.paymentReceiptUrl || '',
        hasSelfieBadge:
          Boolean(activeLobbyMedia.selfieVerifiedByUserId[p.userId]) || Boolean(p.hasSelfieBadge),
      })),
    };
  }, [lobbies, activeLobbyId, activeLobbyMedia]);

  // Track any state changes on active hosted rides (joins, status, ready/paid, booking edits)
  useEffect(() => {
    if (!user) return;
    const prevSigs = lobbySignaturesRef.current;
    const nextSigs: Record<string, string> = {};
    const changedIds: string[] = [];

    for (const l of lobbies) {
      if (['completed', 'cancelled'].includes(l.status)) continue;
      const sig = buildLobbyActivitySignature(l);
      nextSigs[l.id] = sig;
      if (prevSigs[l.id] !== undefined && prevSigs[l.id] !== sig) {
        changedIds.push(l.id);
      }
    }
    lobbySignaturesRef.current = nextSigs;

    if (changedIds.length > 0) {
      const now = Date.now();
      setLobbyActivityMap((prev) => {
        const next = { ...prev };
        for (const id of changedIds) next[id] = now;
        saveStoredLobbyActivity(next);
        return next;
      });
    }
  }, [lobbies, user]);

  // Latest message timestamp for the currently open lobby also counts as ride activity
  const latestActiveMsgMs = useMemo(() => {
    if (!activeLobbyId || activeMessages.length === 0) return undefined;
    return activeMessages.reduce((max, m) => {
      const ts = new Date(m.createdAt).getTime();
      return Number.isFinite(ts) ? Math.max(max, ts) : max;
    }, 0);
  }, [activeLobbyId, activeMessages]);

  // Evaluate 15-minute inactivity across active rides hosted by the current user
  const myHostedActiveLobbies = useMemo(() => {
    if (!user) return [];
    return lobbies.filter(
      (l) => l.hostId === user.id && !['completed', 'cancelled'].includes(l.status)
    );
  }, [lobbies, user]);

  // Tick every 5s normally, or every 1s when an extend prompt is actively counting down
  const inactivityCheck = useMemo(() => {
    let promptTarget: { lobby: RideLobby; remainingGraceMs: number } | null = null;
    const expiredLobbies: RideLobby[] = [];

    for (const lobby of myHostedActiveLobbies) {
      const lastAct = getLobbyLastActivityMs(
        lobby,
        lobbyActivityMap[lobby.id],
        lobby.id === activeLobbyId ? latestActiveMsgMs : undefined
      );
      const evalRes = evaluateLobbyInactivity(lastAct, inactivityTick);
      if (evalRes.status === 'expired') {
        expiredLobbies.push(lobby);
      } else if (evalRes.status === 'prompt') {
        if (!promptTarget || evalRes.remainingGraceMs < promptTarget.remainingGraceMs) {
          promptTarget = { lobby, remainingGraceMs: evalRes.remainingGraceMs };
        }
      }
    }
    return { promptTarget, expiredLobbies };
  }, [myHostedActiveLobbies, lobbyActivityMap, activeLobbyId, latestActiveMsgMs, inactivityTick]);

  useEffect(() => {
    if (myHostedActiveLobbies.length === 0) return;
    const intervalMs = inactivityCheck.promptTarget ? 1000 : 5000;
    const id = window.setInterval(() => setInactivityTick(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [myHostedActiveLobbies.length, Boolean(inactivityCheck.promptTarget)]);

  // Auto-cancel rides whose 15m inactivity + 2m response window elapsed with no response
  useEffect(() => {
    if (!user || inactivityCheck.expiredLobbies.length === 0) return;

    for (const lobby of inactivityCheck.expiredLobbies) {
      if (autoCancellingIdsRef.current.has(lobby.id)) continue;
      autoCancellingIdsRef.current.add(lobby.id);

      void (async () => {
        try {
          await dataService.cancelLobby(
            lobby.id,
            user,
            'Auto-cancelled after 15 mins with no ride update or response.'
          );
          if (activeLobbyId === lobby.id) {
            closeLobby();
          }
          if (dismissedExtendId === lobby.id) {
            setDismissedExtendId(null);
          }
          await refreshData();
          showToast(`Ride #${lobby.shortCode} cancelled due to inactivity.`, 'warning');
          if (typeof document !== 'undefined' && document.hidden) {
            void dispatchMobileNotification({
              title: `Ride #${lobby.shortCode} cancelled`,
              body: 'Auto-cancelled after 15 mins of inactivity.',
              tag: `fairshare-ride-${lobby.id}-expired`,
              url: '/app',
            });
          }
        } catch {
          autoCancellingIdsRef.current.delete(lobby.id);
        }
      })();
    }
  }, [inactivityCheck.expiredLobbies, user, activeLobbyId, dismissedExtendId, closeLobby, refreshData]);

  const handleExtendPromptLobby = async () => {
    const target = inactivityCheck.promptTarget?.lobby;
    if (!user || !target) return;
    setExtendBusy(true);
    try {
      await dataService.extendLobbyActivity(target.id, user);
      const now = Date.now();
      setLobbyActivityMap((prev) => {
        const next = { ...prev, [target.id]: now };
        saveStoredLobbyActivity(next);
        return next;
      });
      setDismissedExtendId(null);
      setInactivityTick(now);
      await refreshData();
      showToast(`Ride #${target.shortCode} extended for another 15 mins.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not extend ride.');
    } finally {
      setExtendBusy(false);
    }
  };

  const handleCancelPromptLobby = async () => {
    const target = inactivityCheck.promptTarget?.lobby;
    if (!user || !target) return;
    setExtendBusy(true);
    autoCancellingIdsRef.current.add(target.id);
    try {
      await dataService.cancelLobby(
        target.id,
        user,
        'Cancelled by host after 15 mins with no ride update.'
      );
      setDismissedExtendId(null);
      if (activeLobbyId === target.id) {
        closeLobby();
      }
      await refreshData();
      showToast(`Ride #${target.shortCode} cancelled.`);
    } catch (err) {
      autoCancellingIdsRef.current.delete(target.id);
      showToast(err instanceof Error ? err.message : 'Could not cancel ride.');
    } finally {
      setExtendBusy(false);
    }
  };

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
        showToast(`Joined ride #${code}!`);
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
    const now = Date.now();
    setLobbyActivityMap((prev) => {
      const next = { ...prev, [created.id]: now };
      saveStoredLobbyActivity(next);
      return next;
    });
    setSelectedStopId(input.stopId);
    setDirection(input.direction);
    await refreshData();
    openLobby(created.id);
    showToast(`Lobby #${created.shortCode} is live!`);
  };

  const handleReportPulse = async (status: StopPulseStatus) => {
    if (!user) return;
    const key = `${user.id}:${selectedStopId}:${direction}`;
    const now = Date.now();
    const existingUntil = pulseCooldowns[key] ?? 0;
    const recentServerReport = reports.find(
      (r) =>
        r.userId === user.id &&
        r.stopId === selectedStopId &&
        r.direction === direction &&
        now - new Date(r.createdAt).getTime() < PULSE_COOLDOWN_MS
    );
    const serverUntil = recentServerReport
      ? new Date(recentServerReport.createdAt).getTime() + PULSE_COOLDOWN_MS
      : 0;
    const activeUntil = Math.max(existingUntil, serverUntil);

    if (activeUntil > now) {
      const minsLeft = Math.max(1, Math.ceil((activeUntil - now) / 60_000));
      showToast(`You already shared an alert. Try again in ${minsLeft}m.`);
      return;
    }

    await dataService.reportStopPulse(user, selectedStopId, direction, status);
    const expiresAt = Date.now() + PULSE_COOLDOWN_MS;
    setPulseCooldowns((prev) => {
      const next = { ...prev, [key]: expiresAt };
      savePulseCooldowns(next);
      return next;
    });
    await refreshData();
    showToast('Thanks! Bus alert shared (expires in 10 mins).');
  };

  const handleSpotFare = async (input: {
    stopId: string;
    direction: Direction;
    rideProvider: RideProvider;
    vehicleType: VehicleType;
    fareRm: number;
  }) => {
    if (!user) return;
    await dataService.submitFareQuote(user, input);
    await refreshData();
    showToast(`Live fare spotted (RM ${input.fareRm.toFixed(2)})!`);
  };

  const handleSignOut = async () => {
    await dataService.signOut();
    clearSavedScreenState();
    setUser(null);
    setLobbiesLoaded(false);
    setActiveLobbyId(null);
    setTab('stops');
    navigate('/', { replace: true });
  };

  const myActiveCount = useMemo(() => {
    if (!user) return 0;
    return lobbies.filter(
      (l) =>
        ['open', 'ready', 'booked', 'on_the_way'].includes(l.status) &&
        l.participants.some((p) => p.userId === user.id)
    ).length;
  }, [lobbies, user]);

  // Keep latest user, lobbies, stop reports & active count in refs for the geolocation watcher
  const userRef = useRef(user);
  userRef.current = user;
  const lobbiesRef = useRef(lobbies);
  lobbiesRef.current = lobbies;
  const reportsRef = useRef(reports);
  reportsRef.current = reports;
  const myActiveCountRef = useRef(myActiveCount);
  myActiveCountRef.current = myActiveCount;
  const stopAlertInFlightRef = useRef(false);

  // Handle ?stop=...&dir=...&action=create deep links from bus-stop notifications
  useEffect(() => {
    if (!user || requiresOnboarding || !pendingStopAction) return;
    const action = pendingStopAction;
    setPendingStopAction(null);

    const url = new URL(window.location.href);
    url.searchParams.delete('stop');
    url.searchParams.delete('dir');
    url.searchParams.delete('action');
    window.history.replaceState({}, '', url.toString());

    setSelectedStopId(action.stopId);
    setDirection(action.direction);
    setActiveLobbyId(null);
    setTab('stops');
    if (action.action === 'create') {
      setCreateOpen(true);
    }
  }, [user, requiresOnboarding, pendingStopAction]);

  const handleBusStopAlertAction = useCallback(
    async (alert: BusStopAlertPayload) => {
      setSelectedStopId(alert.stopId);
      setDirection(alert.direction);

      if (alert.hasOpenLobby && alert.lobby) {
        const liveMatch =
          lobbiesRef.current.find((l) => l.id === alert.lobby?.id) ?? alert.lobby;
        if (!userRef.current) return;
        const alreadyIn = liveMatch.participants.some(
          (p) => p.userId === userRef.current?.id
        );
        if (alreadyIn) {
          openLobby(liveMatch.id);
          return;
        }
        setJoiningId(liveMatch.id);
        try {
          await dataService.joinLobby(userRef.current, liveMatch.id);
          await refreshData();
          openLobby(liveMatch.id);
          showToast(`Joined seat #${liveMatch.participants.length + 1}!`);
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Unable to join ride.');
          setTab('stops');
        } finally {
          setJoiningId(null);
        }
        return;
      }

      setActiveLobbyId(null);
      setTab('stops');
      setCreateOpen(true);
    },
    [openLobby, refreshData, showToast]
  );

  const clearStopDwellTimer = useCallback(() => {
    if (stopDwellTimerRef.current !== null) {
      window.clearTimeout(stopDwellTimerRef.current);
      stopDwellTimerRef.current = null;
    }
  }, []);

  const clearStopDwell = useCallback(() => {
    clearStopDwellTimer();
    saveStopDwellState(null);
  }, [clearStopDwellTimer]);

  const triggerBusStopAlert = useCallback(
    async (dwell: StoredStopDwell) => {
      const currentUser = userRef.current;
      if (!currentUser) return null;
      if (stopAlertInFlightRef.current) return null;

      if (myActiveCountRef.current > 0) return null;
      if (isStopAlertOnCooldown(dwell.stopKey)) return null;

      stopAlertInFlightRef.current = true;
      try {
        const alertNumber = (dwell.sentCount ?? 0) + 1;
        const payload = buildBusStopAlert(
          dwell.match,
          lobbiesRef.current,
          currentUser,
          reportsRef.current,
          alertNumber
        );
        const delivered = await dispatchBusStopNotification(payload, () => {
          void handleBusStopAlertAction(payload);
        });
        // Persist sentCount + 10-min cooldown once a phone OS notification actually succeeded,
        // keeping dwell active so a follow-up fires 10 minutes later if still at the stop.
        if (delivered !== 'in_app_only') {
          const sentAt = Date.now();
          markStopAlertNotified(dwell.stopKey, sentAt);
          const latest = loadStopDwellState();
          if (latest && latest.stopKey === dwell.stopKey) {
            saveStopDwellState({
              ...latest,
              sentCount: alertNumber,
              lastSentAt: sentAt,
            });
          }
        }
        return { payload, delivered };
      } finally {
        stopAlertInFlightRef.current = false;
      }
    },
    [handleBusStopAlertAction]
  );

  const checkStoredDwellElapsed = useCallback(() => {
    if (!stopAlertsEnabledRef.current) return;
    if (getNotificationPermissionState() !== 'granted') return;
    const stored = loadStopDwellState();
    if (!stored) return;
    if (myActiveCountRef.current > 0) {
      clearStopDwell();
      return;
    }

    const now = Date.now();
    const nextAlertAt = getNextStopAlertAtMs(stored, now);
    if (now >= nextAlertAt) {
      clearStopDwellTimer();
      void triggerBusStopAlert(stored).then((res) => {
        if (res && res.delivered !== 'in_app_only') {
          checkStoredDwellElapsedRef.current();
        }
      });
      return;
    }

    clearStopDwellTimer();
    const remaining = Math.max(500, nextAlertAt - now);
    stopDwellTimerRef.current = window.setTimeout(() => {
      checkStoredDwellElapsedRef.current();
    }, remaining);
  }, [clearStopDwell, clearStopDwellTimer, triggerBusStopAlert]);

  // Track dwell at a detected bus stop: 1st phone notification after >3 mins, then every 10 mins if still waiting
  const handleGeofencePosition = useCallback(
    (lat: number, lng: number, accuracyMeters = 0) => {
      const match = findNearestBusStop(lat, lng, undefined, accuracyMeters);
      if (!match) {
        clearStopDwell();
        return;
      }

      const stopKey = `${match.stopId}:${match.direction}`;
      if (myActiveCountRef.current > 0) {
        clearStopDwell();
        return;
      }

      const existing = loadStopDwellState();
      if (existing && existing.stopKey === stopKey) {
        saveStopDwellState({ ...existing, match });
        checkStoredDwellElapsed();
        return;
      }

      saveStopDwellState({
        stopKey,
        match,
        enteredAt: Date.now(),
        sentCount: 0,
      });
      checkStoredDwellElapsed();
    },
    [clearStopDwell, checkStoredDwellElapsed]
  );

  const handleGeofencePositionRef = useRef(handleGeofencePosition);
  handleGeofencePositionRef.current = handleGeofencePosition;
  const checkStoredDwellElapsedRef = useRef(checkStoredDwellElapsed);
  checkStoredDwellElapsedRef.current = checkStoredDwellElapsed;

  // Continuous geolocation watcher + heartbeat when Bus Stop Proximity Alerts are enabled
  // Keyed strictly on primitive userId so profile/lobby refreshes never wipe the 3-min dwell timer!
  useEffect(() => {
    if (!isMobile || !userId || requiresOnboarding || !stopAlertsEnabled) {
      clearStopDwellTimer();
      setLocationAlertStatus('idle');
      return;
    }
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setLocationAlertStatus('unsupported');
      return;
    }

    setLocationAlertStatus('watching');
    checkStoredDwellElapsedRef.current();

    const onPos = (pos: GeolocationPosition) => {
      setLocationAlertStatus('watching');
      handleGeofencePositionRef.current(
        pos.coords.latitude,
        pos.coords.longitude,
        pos.coords.accuracy
      );
    };
    const onErr = (err: GeolocationPositionError) => {
      if (err.code === err.PERMISSION_DENIED) {
        setLocationAlertStatus('denied');
      }
    };

    const geoOpts: PositionOptions = {
      enableHighAccuracy: false,
      maximumAge: 60_000,
      timeout: 20_000,
    };

    // Immediate fix on mount + continuous watch
    navigator.geolocation.getCurrentPosition(onPos, onErr, geoOpts);
    const watchId = navigator.geolocation.watchPosition(onPos, onErr, geoOpts);

    // Heartbeat + visibility resume so mobile browser timer throttling never misses the 3-min mark
    const heartbeatId = window.setInterval(() => {
      checkStoredDwellElapsedRef.current();
    }, 10_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkStoredDwellElapsedRef.current();
        navigator.geolocation.getCurrentPosition(onPos, onErr, geoOpts);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      navigator.geolocation.clearWatch(watchId);
      window.clearInterval(heartbeatId);
      document.removeEventListener('visibilitychange', onVisibility);
      clearStopDwellTimer();
    };
  }, [isMobile, userId, requiresOnboarding, stopAlertsEnabled, clearStopDwellTimer]);

  const handleToggleStopAlerts = useCallback(
    async (nextEnabled: boolean) => {
      if (!nextEnabled) {
        saveStopAlertsEnabled(false);
        setStopAlertsEnabled(false);
        clearStopDwell();
        showToast('Bus stop arrival alerts turned off.');
        return;
      }

      // Request OS notification permission right on user gesture
      let perm = getNotificationPermissionState();
      if (perm === 'default' && 'Notification' in window) {
        try {
          perm = await Notification.requestPermission();
        } catch {
          perm = getNotificationPermissionState();
        }
      }
      setNotificationPermission(perm);

      saveStopAlertsEnabled(true);
      setStopAlertsEnabled(true);

      // Prompt browser location immediately on user gesture
      if ('geolocation' in navigator) {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            setLocationAlertStatus('watching');
            handleGeofencePositionRef.current(
              pos.coords.latitude,
              pos.coords.longitude,
              pos.coords.accuracy
            );
          },
          (err) => {
            if (err.code === err.PERMISSION_DENIED) {
              setLocationAlertStatus('denied');
              showToast('Location permission blocked — enable it in browser settings for stop alerts.');
            }
          },
          { enableHighAccuracy: false, timeout: 20_000, maximumAge: 60_000 }
        );
      }

      if (perm === 'denied') {
        showToast('Notifications are blocked — allow Notifications in browser settings for phone alerts.');
      } else {
        showToast('Bus stop alerts enabled! We’ll notify your phone after 3 mins at a stop.');
      }
    },
    [showToast, clearStopDwell]
  );

  const loginInitialMode = useMemo<'signin' | 'signup'>(() => {
    const params = new URLSearchParams(locationState.search);
    return params.get('mode') === 'signup' ? 'signup' : 'signin';
  }, [locationState.search]);

  const handleHeaderHomeClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    navigate('/');
  };

  const globalToast = <InAppNotificationHost />;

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
            onContinueToApp={() => navigate(requiresOnboarding ? '/onboarding' : '/app')}
            onNavigateHome={() => navigate('/')}
            onAuthenticated={(profile) => {
              setUser(profile);
              if (needsOnboarding(profile)) {
                navigate('/onboarding');
                showToast(`Welcome, ${profile.fullName.split(' ')[0]}! Complete your quick rider setup.`);
              } else {
                navigate('/app');
                showToast(
                  `Welcome back, ${profile.fullName.split(' ')[0]}!`,
                  'success',
                  'Ready to share a campus ride.'
                );
              }
            }}
            pendingJoinCode={pendingJoinCode}
          />
        ) : requiresOnboarding || isOnboardingRoute ? (
          <OnboardingView
            profile={user}
            onProfileUpdated={(updated) => setUser(updated)}
            onCompleted={(updated) => {
              setUser(updated);
              navigate('/app');
              showToast('You’re verified and ready to share campus rides!');
            }}
            onSignOut={handleSignOut}
          />
        ) : activeLobbyId && !activeLobby && !lobbiesLoaded ? (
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
              className="fs-vt-app-header sticky top-0 z-20 px-4 py-3 border-b flex items-center justify-between backdrop-blur-xl"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--bg-canvas) 82%, transparent)',
                borderColor: 'color-mix(in srgb, var(--border-subtle) 65%, transparent)',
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
                      ? 'APU Ride Pool'
                      : tab === 'rides'
                        ? 'My Shared Trips'
                        : 'Student Pass'
                  }
                />
              </a>

              <button
                type="button"
                onClick={() => switchTab('profile')}
                className="flex items-center gap-2 pl-1 pr-3 py-1 rounded-full border cursor-pointer transition-transform active:scale-[0.97] fs-focus-ring"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                  boxShadow: '0 2px 8px -4px rgba(15, 31, 24, 0.12)',
                }}
              >
                <RiderAvatar
                  fullName={user.fullName}
                  size="sm"
                  isHost
                  className="!w-6 !h-6 !text-[10px]"
                />
                <span className="text-[11px] font-mono-num font-bold tracking-tight">
                  {user.tpNumber}
                </span>
              </button>
            </header>

            {/* Main View */}
            <main className="flex-1">
              {tab === 'stops' && (
                <StopFeedView
                  currentUser={user}
                  lobbies={lobbies}
                  reports={reports}
                  fareQuotes={fareQuotes}
                  selectedStopId={selectedStopId}
                  direction={direction}
                  customSpot={customSpot}
                  onChangeCustomSpot={setCustomSpot}
                  onSelectStop={setSelectedStopId}
                  onChangeDirection={setDirection}
                  onJoinLobby={handleJoinLobby}
                  onOpenLobby={(l) => openLobby(l.id)}
                  onOpenCreate={() => setCreateOpen(true)}
                  onOpenJoinCode={() => setJoinCodeOpen(true)}
                  onReportPulse={handleReportPulse}
                  onSpotFare={handleSpotFare}
                  onRefresh={() => void refreshData()}
                  joiningId={joiningId}
                  pulseCooldownUntil={
                    pulseCooldowns[`${user.id}:${selectedStopId}:${direction}`] ?? null
                  }
                  stopAlertsEnabled={stopAlertsEnabled}
                  onEnableStopAlerts={() => void handleToggleStopAlerts(true)}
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
                  lobbies={lobbies}
                  theme={theme}
                  onChangeTheme={setTheme}
                  onProfileUpdated={(next) => {
                    setUser(next);
                    void refreshData();
                  }}
                  onSignOut={handleSignOut}
                  stopAlertsEnabled={stopAlertsEnabled}
                  notificationPermission={notificationPermission}
                  locationAlertStatus={locationAlertStatus}
                  onToggleStopAlerts={(next) => void handleToggleStopAlerts(next)}
                />
              )}
            </main>

            {/* Floating Frosted Bottom Navigation Dock */}
            <div className="fs-vt-app-nav fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-[440px] px-4 pb-safe pt-2 z-30 pointer-events-none">
              <nav
                aria-label="Primary navigation"
                className="fs-floating-dock pointer-events-auto rounded-[1.5rem] p-1.5"
              >
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { id: 'stops', label: 'Stops', Icon: Compass },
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
                        className="py-2 rounded-[1.15rem] flex flex-col items-center justify-center gap-0.5 relative cursor-pointer border-0 transition-all fs-focus-ring"
                        style={{
                          backgroundColor: active ? 'var(--brand-soft)' : 'transparent',
                          color: active ? 'var(--brand)' : 'var(--text-muted)',
                        }}
                      >
                        <div className="relative">
                          <Icon className="w-[19px] h-[19px]" strokeWidth={active ? 2.4 : 2} />
                          {badge > 0 && (
                            <span
                              className="absolute -top-1.5 -right-2.5 min-w-4 h-4 px-1 rounded-full text-[10px] font-black font-mono-num flex items-center justify-center shadow-sm"
                              style={{
                                backgroundColor: 'var(--brand)',
                                color: 'var(--brand-text)',
                              }}
                            >
                              {badge}
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] font-bold tracking-tight">{label}</span>
                      </button>
                    );
                  })}
                </div>
              </nav>
            </div>

            {/* Native <dialog> Modals */}
            <CreateRideModal
              open={createOpen}
              onClose={() => setCreateOpen(false)}
              currentUser={user}
              defaultStopId={selectedStopId}
              defaultDirection={direction}
              customSpot={customSpot}
              onChangeCustomSpot={setCustomSpot}
              onCreate={handleCreateLobby}
            />

            <JoinCodeModal
              open={joinCodeOpen}
              onClose={() => setJoinCodeOpen(false)}
              onJoinByCode={handleJoinByCode}
            />
          </>
        )}

        {/* Sticky amber reminder pill if host closed the extend prompt while countdown is still running */}
        {inactivityCheck.promptTarget &&
          dismissedExtendId === inactivityCheck.promptTarget.lobby.id && (
            <button
              type="button"
              onClick={() => setDismissedExtendId(null)}
              className="fixed bottom-24 left-1/2 -translate-x-1/2 z-40 px-3.5 py-2 rounded-full text-xs font-extrabold shadow-lg border flex items-center gap-2 cursor-pointer fs-focus-ring"
              style={{
                backgroundColor: 'var(--amber-soft)',
                color: 'var(--amber)',
                borderColor: 'color-mix(in srgb, var(--amber) 35%, transparent)',
              }}
            >
              <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                #{inactivityCheck.promptTarget.lobby.shortCode} cancelling in{' '}
                {formatCountdownMmSs(inactivityCheck.promptTarget.remainingGraceMs)} · Tap to extend
              </span>
            </button>
          )}

        {/* 15-minute inactivity extend / auto-cancel prompt */}
        <ExtendRideModal
          lobby={inactivityCheck.promptTarget?.lobby ?? null}
          open={
            Boolean(inactivityCheck.promptTarget) &&
            dismissedExtendId !== inactivityCheck.promptTarget?.lobby.id
          }
          remainingGraceMs={inactivityCheck.promptTarget?.remainingGraceMs ?? 0}
          busy={extendBusy}
          onExtend={() => void handleExtendPromptLobby()}
          onCancelRide={() => void handleCancelPromptLobby()}
          onDismiss={() => {
            if (inactivityCheck.promptTarget) {
              setDismissedExtendId(inactivityCheck.promptTarget.lobby.id);
            }
          }}
        />
      </div>
    </div>
  );
}

export default App;

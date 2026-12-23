import { useCallback, useEffect, useId, useMemo, useRef, useState, type MouseEvent } from 'react';
import QRCode from 'qrcode';
import {
  ArrowRight,
  Bus,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  GraduationCap,
  HeartHandshake,
  LogIn,
  MapPin,
  Menu,
  MessageSquareText,
  QrCode,
  Smartphone,
  Wallet,
  X,
} from 'lucide-react';
import { APU_CAMPUS, BUKIT_JALIL_STOPS, getStopById } from '../data/stops';
import { dataService } from '../lib/dataService';
import { formatRm, getRouteEndpoints, parseMeetingPoint } from '../lib/utils';
import { BrandMark } from './BrandMark';
import { ModalDialog } from './ModalDialog';
import type { Direction, PublicOpenLobby, StopFareStat, StudentProfile } from '../types';

const HOMEPAGE_STOPS = BUKIT_JALIL_STOPS.filter((s) => s.id !== 'other-nearby');

interface HomePageProps {
  user: StudentProfile | null;
  isMobile: boolean;
  onNavigate: (path: string) => void;
}

type FooterDocKey = 'safety' | 'privacy' | 'terms' | 'contact';

const FOOTER_DOCS: Record<
  FooterDocKey,
  {
    title: string;
    subtitle: string;
    sections: { heading: string; body: string }[];
  }
> = {
  terms: {
    title: 'Terms of Use',
    subtitle: 'FairShare campus ride-sharing terms',
    sections: [
      {
        heading: '1. APU Student Eligibility',
        body: 'FairShare is strictly for verified Asia Pacific University (APU) students with a valid @mail.apu.edu.my or @apu.edu.my email and TP Number. Sharing or misrepresenting accounts is not permitted.',
      },
      {
        heading: '2. Independent Coordination Tool',
        body: 'FairShare helps students coordinate shared Grab rides and calculate splits. FairShare is not affiliated with Grab or APU shuttle services, does not provide transport, and does not process or hold any payments.',
      },
      {
        heading: '3. Fair Splits & Rider Etiquette',
        body: 'Once a Grab car is booked for your lobby, all riders agree to board at the agreed pickup bay and settle their exact split (fare + tolls) promptly via the booker’s DuitNow or Touch ’n Go QR.',
      },
      {
        heading: '4. Ladies-Only Compliance',
        body: 'Ladies-Only lobbies are restricted exclusively to verified female students. Attempting to bypass safety filters may result in immediate account suspension.',
      },
    ],
  },
  privacy: {
    title: 'Privacy Policy',
    subtitle: 'How FairShare handles your student data',
    sections: [
      {
        heading: '1. Information We Collect',
        body: 'We store only what is needed for verified campus matching: your APU email, display name, TP number, gender (for Ladies-Only ride eligibility), and your uploaded DuitNow / Touch ’n Go Payment QR image.',
      },
      {
        heading: '2. Who Sees Your Details',
        body: 'Your name and TP badge are shown to authenticated APU students inside shared lobbies. Your Payment QR is displayed only to co-riders inside your active Grab lobby so they can pay you directly.',
      },
      {
        heading: '3. No Data Selling',
        body: 'We never sell, rent, or share student details or ride activity with third-party advertisers.',
      },
      {
        heading: '4. Control & Deletion',
        body: 'You can update your profile or replace your Payment QR anytime in the Profile tab, or contact us to delete your account and associated records.',
      },
    ],
  },
  safety: {
    title: 'Safety Guidelines',
    subtitle: 'Best practices for every Bukit Jalil ↔ APU ride',
    sections: [
      {
        heading: 'Verify TP Badges First',
        body: 'Check each co-rider’s name and verified TP Number inside the lobby when meeting at the bus shelter or guardhouse.',
      },
      {
        heading: 'Confirm the Official Grab Car',
        body: 'Always match the vehicle plate number and car model in your lobby against the official Grab booking before stepping in.',
      },
      {
        heading: 'Wait at Preset Pickup Bays',
        body: 'Use well-lit, visible meeting spots such as LRT Exit A shelter, residence guardhouses, Pavilion Level 2 Grab Lounge, or APU Main Lobby Foyer.',
      },
      {
        heading: 'Use Ladies-Only When Preferred',
        body: 'Female students can create or filter for Ladies-Only lobbies anytime for added comfort during early mornings, rainy nights, or late campus hours.',
      },
    ],
  },
  contact: {
    title: 'Contact & Support',
    subtitle: 'Feedback, new stop requests & account help',
    sections: [
      {
        heading: 'Suggest a Stop or Feature',
        body: 'Want us to add another condo or shuttle stop near APU, Bukit Jalil, Sri Petaling, or Seri Kembangan? Reach out with the stop name and landmark.',
      },
      {
        heading: 'Account & Safety Support',
        body: 'For TP verification issues, safety reports, or data deletion requests, email us from your @mail.apu.edu.my address at support@fairshare.my.',
      },
    ],
  },
};

const NAV_LINKS = [
  { href: '#how-it-works', label: 'How It Works' },
  { href: '#stops', label: 'Stops & Fares' },
  { href: '#features', label: 'Safety & Features' },
  { href: '#faq', label: 'FAQ' },
] as const;

const FAQ_ITEMS = [
  {
    q: 'Who can use FairShare?',
    a: 'Only verified Asia Pacific University (APU) students with an @mail.apu.edu.my or @apu.edu.my email and a TP Number. Every rider’s TP badge is visible in the lobby so you always know who you are sharing with.',
  },
  {
    q: 'How does FairShare split the Grab fare?',
    a: 'One student in your lobby books the car in the official Grab app using our preset pickup coordinates, then enters the final receipt fare and any tolls. FairShare splits the total evenly per rider and shares the booker’s DuitNow or Touch ’n Go handle for instant transfer.',
  },
  {
    q: 'What if our lobby doesn’t fill all 4 or 6 seats?',
    a: 'Your group can leave whenever everyone is ready. FairShare automatically recalculates the exact per-person share based on the riders in the car, and you can show your lobby QR code at the bus stop to fill an empty seat in seconds.',
  },
  {
    q: 'How do Ladies-Only ride lobbies work?',
    a: 'Verified female students can enable Ladies-Only when creating a lobby so only fellow female APU students can view and claim open seats — ideal for late labs, evening exams, or rainy nights.',
  },
  {
    q: 'How do riders coordinate before booking the Grab?',
    a: 'Every lobby includes live group chat with one-tap bus-stop check-ins like “I’m at the bus shelter now” and “Ready to book”, plus exact pickup landmark notes so everyone meets at the same spot before the Grab is called.',
  },
  {
    q: 'Why is FairShare mobile-only, and can I install it?',
    a: 'FairShare is built to be used right at the bus stop — scanning seat QR codes, checking live bus delays, and handing off straight into Grab. Open it on your phone and choose “Add to Home Screen” in Safari or Chrome to install it like an app.',
  },
] as const;

const STEPS = [
  {
    num: '01',
    title: 'Pick your stop & check bus pulse',
    desc: 'Choose from 7 preset stops — Bukit Jalil LRT, Parkhill, Fortune Park, Endah, Pavilion BJ, Pinnacle Sri Petaling, COG — or pin any custom spot on the map.',
    Icon: Bus,
  },
  {
    num: '02',
    title: 'Claim a seat or flash your QR',
    desc: 'Join an open 4-seater or 6-seater lobby (with optional Ladies-Only matching), or start your own and let students beside you scan your screen QR to claim Seat #3 or #4 in seconds.',
    Icon: QrCode,
  },
  {
    num: '03',
    title: 'Book Grab, auto-split & settle',
    desc: 'Launch Grab with preset Bukit Jalil ↔ APU pickup pins, log the actual fare + tolls, and let FairShare divide it cleanly with DuitNow / Touch ’n Go settlement tracking.',
    Icon: Wallet,
  },
] as const;

const FEATURES = [
  {
    title: 'APU Student-Only Verification',
    desc: 'Restricted to @mail.apu.edu.my / @apu.edu.my emails and TP Numbers. Check your co-riders’ verified TP badges before stepping into the car.',
    Icon: GraduationCap,
    accent: 'brand',
  },
  {
    title: 'Ladies-Only Ride Preference',
    desc: 'Create or filter for Ladies-Only lobbies with clear rose badges so female students can commute comfortably early in the morning or after evening classes.',
    Icon: HeartHandshake,
    accent: 'rose',
  },
  {
    title: 'Live Bus-Delay Pulse',
    desc: 'One tap to flag packed queues, 20+ minute shuttle waits, or smooth service so everyone at the stop knows when it’s smarter to pool a Grab.',
    Icon: Bus,
    accent: 'amber',
  },
  {
    title: 'Instant Bus-Stop QR Join',
    desc: 'Need one more person at the shelter? Open your lobby QR code and let a classmate scan straight into the final seat with zero typing.',
    Icon: QrCode,
    accent: 'brand',
  },
  {
    title: 'Grab Handoff & Smart Splitter',
    desc: 'Preset GPS coordinates open Grab faster, while the built-in calculator splits base fare + tolls per seat and tracks paid checkmarks via DuitNow / TnG.',
    Icon: Wallet,
    accent: 'brand',
  },
  {
    title: 'Real-Time Chat & Mobile PWA',
    desc: 'Coordinate with one-tap chips like “I’m at the bus shelter now” or “Paid via DuitNow!” inside a lightweight, dark-mode-ready PWA.',
    Icon: MessageSquareText,
    accent: 'brand',
  },
] as const;

export function HomePage({ user, isMobile, onNavigate }: HomePageProps) {
  const [previewStopId, setPreviewStopId] = useState<string>('lrt-bj');
  const [previewDir, setPreviewDir] = useState<Direction>('to_apu');
  const [dirSwitchCount, setDirSwitchCount] = useState(0);
  const [riderCount, setRiderCount] = useState<2 | 3 | 4 | 6>(4);
  const [mobileQrOpen, setMobileQrOpen] = useState(false);
  const [activeDoc, setActiveDoc] = useState<FooterDocKey | null>(null);
  const [mobileQrUrl, setMobileQrUrl] = useState('');
  const [copiedMobileLink, setCopiedMobileLink] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [stopFareStats, setStopFareStats] = useState<StopFareStat[]>([]);
  const [openLobbies, setOpenLobbies] = useState<PublicOpenLobby[]>([]);

  // Realistic randomized initial fares (RM 0.50 increments within each stop's typical range)
  // used when a stop has no logged rides yet, then progressively replaced by real ride averages.
  const initialRandomFares = useMemo(() => {
    const map: Record<string, number> = {};
    for (const stop of HOMEPAGE_STOPS) {
      const steps = Math.max(1, Math.round((stop.typicalFareMax - stop.typicalFareMin) * 2));
      const randomStep = Math.floor(Math.random() * (steps + 1));
      map[stop.id] = Number((stop.typicalFareMin + randomStep * 0.5).toFixed(2));
    }
    return map;
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      dataService.fetchPublicStopFareStats().catch(() => [] as StopFareStat[]),
      dataService.fetchPublicOpenLobbies().catch(() => [] as PublicOpenLobby[]),
    ]).then(([stats, lobbies]) => {
      if (cancelled) return;
      setStopFareStats(stats);
      setOpenLobbies(lobbies);
    });
    return () => {
      cancelled = true;
    };
  }, [user]);

  const drawerRef = useRef<HTMLDialogElement>(null);
  const drawerScrollerRef = useRef<HTMLDivElement>(null);
  const drawerSheetRef = useRef<HTMLElement>(null);
  const drawerHasEnteredRef = useRef(false);
  const drawerId = useId();

  // Fallback for browsers without native exclusive <details name="...">
  useEffect(() => {
    if (typeof HTMLDetailsElement === 'undefined' || Object.hasOwn(HTMLDetailsElement.prototype, 'name')) {
      return;
    }
    const handleToggle = (event: Event) => {
      const details = event.target;
      if (!(details instanceof HTMLDetailsElement) || !details.open || !details.hasAttribute('name')) {
        return;
      }
      const name = CSS.escape(details.getAttribute('name') || '');
      if (!name) return;
      for (const other of document.querySelectorAll<HTMLDetailsElement>(`details[name="${name}"]`)) {
        if (other !== details) other.open = false;
      }
    };
    document.addEventListener('toggle', handleToggle, { capture: true });
    return () => document.removeEventListener('toggle', handleToggle, { capture: true });
  }, []);

  const mobileAppUrl = useMemo(() => {
    if (typeof window === 'undefined') return 'https://fairshare.apu/login';
    return new URL('/login', window.location.origin).toString();
  }, []);

  useEffect(() => {
    if (!mobileQrOpen) return;
    let cancelled = false;
    QRCode.toDataURL(mobileAppUrl, {
      width: 240,
      margin: 2,
      color: {
        dark: '#064e3b',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (!cancelled) setMobileQrUrl(url);
      })
      .catch(() => {
        if (!cancelled) setMobileQrUrl('');
      });

    return () => {
      cancelled = true;
    };
  }, [mobileQrOpen, mobileAppUrl]);

  const handleCopyMobileUrl = async () => {
    try {
      await navigator.clipboard.writeText(mobileAppUrl);
      setCopiedMobileLink(true);
      setTimeout(() => setCopiedMobileLink(false), 2000);
    } catch {
      // Clipboard unavailable
    }
  };

  const closeDrawerImmediate = useCallback(() => {
    const drawer = drawerRef.current;
    const scroller = drawerScrollerRef.current;
    drawerHasEnteredRef.current = false;
    if (scroller) {
      scroller.scrollTo({ left: 0, behavior: 'instant' });
    }
    if (drawer?.open) {
      drawer.close();
    }
    setDrawerOpen(false);
  }, []);

  const closeDrawer = useCallback(() => {
    const drawer = drawerRef.current;
    const scroller = drawerScrollerRef.current;
    if (!drawer?.open || !scroller) return;
    if (!drawerHasEnteredRef.current && scroller.scrollLeft <= 1) {
      closeDrawerImmediate();
      return;
    }
    scroller.scrollTo({ left: 0, behavior: 'auto' });
  }, [closeDrawerImmediate]);

  const openDrawer = useCallback(() => {
    const drawer = drawerRef.current;
    const scroller = drawerScrollerRef.current;
    const sheet = drawerSheetRef.current;
    if (!drawer || !scroller || !sheet || drawer.open) return;

    drawerHasEnteredRef.current = false;
    drawer.showModal();

    // Update touch-action based on whether the drawer content overflows vertically,
    // preventing background touch-scroll chaining on Safari/older mobile browsers
    // while keeping horizontal swipe-to-dismiss native.
    const syncTouchAction = () => {
      sheet.style.touchAction =
        sheet.scrollHeight > sheet.clientHeight + 1 ? 'pan-x pan-y' : 'pan-x';
    };

    scroller.scrollTo({ left: 0, behavior: 'instant' });
    requestAnimationFrame(() => {
      syncTouchAction();
      requestAnimationFrame(() => {
        if (!drawer.open) return;
        scroller.scrollTo({ left: scroller.scrollWidth, behavior: 'auto' });
      });
    });
  }, []);

  // Wire right-side navigation drawer observer, backdrop fade fallback, Escape & scroll containment
  useEffect(() => {
    const drawer = drawerRef.current;
    const scroller = drawerScrollerRef.current;
    const sheet = drawerSheetRef.current;
    if (!drawer || !scroller || !sheet) return;

    const visibleThreshold = Math.min(0.01, 1 / Math.max(window.innerWidth, 320));

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (!entry || !drawer.open) return;

        if (entry.intersectionRatio >= visibleThreshold) {
          drawerHasEnteredRef.current = true;
        }
        if (entry.intersectionRatio >= 0.98) {
          setDrawerOpen(true);
        } else if (drawerHasEnteredRef.current && entry.intersectionRatio < visibleThreshold) {
          drawerHasEnteredRef.current = false;
          drawer.close();
          setDrawerOpen(false);
        }
      },
      { root: drawer, threshold: [visibleThreshold, 0.98, 1] }
    );
    observer.observe(sheet);

    // Fallback backdrop opacity sync when CSS scroll-driven animations aren't supported
    const supportsScrollTimeline =
      typeof CSS !== 'undefined' && CSS.supports('animation-timeline: scroll()');
    const handleScroll = () => {
      const width = sheet.offsetWidth || 1;
      const ratio = Math.min(1, Math.max(0, scroller.scrollLeft / width));
      drawer.style.setProperty('--drawer-backdrop', String(ratio));
    };
    if (!supportsScrollTimeline) {
      scroller.addEventListener('scroll', handleScroll, { passive: true });
    }

    // Light-dismiss on backdrop tap (anywhere outside the sheet)
    const handleClick = (event: globalThis.MouseEvent) => {
      if (event.target instanceof Node && !sheet.contains(event.target)) {
        closeDrawer();
      }
    };

    // Escape key slides the drawer out instead of snapping shut
    const handleCancel = (event: Event) => {
      if (event.cancelable) {
        event.preventDefault();
        closeDrawer();
      } else {
        drawerHasEnteredRef.current = false;
        setDrawerOpen(false);
      }
    };

    // Prevent vertical wheel scrolling over the backdrop or non-overflowing sheet
    // from chaining to the background page on browsers without non-scrollable overscroll-behavior
    const handleWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
      const insideSheet = event.target instanceof Node && sheet.contains(event.target);
      if (!insideSheet) {
        event.preventDefault();
        return;
      }
      const canScrollVertically = sheet.scrollHeight > sheet.clientHeight + 1;
      if (!canScrollVertically) {
        event.preventDefault();
        return;
      }
      const atTop = sheet.scrollTop <= 0 && event.deltaY < 0;
      const atBottom =
        sheet.scrollTop + sheet.clientHeight >= sheet.scrollHeight - 1 && event.deltaY > 0;
      if (atTop || atBottom) {
        event.preventDefault();
      }
    };

    drawer.addEventListener('click', handleClick);
    drawer.addEventListener('cancel', handleCancel);
    drawer.addEventListener('wheel', handleWheel, { passive: false });

    return () => {
      observer.disconnect();
      if (!supportsScrollTimeline) {
        scroller.removeEventListener('scroll', handleScroll);
      }
      drawer.removeEventListener('click', handleClick);
      drawer.removeEventListener('cancel', handleCancel);
      drawer.removeEventListener('wheel', handleWheel);
    };
  }, [closeDrawer]);

  const handleLinkClick = (e: MouseEvent<HTMLAnchorElement>, path: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    closeDrawerImmediate();
    onNavigate(path);
  };

  const handleAnchorClick = (e: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    const id = href.replace(/^#/, '');
    const target = document.getElementById(id);
    if (!target) return;
    e.preventDefault();
    closeDrawer();
    if (window.location.hash !== href) {
      window.history.pushState(null, '', href);
    }
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    requestAnimationFrame(() => {
      target.scrollIntoView({
        behavior: reducedMotion ? 'auto' : 'smooth',
        block: 'start',
      });
    });
  };

  const previewStop = useMemo(
    () => HOMEPAGE_STOPS.find((s) => s.id === previewStopId) ?? HOMEPAGE_STOPS[0],
    [previewStopId]
  );

  // Start with a realistic randomized fare, then smoothly transition to the real average
  // of logged FairShare rides as more rides are completed on this route.
  const grab4Stat = stopFareStats.find(
    (s) => s.stopId === previewStop.id && s.vehicleType === 'grab_4'
  );
  const grab6Stat = stopFareStats.find(
    (s) => s.stopId === previewStop.id && s.vehicleType === 'grab_6'
  );

  const randomBaseline4 =
    initialRandomFares[previewStop.id] ??
    (previewStop.typicalFareMin + previewStop.typicalFareMax) / 2;

  const blendFare = (baseline: number, stat?: StopFareStat): number => {
    if (!stat || stat.rideCount <= 0 || stat.avgFareRm <= 0) return baseline;
    // 1–2 rides: smoothly blend toward real data; 3+ rides: pure average of real app rides
    if (stat.rideCount >= 3) return stat.avgFareRm;
    return Number(
      ((baseline + stat.avgFareRm * stat.rideCount) / (1 + stat.rideCount)).toFixed(2)
    );
  };

  const baseSoloFare = blendFare(randomBaseline4, grab4Stat);
  const totalTripFare =
    riderCount === 6
      ? blendFare(Number((baseSoloFare * 1.35).toFixed(2)), grab6Stat)
      : baseSoloFare;
  const activeRideSampleCount =
    riderCount === 6
      ? grab6Stat?.rideCount || grab4Stat?.rideCount || 0
      : grab4Stat?.rideCount || 0;

  const perPersonFare = totalTripFare / riderCount;
  const savedPerRide = Math.max(0, baseSoloFare - perPersonFare);
  const savingsPct = Math.round((savedPerRide / baseSoloFare) * 100);
  // 4 rides/week across 4 weeks (~16 rides/month)
  const monthlySavings = savedPerRide * 4 * 4;

  // Most recent unoccupied ride: prefer selected stop & direction, then selected stop,
  // then the newest open unoccupied ride across FairShare.
  const featuredOpenLobby = useMemo(() => {
    const unoccupied = openLobbies.filter((l) => l.seatsFilled < l.maxSeats);
    if (unoccupied.length === 0) return null;
    return (
      unoccupied.find(
        (l) => l.stopId === previewStop.id && l.direction === previewDir
      ) ??
      unoccupied.find((l) => l.stopId === previewStop.id) ??
      unoccupied[0]
    );
  }, [openLobbies, previewStop.id, previewDir]);

  const featuredRoute = featuredOpenLobby
    ? getRouteEndpoints(
        featuredOpenLobby.stopId,
        featuredOpenLobby.direction,
        featuredOpenLobby.meetingPoint
      )
    : null;
  const featuredMeetingDisplay = featuredOpenLobby
    ? parseMeetingPoint(featuredOpenLobby.meetingPoint).display
    : '';
  const featuredStopMeta = featuredOpenLobby
    ? getStopById(featuredOpenLobby.stopId)
    : previewStop;
  const featuredSeatsLeft = featuredOpenLobby
    ? Math.max(1, featuredOpenLobby.maxSeats - featuredOpenLobby.seatsFilled)
    : riderCount;

  return (
    <div
      className="min-h-[100dvh] w-full max-w-full overflow-x-clip flex flex-col"
      style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' }}
    >
      {/* Responsive Sticky Header */}
      <header className="fs-site-header">
        <div className="fs-header-inner">
          {/* Left: Brand */}
          <a
            href="/"
            aria-current="page"
            onClick={(e) => handleLinkClick(e, '/')}
            className="inline-flex items-center no-underline fs-focus-ring rounded-full min-w-0 py-0.5 justify-self-start"
          >
            <span className="sm:hidden">
              <BrandMark size="sm" />
            </span>
            <span className="hidden sm:inline-flex">
              <BrandMark size="md" />
            </span>
          </a>

          {/* Center: Desktop pill navigation */}
          <nav className="hidden lg:flex justify-self-center" aria-label="Primary">
            <ul className="fs-nav-pill m-0 list-none">
              {NAV_LINKS.map((item) => (
                <li key={item.href}>
                  <a
                    href={item.href}
                    className="fs-nav-link"
                    onClick={(e) => handleAnchorClick(e, item.href)}
                  >
                    {item.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          {/* Right: Actions & mobile drawer trigger */}
          <div className="flex items-center gap-2 justify-self-end">
            {!isMobile ? (
              <button
                type="button"
                onClick={() => setMobileQrOpen(true)}
                className="h-9.5 px-4 rounded-full text-[13px] font-bold inline-flex items-center gap-1.5 cursor-pointer fs-focus-ring transition-all hover:brightness-105 active:scale-[0.97]"
                style={{
                  backgroundColor: 'var(--brand)',
                  color: 'var(--brand-text)',
                  boxShadow: '0 2px 10px rgba(5, 150, 105, 0.24)',
                }}
              >
                <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
                Open on Mobile
              </button>
            ) : user ? (
              <>
                <a
                  href="/login"
                  onClick={(e) => handleLinkClick(e, '/login')}
                  className="hidden sm:inline-flex h-9 px-3.5 rounded-full text-[13px] font-semibold border items-center no-underline fs-focus-ring transition-colors hover:bg-[var(--bg-elevated)]"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                >
                  Log in
                </a>
                <a
                  href="/app"
                  onClick={(e) => handleLinkClick(e, '/app')}
                  className="h-9 px-4 rounded-full text-[13px] font-bold inline-flex items-center gap-1.5 no-underline fs-focus-ring transition-all active:scale-[0.97]"
                  style={{
                    backgroundColor: 'var(--brand)',
                    color: 'var(--brand-text)',
                    boxShadow: '0 2px 10px rgba(5, 150, 105, 0.24)',
                  }}
                >
                  Open App
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </a>
              </>
            ) : (
              <a
                href="/login"
                onClick={(e) => handleLinkClick(e, '/login')}
                className="h-9 px-4 rounded-full text-[13px] font-bold inline-flex items-center gap-1.5 no-underline fs-focus-ring transition-all hover:brightness-105 active:scale-[0.97]"
                style={{
                  backgroundColor: 'var(--brand)',
                  color: 'var(--brand-text)',
                  boxShadow: '0 2px 10px rgba(5, 150, 105, 0.24)',
                }}
              >
                <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                Log in
              </a>
            )}

            {/* Mobile / Tablet right-drawer trigger */}
            <button
              type="button"
              onClick={openDrawer}
              className="lg:hidden w-9 h-9 rounded-full border inline-flex items-center justify-center cursor-pointer fs-focus-ring shrink-0 transition-colors hover:bg-[var(--bg-elevated)] active:scale-[0.95]"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
                boxShadow: '0 1px 2px rgba(15, 31, 24, 0.05)',
              }}
              aria-label="Open navigation menu"
              aria-expanded={drawerOpen}
              aria-controls={drawerId}
            >
              <Menu className="w-[18px] h-[18px]" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      {/* Right-Side Slide-In Navigation Drawer */}
      <dialog
        id={drawerId}
        ref={drawerRef}
        className="fs-drawer"
        aria-label="Navigation menu"
      >
        <div ref={drawerScrollerRef} className="fs-drawer-scroller">
          <nav ref={drawerSheetRef} className="fs-drawer-sheet" aria-label="Mobile navigation">
            {/* Drawer Header */}
            <div
              className="flex items-center justify-between px-5 py-4 border-b shrink-0"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <BrandMark size="sm" />
              <button
                type="button"
                autoFocus
                onClick={closeDrawer}
                aria-label="Close navigation menu"
                className="w-9 h-9 rounded-xl border inline-flex items-center justify-center cursor-pointer fs-focus-ring transition-colors active:scale-[0.95]"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {/* Drawer Navigation Links */}
            <div className="p-4 flex-1 flex flex-col gap-1">
              <span
                className="px-3 pt-1 pb-2 text-[11px] font-bold uppercase tracking-[0.08em]"
                style={{ color: 'var(--text-muted)' }}
              >
                Explore
              </span>
              <ul className="m-0 p-0 list-none flex flex-col gap-1">
                {NAV_LINKS.map((item) => (
                  <li key={item.href}>
                    <a
                      href={item.href}
                      onClick={(e) => handleAnchorClick(e, item.href)}
                      className="flex items-center justify-between px-3.5 py-3 rounded-2xl text-[15px] font-semibold no-underline transition-colors hover:bg-[var(--bg-elevated)] active:bg-[var(--brand-soft)] fs-focus-ring"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      <span>{item.label}</span>
                      <ChevronRight
                        className="w-4 h-4 shrink-0"
                        style={{ color: 'var(--text-muted)' }}
                        aria-hidden="true"
                      />
                    </a>
                  </li>
                ))}
              </ul>
            </div>

            {/* Drawer Bottom Actions */}
            <div
              className="mt-auto p-5 border-t flex flex-col gap-2.5 shrink-0 pb-safe"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'color-mix(in srgb, var(--bg-elevated) 45%, var(--bg-surface))',
              }}
            >
              {isMobile ? (
                user ? (
                  <a
                    href="/app"
                    onClick={(e) => handleLinkClick(e, '/app')}
                    className="w-full py-3 px-4 rounded-2xl text-sm font-extrabold flex items-center justify-center gap-2 no-underline shadow-sm fs-focus-ring transition-transform active:scale-[0.98]"
                    style={{
                      backgroundColor: 'var(--brand)',
                      color: 'var(--brand-text)',
                    }}
                  >
                    Open App
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </a>
                ) : (
                  <>
                    <a
                      href="/login"
                      onClick={(e) => handleLinkClick(e, '/login')}
                      className="w-full py-3 px-4 rounded-2xl text-sm font-extrabold flex items-center justify-center gap-2 no-underline shadow-sm fs-focus-ring transition-transform active:scale-[0.98]"
                      style={{
                        backgroundColor: 'var(--brand)',
                        color: 'var(--brand-text)',
                      }}
                    >
                      Log in
                      <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </a>
                    <a
                      href="/login?mode=signup"
                      onClick={(e) => handleLinkClick(e, '/login?mode=signup')}
                      className="w-full py-2.5 px-4 rounded-2xl text-sm font-bold flex items-center justify-center no-underline border fs-focus-ring transition-colors"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      Create account
                    </a>
                  </>
                )
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    closeDrawerImmediate();
                    setMobileQrOpen(true);
                  }}
                  className="w-full py-3 px-4 rounded-2xl text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer shadow-sm fs-focus-ring transition-transform active:scale-[0.98]"
                  style={{
                    backgroundColor: 'var(--brand)',
                    color: 'var(--brand-text)',
                  }}
                >
                  <Smartphone className="w-4 h-4" aria-hidden="true" />
                  Open on Mobile
                </button>
              )}
              <p
                className="text-[11px] text-center m-0 pt-1"
                style={{ color: 'var(--text-muted)' }}
              >
                APU students only · Verify TP badges before boarding
              </p>
            </div>
          </nav>
        </div>
      </dialog>

      <main className="flex-1 w-full max-w-full">
        {/* Hero Section */}
        <section
          className="relative overflow-hidden border-b min-h-[calc(100dvh-3.75rem)] sm:min-h-[calc(100dvh-4rem)] flex flex-col justify-center"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div
            className="absolute inset-0 fs-hero-grid opacity-60 pointer-events-none"
            aria-hidden="true"
          />
          <div
            className="absolute -top-24 right-0 w-[26rem] h-[26rem] rounded-full blur-3xl opacity-15 pointer-events-none"
            style={{ background: 'radial-gradient(circle, var(--brand), transparent 70%)' }}
            aria-hidden="true"
          />

          <div className="relative w-full max-w-6xl mx-auto px-5 sm:px-6 py-8 sm:py-12 lg:py-16 grid lg:grid-cols-12 gap-8 sm:gap-10 lg:gap-12 items-center">
            {/* Hero Copy */}
            <div className="lg:col-span-6 min-w-0 flex flex-col items-start gap-5 sm:gap-6">

              <h1 className="text-[1.9rem] sm:text-4xl lg:text-5xl font-extrabold tracking-tight leading-[1.12] text-balance m-0">
                Skip the 30-min shuttle queue.{' '}
                <span style={{ color: 'var(--brand)' }}>Split any ride 4 ways.</span>
              </h1>

              <p
                className="text-[15px] sm:text-lg leading-relaxed m-0 max-w-md"
                style={{ color: 'var(--text-secondary)' }}
              >
                Pool Grab, Bolt, AirAsia Move &amp; Maxim rides to or from APU with verified students for{' '}
                <strong
                  className="font-mono-num font-bold whitespace-nowrap"
                  style={{ color: 'var(--brand)' }}
                >
                  ~RM 3–4
                </strong>{' '}
                each, and split the fare in seconds.
              </p>

              {/* Primary Hero Actions */}
              {isMobile ? (
                <div className="w-full flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-3 pt-1">
                  <a
                    href="/login"
                    onClick={(e) => handleLinkClick(e, '/login')}
                    className="w-full sm:w-auto px-6 py-3.5 rounded-2xl text-sm sm:text-base font-extrabold inline-flex items-center justify-center gap-2 no-underline shadow-md fs-focus-ring transition-transform active:scale-[0.98]"
                    style={{
                      backgroundColor: 'var(--brand)',
                      color: 'var(--brand-text)',
                    }}
                  >
                    <LogIn className="w-4 h-4" aria-hidden="true" />
                    Log in to FairShare
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </a>

                  {user ? (
                    <a
                      href="/app"
                      onClick={(e) => handleLinkClick(e, '/app')}
                      className="w-full sm:w-auto px-5 py-3.5 rounded-2xl text-sm sm:text-base font-bold border inline-flex items-center justify-center gap-2 no-underline fs-focus-ring"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-strong)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      Continue as {user.tpNumber}
                    </a>
                  ) : (
                    <a
                      href="/login?mode=signup"
                      onClick={(e) => handleLinkClick(e, '/login?mode=signup')}
                      className="w-full sm:w-auto px-5 py-3.5 rounded-2xl text-sm sm:text-base font-bold border inline-flex items-center justify-center gap-2 no-underline fs-focus-ring"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-strong)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <GraduationCap className="w-4 h-4" aria-hidden="true" />
                      Verify APU Student ID
                    </a>
                  )}
                </div>
              ) : (
                <div className="w-full flex flex-col gap-3.5 pt-1">
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setMobileQrOpen(true)}
                      className="px-6 py-3.5 rounded-2xl text-sm sm:text-base font-extrabold inline-flex items-center justify-center gap-2 shadow-md cursor-pointer fs-focus-ring transition-transform active:scale-[0.98]"
                      style={{
                        backgroundColor: 'var(--brand)',
                        color: 'var(--brand-text)',
                      }}
                    >
                      <QrCode className="w-4 h-4" aria-hidden="true" />
                      Scan QR to Use on Phone
                    </button>

                    <button
                      type="button"
                      onClick={handleCopyMobileUrl}
                      className="px-5 py-3.5 rounded-2xl text-sm sm:text-base font-bold border inline-flex items-center justify-center gap-2 cursor-pointer fs-focus-ring"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-strong)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      {copiedMobileLink ? (
                        <>
                          <Check className="w-4 h-4" style={{ color: 'var(--brand)' }} aria-hidden="true" />
                          Link Copied!
                        </>
                      ) : (
                        <>
                          <Copy className="w-4 h-4" aria-hidden="true" />
                          Copy Mobile Link
                        </>
                      )}
                    </button>
                  </div>

                </div>
              )}

              {/* Trust Badges */}
              <ul
                className="w-full grid grid-cols-2 sm:grid-cols-2 gap-x-4 sm:gap-x-5 gap-y-2.5 pt-1 m-0 p-0 list-none text-xs font-semibold"
                style={{ color: 'var(--text-secondary)' }}
              >
                {[
                  'TP Number Verified Only',
                  `${HOMEPAGE_STOPS.length} Preset Stops + Map Pin`,
                  'Ladies-Only Option',
                  'DuitNow & TnG Split',
                ].map((label) => (
                  <li key={label} className="inline-flex items-center gap-1.5 min-w-0">
                    <CheckCircle2
                      className="w-3.5 h-3.5 shrink-0"
                      style={{ color: 'var(--brand)' }}
                      aria-hidden="true"
                    />
                    <span className="truncate">{label}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Interactive Fare Split & Lobby Preview */}
            <div className="lg:col-span-6 min-w-0">
              <div
                className="w-full max-w-full min-w-0 overflow-hidden rounded-3xl border p-4 sm:p-6 shadow-xl flex flex-col gap-4 sm:gap-5"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                {/* Preview Card Header */}
                <div className="flex items-start justify-between gap-2 flex-wrap">
                  <div className="min-w-0">
                    <div
                      className="text-[11px] font-extrabold uppercase tracking-wider"
                      style={{ color: 'var(--brand)' }}
                    >
                      Interactive Fare Split Calculator
                    </div>
                    <h2 className="text-base sm:text-lg font-extrabold m-0 mt-0.5">
                      See what you save from your stop
                    </h2>
                  </div>

                  <button
                    type="button"
                    aria-label={`Switch route direction from ${
                      previewDir === 'to_apu' ? previewStop.shortName : APU_CAMPUS.shortName
                    } to ${
                      previewDir === 'to_apu' ? APU_CAMPUS.shortName : previewStop.shortName
                    }`}
                    aria-pressed={previewDir === 'from_apu'}
                    onClick={() => {
                      setPreviewDir((prev) => (prev === 'to_apu' ? 'from_apu' : 'to_apu'));
                      setDirSwitchCount((c) => c + 1);
                    }}
                    className="fs-direction-toggle px-3 py-1.5 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 cursor-pointer fs-focus-ring shrink-0"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <span className="fs-lottery-slot relative inline-flex items-center justify-center h-[1.55em] min-w-[2.15rem] overflow-hidden leading-none">
                      {dirSwitchCount > 0 && (
                        <span
                          key={`from-out-${dirSwitchCount}`}
                          aria-hidden="true"
                          className="fs-lottery-out absolute inset-0 flex items-center justify-center pointer-events-none"
                        >
                          {previewDir === 'to_apu' ? 'APU' : 'Stop'}
                        </span>
                      )}
                      <span
                        key={`from-in-${dirSwitchCount}`}
                        className={
                          dirSwitchCount > 0
                            ? 'fs-lottery-in inline-flex items-center justify-center'
                            : 'inline-flex items-center justify-center'
                        }
                      >
                        {previewDir === 'to_apu' ? 'Stop' : 'APU'}
                      </span>
                    </span>

                    <ArrowRight
                      key={`arrow-${dirSwitchCount}`}
                      className={
                        dirSwitchCount > 0
                          ? 'w-3.5 h-3.5 shrink-0 fs-lottery-arrow'
                          : 'w-3.5 h-3.5 shrink-0'
                      }
                      aria-hidden="true"
                    />

                    <span className="fs-lottery-slot relative inline-flex items-center justify-center h-[1.55em] min-w-[2.15rem] overflow-hidden leading-none">
                      {dirSwitchCount > 0 && (
                        <span
                          key={`to-out-${dirSwitchCount}`}
                          aria-hidden="true"
                          className="fs-lottery-out-delayed absolute inset-0 flex items-center justify-center pointer-events-none"
                        >
                          {previewDir === 'to_apu' ? 'Stop' : 'APU'}
                        </span>
                      )}
                      <span
                        key={`to-in-${dirSwitchCount}`}
                        className={
                          dirSwitchCount > 0
                            ? 'fs-lottery-in-delayed inline-flex items-center justify-center'
                            : 'inline-flex items-center justify-center'
                        }
                      >
                        {previewDir === 'to_apu' ? 'APU' : 'Stop'}
                      </span>
                    </span>
                  </button>
                </div>

                {/* Stop Picker Pills */}
                <div
                  className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1 max-w-full"
                  role="group"
                  aria-label="Choose a pickup stop"
                >
                  {HOMEPAGE_STOPS.map((stop) => {
                    const active = stop.id === previewStop.id;
                    return (
                      <button
                        key={stop.id}
                        type="button"
                        onClick={() => setPreviewStopId(stop.id)}
                        aria-pressed={active}
                        className="px-3 py-1.5 rounded-xl text-xs font-bold shrink-0 cursor-pointer border transition-colors duration-200 ease-out fs-focus-ring"
                        style={
                          active
                            ? {
                                backgroundColor: 'var(--brand)',
                                color: 'var(--brand-text)',
                                borderColor: 'transparent',
                              }
                            : {
                                backgroundColor: 'var(--bg-elevated)',
                                color: 'var(--text-secondary)',
                                borderColor: 'var(--border-subtle)',
                              }
                        }
                      >
                        {stop.shortName}
                      </button>
                    );
                  })}
                </div>

                {/* Rider Count Selector */}
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2 text-xs font-bold">
                    <span style={{ color: 'var(--text-secondary)' }}>Split Grab across</span>
                    <span className="font-mono-num" style={{ color: 'var(--brand)' }}>
                      {riderCount === 6 ? '6-Seater' : `${riderCount} of 4 Seats`}
                    </span>
                  </div>
                  <div
                    className="grid grid-cols-4 gap-1 sm:gap-1.5 p-1 rounded-2xl"
                    style={{ backgroundColor: 'var(--bg-elevated)' }}
                    role="group"
                    aria-label="Number of riders splitting fare"
                  >
                    {([2, 3, 4, 6] as const).map((count) => {
                      const active = riderCount === count;
                      return (
                        <button
                          key={count}
                          type="button"
                          onClick={() => setRiderCount(count)}
                          aria-pressed={active}
                          className="py-2 px-1 rounded-xl text-[11px] sm:text-xs font-extrabold whitespace-nowrap cursor-pointer transition-all duration-200 ease-out fs-focus-ring"
                          style={
                            active
                              ? {
                                  backgroundColor: 'var(--bg-surface)',
                                  color: 'var(--text-primary)',
                                  boxShadow: '0 2px 6px rgba(0, 0, 0, 0.08)',
                                }
                              : { color: 'var(--text-secondary)' }
                          }
                        >
                          {count} Riders
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Live Fare Comparison Box */}
                <div
                  className="rounded-2xl p-4 grid grid-cols-2 gap-3 sm:gap-4 items-center"
                  style={{
                    background:
                      'linear-gradient(135deg, #059669 0%, #047857 60%, #064e3b 100%)',
                    color: '#ffffff',
                  }}
                >
                  <div key={`${previewStop.id}-${riderCount}`} className="min-w-0 flex flex-col gap-1 fs-preview-content-enter">
                    <div className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider opacity-85">
                      Your FairShare Split
                    </div>
                    <div className="text-2xl sm:text-3xl font-black font-mono-num leading-none">
                      {formatRm(perPersonFare)}
                    </div>
                    <div className="text-[11px] sm:text-xs opacity-90 pt-0.5">
                      vs <span className="line-through font-mono-num">{formatRm(baseSoloFare)}</span>{' '}
                      {activeRideSampleCount >= 3
                        ? `avg (${activeRideSampleCount} rides)`
                        : 'solo Grab'}
                    </div>
                  </div>

                  <div
                    key={`savings-${previewStop.id}-${riderCount}`}
                    className="min-w-0 rounded-xl p-2.5 sm:p-3 bg-white/14 flex flex-col items-start gap-1 fs-preview-content-enter"
                  >
                    <div className="inline-flex items-center gap-1 text-[10px] sm:text-[11px] font-extrabold px-2 py-0.5 rounded-full bg-white/20">
                      Save {savingsPct}%
                    </div>
                    <div className="text-[11px] sm:text-xs opacity-90">Est. monthly savings</div>
                    <div className="text-base sm:text-lg font-extrabold font-mono-num leading-tight">
                      ~{formatRm(monthlySavings)}
                    </div>
                  </div>
                </div>

                {/* Most Recent Unoccupied Ride Card */}
                <div
                  className="rounded-2xl p-3.5 sm:p-4 border flex flex-col gap-3 min-w-0"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {featuredOpenLobby ? (
                          <>
                            <span
                              className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full"
                              style={{
                                backgroundColor: 'var(--brand-soft)',
                                color: 'var(--brand)',
                              }}
                            >
                              <span
                                className="w-1.5 h-1.5 rounded-full animate-pulse"
                                style={{ backgroundColor: 'var(--brand)' }}
                                aria-hidden="true"
                              />
                              Live Open Ride
                            </span>
                            <span
                              className="text-[10px] font-mono-num font-bold"
                              style={{ color: 'var(--text-muted)' }}
                            >
                              #{featuredOpenLobby.shortCode}
                            </span>
                          </>
                        ) : (
                          <span
                            className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full"
                            style={{
                              backgroundColor: 'var(--amber-soft)',
                              color: 'var(--amber)',
                            }}
                          >
                            Bus ~{featuredStopMeta.typicalBusWaitMins}m wait · No open ride yet
                          </span>
                        )}
                      </div>
                      <div
                        key={
                          featuredOpenLobby
                            ? `live-${featuredOpenLobby.shortCode}`
                            : `${previewStop.id}-${previewDir}`
                        }
                        className="text-sm font-extrabold mt-1.5 truncate fs-preview-content-enter"
                      >
                        {featuredRoute
                          ? `${featuredRoute.pickup} → ${featuredRoute.dropoff}`
                          : previewDir === 'to_apu'
                            ? `${previewStop.name} → ${APU_CAMPUS.shortName}`
                            : `${APU_CAMPUS.shortName} → ${previewStop.name}`}
                      </div>
                      <div
                        className="text-xs flex items-center gap-1 mt-0.5 truncate"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span
                          key={
                            featuredOpenLobby
                              ? `meet-${featuredOpenLobby.shortCode}`
                              : `pickup-${previewStop.id}-${previewDir}`
                          }
                          className="truncate fs-preview-content-enter"
                        >
                          {featuredOpenLobby
                            ? featuredMeetingDisplay
                            : previewDir === 'to_apu'
                              ? previewStop.defaultMeetingPoint
                              : previewStop.campusPickupPoint}
                        </span>
                      </div>
                    </div>

                    <span
                      className="text-[11px] font-extrabold px-2.5 py-1 rounded-xl shrink-0"
                      style={{
                        backgroundColor: 'var(--brand-soft)',
                        color: 'var(--brand)',
                      }}
                    >
                      {featuredOpenLobby
                        ? `${featuredSeatsLeft} ${featuredSeatsLeft === 1 ? 'seat' : 'seats'} left`
                        : `${riderCount} seats open`}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {featuredOpenLobby ? (
                        <>
                          {featuredOpenLobby.riderInitials.slice(0, 4).map((init, idx) => (
                            <span
                              key={`${init}-${idx}`}
                              className="w-7 h-7 rounded-full text-[11px] font-extrabold flex items-center justify-center border"
                              style={{
                                backgroundColor: 'var(--bg-surface)',
                                borderColor: 'var(--border-strong)',
                                color: 'var(--text-primary)',
                              }}
                            >
                              {init}
                            </span>
                          ))}
                          <span
                            className="w-7 h-7 rounded-full text-[11px] font-extrabold flex items-center justify-center border border-dashed"
                            style={{
                              borderColor: 'var(--brand)',
                              color: 'var(--brand)',
                            }}
                          >
                            +{featuredSeatsLeft}
                          </span>
                          <span
                            className="text-[11px] font-semibold ml-0.5"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {featuredOpenLobby.departureLabel}
                          </span>
                        </>
                      ) : (
                        <>
                          <span
                            className="w-7 h-7 rounded-full text-[11px] font-extrabold flex items-center justify-center border border-dashed"
                            style={{
                              borderColor: 'var(--brand)',
                              color: 'var(--brand)',
                            }}
                          >
                            +{riderCount}
                          </span>
                          <span
                            className="text-[11px] font-semibold ml-0.5"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            Be the first to open a ride
                          </span>
                        </>
                      )}
                    </div>

                    {isMobile ? (
                      <a
                        href={
                          featuredOpenLobby && user
                            ? `/app?join=${featuredOpenLobby.shortCode}`
                            : '/login'
                        }
                        onClick={(e) =>
                          handleLinkClick(
                            e,
                            featuredOpenLobby && user
                              ? `/app?join=${featuredOpenLobby.shortCode}`
                              : '/login'
                          )
                        }
                        className="text-xs font-extrabold inline-flex items-center gap-1 no-underline fs-focus-ring rounded-lg px-1"
                        style={{ color: 'var(--brand)' }}
                      >
                        {featuredOpenLobby ? 'Join ride' : 'Start ride'}
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setMobileQrOpen(true)}
                        className="text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer fs-focus-ring rounded-lg px-1"
                        style={{ color: 'var(--brand)' }}
                      >
                        <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
                        Mobile PWA
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <a
            href="#how-it-works"
            onClick={(e) => handleAnchorClick(e, '#how-it-works')}
            className="hidden lg:inline-flex items-center gap-1.5 text-xs font-bold no-underline fs-focus-ring rounded-full px-3 py-1.5 absolute bottom-5 left-1/2 -translate-x-1/2 transition-colors"
            style={{ color: 'var(--text-muted)' }}
          >
            <span>Scroll to explore</span>
            <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
          </a>
        </section>

        {/* Key Numbers Strip */}
        <section
          id="how-it-works"
          aria-label="FairShare at a glance"
          className="border-b scroll-mt-16"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="max-w-6xl mx-auto px-5 sm:px-6 py-6 sm:py-8 grid grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-5 sm:gap-6">
            {[
              { value: '~RM 3.00', label: 'Typical per-student Grab split' },
              {
                value: `${HOMEPAGE_STOPS.length} Stops`,
                label: 'APU, Bukit Jalil, Sri Petaling & Serdang',
              },
              { value: '100% APU', label: 'Verified @mail.apu.edu.my & TP ID' },
              { value: '< 60 sec', label: 'Bus-stop QR scan to claim a seat' },
            ].map((stat) => (
              <div key={stat.label} className="flex flex-col gap-1 min-w-0">
                <div
                  className="text-xl sm:text-3xl font-black font-mono-num tracking-tight"
                  style={{ color: 'var(--brand)' }}
                >
                  {stat.value}
                </div>
                <div className="text-xs sm:text-sm font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  {stat.label}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* How It Works */}
        <section className="max-w-6xl mx-auto px-5 sm:px-6 py-10 sm:py-16 lg:py-20">
          <div className="max-w-2xl mb-6 sm:mb-10 flex flex-col gap-2">
            <span
              className="text-xs font-extrabold uppercase tracking-wider"
              style={{ color: 'var(--brand)' }}
            >
              How FairShare Works
            </span>
            <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight leading-tight m-0">
              From stuck at the bus shelter to campus in 3 simple steps.
            </h2>
            <p className="text-sm sm:text-base m-0 leading-relaxed pt-0.5" style={{ color: 'var(--text-secondary)' }}>
              No awkward group chats with strangers or chasing friends for RM 3.50. Everything is
              built around real Bukit Jalil ↔ APU commute habits.
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-3.5 sm:gap-5">
            {STEPS.map(({ num, title, desc, Icon }) => (
              <article
                key={num}
                className="rounded-3xl p-5 sm:p-6 border flex flex-col justify-between gap-4 sm:gap-5 min-w-0"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="flex items-center justify-between">
                  <div
                    className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl flex items-center justify-center"
                    style={{
                      backgroundColor: 'var(--brand-soft)',
                      color: 'var(--brand)',
                    }}
                  >
                    <Icon className="w-5 h-5 sm:w-6 sm:h-6" aria-hidden="true" />
                  </div>
                  <span
                    className="font-mono-num text-2xl font-black"
                    style={{ color: 'var(--border-strong)' }}
                  >
                    {num}
                  </span>
                </div>
                <div className="flex flex-col gap-1.5">
                  <h3 className="text-base sm:text-lg font-extrabold m-0">{title}</h3>
                  <p
                    className="text-sm leading-relaxed m-0"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {desc}
                  </p>
                </div>
              </article>
            ))}
          </div>
        </section>

        {/* Supported Stops & Typical Splits */}
        <section
          id="stops"
          className="border-y scroll-mt-16"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="max-w-6xl mx-auto px-5 sm:px-6 py-10 sm:py-16 lg:py-20">
            <div className="max-w-2xl mb-6 sm:mb-10 flex flex-col gap-2">
              <span
                className="text-xs font-extrabold uppercase tracking-wider"
                style={{ color: 'var(--brand)' }}
              >
                Preset Campus Routes
              </span>
              <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight leading-tight m-0">
                All {HOMEPAGE_STOPS.length} preset stops, to &amp; from APU.
              </h2>
              <p
                className="text-sm sm:text-base m-0 leading-relaxed pt-0.5"
                style={{ color: 'var(--text-secondary)' }}
              >
                Covering Bukit Jalil, Sri Petaling, and Seri Kembangan with preset Grab pins and
                live bus-delay pulses — plus custom map pinning inside the app.
              </p>
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4">
              {HOMEPAGE_STOPS.map((stop) => {
                const splitMin = (stop.typicalFareMin / 4).toFixed(2);
                const splitMax = (stop.typicalFareMax / 4).toFixed(2);
                return (
                  <article
                    key={stop.id}
                    className="rounded-2xl p-4 sm:p-5 border flex flex-col justify-between gap-3.5 min-w-0"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2 min-w-0">
                          <span
                            className="text-[11px] font-mono-num font-extrabold px-2 py-0.5 rounded-lg shrink-0 mt-0.5"
                            style={{
                              backgroundColor: 'var(--brand-soft)',
                              color: 'var(--brand)',
                            }}
                          >
                            {stop.code}
                          </span>
                          <h3 className="text-base font-extrabold leading-snug m-0">{stop.name}</h3>
                        </div>
                        {stop.area ? (
                          <span
                            className="text-[11px] font-bold px-2 py-0.5 rounded-lg shrink-0"
                            style={{
                              backgroundColor: 'var(--bg-elevated)',
                              color: 'var(--text-secondary)',
                            }}
                          >
                            {stop.area}
                          </span>
                        ) : (
                          <span
                            className="text-[11px] font-mono-num font-bold px-2 py-0.5 rounded-lg shrink-0"
                            style={{
                              backgroundColor: 'var(--bg-elevated)',
                              color: 'var(--text-secondary)',
                            }}
                          >
                            {stop.distanceKm} km
                          </span>
                        )}
                      </div>
                      <p
                        className="text-xs mt-2 mb-0 flex items-start gap-1.5"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{stop.landmark}</span>
                      </p>
                    </div>

                    <div
                      className="pt-3 border-t flex items-center justify-between gap-2"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                        <span className="inline-flex items-center gap-1 font-semibold">
                          <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                          {stop.distanceKm > 0
                            ? `${stop.distanceKm} km · ~${stop.typicalBusWaitMins}m bus wait`
                            : 'Campus Hub · Grab Bay 1'}
                        </span>
                        <div className="font-mono-num mt-0.5">
                          Solo RM {stop.typicalFareMin}–{stop.typicalFareMax}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div
                          className="text-[10px] font-bold uppercase tracking-wider"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          4-Way Split
                        </div>
                        <div
                          className="text-sm font-black font-mono-num"
                          style={{ color: 'var(--brand)' }}
                        >
                          RM {splitMin}–{splitMax}
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>

            <div className="mt-6 sm:mt-8 flex justify-center">
              {isMobile ? (
                <a
                  href="/login"
                  onClick={(e) => handleLinkClick(e, '/login')}
                  className="w-full sm:w-auto px-5 py-3 rounded-2xl text-sm font-extrabold inline-flex items-center justify-center gap-2 no-underline fs-focus-ring transition-transform active:scale-[0.98]"
                  style={{
                    backgroundColor: 'var(--brand-soft)',
                    color: 'var(--brand)',
                  }}
                >
                  View live lobbies
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => setMobileQrOpen(true)}
                  className="w-full sm:w-auto px-5 py-3 rounded-2xl text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer fs-focus-ring transition-transform active:scale-[0.98]"
                  style={{
                    backgroundColor: 'var(--brand-soft)',
                    color: 'var(--brand)',
                  }}
                >
                  <Smartphone className="w-4 h-4" aria-hidden="true" />
                  Open on phone for live lobbies
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Features & Safety */}
        <section id="features" className="max-w-6xl mx-auto px-5 sm:px-6 py-10 sm:py-16 lg:py-20 scroll-mt-16">
          <div className="max-w-2xl mb-6 sm:mb-10 flex flex-col gap-2">
            <span
              className="text-xs font-extrabold uppercase tracking-wider"
              style={{ color: 'var(--brand)' }}
            >
              Safety & Smart Tools
            </span>
            <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight leading-tight m-0">
              Designed for campus safety, speed, and zero fare drama.
            </h2>
            <p className="text-sm sm:text-base m-0 leading-relaxed pt-0.5" style={{ color: 'var(--text-secondary)' }}>
              Every detail of FairShare is tailored to how APU students actually commute around
              Bukit Jalil and Technology Park Malaysia.
            </p>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-5">
            {FEATURES.map(({ title, desc, Icon, accent }) => {
              const iconBg =
                accent === 'rose'
                  ? 'var(--rose-soft)'
                  : accent === 'amber'
                    ? 'var(--amber-soft)'
                    : 'var(--brand-soft)';
              const iconColor =
                accent === 'rose'
                  ? 'var(--rose)'
                  : accent === 'amber'
                    ? 'var(--amber)'
                    : 'var(--brand)';

              return (
                <article
                  key={title}
                  className="rounded-3xl p-5 sm:p-6 border flex flex-col gap-3 min-w-0"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div
                    className="w-11 h-11 rounded-2xl flex items-center justify-center"
                    style={{ backgroundColor: iconBg, color: iconColor }}
                  >
                    <Icon className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <h3 className="text-base font-extrabold m-0">{title}</h3>
                  <p
                    className="text-sm leading-relaxed m-0"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {desc}
                  </p>
                </article>
              );
            })}
          </div>
        </section>

        {/* FAQ Section (Native <details> accordion) */}
        <section
          id="faq"
          aria-labelledby="faq-heading"
          className="border-t scroll-mt-16"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="max-w-3xl mx-auto px-5 sm:px-6 py-10 sm:py-16 lg:py-20">
            <div className="text-center mb-6 sm:mb-10 flex flex-col gap-2">
              <span
                className="text-xs font-extrabold uppercase tracking-wider"
                style={{ color: 'var(--brand)' }}
              >
                Questions & Answers
              </span>
              <h2
                id="faq-heading"
                className="text-2xl sm:text-4xl font-extrabold tracking-tight leading-tight m-0"
              >
                Frequently asked questions
              </h2>
            </div>

            <div className="fs-accordion flex flex-col gap-3">
              {FAQ_ITEMS.map((item) => (
                <details key={item.q} name="fairshare-faq">
                  <summary>{item.q}</summary>
                  <div className="fs-accordion-body">{item.a}</div>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* Final Call to Action */}
        <section className="max-w-6xl mx-auto px-5 sm:px-6 py-10 sm:py-16">
          <div
            className="rounded-3xl p-6 sm:p-10 lg:p-12 text-white relative overflow-hidden flex flex-col lg:flex-row lg:items-center justify-between gap-6 sm:gap-8 shadow-xl"
            style={{
              background: 'linear-gradient(135deg, #059669 0%, #047857 55%, #064e3b 100%)',
            }}
          >
            {/* Subtle decorative glow */}
            <div
              className="absolute -top-20 -right-16 w-72 h-72 rounded-full pointer-events-none opacity-25"
              style={{
                background: 'radial-gradient(circle, #6ee7b7 0%, transparent 70%)',
              }}
              aria-hidden="true"
            />

            <div className="max-w-lg flex flex-col items-start gap-3 relative z-10 min-w-0">
              <span className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-bold tracking-wide px-3 py-1 rounded-full bg-white/15 border border-white/15 whitespace-nowrap">
                <Smartphone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Mobile PWA · iOS &amp; Android
              </span>
              <h2 className="text-[1.6rem] sm:text-4xl font-extrabold tracking-tight text-balance m-0 leading-[1.15]">
                Stop paying RM 14 solo for a 3 km ride.
              </h2>
              <p className="text-[13.5px] sm:text-base text-white/85 m-0 leading-relaxed max-w-md">
                {isMobile
                  ? 'Sign in with your APU email to join or host your next shared Grab to campus.'
                  : 'Scan the QR code on your phone to open FairShare and add it to your home screen.'}
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5 sm:gap-3 relative z-10 shrink-0 w-full lg:w-auto">
              {isMobile ? (
                <>
                  <a
                    href="/login"
                    onClick={(e) => handleLinkClick(e, '/login')}
                    className="px-6 py-3.5 rounded-2xl text-sm sm:text-base font-extrabold inline-flex items-center justify-center gap-2 no-underline shadow-lg fs-focus-ring transition-transform active:scale-[0.98]"
                    style={{
                      backgroundColor: '#ffffff',
                      color: '#064e3b',
                    }}
                  >
                    Log in now
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </a>
                  <a
                    href="/login?mode=signup"
                    onClick={(e) => handleLinkClick(e, '/login?mode=signup')}
                    className="px-5 py-3.5 rounded-2xl text-sm sm:text-base font-bold inline-flex items-center justify-center no-underline border border-white/25 bg-white/10 hover:bg-white/15 text-white fs-focus-ring transition-colors"
                  >
                    Create account
                  </a>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setMobileQrOpen(true)}
                  className="px-6 py-3.5 rounded-2xl text-sm sm:text-base font-extrabold inline-flex items-center justify-center gap-2 shadow-lg cursor-pointer fs-focus-ring transition-transform active:scale-[0.98]"
                  style={{
                    backgroundColor: '#ffffff',
                    color: '#064e3b',
                  }}
                >
                  <QrCode className="w-4 h-4" aria-hidden="true" />
                  Scan QR on Phone
                </button>
              )}
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer
        className="border-t"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="max-w-6xl mx-auto px-5 sm:px-6 pt-8 pb-7 sm:pt-14 sm:pb-10">
          <div className="grid grid-cols-2 md:grid-cols-[1.4fr_1fr_1fr_1fr] gap-x-6 sm:gap-x-8 gap-y-7 md:gap-y-10 items-start">
            {/* Brand Column */}
            <div className="col-span-2 md:col-span-1 flex flex-col items-start gap-2">
              <a
                href="/"
                onClick={(e) => handleLinkClick(e, '/')}
                className="inline-flex items-center no-underline fs-focus-ring rounded-xl"
              >
                <BrandMark size="md" trademark />
              </a>
              <p
                className="text-[13px] leading-relaxed m-0 md:max-w-[230px]"
                style={{ color: 'var(--text-muted)' }}
              >
                Split Grab fares with verified APU students.
              </p>
            </div>

            {/* Explore Links */}
            <div className="flex flex-col gap-2.5 md:gap-3 md:pt-1">
              <span
                className="text-[11px] font-bold uppercase tracking-[0.08em]"
                style={{ color: 'var(--text-muted)' }}
              >
                Explore
              </span>
              <ul className="m-0 p-0 list-none flex flex-col gap-2 md:gap-2.5 text-[13px] font-medium">
                {NAV_LINKS.map((item) => (
                  <li key={item.href}>
                    <a
                      href={item.href}
                      onClick={(e) => handleAnchorClick(e, item.href)}
                      className="no-underline transition-colors text-[var(--text-secondary)] hover:text-[var(--brand)] fs-focus-ring rounded"
                    >
                      {item.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>

            {/* Top Stops (desktop 4-column balance; stops are already shown above on mobile) */}
            <div className="hidden md:flex flex-col gap-3 pt-1">
              <span
                className="text-[11px] font-bold uppercase tracking-[0.08em]"
                style={{ color: 'var(--text-muted)' }}
              >
                Top Stops
              </span>
              <ul className="m-0 p-0 list-none flex flex-col gap-2.5 text-[13px] font-medium">
                {HOMEPAGE_STOPS.slice(0, 4).map((stop) => (
                  <li key={stop.id}>
                    <a
                      href="#stops"
                      onClick={(e) => handleAnchorClick(e, '#stops')}
                      className="no-underline transition-colors text-[var(--text-secondary)] hover:text-[var(--brand)] fs-focus-ring rounded"
                    >
                      {stop.shortName}
                    </a>
                  </li>
                ))}
              </ul>
            </div>

            {/* Legal & Support */}
            <div className="flex flex-col gap-2.5 md:gap-3 md:pt-1">
              <span
                className="text-[11px] font-bold uppercase tracking-[0.08em]"
                style={{ color: 'var(--text-muted)' }}
              >
                Legal &amp; Help
              </span>
              <ul className="m-0 p-0 list-none flex flex-col gap-2 md:gap-2.5 text-[13px] font-medium">
                {(
                  [
                    { id: 'safety', label: 'Safety Guidelines' },
                    { id: 'privacy', label: 'Privacy Policy' },
                    { id: 'terms', label: 'Terms of Use' },
                    { id: 'contact', label: 'Contact' },
                  ] as const
                ).map((doc) => (
                  <li key={doc.id}>
                    <button
                      type="button"
                      onClick={() => setActiveDoc(doc.id)}
                      className="font-medium cursor-pointer bg-transparent border-0 p-0 text-[13px] transition-colors text-[var(--text-secondary)] hover:text-[var(--brand)] fs-focus-ring rounded text-left"
                    >
                      {doc.label}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div
            className="mt-7 pt-4 sm:mt-10 sm:pt-6 border-t flex flex-row items-center justify-between gap-2 text-xs"
            style={{
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-muted)',
            }}
          >
            <span className="hidden sm:inline">FairShare™</span>
            <span>Verify TP student badges before boarding</span>
          </div>
        </div>
      </footer>

      {/* Legal / Info Modal (Safety, Privacy, Terms, Contact) */}
      <ModalDialog
        open={activeDoc !== null}
        onClose={() => setActiveDoc(null)}
        title={activeDoc ? FOOTER_DOCS[activeDoc].title : ''}
        subtitle={activeDoc ? FOOTER_DOCS[activeDoc].subtitle : undefined}
      >
        {activeDoc && (
          <div className="flex flex-col gap-4">
            {FOOTER_DOCS[activeDoc].sections.map((sec) => (
              <div key={sec.heading} className="flex flex-col gap-1">
                <h2 className="text-sm font-bold m-0" style={{ color: 'var(--text-primary)' }}>
                  {sec.heading}
                </h2>
                <p
                  className="text-xs leading-relaxed m-0"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {sec.body}
                </p>
              </div>
            ))}
          </div>
        )}
      </ModalDialog>

      {/* Desktop / Laptop "Open on Phone" QR Modal */}
      <ModalDialog
        open={mobileQrOpen}
        onClose={() => setMobileQrOpen(false)}
        title="Open FairShare on Your Phone"
        subtitle="FairShare is a mobile-only PWA built for students."
      >
        <div className="flex flex-col items-center gap-4 text-center">
          <div
            className="inline-flex flex-col items-center p-4 rounded-3xl border bg-white"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {mobileQrUrl ? (
              <img
                src={mobileQrUrl}
                alt="QR code to open FairShare login on mobile"
                className="w-52 h-52 rounded-xl"
              />
            ) : (
              <div className="w-52 h-52 flex items-center justify-center text-xs text-slate-500">
                Generating QR...
              </div>
            )}
          </div>

          <p className="text-xs leading-relaxed m-0" style={{ color: 'var(--text-secondary)' }}>
            Scan this QR code with your phone camera to log in with your APU student ID. For quick
            access at the bus stop, tap <strong>Share → Add to Home Screen</strong> (iOS) or{' '}
            <strong>Install App</strong> (Android Chrome).
          </p>

          <button
            type="button"
            onClick={handleCopyMobileUrl}
            className="w-full py-3 px-4 rounded-2xl text-xs font-extrabold border flex items-center justify-center gap-1.5 cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            {copiedMobileLink ? (
              <>
                <Check className="w-4 h-4" style={{ color: 'var(--brand)' }} aria-hidden="true" />
                Mobile Link Copied!
              </>
            ) : (
              <>
                <Copy className="w-4 h-4" aria-hidden="true" />
                Copy Mobile Login Link
              </>
            )}
          </button>
        </div>
      </ModalDialog>
    </div>
  );
}

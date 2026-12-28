import { useEffect, useId, useMemo, useRef, useState, type MouseEvent } from 'react';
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
  ShieldCheck,
  Smartphone,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { APU_CAMPUS, BUKIT_JALIL_STOPS } from '../data/stops';
import { getCursorFeelHandlers } from '../hooks/useCursorFeel';
import { formatRm } from '../lib/utils';
import { BrandMark } from './BrandMark';
import { ModalDialog } from './ModalDialog';
import type { Direction, StudentProfile } from '../types';

interface HomePageProps {
  user: StudentProfile | null;
  isMobile: boolean;
  onNavigate: (path: string) => void;
}

const NAV_LINKS = [
  { href: '#how-it-works', label: 'How It Works' },
  { href: '#stops', label: 'Stops & Fares' },
  { href: '#features', label: 'Safety & Features' },
  { href: '#faq', label: 'FAQ' },
] as const;

const FAQ_CATEGORIES = [
  {
    id: 'eligibility',
    label: 'Eligibility & Access',
    items: [
      {
        q: 'Who can use FairShare?',
        a: 'Only verified Asia Pacific University (APU) students with an @mail.apu.edu.my or @apu.edu.my email and a TP0XXXXX student ID. Every rider’s TP badge is visible in the lobby so you always know who you are sharing with.',
      },
      {
        q: 'How does the one-time face check work, and is my photo stored?',
        a: 'During first-time setup, you complete a quick live selfie check to confirm you are a real student. The frame is processed on-device for liveness and never stored on our servers.',
      },
      {
        q: 'Are my phone number and personal details kept private?',
        a: 'Yes. Other riders only see your name and TP0XXXXX badge. All pre-ride coordination happens inside the lobby chat, so your phone number is never exposed.',
      },
      {
        q: 'Why is FairShare mobile-only, and can I install it?',
        a: 'FairShare is built to be used right at the bus stop — scanning seat QR codes, checking live bus delays, and handing off straight into your ride app. Open it on your phone and choose “Add to Home Screen” in Safari or Chrome to install it like an app.',
      },
    ],
  },
  {
    id: 'splitting',
    label: 'Splitting & Payments',
    items: [
      {
        q: 'How does FairShare split the ride fare?',
        a: 'One student in your lobby books the car in Grab, Bolt, inDrive, AirAsia Move, or Maxim using our preset pickup coordinates, then uploads a fresh screenshot of the fare and adds any tolls. FairShare locks the verified total, splits it evenly per rider, and shares the booker’s DuitNow or Touch ’n Go QR for instant transfer.',
      },
      {
        q: 'What if our lobby doesn’t fill all 4 or 6 seats?',
        a: 'Your group can leave whenever everyone is ready. FairShare automatically recalculates the exact per-person share based on the riders in the car, and you can show your lobby QR code at the bus stop to fill an empty seat in seconds.',
      },
      {
        q: 'Which e-hailing apps can we compare and book with?',
        a: 'You can compare live estimates across Grab, Bolt, inDrive, AirAsia Move, and Maxim, then launch your chosen app directly with preset pickup and drop-off coordinates.',
      },
      {
        q: 'How do riders pay the booker back?',
        a: 'The booker saves their DuitNow or Touch ’n Go QR once in their profile. Once the fare is locked, every rider transfers their exact share and uploads a payment receipt that FairShare verifies against the per-person amount.',
      },
      {
        q: 'What happens if a rider doesn’t pay back their share?',
        a: 'FairShare tracks every rider’s payment status and warns the booker before a ride is marked completed with unpaid riders. If someone still hasn’t paid — or is flagged by the booker — their share is recorded as Unpaid and their verified APU account is locked from joining or creating new rides until they settle.',
      },
    ],
  },
  {
    id: 'safety',
    label: 'Lobbies & Safety',
    items: [
      {
        q: 'How do Ladies-Only ride lobbies work?',
        a: 'Verified female students can enable Ladies-Only when creating a lobby so only fellow female APU students can view and claim open seats — ideal for late labs, evening exams, or rainy nights.',
      },
      {
        q: 'How do riders coordinate before booking the ride?',
        a: 'Every lobby includes live group chat (keeping phone numbers private) with one-tap bus-stop check-ins like “I’m at the bus shelter now” and “Happy to book now”, plus exact pickup landmark notes so everyone meets at the same spot.',
      },
      {
        q: 'How does instant bus-stop QR join work?',
        a: 'Need one more person at the shelter? Open your lobby QR code and let a classmate beside you scan it with their phone camera to claim the open seat with zero typing.',
      },
      {
        q: 'What happens to lobby chat after a ride completes?',
        a: 'Lobby chat is temporary by design and clears automatically once your ride is completed and settled.',
      },
    ],
  },
  {
    id: 'stops',
    label: 'Stops & Bus Pulse',
    items: [
      {
        q: 'Which APU and Bukit Jalil stops are supported?',
        a: 'FairShare includes 11 preset stops covering APU Campus, Bukit Jalil LRT, Parkhill, Fortune Park, One South, COG, M Vertica, The Harmony, Endah, Pavilion Bukit Jalil, and Pinnacle Sri Petaling — plus a custom map pin for any nearby spot.',
      },
      {
        q: 'Can I use FairShare in both directions?',
        a: 'Yes. Every stop supports both To APU and From APU directions with preset Grab bay and guardhouse pickup landmarks.',
      },
      {
        q: 'What is the Live Bus-Delay Pulse?',
        a: 'Students waiting at a stop can tap once to report packed shuttle queues, delayed buses, or no bus in sight so nearby classmates know right away when to split a car instead.',
      },
      {
        q: 'Can I get alerts when a bus is delayed or a lobby opens?',
        a: 'Yes. Enable optional phone notifications in the app to get alerted if shuttle delays spike at your stop or when a matching ride lobby is waiting.',
      },
    ],
  },
] as const;

const STEPS = [
  {
    num: '01',
    title: 'Pick your stop & check bus pulse',
    desc: 'Choose from Bukit Jalil LRT, Parkhill, Fortune Park, One South, COG, M Vertica, The Harmony, Endah, Pavilion BJ, Pinnacle Sri Petaling, or a custom map pin — and see live bus delays.',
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
    title: 'Book, auto-split & settle via QR',
    desc: 'Compare Grab, Bolt, inDrive, AirAsia Move & Maxim, launch with preset pickup pins, lock the verified screenshot fare + tolls, and settle cleanly via DuitNow / Touch ’n Go QR.',
    Icon: Wallet,
  },
] as const;

const FEATURES = [
  {
    title: 'APU Student-Only Verification',
    desc: 'Restricted to @mail.apu.edu.my / @apu.edu.my emails, TP0XXXXX IDs, and a one-time live face check (photo never stored). Phone numbers stay private.',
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
    title: 'Live Bus-Delay Pulse & Alerts',
    desc: 'One tap to flag packed queues, delayed shuttles, or no bus — plus optional phone notifications if you’re stuck waiting at a stop.',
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
    title: '5-App Compare & Smart Splitter',
    desc: 'Compare Grab, Bolt, inDrive, AirAsia Move & Maxim fares, lock prices from live screenshots, split fare + tolls per seat, and track DuitNow / TnG receipts.',
    Icon: Wallet,
    accent: 'brand',
  },
  {
    title: 'Private Group Chat & Mobile PWA',
    desc: 'Coordinate with one-tap bus-stop chips inside a lightweight, dark-mode-ready PWA — lobby chat clears automatically once your ride completes.',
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
  const [mobileQrUrl, setMobileQrUrl] = useState('');
  const [copiedMobileLink, setCopiedMobileLink] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activeFaqCategoryId, setActiveFaqCategoryId] = useState<string>(FAQ_CATEGORIES[0].id);

  const drawerRef = useRef<HTMLDialogElement>(null);
  const drawerScrollerRef = useRef<HTMLDivElement>(null);
  const drawerSheetRef = useRef<HTMLElement>(null);
  const drawerStateRef = useRef<'closed' | 'opening' | 'open' | 'closing'>('closed');
  const drawerCloseTimerRef = useRef<number | null>(null);
  const drawerId = useId();
  const cursorFeel = useMemo(() => getCursorFeelHandlers(5), []);
  const subtleFeel = useMemo(() => getCursorFeelHandlers(3.5), []);
  const hasOddStops = BUKIT_JALIL_STOPS.length % 2 !== 0;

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

  // Right-side slide-in navigation drawer (<dialog> + scroll-snap + IntersectionObserver)
  const finishCloseDrawer = () => {
    if (drawerCloseTimerRef.current !== null) {
      window.clearTimeout(drawerCloseTimerRef.current);
      drawerCloseTimerRef.current = null;
    }
    const drawer = drawerRef.current;
    drawerStateRef.current = 'closed';
    setDrawerOpen(false);
    if (drawer?.open) {
      drawer.close();
    }
  };

  const openMobileDrawer = async () => {
    const drawer = drawerRef.current;
    const scroller = drawerScrollerRef.current;
    if (!drawer || !scroller) return;

    if (drawerCloseTimerRef.current !== null) {
      window.clearTimeout(drawerCloseTimerRef.current);
      drawerCloseTimerRef.current = null;
    }

    drawerStateRef.current = 'opening';
    if (!drawer.open) {
      drawer.showModal();
    }

    // Start at the closed left spacer stop, then animate into the right sheet stop
    scroller.scrollTo({ left: 0, behavior: 'instant' });
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    );

    if (drawerStateRef.current !== 'opening' || !drawer.open) return;
    scroller.scrollTo({ left: scroller.scrollWidth, behavior: 'auto' });
  };

  const closeMobileDrawer = () => {
    const drawer = drawerRef.current;
    const scroller = drawerScrollerRef.current;
    if (!drawer?.open || !scroller) {
      finishCloseDrawer();
      return;
    }
    drawerStateRef.current = 'closing';
    scroller.scrollTo({ left: 0, behavior: 'auto' });

    if (drawerCloseTimerRef.current !== null) {
      window.clearTimeout(drawerCloseTimerRef.current);
    }
    drawerCloseTimerRef.current = window.setTimeout(() => {
      if (drawerStateRef.current === 'closing') {
        finishCloseDrawer();
      }
    }, 450);
  };

  useEffect(() => {
    const drawer = drawerRef.current;
    const scroller = drawerScrollerRef.current;
    const sheet = drawerSheetRef.current;
    if (!drawer || !scroller || !sheet) return;

    const visibleThreshold = Math.min(0.05, 1 / Math.max(1, window.innerWidth));
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (!entry || !drawer.open) return;
        if (entry.intersectionRatio >= 0.98) {
          drawerStateRef.current = 'open';
          setDrawerOpen(true);
        } else if (
          entry.intersectionRatio <= visibleThreshold &&
          (drawerStateRef.current === 'open' || drawerStateRef.current === 'closing')
        ) {
          finishCloseDrawer();
        }
      },
      { root: drawer, threshold: [visibleThreshold, 0.98] }
    );
    observer.observe(sheet);

    const onScrollFallback = () => {
      const width = Math.max(1, sheet.offsetWidth);
      const ratio = Math.max(0, Math.min(1, scroller.scrollLeft / width));
      drawer.style.setProperty('--drawer-backdrop', String(ratio));
    };

    const needsScrollFallback =
      typeof CSS === 'undefined' || !CSS.supports('animation-timeline: scroll()');
    if (needsScrollFallback) {
      scroller.addEventListener('scroll', onScrollFallback, { passive: true });
    }

    const onCancel = (event: Event) => {
      if (event.cancelable) {
        event.preventDefault();
        closeMobileDrawer();
      } else {
        finishCloseDrawer();
      }
    };
    drawer.addEventListener('cancel', onCancel);

    return () => {
      observer.disconnect();
      if (needsScrollFallback) {
        scroller.removeEventListener('scroll', onScrollFallback);
      }
      drawer.removeEventListener('cancel', onCancel);
      if (drawerCloseTimerRef.current !== null) {
        window.clearTimeout(drawerCloseTimerRef.current);
      }
    };
  }, []);

  const handleLinkClick = (e: MouseEvent<HTMLAnchorElement>, path: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    closeMobileDrawer();
    onNavigate(path);
  };

  const previewStop = useMemo(
    () => BUKIT_JALIL_STOPS.find((s) => s.id === previewStopId) ?? BUKIT_JALIL_STOPS[0],
    [previewStopId]
  );

  // Typical mid-point fare (6-seater GrabPlus is ~1.35x standard 4-seater fare)
  const baseSoloFare = (previewStop.typicalFareMin + previewStop.typicalFareMax) / 2;
  const totalTripFare = riderCount === 6 ? Math.round(baseSoloFare * 1.35) : baseSoloFare;
  const perPersonFare = totalTripFare / riderCount;
  const savedPerRide = Math.max(0, baseSoloFare - perPersonFare);
  const savingsPct = Math.round((savedPerRide / baseSoloFare) * 100);
  // 4 rides/week across a 14-week APU semester
  const semesterSavings = savedPerRide * 4 * 14;

  return (
    <div
      className="min-h-[100dvh] w-full max-w-full overflow-x-clip flex flex-col"
      style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' }}
    >
      {/* Responsive Sticky Header */}
      <header className="fs-site-header">
        <div className="fs-header-inner">
          {/* Column 1: Brand Logo */}
          <a
            href="/"
            aria-current="page"
            onClick={(e) => handleLinkClick(e, '/')}
            className="inline-flex items-center no-underline fs-focus-ring rounded-xl min-w-0 py-0.5 justify-self-start"
          >
            <BrandMark size="md" />
          </a>

          {/* Column 2 (Desktop >= 1024px): Centered Pill Navigation */}
          <nav
            className="hidden lg:flex items-center justify-center"
            aria-label="Primary"
          >
            <ul className="fs-nav-pill list-none m-0">
              {NAV_LINKS.map((item) => (
                <li key={item.href}>
                  <a href={item.href} className="fs-nav-link">
                    {item.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          {/* Column 3: Primary CTA + Mobile/Tablet Drawer Trigger */}
          <div className="flex items-center justify-end gap-2 justify-self-end">
            {!isMobile ? (
              <button
                type="button"
                onClick={() => setMobileQrOpen(true)}
                {...cursorFeel}
                className="fs-feel-btn px-3.5 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 cursor-pointer border-0 fs-focus-ring shadow-sm"
                style={{
                  backgroundColor: 'var(--brand)',
                  color: 'var(--brand-text)',
                }}
              >
                <Smartphone className="w-4 h-4" aria-hidden="true" />
                <span>Open on Mobile</span>
              </button>
            ) : user ? (
              <>
                <a
                  href="/login"
                  onClick={(e) => handleLinkClick(e, '/login')}
                  data-feel="subtle"
                  {...subtleFeel}
                  className="fs-feel-btn hidden sm:inline-flex px-3 py-2 rounded-xl text-xs sm:text-sm font-bold border no-underline fs-focus-ring"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <span>Log in</span>
                </a>
                <a
                  href="/app"
                  onClick={(e) => handleLinkClick(e, '/app')}
                  {...cursorFeel}
                  className="fs-feel-btn px-3 sm:px-3.5 py-2 rounded-xl text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 no-underline fs-focus-ring"
                  style={{
                    backgroundColor: 'var(--brand)',
                    color: 'var(--brand-text)',
                  }}
                >
                  <span>Open App</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </a>
              </>
            ) : (
              <a
                href="/login"
                onClick={(e) => handleLinkClick(e, '/login')}
                {...cursorFeel}
                className="fs-feel-btn px-3 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 no-underline fs-focus-ring shadow-sm"
                style={{
                  backgroundColor: 'var(--brand)',
                  color: 'var(--brand-text)',
                }}
              >
                <LogIn className="w-3.5 h-3.5 sm:w-4 sm:h-4" aria-hidden="true" />
                <span>Log in</span>
              </a>
            )}

            <button
              type="button"
              onClick={() => void openMobileDrawer()}
              className="lg:hidden w-9 h-9 sm:w-auto sm:px-3 rounded-xl border inline-flex items-center justify-center gap-1.5 text-xs font-bold cursor-pointer fs-focus-ring shrink-0"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
              aria-label="Open navigation menu"
              aria-expanded={drawerOpen}
              aria-controls={drawerId}
            >
              <Menu className="w-4 h-4" aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">Menu</span>
            </button>
          </div>
        </div>
      </header>

      {/* Right-Side Slide-In Navigation Drawer (Mobile & Tablet < 1024px) */}
      <dialog
        id={drawerId}
        ref={drawerRef}
        aria-label="Navigation menu"
        className="fs-drawer"
        onClick={(e) => {
          if (drawerSheetRef.current && !drawerSheetRef.current.contains(e.target as Node)) {
            closeMobileDrawer();
          }
        }}
      >
        <div ref={drawerScrollerRef} className="fs-drawer-scroller">
          <nav ref={drawerSheetRef} className="fs-drawer-sheet p-5" aria-label="Mobile navigation">
            <div
              className="flex items-center justify-between gap-3 pb-4 border-b"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <BrandMark size="sm" />
              <button
                type="button"
                autoFocus
                onClick={closeMobileDrawer}
                aria-label="Close navigation menu"
                className="w-9 h-9 rounded-xl border inline-flex items-center justify-center cursor-pointer fs-focus-ring"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <ul className="list-none m-0 p-0 py-4 flex flex-col gap-1.5 flex-1">
              {NAV_LINKS.map((item) => (
                <li key={item.href}>
                  <a
                    href={item.href}
                    onClick={closeMobileDrawer}
                    className="fs-nav-link w-full py-2.5 px-3.5 text-sm"
                  >
                    {item.label}
                  </a>
                </li>
              ))}
            </ul>

            <div
              className="pt-4 border-t flex flex-col gap-2"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              {!isMobile ? (
                <button
                  type="button"
                  onClick={() => {
                    closeMobileDrawer();
                    setMobileQrOpen(true);
                  }}
                  className="w-full py-3 px-4 rounded-xl text-sm font-extrabold border-0 flex items-center justify-center gap-2 cursor-pointer fs-focus-ring"
                  style={{
                    backgroundColor: 'var(--brand)',
                    color: 'var(--brand-text)',
                  }}
                >
                  <Smartphone className="w-4 h-4" aria-hidden="true" />
                  <span>Open on Phone</span>
                </button>
              ) : user ? (
                <a
                  href="/app"
                  onClick={(e) => handleLinkClick(e, '/app')}
                  className="w-full py-3 px-4 rounded-xl text-sm font-extrabold flex items-center justify-center gap-2 no-underline fs-focus-ring"
                  style={{
                    backgroundColor: 'var(--brand)',
                    color: 'var(--brand-text)',
                  }}
                >
                  <span>Open FairShare App</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </a>
              ) : (
                <a
                  href="/login"
                  onClick={(e) => handleLinkClick(e, '/login')}
                  className="w-full py-3 px-4 rounded-xl text-sm font-extrabold flex items-center justify-center gap-2 no-underline fs-focus-ring"
                  style={{
                    backgroundColor: 'var(--brand)',
                    color: 'var(--brand-text)',
                  }}
                >
                  <LogIn className="w-4 h-4" aria-hidden="true" />
                  <span>Log in with APU ID</span>
                </a>
              )}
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
                <span style={{ color: 'var(--brand)' }}>Split a Grab 4 ways.</span>
              </h1>

              <p
                className="text-sm sm:text-[15px] font-normal leading-relaxed m-0 max-w-md"
                style={{ color: 'var(--text-secondary)' }}
              >
                Share a Grab to or from APU with verified students for{' '}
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
                    {...cursorFeel}
                    className="fs-feel-btn w-full sm:w-auto px-6 py-3.5 rounded-2xl text-sm sm:text-base font-extrabold inline-flex items-center justify-center gap-2 no-underline shadow-md fs-focus-ring"
                    style={{
                      backgroundColor: 'var(--brand)',
                      color: 'var(--brand-text)',
                    }}
                  >
                    <LogIn className="w-4 h-4" aria-hidden="true" />
                    <span>Log in to FairShare</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </a>

                  {user ? (
                    <a
                      href="/app"
                      onClick={(e) => handleLinkClick(e, '/app')}
                      data-feel="subtle"
                      {...subtleFeel}
                      className="fs-feel-btn w-full sm:w-auto px-5 py-3.5 rounded-2xl text-sm sm:text-base font-bold border inline-flex items-center justify-center gap-2 no-underline fs-focus-ring"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-strong)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <span>Continue as {user.tpNumber}</span>
                    </a>
                  ) : (
                    <a
                      href="/login?mode=signup"
                      onClick={(e) => handleLinkClick(e, '/login?mode=signup')}
                      data-feel="subtle"
                      {...subtleFeel}
                      className="fs-feel-btn w-full sm:w-auto px-5 py-3.5 rounded-2xl text-sm sm:text-base font-bold border inline-flex items-center justify-center gap-2 no-underline fs-focus-ring"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-strong)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <GraduationCap className="w-4 h-4" aria-hidden="true" />
                      <span>Verify APU Student ID</span>
                    </a>
                  )}
                </div>
              ) : (
                <div className="w-full flex flex-col gap-3.5 pt-1">
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setMobileQrOpen(true)}
                      {...cursorFeel}
                      className="fs-feel-btn px-6 py-3.5 rounded-2xl text-sm sm:text-base font-extrabold inline-flex items-center justify-center gap-2 shadow-md cursor-pointer fs-focus-ring"
                      style={{
                        backgroundColor: 'var(--brand)',
                        color: 'var(--brand-text)',
                      }}
                    >
                      <QrCode className="w-4 h-4" aria-hidden="true" />
                      <span>Scan QR to Use on Phone</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleCopyMobileUrl}
                      data-feel="subtle"
                      {...subtleFeel}
                      className="fs-feel-btn px-5 py-3.5 rounded-2xl text-sm sm:text-base font-bold border inline-flex items-center justify-center gap-2 cursor-pointer fs-focus-ring"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-strong)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      {copiedMobileLink ? (
                        <>
                          <Check className="w-4 h-4" style={{ color: 'var(--brand)' }} aria-hidden="true" />
                          <span>Link Copied!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-4 h-4" aria-hidden="true" />
                          <span>Copy Mobile Link</span>
                        </>
                      )}
                    </button>
                  </div>

                </div>
              )}

              {/* Trust Badges */}
              <ul
                className="w-full grid grid-cols-2 sm:grid-cols-2 gap-x-4 sm:gap-x-5 gap-y-2 pt-1 m-0 p-0 list-none text-[11px] font-medium"
                style={{ color: 'var(--text-muted)' }}
              >
                {[
                  'TP0XXXXX Verified Only',
                  `${BUKIT_JALIL_STOPS.length} APU & Nearby Stops`,
                  'Ladies-Only Option',
                  'DuitNow & TnG Split',
                ].map((label) => (
                  <li key={label} className="inline-flex items-center gap-1.5 min-w-0">
                    <CheckCircle2
                      className="w-3.5 h-3.5 shrink-0 opacity-75"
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
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div
                      className="text-[10px] font-semibold uppercase tracking-[0.12em] truncate"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      Interactive Fare Split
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
                      className="fs-direction-toggle px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 cursor-pointer fs-focus-ring shrink-0"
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

                  <h2 className="text-base sm:text-lg font-extrabold leading-snug m-0">
                    See what you save from your stop
                  </h2>
                </div>

                {/* Stop Picker Pills */}
                <div className="relative">
                  <div
                    className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1 pr-6 max-w-full snap-x snap-mandatory"
                    role="group"
                    aria-label="Choose a pickup stop"
                  >
                    {BUKIT_JALIL_STOPS.filter((s) => s.id !== 'apu-main').map((stop) => {
                      const active = stop.id === previewStop.id;
                      return (
                        <button
                          key={stop.id}
                          type="button"
                          onClick={() => setPreviewStopId(stop.id)}
                          aria-pressed={active}
                          className="snap-start px-3 py-1.5 rounded-xl text-xs font-bold shrink-0 cursor-pointer border transition-colors duration-200 ease-out fs-focus-ring"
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
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 right-0 w-8"
                    style={{
                      background: 'linear-gradient(to left, var(--bg-surface), transparent)',
                    }}
                  />
                </div>

                {/* Rider Count Selector */}
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2 text-xs font-bold">
                    <span style={{ color: 'var(--text-secondary)' }}>Split Grab across</span>
                    <span className="font-mono-num" style={{ color: 'var(--brand)' }}>
                      {riderCount === 6 ? '6-Seater GrabPlus' : `${riderCount} of 4 Seats`}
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
                  className="rounded-2xl p-4 flex flex-col sm:grid sm:grid-cols-2 gap-3 sm:gap-4 sm:items-center"
                  style={{
                    background:
                      'linear-gradient(135deg, #059669 0%, #047857 60%, #064e3b 100%)',
                    color: '#ffffff',
                  }}
                >
                  <div key={`${previewStop.id}-${riderCount}`} className="min-w-0 flex items-start justify-between gap-3 sm:block fs-preview-content-enter">
                    <div className="min-w-0 flex flex-col gap-1">
                      <div className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider opacity-85">
                        Your FairShare Split
                      </div>
                      <div className="text-[1.75rem] sm:text-3xl font-black font-mono-num leading-none">
                        {formatRm(perPersonFare)}
                      </div>
                      <div className="text-[11px] sm:text-xs opacity-90 pt-0.5">
                        vs <span className="line-through font-mono-num">{formatRm(baseSoloFare)}</span>{' '}
                        solo Grab
                      </div>
                    </div>
                    <span className="sm:hidden inline-flex items-center text-[11px] font-extrabold px-2.5 py-1 rounded-full bg-white/20 shrink-0">
                      Save {savingsPct}%
                    </span>
                  </div>

                  <div
                    key={`savings-${previewStop.id}-${riderCount}`}
                    className="min-w-0 rounded-xl px-3 py-2.5 sm:p-3 bg-white/14 flex items-center justify-between sm:flex-col sm:items-start gap-2 sm:gap-1 fs-preview-content-enter"
                  >
                    <div className="hidden sm:inline-flex items-center gap-1 text-[10px] sm:text-[11px] font-extrabold px-2 py-0.5 rounded-full bg-white/20">
                      Save {savingsPct}%
                    </div>
                    <div className="text-xs opacity-90">Est. semester savings</div>
                    <div className="text-base sm:text-lg font-extrabold font-mono-num leading-tight shrink-0">
                      ~{formatRm(semesterSavings)}
                    </div>
                  </div>
                </div>

                {/* Mini Sample Ride Lobby Card */}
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
                        <span
                          className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full"
                          style={{
                            backgroundColor: 'var(--amber-soft)',
                            color: 'var(--amber)',
                          }}
                        >
                          Bus delayed · ~{previewStop.typicalBusWaitMins}m wait
                        </span>
                        <span
                          className="text-[10px] font-mono-num font-bold"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          #BJ4K9A
                        </span>
                      </div>
                      <div
                        key={`${previewStop.id}-${previewDir}`}
                        className="text-sm font-extrabold mt-1.5 truncate fs-preview-content-enter"
                      >
                        {previewDir === 'to_apu'
                          ? `${previewStop.name} → ${APU_CAMPUS.shortName}`
                          : `${APU_CAMPUS.shortName} → ${previewStop.name}`}
                      </div>
                      <div
                        className="text-xs flex items-start gap-1 mt-0.5"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                        <span
                          key={`pickup-${previewStop.id}-${previewDir}`}
                          className="line-clamp-2 sm:truncate fs-preview-content-enter"
                        >
                          {previewDir === 'to_apu'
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
                      1 seat left
                    </span>
                  </div>

                  <div
                    className="flex items-center justify-between gap-2 pt-2.5 border-t"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="flex items-center -space-x-1.5 sm:space-x-1 shrink-0">
                        {['KR', 'AS', 'DO'].map((init) => (
                          <span
                            key={init}
                            className="w-7 h-7 rounded-full text-[10px] sm:text-[11px] font-extrabold flex items-center justify-center border"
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
                          className="w-7 h-7 rounded-full text-[10px] sm:text-[11px] font-extrabold flex items-center justify-center border border-dashed"
                          style={{
                            backgroundColor: 'var(--bg-elevated)',
                            borderColor: 'var(--brand)',
                            color: 'var(--brand)',
                          }}
                        >
                          +1
                        </span>
                      </div>
                      <span
                        className="text-[11px] font-semibold truncate"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        Leaving in 5m
                      </span>
                    </div>

                    {isMobile ? (
                      <a
                        href="/login"
                        onClick={(e) => handleLinkClick(e, '/login')}
                        className="text-xs font-extrabold inline-flex items-center gap-1 no-underline fs-focus-ring rounded-xl px-2.5 py-1.5 shrink-0"
                        style={{
                          backgroundColor: 'var(--brand-soft)',
                          color: 'var(--brand)',
                        }}
                      >
                        <span>Join ride</span>
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setMobileQrOpen(true)}
                        className="text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer fs-focus-ring rounded-xl px-2.5 py-1.5 shrink-0"
                        style={{
                          backgroundColor: 'var(--brand-soft)',
                          color: 'var(--brand)',
                        }}
                      >
                        <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Mobile PWA</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <a
            href="#how-it-works"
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
                value: `${BUKIT_JALIL_STOPS.length} Stops`,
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
                <div className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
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
              className="text-[11px] font-semibold uppercase tracking-[0.12em]"
              style={{ color: 'var(--text-muted)' }}
            >
              How FairShare Works
            </span>
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight leading-tight m-0">
              From stuck at the bus shelter to campus in 3 simple steps.
            </h2>
            <p className="text-sm m-0 leading-relaxed pt-0.5" style={{ color: 'var(--text-muted)' }}>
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
                className="text-[11px] font-semibold uppercase tracking-[0.12em]"
                style={{ color: 'var(--text-muted)' }}
              >
                Preset Campus Routes
              </span>
              <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight leading-tight m-0">
                All {BUKIT_JALIL_STOPS.length} APU & nearby stops, both directions.
              </h2>
              <p
                className="text-sm m-0 leading-relaxed pt-0.5"
                style={{ color: 'var(--text-muted)' }}
              >
                Covering APU Campus, Bukit Jalil, Sri Petaling, Seri Kembangan, and any nearby
                pickup spot with preset Grab pins and live bus-delay pulses.
              </p>
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-4">
              {BUKIT_JALIL_STOPS.map((stop) => {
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

              {hasOddStops &&
                (isMobile ? (
                  <a
                    href="/login"
                    onClick={(e) => handleLinkClick(e, '/login')}
                    data-feel="subtle"
                    {...subtleFeel}
                    className="fs-feel-btn rounded-2xl p-4 sm:p-5 border flex flex-col justify-between gap-3.5 min-w-0 h-full text-left no-underline fs-focus-ring"
                    style={{
                      backgroundColor: 'var(--brand-soft)',
                      borderColor: 'color-mix(in srgb, var(--brand) 28%, transparent)',
                      color: 'var(--brand)',
                    }}
                  >
                    <div className="min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-7 h-7 rounded-lg inline-flex items-center justify-center shrink-0"
                            style={{
                              backgroundColor: 'var(--brand)',
                              color: 'var(--brand-text)',
                            }}
                          >
                            <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
                          </span>
                          <h3 className="text-base font-extrabold leading-snug m-0">
                            View live lobbies
                          </h3>
                        </div>
                      </div>
                      <p
                        className="text-xs mt-2 mb-0 leading-relaxed"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        Log in with your APU ID to see open seats and live bus-delay pulses.
                      </p>
                    </div>

                    <div
                      className="pt-3 border-t flex items-center justify-between gap-2 text-xs font-extrabold"
                      style={{ borderColor: 'color-mix(in srgb, var(--brand) 20%, transparent)' }}
                    >
                      <span>Open live lobbies</span>
                      <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                    </div>
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => setMobileQrOpen(true)}
                    data-feel="subtle"
                    {...subtleFeel}
                    className="fs-feel-btn rounded-2xl p-4 sm:p-5 border flex flex-col justify-between gap-3.5 min-w-0 h-full text-left cursor-pointer fs-focus-ring"
                    style={{
                      backgroundColor: 'var(--brand-soft)',
                      borderColor: 'color-mix(in srgb, var(--brand) 28%, transparent)',
                      color: 'var(--brand)',
                    }}
                  >
                    <div className="min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-7 h-7 rounded-lg inline-flex items-center justify-center shrink-0"
                            style={{
                              backgroundColor: 'var(--brand)',
                              color: 'var(--brand-text)',
                            }}
                          >
                            <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
                          </span>
                          <h3 className="text-base font-extrabold leading-snug m-0">
                            Open on phone for live lobbies
                          </h3>
                        </div>
                      </div>
                      <p
                        className="text-xs mt-2 mb-0 leading-relaxed"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        Scan the QR code on your phone to see active seats and bus-delay pulses.
                      </p>
                    </div>

                    <div
                      className="pt-3 border-t flex items-center justify-between gap-2 text-xs font-extrabold"
                      style={{ borderColor: 'color-mix(in srgb, var(--brand) 20%, transparent)' }}
                    >
                      <span>Scan phone QR</span>
                      <QrCode className="w-4 h-4 shrink-0" aria-hidden="true" />
                    </div>
                  </button>
                ))}
            </div>

            {!hasOddStops && (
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
            )}
          </div>
        </section>

        {/* Features & Safety */}
        <section id="features" className="max-w-6xl mx-auto px-5 sm:px-6 py-10 sm:py-16 lg:py-20 scroll-mt-16">
          <div className="max-w-2xl mb-6 sm:mb-10 flex flex-col gap-2">
            <span
              className="text-[11px] font-semibold uppercase tracking-[0.12em]"
              style={{ color: 'var(--text-muted)' }}
            >
              Safety & Smart Tools
            </span>
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight leading-tight m-0">
              Designed for campus safety, speed, and zero fare drama.
            </h2>
            <p className="text-sm m-0 leading-relaxed pt-0.5" style={{ color: 'var(--text-muted)' }}>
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

        {/* FAQ Section (Categorized Split + Native <details> accordion) */}
        <section
          id="faq"
          aria-labelledby="faq-heading"
          className="border-t scroll-mt-16"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="max-w-6xl mx-auto px-5 sm:px-6 py-10 sm:py-16 lg:py-20">
            <div className="text-center max-w-xl mx-auto mb-8 sm:mb-12 flex flex-col gap-2">
              <span
                className="text-[11px] font-semibold uppercase tracking-[0.12em]"
                style={{ color: 'var(--text-muted)' }}
              >
                Questions & Answers
              </span>
              <h2
                id="faq-heading"
                className="text-2xl sm:text-3xl font-extrabold tracking-tight leading-tight m-0"
              >
                Frequently asked questions
              </h2>
              <p
                className="text-sm m-0 leading-relaxed pt-0.5"
                style={{ color: 'var(--text-muted)' }}
              >
                Everything you need to know about APU verification, splitting Grab fares, Ladies-Only
                lobbies, and live bus-stop pulses.
              </p>
            </div>

            {(() => {
              const activeCategory =
                FAQ_CATEGORIES.find((cat) => cat.id === activeFaqCategoryId) ?? FAQ_CATEGORIES[0];

              return (
                <div className="grid lg:grid-cols-12 gap-5 lg:gap-8 items-start">
                  {/* Left: Topic Categories */}
                  <div
                    role="tablist"
                    aria-label="FAQ topics"
                    className="lg:col-span-4 grid grid-cols-2 lg:grid-cols-1 gap-2.5"
                  >
                    {FAQ_CATEGORIES.map((category) => {
                      const isActive = category.id === activeCategory.id;
                      return (
                        <button
                          key={category.id}
                          type="button"
                          role="tab"
                          aria-selected={isActive}
                          onClick={() => setActiveFaqCategoryId(category.id)}
                          data-feel="subtle"
                          {...subtleFeel}
                          className="fs-feel-btn w-full px-4 py-3.5 rounded-2xl border text-left flex items-center justify-between gap-2 cursor-pointer fs-focus-ring"
                          style={{
                            backgroundColor: isActive ? 'var(--bg-canvas)' : 'transparent',
                            borderColor: isActive ? 'var(--border-strong)' : 'var(--border-subtle)',
                            color: isActive ? 'var(--text-primary)' : 'var(--text-muted)',
                            boxShadow: isActive
                              ? '0 10px 24px -16px rgba(10, 26, 18, 0.18)'
                              : 'none',
                          }}
                        >
                          <span className="text-xs sm:text-sm font-bold truncate">
                            {category.label}
                          </span>
                          <ChevronRight
                            className="w-4 h-4 shrink-0 transition-transform"
                            style={{
                              color: isActive ? 'var(--brand)' : 'var(--text-muted)',
                              transform: isActive ? 'translateX(2px)' : 'none',
                            }}
                            aria-hidden="true"
                          />
                        </button>
                      );
                    })}
                  </div>

                  {/* Right: Active Category Questions */}
                  <div
                    role="tabpanel"
                    aria-label={activeCategory.label}
                    className="lg:col-span-8 fs-accordion flex flex-col gap-3"
                  >
                    {activeCategory.items.map((item, idx) => (
                      <details
                        key={`${activeCategory.id}-${item.q}`}
                        name={`fairshare-faq-${activeCategory.id}`}
                        open={idx === 0}
                      >
                        <summary>{item.q}</summary>
                        <div className="fs-accordion-body">{item.a}</div>
                      </details>
                    ))}
                  </div>
                </div>
              );
            })()}
          </div>
        </section>

        {/* Final Call to Action */}
        <section className="max-w-6xl mx-auto px-5 sm:px-6 py-10 sm:py-16">
          <div
            className="rounded-3xl p-6 sm:p-10 lg:p-12 text-white relative overflow-hidden flex flex-col lg:flex-row lg:items-center justify-between gap-6 sm:gap-8"
            style={{
              background: 'linear-gradient(135deg, #059669 0%, #047857 55%, #064e3b 100%)',
            }}
          >
            <div className="max-w-xl flex flex-col items-start gap-3.5 relative z-10 min-w-0">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-medium px-3 py-1 rounded-full bg-white/10 text-white/85">
                <Smartphone className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Mobile-Only PWA · Add to Home Screen on iOS & Android
              </div>
              <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-balance m-0 leading-tight">
                Ready to stop paying RM 14 solo for a 3 km campus ride?
              </h2>
              <p className="text-sm text-white/75 m-0 leading-relaxed">
                {isMobile
                  ? 'Log in with your APU student email and TP ID to join or start your next shared Grab to campus.'
                  : 'Scan the QR code with your phone camera to open FairShare on mobile, verify your APU ID, and add it to your home screen.'}
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5 sm:gap-3 relative z-10 shrink-0 w-full lg:w-auto">
              {isMobile ? (
                <>
                  <a
                    href="/login"
                    onClick={(e) => handleLinkClick(e, '/login')}
                    data-feel="subtle"
                    {...cursorFeel}
                    className="fs-feel-btn px-6 py-3.5 rounded-2xl text-sm sm:text-base font-extrabold inline-flex items-center justify-center gap-2 no-underline shadow-lg fs-focus-ring"
                    style={{
                      backgroundColor: '#ffffff',
                      color: '#064e3b',
                    }}
                  >
                    <LogIn className="w-4 h-4" aria-hidden="true" />
                    <span>Log in now</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </a>
                  <a
                    href="/login?mode=signup"
                    onClick={(e) => handleLinkClick(e, '/login?mode=signup')}
                    {...subtleFeel}
                    className="fs-feel-btn px-5 py-3.5 rounded-2xl text-sm sm:text-base font-bold inline-flex items-center justify-center gap-2 no-underline border border-white/30 bg-white/10 text-white fs-focus-ring"
                  >
                    <Users className="w-4 h-4" aria-hidden="true" />
                    <span>Verify APU ID</span>
                  </a>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setMobileQrOpen(true)}
                  data-feel="subtle"
                  {...cursorFeel}
                  className="fs-feel-btn px-6 py-3.5 rounded-2xl text-sm sm:text-base font-extrabold inline-flex items-center justify-center gap-2 shadow-lg cursor-pointer fs-focus-ring"
                  style={{
                    backgroundColor: '#ffffff',
                    color: '#064e3b',
                  }}
                >
                  <QrCode className="w-4 h-4" aria-hidden="true" />
                  <span>Scan QR on Phone</span>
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
        <div className="max-w-6xl mx-auto px-5 sm:px-6 py-7 sm:py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-5 sm:gap-4">
          <div className="w-full sm:w-auto flex items-center justify-between gap-3">
            <BrandMark size="sm" />

            <div className="sm:hidden">
              {isMobile ? (
                <a
                  href="/login"
                  onClick={(e) => handleLinkClick(e, '/login')}
                  className="px-3.5 py-1.5 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 no-underline fs-focus-ring"
                  style={{
                    backgroundColor: 'var(--brand-soft)',
                    color: 'var(--brand)',
                  }}
                >
                  <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Log in</span>
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => setMobileQrOpen(true)}
                  className="px-3.5 py-1.5 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer border-0 fs-focus-ring"
                  style={{
                    backgroundColor: 'var(--brand-soft)',
                    color: 'var(--brand)',
                  }}
                >
                  <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Open on Mobile</span>
                </button>
              )}
            </div>
          </div>

          <div className="w-full sm:w-auto grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-x-6 gap-y-2.5 sm:gap-x-5 sm:gap-y-2 text-xs font-semibold">
            {NAV_LINKS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="no-underline hover:underline py-0.5"
                style={{ color: 'var(--text-secondary)' }}
              >
                {item.label}
              </a>
            ))}
            <a
              href="https://www.instagram.com/fairshare_apu/"
              target="_blank"
              rel="noreferrer"
              className="no-underline hover:underline py-0.5"
              style={{ color: 'var(--text-secondary)' }}
            >
              @fairshare_apu
            </a>
            <span className="hidden sm:inline">
              {isMobile ? (
                <a
                  href="/login"
                  onClick={(e) => handleLinkClick(e, '/login')}
                  className="no-underline font-extrabold hover:underline"
                  style={{ color: 'var(--brand)' }}
                >
                  Log in
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => setMobileQrOpen(true)}
                  className="font-extrabold hover:underline cursor-pointer bg-transparent border-0 p-0 text-xs"
                  style={{ color: 'var(--brand)' }}
                >
                  Open on Mobile
                </button>
              )}
            </span>
          </div>
        </div>

        <div
          className="border-t px-5 sm:px-6 py-4 text-[11px] leading-relaxed"
          style={{
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-muted)',
          }}
        >
          <div className="max-w-6xl mx-auto flex items-start sm:items-center justify-start sm:justify-center gap-2 text-left sm:text-center">
            <ShieldCheck
              className="w-3.5 h-3.5 shrink-0 mt-0.5 sm:mt-0"
              style={{ color: 'var(--brand)' }}
              aria-hidden="true"
            />
            <span>
              Student-only campus ride sharing · Always verify TP student badges before boarding
            </span>
          </div>
        </div>
      </footer>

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

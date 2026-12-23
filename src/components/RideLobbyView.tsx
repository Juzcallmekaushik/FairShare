import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Car,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  ImagePlus,
  Link2,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  MessageCircle,
  Navigation,
  Phone,
  QrCode,
  Receipt,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
  XCircle,
} from 'lucide-react';
import {
  buildProviderBookingLink,
  getRideProvider,
  RIDE_PROVIDERS,
} from '../data/providers';
import { QUICK_CHAT_CHIPS } from '../data/stops';
import { dataService } from '../lib/dataService';
import {
  analyzeBookingScreenshot,
  analyzeFareScreenshot,
  type FareAnalysisResult,
} from '../lib/fareVerification';
import {
  analyzePaymentReceipt,
  type PaymentReceiptAnalysisResult,
} from '../lib/paymentReceiptVerification';
import { findLatestSharedRide, parseSharedRideText } from '../lib/rideShareLink';
import { LobbyRouteMap } from './LobbyRouteMap';
import {
  buildWhatsAppLink,
  calculateFareBreakdown,
  formatMalaysiaPhone,
  formatRm,
  getRouteEndpoints,
  isFareScreenshotImage,
  isPaymentQrImage,
  isValidMalaysiaPhone,
  parseMeetingPoint,
  timeAgo,
} from '../lib/utils';
import { ModalDialog } from './ModalDialog';
import { RiderAvatar } from './RiderAvatar';
import type {
  LobbyStatus,
  RideLobby,
  RideMessage,
  RideParticipant,
  RideProvider,
  StudentProfile,
} from '../types';

interface RideLobbyViewProps {
  lobby: RideLobby;
  currentUser: StudentProfile;
  messages: RideMessage[];
  onBack: () => void;
  onOpenQr: () => void;
  onRefresh: () => Promise<void>;
  onLeftLobby: () => void;
}

const STEPS: { id: LobbyStatus; label: string }[] = [
  { id: 'open', label: 'Filling' },
  { id: 'booked', label: 'Booked' },
  { id: 'on_the_way', label: 'Riding' },
  { id: 'completed', label: 'Arrived' },
];

function getStepIndex(status: LobbyStatus): number {
  if (status === 'open' || status === 'ready') return 0;
  if (status === 'booked') return 1;
  if (status === 'on_the_way') return 2;
  return 3;
}

interface DemoSandboxState {
  rider: RideParticipant | null;
  messages: RideMessage[];
}

function getDemoSandboxKey(lobbyId: string) {
  return `fairshare_demo_sandbox_${lobbyId}`;
}

function loadDemoSandbox(lobbyId: string): DemoSandboxState {
  try {
    const raw = sessionStorage.getItem(getDemoSandboxKey(lobbyId));
    if (raw) {
      const parsed = JSON.parse(raw) as DemoSandboxState;
      return {
        rider: parsed.rider ?? null,
        messages: Array.isArray(parsed.messages) ? parsed.messages : [],
      };
    }
  } catch {
    // Ignore storage issues
  }
  return { rider: null, messages: [] };
}

function saveDemoSandbox(lobbyId: string, state: DemoSandboxState) {
  try {
    sessionStorage.setItem(getDemoSandboxKey(lobbyId), JSON.stringify(state));
  } catch {
    // Ignore storage issues
  }
}

function createDemoRider(lobby: RideLobby): RideParticipant {
  const isLadies = lobby.genderPreference === 'ladies_only';
  return {
    id: `demo-part-${lobby.id}`,
    lobbyId: lobby.id,
    userId: 'demo-corider-preview',
    fullName: isLadies ? 'Nurul Aina' : 'Aiman Hakim',
    tpNumber: isLadies ? 'TP072519' : 'TP071204',
    gender: isLadies ? 'female' : 'male',
    avatarUrl: '',
    phoneNumber: isLadies ? '019-410 6623' : '012-348 9912',
    paymentHandle: '',
    isHost: false,
    isReady: false,
    hasPaid: false,
    joinedAt: new Date().toISOString(),
  };
}

export function RideLobbyView({
  lobby,
  currentUser,
  messages,
  onBack,
  onOpenQr,
  onRefresh,
  onLeftLobby,
}: RideLobbyViewProps) {
  const [activeTab, setActiveTab] = useState<'ride' | 'chat'>('ride');
  const [chatText, setChatText] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);

  // Interactive Demo Co-Rider Sandbox (view & chat from another student's perspective)
  const [demoSandbox, setDemoSandbox] = useState<DemoSandboxState>(() =>
    loadDemoSandbox(lobby.id)
  );
  const [asDemoRider, setAsDemoRider] = useState(false);

  // Host booking / fare editor state
  const [providerInput, setProviderInput] = useState<RideProvider>(lobby.rideProvider ?? 'grab');
  const [fareInput, setFareInput] = useState(
    String(lobby.actualFareRm ?? lobby.estimatedFareRm)
  );
  const [tollInput, setTollInput] = useState(String(lobby.tollRm || 0));
  const [plateInput, setPlateInput] = useState(lobby.grabPlate);
  const [carInput, setCarInput] = useState(lobby.grabCarModel);
  const [savingBooking, setSavingBooking] = useState(false);

  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [payQrOpen, setPayQrOpen] = useState(false);
  const [inspectRider, setInspectRider] = useState<RideParticipant | null>(null);
  const [fareProofOpen, setFareProofOpen] = useState(false);
  const [receiptTargetRider, setReceiptTargetRider] = useState<RideParticipant | null>(null);
  const [viewReceiptRider, setViewReceiptRider] = useState<RideParticipant | null>(null);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [receiptAnalysis, setReceiptAnalysis] = useState<PaymentReceiptAnalysisResult | null>(null);
  const [uploadingFareProof, setUploadingFareProof] = useState(false);
  const [uploadingBookingProof, setUploadingBookingProof] = useState(false);
  const [proofAnalysis, setProofAnalysis] = useState<FareAnalysisResult | null>(null);
  const [shareLinkInput, setShareLinkInput] = useState('');
  const [sharingLiveLink, setSharingLiveLink] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const fareProofInputId = useId();
  const bookingProofInputId = useId();
  const receiptInputId = useId();
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDemoSandbox(loadDemoSandbox(lobby.id));
    setAsDemoRider(false);
  }, [lobby.id]);

  const updateDemoSandbox = (updater: (prev: DemoSandboxState) => DemoSandboxState) => {
    setDemoSandbox((prev) => {
      const next = updater(prev);
      saveDemoSandbox(lobby.id, next);
      return next;
    });
  };

  useEffect(() => {
    setProviderInput(lobby.rideProvider ?? 'grab');
    setFareInput(String(lobby.actualFareRm ?? lobby.estimatedFareRm));
    setTollInput(String(lobby.tollRm || 0));
    setPlateInput(lobby.grabPlate);
    setCarInput(lobby.grabCarModel);
  }, [lobby.rideProvider, lobby.actualFareRm, lobby.estimatedFareRm, lobby.tollRm, lobby.grabPlate, lobby.grabCarModel]);

  const provider = getRideProvider(lobby.rideProvider);
  const bookingLink = buildProviderBookingLink(
    provider.id,
    lobby.stopId,
    lobby.direction,
    lobby.meetingPoint
  );

  const displayParticipants = useMemo(() => {
    if (!demoSandbox.rider) return lobby.participants;
    if (lobby.participants.some((p) => p.userId === demoSandbox.rider?.userId)) {
      return lobby.participants;
    }
    return [...lobby.participants, demoSandbox.rider];
  }, [lobby.participants, demoSandbox.rider]);

  const displayMessages = useMemo(() => {
    if (demoSandbox.messages.length === 0) return messages;
    return [...messages, ...demoSandbox.messages].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    );
  }, [messages, demoSandbox.messages]);

  const latestSharedRide = useMemo(
    () => findLatestSharedRide(displayMessages),
    [displayMessages]
  );

  const displayLobby = useMemo(
    () => ({ ...lobby, participants: displayParticipants }),
    [lobby, displayParticipants]
  );

  useEffect(() => {
    if (activeTab === 'chat') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [displayMessages.length, activeTab, asDemoRider]);

  const effectiveUserId =
    asDemoRider && demoSandbox.rider ? demoSandbox.rider.userId : currentUser.id;
  const isHost = lobby.hostId === effectiveUserId;
  const hostParticipant = displayParticipants.find((p) => p.isHost);
  const myParticipant = displayParticipants.find((p) => p.userId === effectiveUserId);
  const route = getRouteEndpoints(lobby.stopId, lobby.direction, lobby.meetingPoint);
  const parsedMeeting = parseMeetingPoint(lobby.meetingPoint);
  const breakdown = calculateFareBreakdown(displayLobby);
  const stepIdx = getStepIndex(lobby.status);
  const seatsLeft = Math.max(0, lobby.maxSeats - displayParticipants.length);
  const isDemo = !dataService.isLiveMode();

  const flashNotice = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback(null), 2600);
  };

  const handleStartDemoCoRider = () => {
    if (demoSandbox.rider) {
      setAsDemoRider(true);
      return;
    }
    const rider = createDemoRider(lobby);
    const seatNum = Math.min(lobby.maxSeats, lobby.participants.length + 1);
    const joinMsg: RideMessage = {
      id: `demo-sys-${Date.now()}`,
      lobbyId: lobby.id,
      userId: null,
      senderName: 'FairShare',
      body: `${rider.fullName} (${rider.tpNumber}) joined seat #${seatNum} (Demo preview).`,
      isSystem: true,
      createdAt: new Date().toISOString(),
    };
    updateDemoSandbox((prev) => ({
      rider,
      messages: [...prev.messages, joinMsg],
    }));
    setAsDemoRider(true);
    flashNotice(`Switched to ${rider.fullName} — try chatting or checking the split!`);
  };

  const handleResetDemoSandbox = () => {
    setAsDemoRider(false);
    updateDemoSandbox(() => ({ rider: null, messages: [] }));
    flashNotice('Demo co-rider preview cleared.');
  };

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(key);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleToggleReady = async () => {
    if (!myParticipant) return;
    if (asDemoRider && demoSandbox.rider) {
      const nextReady = !demoSandbox.rider.isReady;
      updateDemoSandbox((prev) => ({
        ...prev,
        rider: prev.rider ? { ...prev.rider, isReady: nextReady } : null,
      }));
      return;
    }
    await dataService.toggleParticipantFlag(
      lobby.id,
      currentUser.id,
      'isReady',
      !myParticipant.isReady
    );
    await onRefresh();
  };

  const handleTogglePaid = async (rider: RideParticipant) => {
    // If already paid: open receipt viewer if receipt exists, or let host undo unpaid
    if (rider.hasPaid) {
      if (isFareScreenshotImage(rider.paymentReceiptUrl)) {
        setViewReceiptRider(rider);
        return;
      }
      if (!isHost) return;
      if (demoSandbox.rider && rider.userId === demoSandbox.rider.userId) {
        updateDemoSandbox((prev) => ({
          ...prev,
          rider: prev.rider ? { ...prev.rider, hasPaid: false, paymentReceiptUrl: '' } : null,
        }));
        return;
      }
      await dataService.toggleParticipantFlag(lobby.id, rider.userId, 'hasPaid', false);
      await onRefresh();
      return;
    }

    // Marking as Paid REQUIRES uploading a verified payment receipt!
    setReceiptAnalysis(null);
    setReceiptTargetRider(rider);
  };

  const handleMarkUnpaidFromViewer = async (rider: RideParticipant) => {
    if (!isHost) return;
    if (demoSandbox.rider && rider.userId === demoSandbox.rider.userId) {
      updateDemoSandbox((prev) => ({
        ...prev,
        rider: prev.rider ? { ...prev.rider, hasPaid: false, paymentReceiptUrl: '' } : null,
      }));
      setViewReceiptRider(null);
      return;
    }
    await dataService.toggleParticipantFlag(lobby.id, rider.userId, 'hasPaid', false);
    setViewReceiptRider(null);
    await onRefresh();
    flashNotice(`Marked ${rider.fullName.split(' ')[0]} as unpaid.`);
  };

  const handleUploadPaymentReceipt = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !receiptTargetRider) return;
    setUploadingReceipt(true);
    setReceiptAnalysis(null);
    try {
      const analysis = await analyzePaymentReceipt(file, breakdown.perPersonCurrent);
      setReceiptAnalysis(analysis);
      if (!analysis.ok || !analysis.dataUrl) {
        return;
      }

      if (demoSandbox.rider && receiptTargetRider.userId === demoSandbox.rider.userId) {
        updateDemoSandbox((prev) => ({
          ...prev,
          rider: prev.rider
            ? { ...prev.rider, hasPaid: true, paymentReceiptUrl: analysis.dataUrl }
            : null,
        }));
      } else {
        await dataService.submitPaymentReceipt(
          lobby.id,
          receiptTargetRider.userId,
          currentUser,
          analysis.dataUrl,
          analysis.detectedAmountRm
        );
        await onRefresh();
      }

      setReceiptTargetRider(null);
      setReceiptAnalysis(null);
      flashNotice(analysis.summary);
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : 'Could not verify payment receipt.');
    } finally {
      setUploadingReceipt(false);
      e.target.value = '';
    }
  };

  const handleSaveBookingDetails = async (nextStatus?: LobbyStatus) => {
    setSavingBooking(true);
    try {
      const parsedToll = Number(tollInput);
      const lockedFare = lobby.actualFareRm ?? lobby.estimatedFareRm;
      await dataService.updateLobbyBooking(
        lobby.id,
        {
          rideProvider: providerInput,
          actualFareRm: lockedFare,
          tollRm: Number.isFinite(parsedToll) && parsedToll >= 0 ? parsedToll : 0,
          grabPlate: plateInput.trim().toUpperCase(),
          grabCarModel: carInput.trim(),
          ...(nextStatus ? { status: nextStatus } : {}),
        },
        currentUser
      );
      await onRefresh();
      flashNotice(
        nextStatus
          ? `Status updated to ${nextStatus.replace('_', ' ')}`
          : `Fare & ${getRideProvider(providerInput).name} details saved!`
      );
    } finally {
      setSavingBooking(false);
    }
  };

  const handleSendChat = async (e?: FormEvent, presetText?: string) => {
    e?.preventDefault();
    const text = (presetText ?? chatText).trim();
    if (!text) return;

    if (asDemoRider && demoSandbox.rider) {
      const rider = demoSandbox.rider;
      const msg: RideMessage = {
        id: `demo-msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        lobbyId: lobby.id,
        userId: rider.userId,
        senderName: rider.fullName,
        body: text,
        isSystem: false,
        createdAt: new Date().toISOString(),
      };
      updateDemoSandbox((prev) => ({
        ...prev,
        messages: [...prev.messages, msg],
      }));
      if (!presetText) setChatText('');
      return;
    }

    setSendingMsg(true);
    try {
      await dataService.sendMessage(currentUser, lobby.id, text);
      // If host pasted a Grab/Bolt "Share My Ride" message directly in chat, also sync plate/provider
      const shared = parseSharedRideText(text, false);
      if (shared && isHost && (shared.plate || shared.provider)) {
        if (shared.plate) setPlateInput(shared.plate);
        if (shared.provider) setProviderInput(shared.provider);
        void dataService.updateLobbyBooking(
          lobby.id,
          {
            ...(shared.plate ? { grabPlate: shared.plate } : {}),
            ...(shared.provider ? { rideProvider: shared.provider } : {}),
            ...(lobby.status === 'open' || lobby.status === 'ready' ? { status: 'booked' } : {}),
          },
          currentUser
        );
      }
      if (!presetText) setChatText('');
      await onRefresh();
    } finally {
      setSendingMsg(false);
    }
  };

  const handleShareLiveRideLink = async () => {
    const raw = shareLinkInput.trim();
    if (!raw) return;
    const parsed = parseSharedRideText(raw, true);
    if (!parsed) {
      flashNotice('Paste a Grab, Bolt, AirAsia Move, or Maxim "Share My Ride" link or message.');
      return;
    }

    setSharingLiveLink(true);
    try {
      if (parsed.plate) setPlateInput(parsed.plate);
      if (parsed.provider) setProviderInput(parsed.provider);

      if (isHost) {
        await dataService.updateLobbyBooking(
          lobby.id,
          {
            ...(parsed.plate ? { grabPlate: parsed.plate } : {}),
            ...(parsed.provider ? { rideProvider: parsed.provider } : {}),
            ...(lobby.status === 'open' || lobby.status === 'ready' ? { status: 'booked' } : {}),
          },
          currentUser
        );
      }

      const shareBody = parsed.plate
        ? `Live ${getRideProvider(parsed.provider ?? lobby.rideProvider).name} ride in ${parsed.plate}: ${parsed.trackingUrl}`
        : `Live ${getRideProvider(parsed.provider ?? lobby.rideProvider).name} ride tracking: ${parsed.trackingUrl}`;

      await dataService.sendMessage(currentUser, lobby.id, shareBody);
      setShareLinkInput('');
      await onRefresh();
      flashNotice(
        parsed.plate
          ? `Live tracking shared · Plate ${parsed.plate}`
          : 'Live ride tracking link shared with all riders!'
      );
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : 'Could not share live ride link.');
    } finally {
      setSharingLiveLink(false);
    }
  };

  const handleUploadFareProof = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingFareProof(true);
    setProofAnalysis(null);
    try {
      const analysis = await analyzeFareScreenshot(file, lobby.vehicleType);
      setProofAnalysis(analysis);
      if (!analysis.ok || !analysis.dataUrl) {
        flashNotice(
          analysis.reason ||
            'Please upload a fresh (<10 mins) Grab, Bolt, AirAsia Move, or Maxim fare screenshot.'
        );
        return;
      }
      if (analysis.detectedProvider) {
        setProviderInput(analysis.detectedProvider);
      }
      if (analysis.detectedFareRm !== undefined) {
        setFareInput(analysis.detectedFareRm.toFixed(2));
      }
      await dataService.updateLobbyFareProof(lobby.id, currentUser, {
        fareScreenshotUrl: analysis.dataUrl,
        actualFareRm: analysis.detectedFareRm,
        rideProvider: analysis.detectedProvider,
      });
      await onRefresh();
      flashNotice(analysis.summary);
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : 'Could not verify fare screenshot.');
    } finally {
      setUploadingFareProof(false);
      e.target.value = '';
    }
  };

  const handleUploadBookingProof = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingBookingProof(true);
    setProofAnalysis(null);
    try {
      const analysis = await analyzeBookingScreenshot(file, lobby.vehicleType);
      setProofAnalysis(analysis);
      if (!analysis.ok || !analysis.dataUrl) {
        flashNotice(
          analysis.reason ||
            'Please upload a fresh (<10 mins) Grab, Bolt, AirAsia Move, or Maxim booking screenshot.'
        );
        return;
      }
      if (analysis.detectedProvider) {
        setProviderInput(analysis.detectedProvider);
      }
      if (analysis.detectedFareRm !== undefined) {
        setFareInput(analysis.detectedFareRm.toFixed(2));
      }
      if (analysis.detectedPlate) {
        setPlateInput(analysis.detectedPlate);
      }
      if (analysis.detectedCarModel) {
        setCarInput(analysis.detectedCarModel);
      }
      // Only replace the saved RM fare proof image if this screenshot actually contains a fare;
      // driver-only screenshots (e.g. Grab "Driver is on the way") keep the original RM fare proof intact!
      await dataService.updateLobbyFareProof(lobby.id, currentUser, {
        fareScreenshotUrl:
          analysis.detectedFareRm !== undefined ? analysis.dataUrl : undefined,
        actualFareRm: analysis.detectedFareRm,
        rideProvider: analysis.detectedProvider,
        grabPlate: analysis.detectedPlate,
        grabCarModel: analysis.detectedCarModel,
        grabEtaMins: analysis.detectedEtaMins,
      });
      await onRefresh();
      flashNotice(analysis.summary);
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : 'Could not verify booking screenshot.');
    } finally {
      setUploadingBookingProof(false);
      e.target.value = '';
    }
  };

  const nextHostCandidate = useMemo(() => {
    const others = lobby.participants
      .filter((p) => p.userId !== effectiveUserId)
      .sort((a, b) => new Date(a.joinedAt).getTime() - new Date(b.joinedAt).getTime());
    return others[0] ?? null;
  }, [lobby.participants, effectiveUserId]);

  const handleLeave = async () => {
    if (asDemoRider) {
      handleResetDemoSandbox();
      return;
    }
    const confirmMsg = isHost
      ? nextHostCandidate
        ? `Leave this ride lobby? ${nextHostCandidate.fullName} will automatically become the new lobby host.`
        : 'You are the only rider in this lobby. Leaving will cancel it. Continue?'
      : 'Leave this Grab ride lobby?';
    if (!window.confirm(confirmMsg)) return;
    try {
      await dataService.leaveLobby(currentUser, lobby.id);
      onLeftLobby();
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : 'Could not leave ride lobby.');
    }
  };

  const handleSimulateJoin = async () => {
    setSimulating(true);
    try {
      const name = await dataService.simulateDemoRiderJoin(lobby.id);
      if (name) {
        await onRefresh();
        flashNotice(`${name} joined your Grab ride!`);
      }
    } finally {
      setSimulating(false);
    }
  };

  const splitSummaryText = [
    `FairShare Grab Split (#${lobby.shortCode})`,
    `Route: ${route.pickup} → ${route.dropoff}`,
    `Total Fare: ${formatRm(breakdown.totalFare)} ÷ ${breakdown.currentRiders} riders = ${formatRm(breakdown.perPersonCurrent)} each`,
    hostParticipant?.paymentHandle
      ? isPaymentQrImage(hostParticipant.paymentHandle)
        ? `Pay host (${hostParticipant.fullName}): Scan DuitNow / TnG QR in FairShare lobby`
        : `Pay host (${hostParticipant.fullName}): ${hostParticipant.paymentHandle}`
      : `Pay host: ${hostParticipant?.fullName ?? 'Ride Host'}`,
  ].join('\n');

  const grabRouteText = `Pickup: ${route.pickup} (${parsedMeeting.display})\nDropoff: ${route.dropoff}`;

  return (
    <div className="flex flex-col min-h-[100dvh]" style={{ backgroundColor: 'var(--bg-canvas)' }}>
      {/* Sticky Lobby Header */}
      <header
        className="sticky top-0 z-20 px-4 pt-3.5 pb-3 border-b backdrop-blur-md"
        style={{
          backgroundColor: 'color-mix(in srgb, var(--bg-surface) 92%, transparent)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to bus stops"
            className="w-9 h-9 rounded-full flex items-center justify-center border cursor-pointer shrink-0"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          <div className="min-w-0 flex-1 text-center">
            <div className="text-xs font-extrabold truncate flex items-center justify-center gap-1">
              <span className="truncate">{route.pickup}</span>
              <ArrowRight className="w-3 h-3 shrink-0" style={{ color: 'var(--brand)' }} />
              <span className="truncate">{route.dropoff}</span>
            </div>
            <div
              className="text-[11px] font-mono-num font-semibold"
              style={{ color: 'var(--text-muted)' }}
            >
              Code #{lobby.shortCode} · {displayParticipants.length}/{lobby.maxSeats} seats
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenQr}
            aria-label="Show join QR code"
            className="h-9 px-3 rounded-full flex items-center gap-1.5 text-xs font-extrabold cursor-pointer shrink-0"
            style={{
              backgroundColor: 'var(--brand-soft)',
              color: 'var(--brand)',
            }}
          >
            <QrCode className="w-3.5 h-3.5" />
            QR
          </button>
        </div>

        {/* Ride / Chat Sub-tabs */}
        <div
          className="grid grid-cols-2 p-1 rounded-2xl mt-3"
          style={{ backgroundColor: 'var(--bg-elevated)' }}
          role="tablist"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'ride'}
            onClick={() => setActiveTab('ride')}
            className="py-2 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
            style={
              activeTab === 'ride'
                ? { backgroundColor: 'var(--bg-surface)', color: 'var(--text-primary)' }
                : { color: 'var(--text-secondary)' }
            }
          >
            <Car className="w-3.5 h-3.5" />
            Ride & Fare Split
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'chat'}
            onClick={() => setActiveTab('chat')}
            className="py-2 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
            style={
              activeTab === 'chat'
                ? { backgroundColor: 'var(--bg-surface)', color: 'var(--text-primary)' }
                : { color: 'var(--text-secondary)' }
            }
          >
            <MessageCircle className="w-3.5 h-3.5" />
            Group Chat
            <span
              className="px-1.5 py-0.5 rounded-full text-[10px] font-mono-num"
              style={{
                backgroundColor: 'var(--brand-soft)',
                color: 'var(--brand)',
              }}
            >
              {displayMessages.length}
            </span>
          </button>
        </div>

        {/* Interactive Demo Co-Rider Switcher (test lobby & chat from another account) */}
        <div
          className="mt-2.5 px-2.5 py-2 rounded-2xl border flex items-center justify-between gap-2"
          style={{
            backgroundColor: asDemoRider ? 'var(--amber-soft)' : 'var(--bg-elevated)',
            borderColor: asDemoRider ? 'color-mix(in srgb, var(--amber) 35%, transparent)' : 'var(--border-subtle)',
          }}
        >
          {demoSandbox.rider ? (
            <>
              <div className="flex items-center gap-1 min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => setAsDemoRider(false)}
                  className="flex-1 py-1.5 px-2 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors truncate"
                  style={
                    !asDemoRider
                      ? { backgroundColor: 'var(--bg-surface)', color: 'var(--text-primary)' }
                      : { color: 'var(--text-secondary)' }
                  }
                >
                  <UserCheck className="w-3 h-3 shrink-0" />
                  <span className="truncate">You</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAsDemoRider(true)}
                  className="flex-1 py-1.5 px-2 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors truncate"
                  style={
                    asDemoRider
                      ? { backgroundColor: 'var(--brand)', color: 'var(--brand-text)' }
                      : { color: 'var(--text-secondary)' }
                  }
                >
                  <Users className="w-3 h-3 shrink-0" />
                  <span className="truncate">{demoSandbox.rider.fullName.split(' ')[0]} (Demo)</span>
                </button>
              </div>
              <button
                type="button"
                onClick={handleResetDemoSandbox}
                title="Clear demo co-rider"
                aria-label="Clear demo co-rider"
                className="w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer shrink-0 transition-colors hover:bg-black/5"
                style={{ color: 'var(--text-muted)' }}
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </>
          ) : (
            <>
              <div className="flex items-center gap-1.5 text-[11px] font-semibold min-w-0" style={{ color: 'var(--text-secondary)' }}>
                <Users className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--brand)' }} />
                <span className="truncate">Test chat &amp; lobby as another student</span>
              </div>
              <button
                type="button"
                onClick={handleStartDemoCoRider}
                className="px-2.5 py-1 rounded-xl text-[11px] font-extrabold cursor-pointer shrink-0 transition-transform active:scale-[0.97]"
                style={{
                  backgroundColor: 'var(--brand)',
                  color: 'var(--brand-text)',
                }}
              >
                Switch View
              </button>
            </>
          )}
        </div>
      </header>

      {feedback && (
        <div
          role="status"
          className="mx-4 mt-3 px-3.5 py-2.5 rounded-2xl text-xs font-bold flex items-center gap-2"
          style={{ backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }}
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {feedback}
        </div>
      )}

      {activeTab === 'ride' ? (
        <div className="p-4 pb-10 space-y-4">
          {/* Status Stepper */}
          <div
            className="rounded-3xl p-4 border"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="grid grid-cols-4 gap-1.5">
              {STEPS.map((s, idx) => {
                const done = idx <= stepIdx;
                return (
                  <div key={s.id} className="text-center space-y-1.5">
                    <div
                      className="h-1.5 rounded-full transition-colors"
                      style={{
                        backgroundColor: done ? 'var(--brand)' : 'var(--bg-elevated)',
                      }}
                    />
                    <span
                      className="text-[11px] font-bold block"
                      style={{
                        color: done ? 'var(--brand)' : 'var(--text-muted)',
                      }}
                    >
                      {s.label}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="mt-3 pt-3 border-t flex items-center justify-between gap-2 text-xs"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <MapPin className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--brand)' }} />
                <span className="truncate font-semibold">{parsedMeeting.display}</span>
                {parsedMeeting.lat !== undefined && parsedMeeting.lng !== undefined && (
                  <a
                    href={`https://www.google.com/maps/search/?api=1&query=${parsedMeeting.lat},${parsedMeeting.lng}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[11px] font-bold no-underline px-2 py-0.5 rounded-full shrink-0"
                    style={{
                      backgroundColor: 'var(--brand-soft)',
                      color: 'var(--brand)',
                    }}
                  >
                    Map
                  </a>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <span
                  className="text-[10px] font-extrabold px-2 py-0.5 rounded-full"
                  style={{ backgroundColor: provider.badgeBg, color: provider.badgeFg }}
                >
                  {provider.name}
                </span>
                {lobby.genderPreference === 'ladies_only' && (
                  <span
                    className="text-[10px] font-bold px-2 py-0.5 rounded-full"
                    style={{ backgroundColor: 'var(--rose-soft)', color: 'var(--rose)' }}
                  >
                    Ladies Only
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Interactive Route Map + Driver Plate & Live Tracking Dock */}
          <LobbyRouteMap lobby={lobby} sharedRide={latestSharedRide} />

          {/* Riders & Seat Tracker */}
          <section
            className="rounded-3xl p-4 border space-y-3"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-extrabold m-0">
                Riders ({displayParticipants.length}/{lobby.maxSeats})
              </h2>
              {myParticipant && lobby.status !== 'completed' && (
                <button
                  type="button"
                  onClick={handleToggleReady}
                  className="text-xs font-extrabold px-3 py-1.5 rounded-xl cursor-pointer transition-colors"
                  style={
                    myParticipant.isReady
                      ? { backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }
                      : { backgroundColor: 'var(--brand)', color: 'var(--brand-text)' }
                  }
                >
                  {myParticipant.isReady ? '✓ Ready at Stop' : 'Tap When Ready'}
                </button>
              )}
            </div>

            <div className="space-y-2">
              {displayParticipants.map((rider, i) => {
                const canTogglePaid =
                  isHost || rider.userId === effectiveUserId;
                return (
                  <div
                    key={rider.id}
                    className="rounded-2xl p-3 flex items-center justify-between gap-2.5"
                    style={{ backgroundColor: 'var(--bg-elevated)' }}
                  >
                    <button
                      type="button"
                      onClick={() => setInspectRider(rider)}
                      className="flex items-center gap-2.5 min-w-0 text-left bg-transparent border-0 p-0 cursor-pointer fs-focus-ring rounded-xl"
                      aria-label={`View ${rider.fullName}'s student details and contact`}
                    >
                      <RiderAvatar
                        fullName={rider.fullName}
                        avatarUrl={rider.avatarUrl}
                        isHost={rider.isHost}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-extrabold flex items-center gap-1.5 truncate">
                          <span className="truncate">
                            {rider.fullName}
                            {rider.userId === effectiveUserId ? ' (You)' : ''}
                          </span>
                          {rider.isHost && (
                            <span
                              className="text-[10px] font-bold px-1.5 py-0.5 rounded-md shrink-0"
                              style={{
                                backgroundColor: 'var(--brand-soft)',
                                color: 'var(--brand)',
                              }}
                            >
                              Booker
                            </span>
                          )}
                          {demoSandbox.rider && rider.userId === demoSandbox.rider.userId && (
                            <span
                              className="text-[10px] font-bold px-1.5 py-0.5 rounded-md shrink-0"
                              style={{
                                backgroundColor: 'var(--amber-soft)',
                                color: 'var(--amber)',
                              }}
                            >
                              Demo
                            </span>
                          )}
                        </div>
                        <div
                          className="text-[11px] font-mono-num flex items-center gap-1"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          <ShieldCheck
                            className="w-3 h-3"
                            style={{ color: 'var(--brand)' }}
                          />
                          {rider.tpNumber} · Seat #{i + 1}
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {rider.isReady && (
                        <span
                          className="text-[10px] font-bold px-2 py-1 rounded-lg"
                          style={{
                            backgroundColor: 'var(--brand-soft)',
                            color: 'var(--brand)',
                          }}
                        >
                          Ready
                        </span>
                      )}

                      {!rider.isHost && (
                        <button
                          type="button"
                          disabled={
                            !canTogglePaid &&
                            !(rider.hasPaid && isFareScreenshotImage(rider.paymentReceiptUrl))
                          }
                          onClick={() => handleTogglePaid(rider)}
                          className="text-[10px] font-extrabold px-2.5 py-1 rounded-lg border inline-flex items-center gap-1 cursor-pointer disabled:cursor-default fs-focus-ring"
                          style={
                            rider.hasPaid
                              ? {
                                  backgroundColor: 'var(--brand)',
                                  color: 'var(--brand-text)',
                                  borderColor: 'var(--brand)',
                                }
                              : rider.userId === effectiveUserId
                                ? {
                                    backgroundColor: 'var(--amber-soft)',
                                    color: 'var(--amber)',
                                    borderColor: 'color-mix(in srgb, var(--amber) 35%, transparent)',
                                  }
                                : {
                                    backgroundColor: 'var(--bg-surface)',
                                    color: 'var(--amber)',
                                    borderColor: 'var(--border-subtle)',
                                  }
                          }
                        >
                          {rider.hasPaid ? (
                            isFareScreenshotImage(rider.paymentReceiptUrl) ? (
                              <>
                                <Receipt className="w-3 h-3" aria-hidden="true" />
                                <span>Paid · Receipt</span>
                              </>
                            ) : (
                              <span>Paid ✓</span>
                            )
                          ) : rider.userId === effectiveUserId ? (
                            <>
                              <Receipt className="w-3 h-3" aria-hidden="true" />
                              <span>Upload Receipt</span>
                            </>
                          ) : (
                            <span>Unpaid</span>
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

              {Array.from({ length: seatsLeft }).map((_, idx) => (
                <div
                  key={`open-slot-${idx}`}
                  className="rounded-2xl p-3 border border-dashed flex items-center justify-between text-xs"
                  style={{
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-muted)',
                  }}
                >
                  <span>Seat #{displayParticipants.length + idx + 1} — Open for APU student</span>
                  <button
                    type="button"
                    onClick={onOpenQr}
                    className="font-bold cursor-pointer"
                    style={{ color: 'var(--brand)' }}
                  >
                    Show QR
                  </button>
                </div>
              ))}
            </div>

            {/* Demo simulator button */}
            {isDemo && seatsLeft > 0 && ['open', 'ready'].includes(lobby.status) && (
              <button
                type="button"
                disabled={simulating}
                onClick={handleSimulateJoin}
                className="w-full py-2.5 px-3 rounded-2xl text-xs font-bold border border-dashed flex items-center justify-center gap-1.5 cursor-pointer"
                style={{
                  borderColor: 'var(--brand)',
                  color: 'var(--brand)',
                  backgroundColor: 'var(--brand-soft)',
                }}
              >
                <UserPlus className="w-3.5 h-3.5" />
                {simulating
                  ? 'Matching rider...'
                  : 'Demo: Simulate APU Student Joining Seat'}
              </button>
            )}
          </section>

          {/* Smart Fare Splitter & DuitNow Card */}
          <section
            className="rounded-3xl p-4 border space-y-3"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-extrabold m-0 flex items-center gap-1.5">
                <Wallet className="w-4 h-4" style={{ color: 'var(--brand)' }} />
                Fair Fare Split
              </h2>
              <span
                className="text-[11px] font-bold px-2.5 py-0.5 rounded-full"
                style={{ backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }}
              >
                {lobby.actualFareRm ? `Actual ${provider.name} Fare` : 'Estimated Fare'}
              </span>
            </div>

            <div
              className="rounded-2xl p-4 flex items-center justify-between gap-3"
              style={{ backgroundColor: 'var(--bg-elevated)' }}
            >
              <div>
                <div className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                  Each rider pays ({breakdown.currentRiders}{' '}
                  {breakdown.currentRiders === 1 ? 'person' : 'people'})
                </div>
                <div
                  className="text-2xl font-black font-mono-num mt-0.5"
                  style={{ color: 'var(--brand)' }}
                >
                  {formatRm(breakdown.perPersonCurrent)}
                </div>
                <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  Total {formatRm(breakdown.totalFare)} · Save{' '}
                  <strong className="font-mono-num">
                    {formatRm(breakdown.savingsCurrent)}
                  </strong>{' '}
                  vs solo
                </div>
              </div>

              {seatsLeft > 0 && (
                <div className="text-right shrink-0">
                  <div className="text-[10px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                    If {lobby.maxSeats}/{lobby.maxSeats} full
                  </div>
                  <div className="text-base font-extrabold font-mono-num">
                    {formatRm(breakdown.perPersonFull)}
                  </div>
                </div>
              )}
            </div>

            {/* Verified Fare Screenshot Proof (EVERY rider in lobby can inspect & upload a fresh fare screenshot to update live) */}
            <div
              className="rounded-2xl p-3 border space-y-2.5"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {isFareScreenshotImage(lobby.fareScreenshotUrl) ? (
                    <button
                      type="button"
                      onClick={() => setFareProofOpen(true)}
                      aria-label={`View full ${provider.name} fare screenshot`}
                      className="w-11 h-14 p-0.5 rounded-xl bg-white border shrink-0 cursor-pointer fs-focus-ring overflow-hidden"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <img
                        src={lobby.fareScreenshotUrl}
                        alt={`${provider.name} fare screenshot proof`}
                        className="w-full h-full object-cover rounded-lg block"
                      />
                    </button>
                  ) : (
                    <div
                      className="w-11 h-14 rounded-xl border shrink-0 flex items-center justify-center"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      <Receipt className="w-4 h-4" style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div
                      className="text-[10px] font-bold uppercase tracking-wider flex items-center gap-1"
                      style={{ color: 'var(--brand)' }}
                    >
                      <Receipt className="w-3 h-3 shrink-0" aria-hidden="true" />
                      {isFareScreenshotImage(lobby.fareScreenshotUrl)
                        ? 'Verified Fare Proof'
                        : 'No Fare Proof Yet'}
                    </div>
                    <div className="text-xs font-extrabold mt-0.5 truncate">
                      {provider.name} · {formatRm(breakdown.baseFare)}
                    </div>
                    <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      {lobby.status !== 'completed' && lobby.status !== 'cancelled'
                        ? 'Check fare or upload a fresh screenshot to update'
                        : 'Tap View to inspect fare proof'}
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {isFareScreenshotImage(lobby.fareScreenshotUrl) && (
                  <button
                    type="button"
                    onClick={() => setFareProofOpen(true)}
                    className={`py-2 px-3 rounded-xl text-[11px] font-extrabold border cursor-pointer fs-focus-ring ${
                      lobby.status === 'completed' || lobby.status === 'cancelled' || !myParticipant
                        ? 'col-span-2'
                        : ''
                    }`}
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    View Screenshot
                  </button>
                )}

                {myParticipant && lobby.status !== 'completed' && lobby.status !== 'cancelled' && (
                  <label
                    htmlFor={fareProofInputId}
                    className={`fs-file-trigger py-2 px-3 rounded-xl text-[11px] font-extrabold border inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                      !isFareScreenshotImage(lobby.fareScreenshotUrl) ? 'col-span-2' : ''
                    }`}
                    style={{
                      backgroundColor: 'var(--brand-soft)',
                      borderColor: 'color-mix(in srgb, var(--brand) 28%, transparent)',
                      color: 'var(--brand)',
                    }}
                  >
                    <input
                      id={fareProofInputId}
                      type="file"
                      accept="image/*"
                      onChange={handleUploadFareProof}
                      disabled={uploadingFareProof}
                      className="visually-hidden"
                    />
                    {uploadingFareProof ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        <span>Checking...</span>
                      </>
                    ) : (
                      <>
                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Update Fare</span>
                      </>
                    )}
                  </label>
                )}
              </div>
            </div>

            {/* Booker's DuitNow / TnG Payment QR (or legacy text handle) */}
            {hostParticipant?.paymentHandle && (
              isPaymentQrImage(hostParticipant.paymentHandle) ? (
                <div
                  className="rounded-2xl p-3.5 border flex items-center justify-between gap-3"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() => setPayQrOpen(true)}
                      aria-label={`Enlarge payment QR for ${hostParticipant.fullName}`}
                      className="w-16 h-16 p-1 rounded-xl bg-white border shrink-0 cursor-pointer fs-focus-ring"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <img
                        src={hostParticipant.paymentHandle}
                        alt={`${hostParticipant.fullName}'s DuitNow / Touch 'n Go QR`}
                        className="w-full h-full object-contain rounded-lg block"
                      />
                    </button>
                    <div className="min-w-0">
                      <div
                        className="text-[10px] font-bold uppercase tracking-wider"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        Pay Booker ({hostParticipant.fullName})
                      </div>
                      <div className="text-xs font-extrabold mt-0.5">
                        DuitNow / TnG Payment QR
                      </div>
                      <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                        Scan to pay{' '}
                        <strong className="font-mono-num" style={{ color: 'var(--brand)' }}>
                          {formatRm(breakdown.perPersonCurrent)}
                        </strong>
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPayQrOpen(true)}
                    className="px-3 py-2 rounded-xl text-[11px] font-extrabold flex items-center gap-1 cursor-pointer shrink-0"
                    style={{
                      backgroundColor: 'var(--brand-soft)',
                      color: 'var(--brand)',
                    }}
                  >
                    <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                    Scan QR
                  </button>
                </div>
              ) : (
                <div
                  className="rounded-2xl px-3.5 py-2.5 border flex items-center justify-between gap-2"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                      Pay Booker ({hostParticipant.fullName})
                    </div>
                    <div className="text-xs font-extrabold font-mono-num truncate">
                      {hostParticipant.paymentHandle}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText('pay', hostParticipant.paymentHandle)}
                    className="px-2.5 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {copiedField === 'pay' ? (
                      <>
                        <Check className="w-3.5 h-3.5" style={{ color: 'var(--brand)' }} />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
              )
            )}

            <button
              type="button"
              onClick={() => copyText('split', splitSummaryText)}
              className="w-full py-2.5 px-3 rounded-2xl text-xs font-bold border flex items-center justify-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              {copiedField === 'split' ? (
                <>
                  <Check className="w-3.5 h-3.5" style={{ color: 'var(--brand)' }} />
                  Split Summary Copied!
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy Fair-Split Summary
                </>
              )}
            </button>
          </section>

          {/* Ride Handoff & Host Controls */}
          <section
            className="rounded-3xl p-4 border flex flex-col gap-3"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <h2 className="text-sm font-extrabold m-0 flex items-center gap-1.5">
              <Sparkles className="w-4 h-4" style={{ color: 'var(--brand)' }} />
              {provider.name} Booking Handoff
            </h2>

            <div className="grid grid-cols-2 gap-2">
              <a
                href={bookingLink.href}
                target={bookingLink.isExternalWeb ? '_blank' : undefined}
                rel={bookingLink.isExternalWeb ? 'noreferrer' : undefined}
                className="py-3 px-3 rounded-2xl text-xs font-extrabold flex items-center justify-center gap-1.5 no-underline"
                style={{
                  backgroundColor: 'var(--brand)',
                  color: 'var(--brand-text)',
                }}
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open {provider.name} App
              </a>
              <button
                type="button"
                onClick={() => copyText('route', grabRouteText)}
                className="py-3 px-3 rounded-2xl text-xs font-extrabold border flex items-center justify-center gap-1.5 cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                {copiedField === 'route' ? (
                  <>
                    <Check className="w-3.5 h-3.5" style={{ color: 'var(--brand)' }} />
                    Copied!
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy Route
                  </>
                )}
              </button>
            </div>

            {/* Host-only booking screenshot upload, plate & status controls */}
            {isHost && lobby.status !== 'completed' && (
              <div
                className="pt-3 mt-1 border-t space-y-3"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="text-xs font-bold" style={{ color: 'var(--text-secondary)' }}>
                  Host Controls — Upload Booking Screenshot
                </div>

                {/* Primary Booking Screenshot Upload (auto-reads plate, car model, app & updated fare) */}
                <label
                  htmlFor={bookingProofInputId}
                  className="fs-file-trigger w-full py-3 px-3.5 rounded-2xl border border-dashed flex items-center justify-center gap-2.5 cursor-pointer transition-colors"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <input
                    id={bookingProofInputId}
                    type="file"
                    accept="image/*"
                    onChange={handleUploadBookingProof}
                    disabled={uploadingBookingProof}
                    className="visually-hidden"
                  />
                  {uploadingBookingProof ? (
                    <>
                      <Loader2
                        className="w-4 h-4 animate-spin shrink-0"
                        style={{ color: 'var(--brand)' }}
                        aria-hidden="true"
                      />
                      <span className="text-xs font-bold">
                        Scanning plate, car model & updated fare...
                      </span>
                    </>
                  ) : (
                    <>
                      <ImagePlus
                        className="w-4 h-4 shrink-0"
                        style={{ color: 'var(--brand)' }}
                        aria-hidden="true"
                      />
                      <div className="text-left">
                        <div className="text-xs font-extrabold leading-tight">
                          Upload {provider.name} Booking / Fare Screenshot
                        </div>
                        <div className="text-[10.5px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                          Auto-fills plate, car model & updates locked fare (&lt;10 mins)
                        </div>
                      </div>
                    </>
                  )}
                </label>

                {/* Compact verification check result when a screenshot was just scanned */}
                {proofAnalysis && (
                  <div
                    className="rounded-2xl p-3 border space-y-2"
                    style={{
                      backgroundColor: proofAnalysis.ok
                        ? 'var(--bg-surface)'
                        : 'color-mix(in srgb, var(--danger-soft) 28%, var(--bg-surface))',
                      borderColor: proofAnalysis.ok
                        ? 'color-mix(in srgb, var(--brand) 30%, transparent)'
                        : 'color-mix(in srgb, var(--danger) 30%, transparent)',
                    }}
                  >
                    <div
                      className="text-xs font-extrabold flex items-center gap-1.5"
                      style={{ color: proofAnalysis.ok ? 'var(--brand)' : 'var(--danger)' }}
                    >
                      {proofAnalysis.ok ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      )}
                      <span className="truncate">{proofAnalysis.summary}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {proofAnalysis.checks.map((c) => (
                        <div
                          key={c.id}
                          className="rounded-xl px-2 py-1 flex items-center gap-1.5 text-[10.5px] font-bold min-w-0"
                          style={{
                            backgroundColor: c.passed
                              ? 'var(--brand-soft)'
                              : 'var(--danger-soft)',
                            color: c.passed ? 'var(--brand)' : 'var(--danger)',
                          }}
                        >
                          <span aria-hidden="true">{c.passed ? '✓' : '✕'}</span>
                          <span className="truncate">{c.detail}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Paste Grab / Bolt "Share My Ride" link or message */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="share-ride-link"
                    className="flex items-center gap-1 text-[11px] font-bold"
                  >
                    <Link2 className="w-3 h-3" style={{ color: 'var(--brand)' }} aria-hidden="true" />
                    Paste “Share My Ride” Link (Optional)
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      id="share-ride-link"
                      type="text"
                      value={shareLinkInput}
                      onChange={(e) => setShareLinkInput(e.target.value)}
                      placeholder="Paste Grab/Bolt share text or link..."
                      className="fs-input flex-1 text-xs"
                    />
                    <button
                      type="button"
                      disabled={!shareLinkInput.trim() || sharingLiveLink}
                      onClick={() => void handleShareLiveRideLink()}
                      className="px-3.5 rounded-xl text-xs font-extrabold border-0 cursor-pointer shrink-0 disabled:opacity-50 fs-focus-ring"
                      style={{
                        backgroundColor: 'var(--brand)',
                        color: 'var(--brand-text)',
                      }}
                    >
                      {sharingLiveLink ? '...' : 'Share'}
                    </button>
                  </div>
                </div>

                <div>
                  <span className="block text-[11px] font-bold mb-1">Ride App Used</span>
                  <div className="grid grid-cols-4 gap-1.5">
                    {RIDE_PROVIDERS.map((p) => {
                      const active = providerInput === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setProviderInput(p.id)}
                          className="py-1.5 px-1 rounded-xl text-[10.5px] font-extrabold border cursor-pointer truncate fs-focus-ring"
                          style={
                            active
                              ? {
                                  backgroundColor: p.badgeBg,
                                  color: p.badgeFg,
                                  borderColor: p.accent,
                                }
                              : {
                                  backgroundColor: 'var(--bg-elevated)',
                                  color: 'var(--text-secondary)',
                                  borderColor: 'transparent',
                                }
                          }
                        >
                          {p.shortName}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <span className="flex items-center gap-1 text-[11px] font-bold mb-1">
                      <Lock className="w-3 h-3" style={{ color: 'var(--brand)' }} aria-hidden="true" />
                      Verified Fare (RM)
                    </span>
                    <div
                      className="fs-input font-mono-num flex items-center justify-between"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        color: 'var(--text-primary)',
                        opacity: 0.9,
                      }}
                      title="Locked from verified fare screenshot. Upload a new screenshot to update."
                    >
                      <span className="font-bold">
                        RM {Number(fareInput || lobby.estimatedFareRm).toFixed(2)}
                      </span>
                      <span
                        className="text-[10px] font-bold"
                        style={{ color: 'var(--brand)' }}
                      >
                        Locked
                      </span>
                    </div>
                  </div>
                  <div>
                    <label htmlFor="fare-toll" className="block text-[11px] font-bold mb-1">
                      Toll (RM)
                    </label>
                    <input
                      id="fare-toll"
                      type="number"
                      min="0"
                      step="0.1"
                      value={tollInput}
                      onChange={(e) => setTollInput(e.target.value)}
                      className="fs-input font-mono-num"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="grab-plate" className="block text-[11px] font-bold mb-1">
                      Car Plate No.
                    </label>
                    <input
                      id="grab-plate"
                      type="text"
                      placeholder="Auto from screenshot"
                      value={plateInput}
                      onChange={(e) => setPlateInput(e.target.value.toUpperCase())}
                      className="fs-input font-mono-num uppercase"
                    />
                  </div>
                  <div>
                    <label htmlFor="grab-car" className="block text-[11px] font-bold mb-1">
                      Car Color & Model
                    </label>
                    <input
                      id="grab-car"
                      type="text"
                      placeholder="Auto from screenshot"
                      value={carInput}
                      onChange={(e) => setCarInput(e.target.value)}
                      className="fs-input"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={savingBooking}
                    onClick={() => handleSaveBookingDetails()}
                    className="py-2.5 px-3 rounded-2xl text-xs font-extrabold border cursor-pointer"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    Save Details
                  </button>

                  {lobby.status === 'open' || lobby.status === 'ready' ? (
                    <button
                      type="button"
                      disabled={savingBooking}
                      onClick={() => handleSaveBookingDetails('booked')}
                      className="py-2.5 px-3 rounded-2xl text-xs font-extrabold cursor-pointer"
                      style={{
                        backgroundColor: 'var(--brand)',
                        color: 'var(--brand-text)',
                      }}
                    >
                      Mark {getRideProvider(providerInput).name} Booked
                    </button>
                  ) : lobby.status === 'booked' ? (
                    <button
                      type="button"
                      disabled={savingBooking}
                      onClick={() => handleSaveBookingDetails('on_the_way')}
                      className="py-2.5 px-3 rounded-2xl text-xs font-extrabold cursor-pointer"
                      style={{
                        backgroundColor: 'var(--brand)',
                        color: 'var(--brand-text)',
                      }}
                    >
                      We’re On the Way
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={savingBooking}
                      onClick={() => handleSaveBookingDetails('completed')}
                      className="py-2.5 px-3 rounded-2xl text-xs font-extrabold cursor-pointer"
                      style={{
                        backgroundColor: 'var(--brand)',
                        color: 'var(--brand-text)',
                      }}
                    >
                      Arrived & Complete
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* Leave / Cancel button */}
          {lobby.status !== 'completed' && (
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={handleLeave}
                className="w-full py-3 rounded-2xl text-xs font-bold flex items-center justify-center gap-1.5 border cursor-pointer fs-focus-ring"
                style={{
                  backgroundColor: 'var(--danger-soft)',
                  borderColor: 'transparent',
                  color: 'var(--danger)',
                }}
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                {isHost && !nextHostCandidate ? 'Cancel Ride Lobby' : 'Leave Ride Lobby'}
              </button>
              {isHost && nextHostCandidate && (
                <p
                  className="text-[11px] text-center m-0"
                  style={{ color: 'var(--text-muted)' }}
                >
                  Other riders have joined — leaving will transfer host to{' '}
                  <strong style={{ color: 'var(--text-secondary)' }}>
                    {nextHostCandidate.fullName}
                  </strong>
                  .
                </p>
              )}
            </div>
          )}
        </div>
      ) : (
        /* Group Chat Panel */
        <div className="flex-1 flex flex-col justify-between">
          <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
            {displayMessages.map((m) => {
              const isMine = m.userId === effectiveUserId;
              if (m.isSystem) {
                return (
                  <div key={m.id} className="text-center">
                    <span
                      className="inline-block text-[11px] font-semibold px-3 py-1.5 rounded-full"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      {m.body}
                    </span>
                  </div>
                );
              }
              const sharedInMsg = parseSharedRideText(m.body, false);
              if (sharedInMsg) {
                const msgProvider = getRideProvider(sharedInMsg.provider ?? lobby.rideProvider);
                return (
                  <div
                    key={m.id}
                    className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                  >
                    <span
                      className="text-[10px] font-bold mb-1 px-1"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {isMine ? 'You' : m.senderName} · {timeAgo(m.createdAt)}
                    </span>
                    <div
                      className="max-w-[88%] w-[265px] rounded-2xl p-3 border space-y-2.5 shadow-sm"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'color-mix(in srgb, var(--brand) 35%, transparent)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="inline-flex items-center gap-1.5 text-[10.5px] font-extrabold px-2 py-0.5 rounded-full"
                          style={{
                            backgroundColor: 'var(--brand-soft)',
                            color: 'var(--brand)',
                          }}
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full animate-pulse"
                            style={{ backgroundColor: 'var(--brand)' }}
                          />
                          LIVE {msgProvider.name.toUpperCase()} RIDE
                        </span>
                        {sharedInMsg.plate && (
                          <span className="text-xs font-black font-mono-num">
                            {sharedInMsg.plate}
                          </span>
                        )}
                      </div>
                      <a
                        href={sharedInMsg.trackingUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="w-full py-2 px-3 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 no-underline"
                        style={{
                          backgroundColor: 'var(--brand)',
                          color: 'var(--brand-text)',
                        }}
                      >
                        <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Track Live Route & ETA</span>
                        <ExternalLink className="w-3 h-3 opacity-85" aria-hidden="true" />
                      </a>
                    </div>
                  </div>
                );
              }
              return (
                <div
                  key={m.id}
                  className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                >
                  <span
                    className="text-[10px] font-bold mb-1 px-1"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {isMine ? 'You' : m.senderName} · {timeAgo(m.createdAt)}
                  </span>
                  <div
                    className="max-w-[82%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed"
                    style={
                      isMine
                        ? {
                            backgroundColor: 'var(--brand)',
                            color: 'var(--brand-text)',
                            borderBottomRightRadius: '0.35rem',
                          }
                        : {
                            backgroundColor: 'var(--bg-surface)',
                            color: 'var(--text-primary)',
                            border: '1px solid var(--border-subtle)',
                            borderBottomLeftRadius: '0.35rem',
                          }
                    }
                  >
                    {m.body}
                  </div>
                </div>
              );
            })}
            <div ref={chatEndRef} />
          </div>

          {/* Quick-tap bus stop chips + chat composer */}
          <div
            className="sticky bottom-0 border-t px-4 pt-2.5 pb-safe space-y-2.5"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
              {QUICK_CHAT_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  disabled={sendingMsg}
                  onClick={() => handleSendChat(undefined, chip)}
                  className="shrink-0 px-3 py-1.5 rounded-full text-[11px] font-semibold border cursor-pointer"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  {chip}
                </button>
              ))}
            </div>

            <form onSubmit={handleSendChat} className="flex items-center gap-2 pb-1">
              <input
                type="text"
                placeholder={
                  asDemoRider && demoSandbox.rider
                    ? `Message as ${demoSandbox.rider.fullName.split(' ')[0]} (Demo)...`
                    : 'Message your Grab group...'
                }
                value={chatText}
                onChange={(e) => setChatText(e.target.value)}
                aria-label="Chat message"
                className="fs-input flex-1"
              />
              <button
                type="submit"
                disabled={sendingMsg || !chatText.trim()}
                aria-label="Send message"
                className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-45"
                style={{
                  backgroundColor: 'var(--brand)',
                  color: 'var(--brand-text)',
                }}
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Enlarged Booker Payment QR Modal */}
      {hostParticipant && isPaymentQrImage(hostParticipant.paymentHandle) && (
        <ModalDialog
          open={payQrOpen}
          onClose={() => setPayQrOpen(false)}
          title={`Pay ${hostParticipant.fullName}`}
          subtitle={`Scan with DuitNow, MAE, or Touch 'n Go eWallet · ${formatRm(breakdown.perPersonCurrent)}/pax`}
        >
          <div className="flex flex-col items-center gap-4 text-center">
            <div
              className="p-3 rounded-3xl bg-white border shadow-sm"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <img
                src={hostParticipant.paymentHandle}
                alt={`${hostParticipant.fullName}'s DuitNow / Touch 'n Go payment QR`}
                className="w-64 h-64 object-contain rounded-2xl block"
              />
            </div>

            <div
              className="w-full rounded-2xl p-3 flex items-center justify-between text-xs"
              style={{ backgroundColor: 'var(--bg-elevated)' }}
            >
              <span style={{ color: 'var(--text-secondary)' }}>Your share</span>
              <span className="text-base font-black font-mono-num" style={{ color: 'var(--brand)' }}>
                {formatRm(breakdown.perPersonCurrent)}
              </span>
            </div>

            <a
              href={hostParticipant.paymentHandle}
              download={`FairShare-QR-${hostParticipant.tpNumber}.jpg`}
              className="w-full py-2.5 px-4 rounded-2xl text-xs font-extrabold border flex items-center justify-center gap-1.5 no-underline"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Save QR to Gallery (for MAE / TnG scan)
            </a>

            {!isHost && myParticipant && !myParticipant.hasPaid && (
              <button
                type="button"
                onClick={() => {
                  setPayQrOpen(false);
                  setReceiptAnalysis(null);
                  setReceiptTargetRider(myParticipant);
                }}
                className="w-full py-3 px-4 rounded-2xl text-xs font-extrabold border-0 flex items-center justify-center gap-1.5 cursor-pointer fs-focus-ring"
                style={{
                  backgroundColor: 'var(--brand)',
                  color: 'var(--brand-text)',
                }}
              >
                <Receipt className="w-4 h-4" aria-hidden="true" />
                <span>I’ve Paid — Upload Payment Receipt</span>
              </button>
            )}

            <p className="text-xs m-0 leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              Once you’ve transferred, upload your DuitNow / TnG / bank receipt screenshot to mark
              yourself as <strong>Paid</strong>.
            </p>
          </div>
        </ModalDialog>
      )}

      {/* Verified Rider Face Photo & Contact Modal */}
      {inspectRider && (
        <ModalDialog
          open={Boolean(inspectRider)}
          onClose={() => setInspectRider(null)}
          title={inspectRider.fullName}
          subtitle={`${inspectRider.tpNumber} · ${inspectRider.isHost ? 'Ride Booker / Host' : 'Verified APU Co-Rider'}`}
        >
          <div className="flex flex-col items-center gap-4 text-center">
            <RiderAvatar
              fullName={inspectRider.fullName}
              isHost={inspectRider.isHost}
              size="lg"
              className="border shadow-sm"
            />

            <div className="flex items-center gap-2 flex-wrap justify-center">
              <span
                className="inline-flex items-center gap-1 text-xs font-bold px-3 py-1 rounded-full"
                style={{ backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }}
              >
                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                Verified {inspectRider.tpNumber}
              </span>
              {inspectRider.isReady && (
                <span
                  className="text-xs font-bold px-3 py-1 rounded-full"
                  style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
                >
                  Ready at Stop
                </span>
              )}
            </div>

            {isValidMalaysiaPhone(inspectRider.phoneNumber) &&
              inspectRider.userId !== effectiveUserId && (
                <div className="w-full space-y-2">
                  <div className="text-xs font-mono-num font-bold" style={{ color: 'var(--text-secondary)' }}>
                    {formatMalaysiaPhone(inspectRider.phoneNumber)}
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <a
                      href={buildWhatsAppLink(
                        inspectRider.phoneNumber,
                        `Hi ${inspectRider.fullName.split(' ')[0]}, I'm in your FairShare Grab lobby #${lobby.shortCode}!`
                      )}
                      target="_blank"
                      rel="noreferrer"
                      className="py-2.5 px-3 rounded-2xl text-xs font-extrabold flex items-center justify-center gap-1.5 no-underline"
                      style={{
                        backgroundColor: 'var(--brand)',
                        color: 'var(--brand-text)',
                      }}
                    >
                      <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                      WhatsApp
                    </a>
                    <a
                      href={`tel:${inspectRider.phoneNumber.replace(/[^+\d]/g, '')}`}
                      className="py-2.5 px-3 rounded-2xl text-xs font-extrabold border flex items-center justify-center gap-1.5 no-underline"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <Phone className="w-3.5 h-3.5" aria-hidden="true" />
                      Call
                    </a>
                  </div>
                </div>
              )}
          </div>
        </ModalDialog>
      )}

      {/* Full-Size Fare Screenshot Lightbox */}
      {isFareScreenshotImage(lobby.fareScreenshotUrl) && (
        <ModalDialog
          open={fareProofOpen}
          onClose={() => setFareProofOpen(false)}
          title={`${provider.name} Fare Screenshot`}
          subtitle={`Total ${formatRm(breakdown.totalFare)} · ${formatRm(breakdown.perPersonCurrent)} / rider`}
        >
          <div className="flex flex-col items-center gap-3">
            <img
              src={lobby.fareScreenshotUrl}
              alt={`Full ${provider.name} app fare screenshot`}
              className="w-full max-h-[60dvh] object-contain rounded-2xl border block"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-elevated)',
              }}
            />
            {myParticipant && lobby.status !== 'completed' && lobby.status !== 'cancelled' && (
              <label
                htmlFor={fareProofInputId}
                className="fs-file-trigger w-full py-2.5 px-4 rounded-2xl text-xs font-extrabold border inline-flex items-center justify-center gap-1.5 cursor-pointer"
                style={{
                  backgroundColor: 'var(--brand-soft)',
                  borderColor: 'color-mix(in srgb, var(--brand) 30%, transparent)',
                  color: 'var(--brand)',
                }}
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {uploadingFareProof
                    ? 'Verifying new fare...'
                    : 'Upload New Fare Screenshot to Update'}
                </span>
              </label>
            )}
            <p className="text-[11px] text-center m-0" style={{ color: 'var(--text-muted)' }}>
              Uploaded by host ({hostParticipant?.fullName ?? 'Ride Host'}) for transparent fare splitting.
            </p>
          </div>
        </ModalDialog>
      )}

      {/* Required Payment Receipt Upload Modal */}
      {receiptTargetRider && (
        <ModalDialog
          open={Boolean(receiptTargetRider)}
          onClose={() => {
            if (!uploadingReceipt) {
              setReceiptTargetRider(null);
              setReceiptAnalysis(null);
            }
          }}
          title="Upload Payment Receipt"
          subtitle={`Confirm ${formatRm(breakdown.perPersonCurrent)} transfer to ${hostParticipant?.fullName ?? 'Ride Booker'}`}
        >
          <div className="space-y-4">
            <div
              className="rounded-2xl p-3.5 border flex items-center justify-between gap-2"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div>
                <div className="text-[11px] font-bold" style={{ color: 'var(--text-muted)' }}>
                  Your Fair Share
                </div>
                <div className="text-xs font-semibold mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  Pay to {hostParticipant?.fullName ?? 'Host'}
                </div>
              </div>
              <div
                className="text-lg font-black font-mono-num"
                style={{ color: 'var(--brand)' }}
              >
                {formatRm(breakdown.perPersonCurrent)}
              </div>
            </div>

            {uploadingReceipt ? (
              <div
                role="status"
                aria-live="polite"
                className="rounded-2xl p-5 border flex items-center justify-center gap-2 text-xs font-bold"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                <Loader2
                  className="w-4 h-4 animate-spin"
                  style={{ color: 'var(--brand)' }}
                  aria-hidden="true"
                />
                <span>Verifying payment receipt & RM amount...</span>
              </div>
            ) : (
              <>
                {receiptAnalysis && !receiptAnalysis.ok && (
                  <div
                    className="rounded-2xl p-3.5 border space-y-3"
                    style={{
                      backgroundColor:
                        'color-mix(in srgb, var(--danger-soft) 28%, var(--bg-surface))',
                      borderColor: 'color-mix(in srgb, var(--danger) 30%, transparent)',
                    }}
                  >
                    <div className="flex items-center gap-3">
                      {receiptAnalysis.previewUrl && (
                        <img
                          src={receiptAnalysis.previewUrl}
                          alt="Uploaded payment receipt preview"
                          className="w-11 h-14 object-cover rounded-xl border shrink-0 block"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        />
                      )}
                      <div className="min-w-0">
                        <div
                          className="text-[13px] font-extrabold flex items-center gap-1.5"
                          style={{ color: 'var(--danger)' }}
                        >
                          <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>{receiptAnalysis.summary}</span>
                        </div>
                        <p
                          className="text-[11px] mt-1 m-0 leading-snug"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {receiptAnalysis.reason}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      {receiptAnalysis.checks.map((c) => (
                        <div
                          key={c.id}
                          className="rounded-xl px-2 py-1.5 flex items-center gap-1 text-[10.5px] font-bold min-w-0"
                          style={{
                            backgroundColor: c.passed
                              ? 'var(--brand-soft)'
                              : 'var(--danger-soft)',
                            color: c.passed ? 'var(--brand)' : 'var(--danger)',
                          }}
                        >
                          <span aria-hidden="true">{c.passed ? '✓' : '✕'}</span>
                          <span className="truncate">{c.detail}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <label
                  htmlFor={receiptInputId}
                  className="fs-file-trigger w-full py-4 px-4 rounded-2xl border border-dashed flex flex-col items-center justify-center gap-2 text-center cursor-pointer"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <input
                    id={receiptInputId}
                    type="file"
                    accept="image/*"
                    onChange={handleUploadPaymentReceipt}
                    disabled={uploadingReceipt}
                    className="visually-hidden"
                  />
                  <div
                    className="w-10 h-10 rounded-xl flex items-center justify-center"
                    style={{ backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }}
                  >
                    <Receipt className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div>
                    <div className="text-xs font-extrabold">
                      {receiptAnalysis && !receiptAnalysis.ok
                        ? 'Upload a Valid Payment Receipt'
                        : 'Upload DuitNow / TnG / Bank Receipt *'}
                    </div>
                    <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      Screenshot must show RM {breakdown.perPersonCurrent.toFixed(2)} transfer success
                    </div>
                  </div>
                </label>
              </>
            )}
          </div>
        </ModalDialog>
      )}

      {/* Payment Receipt Proof Lightbox Viewer */}
      {viewReceiptRider && isFareScreenshotImage(viewReceiptRider.paymentReceiptUrl) && (
        <ModalDialog
          open={Boolean(viewReceiptRider)}
          onClose={() => setViewReceiptRider(null)}
          title={`${viewReceiptRider.fullName}’s Receipt`}
          subtitle={`Verified payment proof · ${formatRm(breakdown.perPersonCurrent)} share`}
        >
          <div className="flex flex-col items-center gap-3">
            <img
              src={viewReceiptRider.paymentReceiptUrl}
              alt={`${viewReceiptRider.fullName}'s payment receipt`}
              className="w-full max-h-[62dvh] object-contain rounded-2xl border block"
              style={{
                borderColor: 'var(--border-subtle)',
                backgroundColor: 'var(--bg-elevated)',
              }}
            />
            {isHost && (
              <button
                type="button"
                onClick={() => void handleMarkUnpaidFromViewer(viewReceiptRider)}
                className="w-full py-2.5 px-4 rounded-2xl text-xs font-extrabold border-0 cursor-pointer fs-focus-ring"
                style={{
                  backgroundColor: 'var(--danger-soft)',
                  color: 'var(--danger)',
                }}
              >
                Mark as Unpaid (Invalid / Wrong Transfer)
              </button>
            )}
          </div>
        </ModalDialog>
      )}
    </div>
  );
}

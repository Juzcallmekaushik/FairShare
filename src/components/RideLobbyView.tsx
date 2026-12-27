import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Bell,
  Car,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  Flag,
  ImagePlus,
  Link2,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  MessageCircle,
  Navigation,
  QrCode,
  Receipt,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  UserCheck,
  UserMinus,
  Wallet,
  X,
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
} from '../lib/fareVerification';
import { notifyInApp } from '../lib/inAppNotification';
import {
  getMobileNotificationPermission,
  requestMobileNotificationPermission,
  type MobileNotificationPermission,
} from '../lib/mobileNotification';
import { analyzePaymentReceipt } from '../lib/paymentReceiptVerification';
import { findLatestSharedRide, parseSharedRideText } from '../lib/rideShareLink';
import {
  calculateFareBreakdown,
  formatRm,
  getRiderReliability,
  getRouteEndpoints,
  isFareScreenshotImage,
  isPaymentQrImage,
  isPhotoVerified,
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

const GO_NOW_VOTE_COOLDOWN_MS = 10 * 60_000;

function getGoNowVoteKey(lobbyId: string, userId: string): string {
  return `fairshare_go_now_vote_${lobbyId}_${userId}`;
}

function loadGoNowVoteUntil(lobbyId: string, userId: string): number {
  try {
    const raw = localStorage.getItem(getGoNowVoteKey(lobbyId, userId));
    const ts = raw ? Number(raw) : 0;
    return Number.isFinite(ts) && ts > Date.now() ? ts : 0;
  } catch {
    return 0;
  }
}

function saveGoNowVoteUntil(lobbyId: string, userId: string, untilMs: number): void {
  try {
    localStorage.setItem(getGoNowVoteKey(lobbyId, userId), String(untilMs));
  } catch {
    // Ignore storage errors
  }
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
  const [activeTab, setActiveTab] = useState<'ride' | 'chat'>(() => {
    if (lobby.status === 'completed' || lobby.status === 'cancelled') return 'ride';
    try {
      const saved = sessionStorage.getItem(`fairshare_lobby_tab_${lobby.id}`);
      return saved === 'chat' ? 'chat' : 'ride';
    } catch {
      return 'ride';
    }
  });
  const [chatText, setChatText] = useState('');
  const [sendingReminder, setSendingReminder] = useState(false);
  const [actionBusyRiderId, setActionBusyRiderId] = useState<string | null>(null);
  const [sendingMsg, setSendingMsg] = useState(false);
  const [notifPerm, setNotifPerm] = useState<MobileNotificationPermission>(() =>
    getMobileNotificationPermission()
  );
  const [notifBannerDismissed, setNotifBannerDismissed] = useState(false);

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
  const [copiedTrackLink, setCopiedTrackLink] = useState(false);
  const [payQrOpen, setPayQrOpen] = useState(false);
  const [inspectRider, setInspectRider] = useState<RideParticipant | null>(null);
  const [fareProofOpen, setFareProofOpen] = useState(false);
  const [receiptTargetRider, setReceiptTargetRider] = useState<RideParticipant | null>(null);
  const [viewReceiptRider, setViewReceiptRider] = useState<RideParticipant | null>(null);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [uploadingFareProof, setUploadingFareProof] = useState(false);
  const [uploadingBookingProof, setUploadingBookingProof] = useState(false);
  const [shareLinkInput, setShareLinkInput] = useState('');
  const [sharingLiveLink, setSharingLiveLink] = useState(false);
  const [showExtraBooking, setShowExtraBooking] = useState(false);
  const [goNowVoteUntilLocal, setGoNowVoteUntilLocal] = useState<number>(() =>
    loadGoNowVoteUntil(lobby.id, currentUser.id)
  );
  const [voteClockNow, setVoteClockNow] = useState<number>(() => Date.now());

  const fareProofInputId = useId();
  const bookingProofInputId = useId();
  const receiptInputId = useId();
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setProviderInput(lobby.rideProvider ?? 'grab');
    setFareInput(String(lobby.actualFareRm ?? lobby.estimatedFareRm));
    setTollInput(String(lobby.tollRm || 0));
    setPlateInput(lobby.grabPlate);
    setCarInput(lobby.grabCarModel);
  }, [lobby.rideProvider, lobby.actualFareRm, lobby.estimatedFareRm, lobby.tollRm, lobby.grabPlate, lobby.grabCarModel]);

  const provider = getRideProvider(lobby.rideProvider);
  const handoffProvider = getRideProvider(providerInput);
  const bookingLink = buildProviderBookingLink(
    handoffProvider.id,
    lobby.stopId,
    lobby.direction,
    lobby.meetingPoint
  );

  const displayParticipants = lobby.participants;

  const isRideEnded = lobby.status === 'completed' || lobby.status === 'cancelled';

  const displayMessages = useMemo(() => {
    if (isRideEnded) return [];
    return messages;
  }, [isRideEnded, messages]);

  // Ensure chat tab closes immediately once a ride is completed or cancelled, and remember tab on reload
  useEffect(() => {
    if (isRideEnded && activeTab !== 'ride') {
      setActiveTab('ride');
    }
    try {
      if (isRideEnded) {
        sessionStorage.removeItem(`fairshare_lobby_tab_${lobby.id}`);
      } else {
        sessionStorage.setItem(`fairshare_lobby_tab_${lobby.id}`, activeTab);
      }
    } catch {
      // Ignore storage errors
    }
  }, [isRideEnded, activeTab, lobby.id]);

  // Keep per-lobby "Vote: Let's Go Now" 10-minute cooldown synced across reloads & chat history
  useEffect(() => {
    setGoNowVoteUntilLocal(loadGoNowVoteUntil(lobby.id, currentUser.id));
  }, [lobby.id, currentUser.id]);

  const goNowVoteUntil = useMemo(() => {
    let latestMsgUntil = 0;
    for (const msg of displayMessages) {
      if (
        !msg.isSystem &&
        msg.userId === currentUser.id &&
        /happy to book now/i.test(msg.body)
      ) {
        const ts = new Date(msg.createdAt).getTime();
        if (Number.isFinite(ts)) {
          latestMsgUntil = Math.max(latestMsgUntil, ts + GO_NOW_VOTE_COOLDOWN_MS);
        }
      }
    }
    return Math.max(goNowVoteUntilLocal, latestMsgUntil);
  }, [displayMessages, currentUser.id, goNowVoteUntilLocal]);

  const goNowCooldownRemainingMs = Math.max(0, goNowVoteUntil - voteClockNow);

  useEffect(() => {
    if (goNowCooldownRemainingMs <= 0) return;
    const id = window.setInterval(() => {
      setVoteClockNow(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [goNowCooldownRemainingMs > 0]);

  const goNowCooldownLabel = useMemo(() => {
    if (goNowCooldownRemainingMs <= 0) return '';
    const totalSec = Math.ceil(goNowCooldownRemainingMs / 1000);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return mins > 0 ? `${mins}m ${String(secs).padStart(2, '0')}s` : `${secs}s`;
  }, [goNowCooldownRemainingMs]);

  const latestSharedRide = useMemo(
    () => findLatestSharedRide(displayMessages),
    [displayMessages]
  );

  const displayLobby = lobby;

  useEffect(() => {
    if (activeTab === 'chat') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [displayMessages.length, activeTab]);

  const effectiveUserId = currentUser.id;
  const isHost = lobby.hostId === effectiveUserId;
  const hostParticipant = displayParticipants.find((p) => p.isHost);
  const myParticipant = displayParticipants.find((p) => p.userId === effectiveUserId);
  const coRiders = displayParticipants.filter((p) => !p.isHost);
  const unreadyCoRiders = coRiders.filter((p) => !p.isReady);
  const unpaidCoRiders = coRiders.filter((p) => !p.hasPaid);
  const paidCoRidersCount = coRiders.length - unpaidCoRiders.length;
  const isSeatLocked =
    !isHost && (lobby.status === 'booked' || lobby.status === 'on_the_way');
  const route = getRouteEndpoints(lobby.stopId, lobby.direction, lobby.meetingPoint);
  const parsedMeeting = parseMeetingPoint(lobby.meetingPoint);
  const breakdown = calculateFareBreakdown(displayLobby);
  const stepIdx = getStepIndex(lobby.status);
  const seatsLeft = Math.max(0, lobby.maxSeats - displayParticipants.length);

  const flashNotice = (msg: string, tone: 'info' | 'success' | 'warning' | 'error' = 'info') => {
    notifyInApp({ tone, title: msg });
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
    await dataService.toggleParticipantFlag(
      lobby.id,
      currentUser.id,
      'isReady',
      !myParticipant.isReady
    );
    await onRefresh();
  };

  const handleTogglePaid = async (rider: RideParticipant) => {
    // If already paid: open receipt viewer if receipt exists, or let host undo unpaid (only while active)
    if (rider.hasPaid) {
      if (isFareScreenshotImage(rider.paymentReceiptUrl)) {
        setViewReceiptRider(rider);
        return;
      }
      if (!isHost || isRideEnded) return;
      await dataService.toggleParticipantFlag(lobby.id, rider.userId, 'hasPaid', false);
      await onRefresh();
      return;
    }

    // Host tapping an unpaid rider after booking/completion opens settlement controls (Confirm Paid / Flag)
    if (
      isHost &&
      rider.userId !== effectiveUserId &&
      ['booked', 'on_the_way', 'completed'].includes(lobby.status)
    ) {
      setInspectRider(rider);
      return;
    }

    // Co-rider marking themselves Paid REQUIRES uploading a verified payment receipt!
    setReceiptTargetRider(rider);
  };

  const handleMarkUnpaidFromViewer = async (rider: RideParticipant) => {
    if (!isHost) return;
    await dataService.toggleParticipantFlag(lobby.id, rider.userId, 'hasPaid', false);
    setViewReceiptRider(null);
    await onRefresh();
    flashNotice(`Marked ${rider.fullName.split(' ')[0]} as unpaid.`);
  };

  const handleUploadPaymentReceipt = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !receiptTargetRider) return;
    setUploadingReceipt(true);
    try {
      const analysis = await analyzePaymentReceipt(file, breakdown.perPersonCurrent);
      if (!analysis.ok || !analysis.dataUrl) {
        notifyInApp({
          tone: 'error',
          title: analysis.summary || 'Receipt rejected',
          message: analysis.reason,
        });
        return;
      }

      await dataService.submitPaymentReceipt(
        lobby.id,
        receiptTargetRider.userId,
        currentUser,
        analysis.dataUrl,
        analysis.detectedAmountRm
      );
      await onRefresh();

      setReceiptTargetRider(null);
      flashNotice(analysis.summary, 'success');
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : 'Could not verify payment receipt.', 'error');
    } finally {
      setUploadingReceipt(false);
      e.target.value = '';
    }
  };

  const handleSaveBookingDetails = async (nextStatus?: LobbyStatus) => {
    // Anti-flaking pre-booking check: warn host if co-riders haven't tapped Ready yet
    if (nextStatus === 'booked' && unreadyCoRiders.length > 0) {
      const names = unreadyCoRiders.map((r) => r.fullName.split(' ')[0]).join(', ');
      const ok = window.confirm(
        `${names} ${unreadyCoRiders.length === 1 ? 'hasn’t' : 'haven’t'} tapped “Ready at Stop” yet. Mark as booked anyway? (Tip: tap a rider’s name to remove an unresponsive seat before booking.)`
      );
      if (!ok) return;
    }

    // Anti-nonpayment check: warn host before moving On the Way or Completing with unpaid riders
    if (
      (nextStatus === 'on_the_way' || nextStatus === 'completed') &&
      unpaidCoRiders.length > 0
    ) {
      const names = unpaidCoRiders.map((r) => r.fullName.split(' ')[0]).join(', ');
      const promptMsg =
        nextStatus === 'on_the_way'
          ? `${names} ${unpaidCoRiders.length === 1 ? 'hasn’t' : 'haven’t'} settled their share (${formatRm(breakdown.perPersonCurrent)} each) yet. Mark “On the Way” anyway?`
          : `${names} ${unpaidCoRiders.length === 1 ? 'hasn’t' : 'haven’t'} paid (${formatRm(breakdown.perPersonCurrent)} each) yet. Completing now will automatically mark their share as Unpaid and lock their APU account from new rides until settled. Complete ride anyway?`;
      if (!window.confirm(promptMsg)) return;
    }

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

  const handleConfirmPaymentDirect = async (rider: RideParticipant) => {
    if (!isHost) return;
    setActionBusyRiderId(rider.userId);
    try {
      await dataService.confirmPaymentReceived(
        lobby.id,
        rider.userId,
        rider.fullName,
        currentUser,
        breakdown.perPersonCurrent
      );
      await onRefresh();
      setReceiptTargetRider(null);
      setInspectRider(null);
      flashNotice(`Confirmed payment from ${rider.fullName.split(' ')[0]}.`);
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : 'Could not confirm payment.');
    } finally {
      setActionBusyRiderId(null);
    }
  };

  const handleRemoveParticipant = async (rider: RideParticipant) => {
    if (!isHost || rider.isHost) return;
    const firstName = rider.fullName.split(' ')[0];
    if (
      !window.confirm(
        `Remove ${firstName} (${rider.tpNumber}) from this lobby before booking? They can rejoin another ride later.`
      )
    ) {
      return;
    }
    setActionBusyRiderId(rider.userId);
    try {
      await dataService.removeParticipant(lobby.id, rider.userId, rider.fullName, currentUser);
      await onRefresh();
      setInspectRider(null);
      flashNotice(`Removed ${firstName} from the lobby.`);
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : 'Could not remove rider.');
    } finally {
      setActionBusyRiderId(null);
    }
  };

  const handleFlagUnpaid = async (rider: RideParticipant) => {
    if (!isHost || rider.isHost || rider.hasPaid) return;
    const firstName = rider.fullName.split(' ')[0];
    if (
      !window.confirm(
        `Report ${firstName} (${rider.tpNumber}) for not paying their ${formatRm(breakdown.perPersonCurrent)} share? This flags their verified APU account until they settle.`
      )
    ) {
      return;
    }
    setActionBusyRiderId(rider.userId);
    try {
      await dataService.flagUnpaidParticipant(
        lobby.id,
        rider.userId,
        rider.fullName,
        currentUser,
        breakdown.perPersonCurrent
      );
      await onRefresh();
      setInspectRider(null);
      flashNotice(`Flagged ${firstName}’s unpaid share on their APU account.`);
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : 'Could not flag unpaid share.');
    } finally {
      setActionBusyRiderId(null);
    }
  };

  const handleSendPaymentReminder = async () => {
    if (!isHost || unpaidCoRiders.length === 0 || sendingReminder) return;
    const names = unpaidCoRiders.map((r) => r.fullName.split(' ')[0]).join(', ');
    const reminderText = `Payment reminder for ${names}: please transfer your ${formatRm(breakdown.perPersonCurrent)} share via the DuitNow / TnG QR above and upload your receipt before boarding.`;
    setSendingReminder(true);
    try {
      await dataService.sendMessage(currentUser, lobby.id, reminderText);
      await onRefresh();
      flashNotice(`Payment reminder sent to ${names} in lobby chat.`);
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : 'Could not send reminder.');
    } finally {
      setSendingReminder(false);
    }
  };

  const handleSendChat = async (e?: FormEvent, presetText?: string) => {
    e?.preventDefault();
    if (isRideEnded) return;
    const text = (presetText ?? chatText).trim();
    if (!text) return;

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
      flashNotice('Paste a Grab, Bolt, inDrive, AirAsia Move, or Maxim "Share My Ride" link or message.');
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
    try {
      const analysis = await analyzeFareScreenshot(file, lobby.vehicleType);
      if (!analysis.ok || !analysis.dataUrl) {
        notifyInApp({
          tone: 'error',
          title: analysis.summary || 'Screenshot rejected',
          message:
            analysis.reason ||
            'Please upload a fresh (<10 mins) Grab, Bolt, inDrive, AirAsia Move, or Maxim fare screenshot.',
        });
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
      flashNotice(analysis.summary, 'success');
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : 'Could not verify fare screenshot.', 'error');
    } finally {
      setUploadingFareProof(false);
      e.target.value = '';
    }
  };

  const handleUploadBookingProof = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingBookingProof(true);
    try {
      const analysis = await analyzeBookingScreenshot(file, lobby.vehicleType);
      if (!analysis.ok || !analysis.dataUrl) {
        notifyInApp({
          tone: 'error',
          title: analysis.summary || 'Screenshot rejected',
          message:
            analysis.reason ||
            'Please upload a fresh (<10 mins) Grab, Bolt, inDrive, AirAsia Move, or Maxim booking screenshot.',
        });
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
      flashNotice(analysis.summary, 'success');
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : 'Could not verify booking screenshot.', 'error');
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
    if (isSeatLocked) {
      flashNotice('Your seat is locked once the ride is booked. Message your host in chat.');
      return;
    }

    const willTriggerLateCancel =
      Boolean(myParticipant?.isReady) &&
      displayParticipants.length > 1 &&
      ['open', 'ready'].includes(lobby.status);

    const confirmMsg = isHost
      ? nextHostCandidate
        ? lobby.status === 'booked' || lobby.status === 'on_the_way'
          ? `This ride is already booked! Leaving will transfer host to ${nextHostCandidate.fullName}. Only leave if you coordinated in chat. Continue?`
          : `Leave this ride lobby? ${nextHostCandidate.fullName} will automatically become the new lobby host.${willTriggerLateCancel ? ' A 15-minute cooldown will apply.' : ''}`
        : 'You are the only rider in this lobby. Leaving will cancel it. Continue?'
      : willTriggerLateCancel
        ? 'You already tapped “Ready at Stop” while co-riders are waiting. Leaving now will apply a 15-minute cooldown before joining another lobby. Continue?'
        : `Leave this ${provider.name} ride lobby?`;

    if (!window.confirm(confirmMsg)) return;
    try {
      await dataService.leaveLobby(currentUser, lobby.id, {
        wasReady: myParticipant?.isReady,
        hadCoRiders: displayParticipants.length > 1,
        lobbyStatus: lobby.status,
      });
      onLeftLobby();
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : 'Could not leave ride lobby.');
    }
  };

  const splitSummaryText = [
    `FairShare ${provider.name} Split (#${lobby.shortCode})`,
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

          {!isRideEnded ? (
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
          ) : (
            <div className="w-9 shrink-0" aria-hidden="true" />
          )}
        </div>

        {/* Ride / Chat Sub-tabs (hidden once ride is completed or cancelled) */}
        {!isRideEnded && (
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
        )}
      </header>

      {activeTab === 'ride' || isRideEnded ? (
        <div className="p-4 pb-10 space-y-4">
          {myParticipant &&
            !isRideEnded &&
            notifPerm === 'default' &&
            !notifBannerDismissed && (
              <div
                className="rounded-2xl px-3.5 py-2.5 border flex items-center justify-between gap-2.5"
                style={{
                  backgroundColor: 'var(--brand-soft)',
                  borderColor: 'color-mix(in srgb, var(--brand) 28%, var(--border-subtle))',
                }}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className="w-7 h-7 rounded-xl flex items-center justify-center shrink-0"
                    style={{ backgroundColor: 'var(--bg-surface)', color: 'var(--brand)' }}
                    aria-hidden="true"
                  >
                    <Bell className="w-3.5 h-3.5" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-[11.5px] font-bold leading-tight" style={{ color: 'var(--text-primary)' }}>
                      Get phone alerts for driver &amp; chat updates
                    </div>
                    <div className="text-[10.5px] leading-tight mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                      Notifies you when riders join or your Grab is booked.
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={async () => {
                      const next = await requestMobileNotificationPermission();
                      setNotifPerm(next);
                      if (next === 'granted') {
                        flashNotice('Phone notifications enabled for ride & chat updates!', 'success');
                      } else if (next === 'denied') {
                        flashNotice('Notifications blocked in browser settings.', 'warning');
                      }
                    }}
                    className="px-2.5 py-1.5 rounded-xl text-[11px] font-bold text-white border-0 cursor-pointer"
                    style={{ backgroundColor: 'var(--brand)' }}
                  >
                    Enable
                  </button>
                  <button
                    type="button"
                    onClick={() => setNotifBannerDismissed(true)}
                    aria-label="Dismiss phone alerts prompt"
                    className="w-6 h-6 rounded-lg flex items-center justify-center border-0 bg-transparent cursor-pointer"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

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
                <span className="truncate font-semibold">
                  {parsedMeeting.display || `${route.pickup} → ${route.dropoff}`}
                </span>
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

          {/* Driver Plate & Live Tracking Card (shown once driver plate, car model, or live link is added) */}
          {(lobby.grabPlate || latestSharedRide?.plate || lobby.grabCarModel || latestSharedRide) && (
            <section
              className="rounded-3xl p-3.5 border space-y-2.5"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                    style={{ backgroundColor: provider.badgeBg, color: provider.badgeFg }}
                  >
                    <Car className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {(lobby.grabPlate || latestSharedRide?.plate) && (
                        <span className="text-sm font-black font-mono-num tracking-wide">
                          {lobby.grabPlate || latestSharedRide?.plate}
                        </span>
                      )}
                      <span
                        className="text-[10px] font-extrabold px-2 py-0.5 rounded-full"
                        style={{ backgroundColor: provider.badgeBg, color: provider.badgeFg }}
                      >
                        {provider.name}
                      </span>
                      {latestSharedRide && (
                        <span
                          className="inline-flex items-center gap-1 text-[10px] font-extrabold px-2 py-0.5 rounded-full"
                          style={{ backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }}
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full animate-pulse"
                            style={{ backgroundColor: 'var(--brand)' }}
                          />
                          LIVE
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] truncate mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                      {lobby.grabCarModel ||
                        (latestSharedRide ? 'Live ride tracking link shared' : 'Assigned vehicle')}
                      {lobby.grabEtaMins ? ` · Arriving in ${lobby.grabEtaMins} min` : ''}
                    </div>
                  </div>
                </div>
              </div>

              {latestSharedRide && (
                <div className="grid grid-cols-[1fr_auto] gap-2">
                  <a
                    href={latestSharedRide.trackingUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="py-2.5 px-3.5 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 no-underline"
                    style={{
                      backgroundColor: 'var(--brand)',
                      color: 'var(--brand-text)',
                    }}
                  >
                    <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Track Live Driver on {provider.name}</span>
                    <ExternalLink className="w-3 h-3 opacity-85" aria-hidden="true" />
                  </a>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(latestSharedRide.trackingUrl);
                        setCopiedTrackLink(true);
                        window.setTimeout(() => setCopiedTrackLink(false), 1800);
                      } catch {
                        // ignore clipboard errors
                      }
                    }}
                    className="px-3 py-2.5 rounded-xl text-xs font-bold border inline-flex items-center gap-1 cursor-pointer fs-focus-ring"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {copiedTrackLink ? (
                      <>
                        <Check className="w-3.5 h-3.5" style={{ color: 'var(--brand)' }} />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Share</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </section>
          )}

          {/* Pre-Boarding & Post-Ride Unpaid Payment Gate Banner (Co-rider action required) */}
          {!isHost &&
            myParticipant &&
            !myParticipant.hasPaid &&
            ['booked', 'on_the_way', 'completed'].includes(lobby.status) && (() => {
              const isOverdue = lobby.status === 'completed';
              const hasHostQr = Boolean(
                hostParticipant && isPaymentQrImage(hostParticipant.paymentHandle)
              );
              const hostFirstName = hostParticipant?.fullName?.split(' ')[0] ?? 'your host';
              return (
                <section
                  role="alert"
                  className="rounded-3xl p-4 border space-y-3"
                  style={{
                    backgroundColor: isOverdue
                      ? 'var(--danger-soft)'
                      : 'color-mix(in srgb, var(--amber-soft) 65%, var(--bg-surface))',
                    borderColor: isOverdue
                      ? 'color-mix(in srgb, var(--danger) 35%, transparent)'
                      : 'color-mix(in srgb, var(--amber) 40%, transparent)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0"
                        style={{
                          backgroundColor: isOverdue ? 'var(--danger)' : 'var(--amber)',
                          color: '#ffffff',
                        }}
                      >
                        {isOverdue ? (
                          <Lock className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <AlertTriangle className="w-4 h-4" aria-hidden="true" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div
                          className="text-[13px] font-extrabold leading-tight truncate"
                          style={{ color: isOverdue ? 'var(--danger)' : 'var(--text-primary)' }}
                        >
                          {isOverdue ? 'Payment Overdue' : 'Settle Your Share'}
                        </div>
                        <div
                          className="text-[11px] font-semibold leading-tight mt-0.5 truncate"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {isOverdue ? 'Account locked until paid' : 'Pay before boarding'}
                        </div>
                      </div>
                    </div>
                    <span
                      className="text-xs font-black font-mono-num px-2.5 py-1 rounded-full shrink-0"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        color: isOverdue ? 'var(--danger)' : 'var(--amber)',
                      }}
                    >
                      {formatRm(breakdown.perPersonCurrent)}
                    </span>
                  </div>

                  <p
                    className="text-[11.5px] m-0 leading-relaxed"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {isOverdue
                      ? `Transfer ${formatRm(breakdown.perPersonCurrent)} to ${hostFirstName} and upload your receipt to unlock new rides.`
                      : `Transfer to ${hostFirstName} via DuitNow / TnG QR and upload your receipt to mark your seat Paid.`}
                  </p>

                  <div className="grid grid-cols-2 gap-2">
                    {hasHostQr && (
                      <button
                        type="button"
                        onClick={() => setPayQrOpen(true)}
                        className="py-2.5 px-3 rounded-xl text-xs font-extrabold border flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer fs-focus-ring transition-transform active:scale-[0.98]"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor: 'var(--border-subtle)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <QrCode className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>Host QR</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setReceiptTargetRider(myParticipant);
                      }}
                      className={`py-2.5 px-3 rounded-xl text-xs font-extrabold border-0 flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer fs-focus-ring transition-transform active:scale-[0.98] ${
                        !hasHostQr ? 'col-span-2' : ''
                      }`}
                      style={{
                        backgroundColor: isOverdue ? 'var(--danger)' : 'var(--brand)',
                        color: '#ffffff',
                      }}
                    >
                      <Receipt className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Upload Receipt</span>
                    </button>
                  </div>
                </section>
              );
            })()}

          {/* Host Post-Ride Unpaid Settlement Banner */}
          {isHost && lobby.status === 'completed' && unpaidCoRiders.length > 0 && (
            <section
              role="alert"
              className="rounded-3xl p-4 border space-y-2"
              style={{
                backgroundColor: 'var(--amber-soft)',
                borderColor: 'color-mix(in srgb, var(--amber) 40%, transparent)',
              }}
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle
                  className="w-4 h-4 shrink-0 mt-0.5"
                  style={{ color: 'var(--amber)' }}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <div className="text-xs font-extrabold" style={{ color: 'var(--amber)' }}>
                    Pending Settlement · Owed{' '}
                    <span className="font-mono-num">
                      {formatRm(unpaidCoRiders.length * breakdown.perPersonCurrent)}
                    </span>
                  </div>
                  <p
                    className="text-[11px] m-0 mt-0.5 leading-snug"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {unpaidCoRiders.map((r) => r.fullName.split(' ')[0]).join(', ')}{' '}
                    {unpaidCoRiders.length === 1 ? 'hasn’t' : 'haven’t'} paid yet. Their APU account
                    is locked from new rides until settled. Tap an unpaid rider below to confirm if
                    they paid you directly.
                  </p>
                </div>
              </div>
            </section>
          )}

          {/* Upfront TnG / DuitNow Settlement Status & TP Accountability Banner (visible to all riders) */}
          {coRiders.length > 0 &&
            ['open', 'ready', 'booked', 'on_the_way'].includes(lobby.status) && (
              <section
                className="rounded-3xl p-3.5 border space-y-2.5"
                style={{
                  backgroundColor:
                    unpaidCoRiders.length === 0 ? 'var(--brand-soft)' : 'var(--bg-surface)',
                  borderColor:
                    unpaidCoRiders.length === 0
                      ? 'color-mix(in srgb, var(--brand) 30%, transparent)'
                      : 'color-mix(in srgb, var(--amber) 38%, transparent)',
                }}
              >
                <div className="flex items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <div
                      className="text-xs font-extrabold flex items-center gap-1.5 flex-wrap"
                      style={{
                        color:
                          unpaidCoRiders.length === 0 ? 'var(--brand)' : 'var(--text-primary)',
                      }}
                    >
                      {unpaidCoRiders.length === 0 ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>
                            All {coRiders.length}/{coRiders.length} TnG / DuitNow shares settled!
                          </span>
                        </>
                      ) : (
                        <>
                          <Wallet
                            className="w-3.5 h-3.5 shrink-0"
                            style={{ color: 'var(--amber)' }}
                            aria-hidden="true"
                          />
                          <span>
                            TnG / DuitNow Settlement: {paidCoRidersCount}/{coRiders.length} paid
                          </span>
                        </>
                      )}
                    </div>
                    <div
                      className="text-[11px] mt-0.5 leading-snug"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {unpaidCoRiders.length === 0
                        ? 'Everyone is settled up — ready for a smooth pickup.'
                        : ['open', 'ready'].includes(lobby.status)
                          ? `Current split ${formatRm(breakdown.perPersonCurrent)}/pax · Tied to verified APU TP IDs (unpaid shares lock future rides).`
                          : `Waiting on ${unpaidCoRiders.map((r) => r.fullName.split(' ')[0]).join(', ')} · ${formatRm(breakdown.perPersonCurrent)} each.`}
                    </div>
                  </div>
                  {isHost && unpaidCoRiders.length > 0 && (
                    <button
                      type="button"
                      disabled={sendingReminder}
                      onClick={() => void handleSendPaymentReminder()}
                      className="px-3 py-2 rounded-xl text-[11px] font-extrabold border-0 flex items-center gap-1 cursor-pointer shrink-0 disabled:opacity-60 fs-focus-ring"
                      style={{
                        backgroundColor: 'var(--amber-soft)',
                        color: 'var(--amber)',
                      }}
                    >
                      <Bell className="w-3.5 h-3.5" aria-hidden="true" />
                      {sendingReminder ? 'Sending...' : 'Remind'}
                    </button>
                  )}
                </div>

                {/* Settlement progress bar + QR ready status */}
                <div className="space-y-1.5">
                  <div
                    className="h-1.5 rounded-full overflow-hidden"
                    style={{ backgroundColor: 'var(--bg-elevated)' }}
                  >
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${Math.round((paidCoRidersCount / Math.max(1, coRiders.length)) * 100)}%`,
                        backgroundColor:
                          unpaidCoRiders.length === 0 ? 'var(--brand)' : 'var(--amber)',
                      }}
                    />
                  </div>
                  <div
                    className="flex items-center justify-between gap-2 text-[10.5px] font-semibold flex-wrap"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <span className="inline-flex items-center gap-1">
                      <ShieldCheck
                        className="w-3 h-3 shrink-0"
                        style={{ color: 'var(--brand)' }}
                        aria-hidden="true"
                      />
                      {hostParticipant && isPaymentQrImage(hostParticipant.paymentHandle)
                        ? 'Host TnG / DuitNow QR ready'
                        : 'TP-verified payment tracking'}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
                      Phone numbers hidden
                    </span>
                  </div>
                </div>
              </section>
            )}

          {/* Riders & Seat Tracker */}
          <section
            className="fs-riders-card rounded-3xl p-3.5 sm:p-4 border space-y-2.5"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="flex items-center justify-between gap-2 flex-nowrap">
              <h2 className="fs-riders-title font-extrabold m-0">
                Riders ({displayParticipants.length}/{lobby.maxSeats})
              </h2>
              {myParticipant && lobby.status !== 'completed' && (
                <button
                  type="button"
                  onClick={handleToggleReady}
                  className="fs-riders-ready-btn font-extrabold rounded-xl cursor-pointer transition-colors shrink-0"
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
                const riderReliability = getRiderReliability(rider);
                const riderHasSelfie =
                  Boolean(rider.hasSelfieBadge) || isPhotoVerified(rider.photoVerified);
                const hasUnpaidFlag = Boolean(
                  rider.unpaidFlagged || (rider.unpaidFlags ?? 0) > 0
                );
                return (
                  <div
                    key={rider.id}
                    className="rounded-2xl px-2.5 py-2.5 sm:p-3 flex items-center justify-between gap-2"
                    style={{ backgroundColor: 'var(--bg-elevated)' }}
                  >
                    <button
                      type="button"
                      onClick={() => setInspectRider(rider)}
                      className="flex items-center gap-2.5 min-w-0 flex-1 text-left bg-transparent border-0 p-0 cursor-pointer fs-focus-ring rounded-xl"
                      aria-label={`View ${rider.fullName}'s verified student profile`}
                    >
                      <RiderAvatar
                        fullName={rider.fullName}
                        isHost={rider.isHost}
                        size="sm"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="fs-rider-name font-extrabold flex items-center gap-1.5 min-w-0 flex-nowrap leading-tight">
                          <span className="truncate">
                            {rider.fullName}
                            {rider.userId === effectiveUserId ? ' (You)' : ''}
                          </span>
                          {riderHasSelfie && (
                            <span
                              className="w-[16px] h-[16px] rounded-[5px] inline-flex items-center justify-center shrink-0"
                              style={{
                                backgroundColor: 'var(--brand-soft)',
                                color: 'var(--brand)',
                              }}
                              title="Selfie Verified"
                              aria-label="Selfie Verified"
                            >
                              <BadgeCheck className="w-[10.5px] h-[10.5px]" strokeWidth={2.4} aria-hidden="true" />
                            </span>
                          )}
                          {rider.isHost && (
                            <span
                              className="fs-rider-pill font-bold px-1.5 py-0.5 rounded-md shrink-0 leading-none"
                              style={{
                                backgroundColor: 'var(--brand-soft)',
                                color: 'var(--brand)',
                              }}
                            >
                              Booker
                            </span>
                          )}
                        </div>
                        <div
                          className="fs-rider-meta font-mono-num flex items-center gap-1 min-w-0 flex-nowrap mt-1 leading-none"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          <ShieldCheck
                            className="w-3 h-3 shrink-0"
                            style={{ color: hasUnpaidFlag ? 'var(--danger)' : 'var(--brand)' }}
                          />
                          <span className="truncate">
                            {rider.tpNumber} · #{i + 1} ·{' '}
                            <span
                              className="font-sans font-bold"
                              style={{
                                color: hasUnpaidFlag
                                  ? 'var(--danger)'
                                  : riderReliability.tone === 'danger'
                                    ? 'var(--danger)'
                                    : riderReliability.tone === 'amber'
                                      ? 'var(--amber)'
                                      : riderReliability.tone === 'brand'
                                        ? 'var(--brand)'
                                        : 'var(--text-muted)',
                              }}
                            >
                              {hasUnpaidFlag ? 'Unpaid Flag' : riderReliability.shortLabel}
                            </span>
                          </span>
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      {rider.isReady && (rider.isHost || ['open', 'ready'].includes(lobby.status)) && (
                        <span
                          className="fs-rider-pill font-bold px-2 py-1 rounded-lg leading-none"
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
                          className="fs-rider-pill font-extrabold px-2 py-1 rounded-lg border inline-flex items-center gap-1 cursor-pointer disabled:cursor-default fs-focus-ring leading-none"
                          style={
                            rider.hasPaid
                              ? {
                                  backgroundColor: 'var(--brand)',
                                  color: 'var(--brand-text)',
                                  borderColor: 'var(--brand)',
                                }
                              : isRideEnded || rider.unpaidFlagged
                                ? {
                                    backgroundColor: 'var(--danger-soft)',
                                    color: 'var(--danger)',
                                    borderColor: 'color-mix(in srgb, var(--danger) 38%, transparent)',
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
                                <Receipt className="w-3 h-3 shrink-0" aria-hidden="true" />
                                <span>Receipt</span>
                              </>
                            ) : (
                              <span>Paid ✓</span>
                            )
                          ) : rider.userId === effectiveUserId ? (
                            <>
                              <Receipt className="w-3 h-3 shrink-0" aria-hidden="true" />
                              <span>{isRideEnded ? 'Pay Now' : 'Pay'}</span>
                            </>
                          ) : isRideEnded ? (
                            <span>{isHost ? 'Unpaid · Manage' : 'Unpaid'}</span>
                          ) : (
                            <span>Unpaid</span>
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

              {!isRideEnded &&
                Array.from({ length: seatsLeft }).map((_, idx) => (
                  <div
                    key={`open-slot-${idx}`}
                    className="fs-rider-meta rounded-2xl px-3 py-2.5 border border-dashed flex items-center justify-between gap-2"
                    style={{
                      borderColor: 'var(--border-strong)',
                      color: 'var(--text-muted)',
                    }}
                  >
                    <span className="truncate min-w-0">
                      Seat #{displayParticipants.length + idx + 1} · Open for APU student
                    </span>
                    <button
                      type="button"
                      onClick={onOpenQr}
                      className="font-bold cursor-pointer shrink-0 whitespace-nowrap"
                      style={{ color: 'var(--brand)' }}
                    >
                      Show QR
                    </button>
                  </div>
                ))}
            </div>

            {/* Flexible Early-Departure Banner: don't wait for all 4 seats */}
            {['open', 'ready'].includes(lobby.status) &&
              displayParticipants.length >= 2 &&
              seatsLeft > 0 && (
                <div
                  className="rounded-2xl p-3 border space-y-2.5"
                  style={{
                    backgroundColor: 'color-mix(in srgb, var(--brand-soft) 45%, var(--bg-surface))',
                    borderColor: 'color-mix(in srgb, var(--brand) 30%, transparent)',
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold" style={{ color: 'var(--text-primary)' }}>
                        Don’t want to wait? Go now with {displayParticipants.length} riders
                      </div>
                      <p
                        className="text-[11px] m-0 mt-0.5 leading-snug"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        Already{' '}
                        <strong className="font-mono-num" style={{ color: 'var(--brand)' }}>
                          {formatRm(breakdown.perPersonCurrent)}/pax
                        </strong>{' '}
                        (save{' '}
                        {Math.round(
                          ((displayParticipants.length - 1) / displayParticipants.length) * 100
                        )}
                        % vs solo) — no need to wait for {lobby.maxSeats}/{lobby.maxSeats}.
                      </p>
                    </div>
                  </div>
                  {isHost ? (
                    <button
                      type="button"
                      disabled={savingBooking}
                      onClick={() => void handleSaveBookingDetails('booked')}
                      className="w-full py-2 px-3 rounded-xl text-xs font-extrabold border-0 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 fs-focus-ring"
                      style={{
                        backgroundColor: 'var(--brand)',
                        color: 'var(--brand-text)',
                      }}
                    >
                      <Car className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        Book {provider.name} Now with {displayParticipants.length} Riders (
                        {formatRm(breakdown.perPersonCurrent)}/pax)
                      </span>
                    </button>
                  ) : (
                    myParticipant && (
                      <button
                        type="button"
                        disabled={sendingMsg || goNowCooldownRemainingMs > 0}
                        onClick={() => {
                          if (goNowCooldownRemainingMs > 0) return;
                          const until = Date.now() + GO_NOW_VOTE_COOLDOWN_MS;
                          saveGoNowVoteUntil(lobby.id, currentUser.id, until);
                          setGoNowVoteUntilLocal(until);
                          setVoteClockNow(Date.now());
                          void handleSendChat(
                            undefined,
                            `I'm happy to book now with ${displayParticipants.length} riders (${formatRm(breakdown.perPersonCurrent)}/pax) — no need to wait!`
                          ).then(() =>
                            flashNotice('Voted! Host notified — 10m cooldown started.', 'success')
                          );
                        }}
                        className="w-full py-2 px-3 rounded-xl text-xs font-extrabold border flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed fs-focus-ring"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor: 'color-mix(in srgb, var(--brand) 35%, transparent)',
                          color: 'var(--brand)',
                        }}
                      >
                        {goNowCooldownRemainingMs > 0 ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span className="font-mono-num">
                              Voted · Wait {goNowCooldownLabel}
                            </span>
                          </>
                        ) : (
                          <>
                            <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>
                              Vote: Let’s Go Now ({formatRm(breakdown.perPersonCurrent)}/pax)
                            </span>
                          </>
                        )}
                      </button>
                    )
                  )}
                </div>
              )}

            {/* Anti-Flaking & Seat Lock Micro-Reassurance */}
            {['open', 'ready'].includes(lobby.status) && (
              <div
                className="fs-rider-meta flex items-start gap-1.5 pt-0.5 leading-snug"
                style={{ color: 'var(--text-muted)', whiteSpace: 'normal' }}
              >
                <Lock className="w-3 h-3 shrink-0 mt-0.5" style={{ color: 'var(--brand)' }} aria-hidden="true" />
                <span>
                  Seats lock once booked · Late cancels after Ready trigger a 15-min cooldown tied to TP ID
                </span>
              </div>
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
                  style={{
                    color:
                      isRideEnded && !isHost && myParticipant && !myParticipant.hasPaid
                        ? 'var(--danger)'
                        : 'var(--brand)',
                  }}
                >
                  {formatRm(breakdown.perPersonCurrent)}
                </div>
                <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  {isRideEnded && unpaidCoRiders.length > 0 ? (
                    isHost ? (
                      <>
                        Total {formatRm(breakdown.totalFare)} ·{' '}
                        <strong className="font-mono-num" style={{ color: 'var(--amber)' }}>
                          Owed {formatRm(unpaidCoRiders.length * breakdown.perPersonCurrent)}
                        </strong>{' '}
                        ({unpaidCoRiders.length} unpaid)
                      </>
                    ) : myParticipant && !myParticipant.hasPaid ? (
                      <>
                        Total {formatRm(breakdown.totalFare)} ·{' '}
                        <strong style={{ color: 'var(--danger)' }}>Your share is unpaid</strong>
                      </>
                    ) : (
                      <>
                        Total {formatRm(breakdown.totalFare)} · Save{' '}
                        <strong className="font-mono-num">
                          {formatRm(breakdown.savingsCurrent)}
                        </strong>{' '}
                        vs solo
                      </>
                    )
                  ) : (
                    <>
                      Total {formatRm(breakdown.totalFare)} · Save{' '}
                      <strong className="font-mono-num">
                        {formatRm(breakdown.savingsCurrent)}
                      </strong>{' '}
                      vs solo
                    </>
                  )}
                </div>
              </div>

              {!isRideEnded && seatsLeft > 0 && (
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

            {/* Flexible Departure Split Preview: compare 2, 3, 4 (or 6) riders live */}
            {['open', 'ready'].includes(lobby.status) && seatsLeft > 0 && (
              <div
                className="grid gap-1.5"
                style={{
                  gridTemplateColumns:
                    lobby.maxSeats === 6 ? 'repeat(4, minmax(0, 1fr))' : 'repeat(3, minmax(0, 1fr))',
                }}
                aria-label="Live split preview by rider count"
              >
                {(lobby.maxSeats === 6 ? [2, 3, 4, 6] : [2, 3, 4]).map((count) => {
                  const isCurrent = breakdown.currentRiders === count;
                  const perPax = breakdown.totalFare / count;
                  const savePct = Math.round(((count - 1) / count) * 100);
                  return (
                    <div
                      key={count}
                      className="rounded-xl px-2 py-2 border text-center"
                      style={{
                        backgroundColor: isCurrent ? 'var(--brand-soft)' : 'var(--bg-elevated)',
                        borderColor: isCurrent
                          ? 'color-mix(in srgb, var(--brand) 38%, transparent)'
                          : 'var(--border-subtle)',
                      }}
                    >
                      <div
                        className="text-[10px] font-bold"
                        style={{ color: isCurrent ? 'var(--brand)' : 'var(--text-muted)' }}
                      >
                        {count} riders{isCurrent ? ' · Now' : ''}
                      </div>
                      <div
                        className="text-xs font-black font-mono-num mt-0.5"
                        style={{ color: isCurrent ? 'var(--brand)' : 'var(--text-primary)' }}
                      >
                        {formatRm(perPax)}
                      </div>
                      <div
                        className="text-[9.5px] font-semibold"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        -{savePct}% vs solo
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Verified Fare Screenshot Proof (or Final Settlement Summary once ride ended) */}
            {isRideEnded && !isFareScreenshotImage(lobby.fareScreenshotUrl) ? (
              <div
                className="rounded-2xl p-3 border flex items-center gap-3"
                style={{
                  backgroundColor:
                    unpaidCoRiders.length > 0 ? 'var(--danger-soft)' : 'var(--brand-soft)',
                  borderColor:
                    unpaidCoRiders.length > 0
                      ? 'color-mix(in srgb, var(--danger) 30%, transparent)'
                      : 'color-mix(in srgb, var(--brand) 28%, transparent)',
                }}
              >
                <div
                  className="w-10 h-10 rounded-xl shrink-0 flex items-center justify-center"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    color: unpaidCoRiders.length > 0 ? 'var(--danger)' : 'var(--brand)',
                  }}
                >
                  {unpaidCoRiders.length > 0 ? (
                    <AlertTriangle className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  )}
                </div>
                <div className="min-w-0">
                  <div
                    className="text-[10.5px] font-extrabold uppercase tracking-wider"
                    style={{
                      color: unpaidCoRiders.length > 0 ? 'var(--danger)' : 'var(--brand)',
                    }}
                  >
                    {unpaidCoRiders.length > 0
                      ? `Pending Settlement (${unpaidCoRiders.length} Unpaid)`
                      : 'All Riders Settled'}
                  </div>
                  <div className="text-xs font-extrabold mt-0.5 truncate">
                    {provider.name} · {formatRm(breakdown.totalFare)} total
                  </div>
                  <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                    {unpaidCoRiders.length > 0
                      ? 'Unpaid accounts stay locked from new rides until settled.'
                      : 'Fare & receipt screenshots auto-deleted after trip completion.'}
                  </div>
                </div>
              </div>
            ) : (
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
            )}

            {/* Booker's DuitNow / TnG Payment QR (or legacy text handle) */}
            {hostParticipant?.paymentHandle && (
              isPaymentQrImage(hostParticipant.paymentHandle) ? (
                <div
                  className="fs-pay-card rounded-2xl p-2.5 sm:p-3 border flex items-center justify-between gap-2.5"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => setPayQrOpen(true)}
                      aria-label={`Enlarge payment QR for ${hostParticipant.fullName}`}
                      className="w-12 h-12 p-0.5 rounded-xl bg-white border shrink-0 cursor-pointer fs-focus-ring overflow-hidden"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <img
                        src={hostParticipant.paymentHandle}
                        alt={`${hostParticipant.fullName}'s DuitNow / Touch 'n Go QR`}
                        className="w-full h-full object-contain rounded-lg block"
                      />
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="fs-pay-title font-extrabold truncate leading-tight">
                        Pay {hostParticipant.fullName}
                      </div>
                      <div
                        className="fs-pay-sub mt-1 truncate leading-tight"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        DuitNow / TnG ·{' '}
                        <strong className="font-mono-num" style={{ color: 'var(--brand)' }}>
                          {formatRm(breakdown.perPersonCurrent)}
                        </strong>
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPayQrOpen(true)}
                    className="fs-pay-btn rounded-xl font-extrabold flex items-center gap-1 cursor-pointer shrink-0 transition-transform active:scale-[0.98]"
                    style={{
                      backgroundColor: 'var(--brand-soft)',
                      color: 'var(--brand)',
                    }}
                  >
                    <QrCode className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Scan QR</span>
                  </button>
                </div>
              ) : (
                <div
                  className="fs-pay-card rounded-2xl px-3 py-2.5 border flex items-center justify-between gap-2"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="min-w-0 flex-1">
                    <div
                      className="fs-pay-sub font-bold uppercase tracking-wider truncate"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      Pay {hostParticipant.fullName}
                    </div>
                    <div className="fs-pay-title font-extrabold font-mono-num truncate mt-0.5">
                      {hostParticipant.paymentHandle}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText('pay', hostParticipant.paymentHandle)}
                    className="fs-pay-btn rounded-xl font-bold flex items-center gap-1 cursor-pointer shrink-0"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {copiedField === 'pay' ? (
                      <>
                        <Check className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--brand)' }} />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 shrink-0" />
                        <span>Copy</span>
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
            {/* Header Row */}
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-extrabold m-0 flex items-center gap-1.5 min-w-0">
                <Sparkles className="w-4 h-4 shrink-0" style={{ color: 'var(--brand)' }} aria-hidden="true" />
                <span className="truncate">{handoffProvider.name} Booking Handoff</span>
              </h2>
              {isHost && ['open', 'ready'].includes(lobby.status) && coRiders.length > 0 && (
                <span
                  className="text-[10.5px] font-extrabold px-2 py-0.5 rounded-full shrink-0 whitespace-nowrap"
                  style={
                    unreadyCoRiders.length === 0
                      ? { backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }
                      : { backgroundColor: 'var(--amber-soft)', color: 'var(--amber)' }
                  }
                >
                  {unreadyCoRiders.length === 0
                    ? `All ${coRiders.length}/${coRiders.length} Ready ✓`
                    : `${coRiders.length - unreadyCoRiders.length}/${coRiders.length} Ready`}
                </span>
              )}
            </div>

            {/* Compact Ride App Selector (Host) */}
            {isHost && lobby.status !== 'completed' && (
              <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
                {RIDE_PROVIDERS.map((p) => {
                  const active = providerInput === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setProviderInput(p.id)}
                      className="shrink-0 py-1.5 px-2.5 rounded-xl text-[11px] font-extrabold border cursor-pointer transition-colors fs-focus-ring"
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
            )}

            {/* Quick Launch Row */}
            <div className="grid grid-cols-2 gap-2">
              <a
                href={bookingLink.href}
                target={bookingLink.isExternalWeb ? '_blank' : undefined}
                rel={bookingLink.isExternalWeb ? 'noreferrer' : undefined}
                className="py-2.5 px-3 rounded-2xl text-xs font-extrabold flex items-center justify-center gap-1.5 no-underline whitespace-nowrap"
                style={{
                  backgroundColor: 'var(--brand)',
                  color: 'var(--brand-text)',
                }}
              >
                <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Open {handoffProvider.shortName}</span>
              </a>
              <button
                type="button"
                onClick={() => copyText('route', grabRouteText)}
                className="py-2.5 px-3 rounded-2xl text-xs font-extrabold border flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                {copiedField === 'route' ? (
                  <>
                    <Check className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--brand)' }} />
                    <span>Copied!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 shrink-0" />
                    <span>Copy Route</span>
                  </>
                )}
              </button>
            </div>

            {/* Host-only booking screenshot upload, fare/toll & status controls */}
            {isHost && lobby.status !== 'completed' && (
              <div
                className="pt-3 border-t space-y-2.5"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                {/* Primary Booking / Fare Screenshot Upload */}
                <label
                  htmlFor={bookingProofInputId}
                  className="fs-file-trigger w-full py-2.5 px-3 rounded-2xl border border-dashed flex items-center gap-2.5 cursor-pointer transition-colors"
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
                    <div className="w-full py-1 flex items-center justify-center gap-2">
                      <Loader2
                        className="w-4 h-4 animate-spin shrink-0"
                        style={{ color: 'var(--brand)' }}
                        aria-hidden="true"
                      />
                      <span className="text-xs font-bold">
                        Scanning plate, car &amp; fare...
                      </span>
                    </div>
                  ) : (
                    <>
                      <span
                        className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                        style={{ backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }}
                        aria-hidden="true"
                      >
                        <ImagePlus className="w-4 h-4" />
                      </span>
                      <div className="min-w-0 flex-1 text-left">
                        <div className="text-xs font-extrabold leading-tight truncate">
                          Upload Booking / Fare Screenshot
                        </div>
                        <div
                          className="text-[11px] mt-0.5 truncate"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          Auto-fills fare, plate &amp; car · &lt;10 mins
                        </div>
                      </div>
                    </>
                  )}
                </label>

                {/* Compact Locked Fare + Toll Row */}
                <div className="grid grid-cols-2 gap-2">
                  <div
                    className="rounded-2xl px-3 py-2 border flex items-center justify-between gap-1.5 min-w-0"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-subtle)',
                    }}
                    title="Locked from verified fare screenshot. Upload a new screenshot to update."
                  >
                    <div className="min-w-0">
                      <div
                        className="text-[10px] font-bold flex items-center gap-1 leading-none"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        <Lock className="w-2.5 h-2.5 shrink-0" style={{ color: 'var(--brand)' }} aria-hidden="true" />
                        <span>Fare</span>
                      </div>
                      <div className="text-[13px] font-extrabold font-mono-num mt-1 leading-none truncate">
                        RM {Number(fareInput || lobby.estimatedFareRm).toFixed(2)}
                      </div>
                    </div>
                    <span
                      className="text-[10px] font-bold px-1.5 py-0.5 rounded-md shrink-0"
                      style={{ backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }}
                    >
                      Locked
                    </span>
                  </div>

                  <label
                    htmlFor="fare-toll"
                    className="rounded-2xl px-3 py-2 border flex items-center justify-between gap-2 cursor-text"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="min-w-0">
                      <span
                        className="block text-[10px] font-bold leading-none"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        Toll (RM)
                      </span>
                      <input
                        id="fare-toll"
                        type="number"
                        min="0"
                        step="0.1"
                        placeholder="0.00"
                        value={tollInput}
                        onChange={(e) => setTollInput(e.target.value)}
                        className="w-full bg-transparent border-0 p-0 mt-1 text-[13px] font-extrabold font-mono-num leading-none focus:outline-none"
                        style={{ color: 'var(--text-primary)' }}
                      />
                    </div>
                  </label>
                </div>

                {/* Collapsible Car Details & Share Live Link (keeps handoff compact until needed) */}
                <div
                  className="rounded-2xl border overflow-hidden"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setShowExtraBooking((prev) => !prev)}
                    aria-expanded={showExtraBooking}
                    className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left bg-transparent border-0 cursor-pointer fs-focus-ring"
                  >
                    <div className="min-w-0 flex items-center gap-1.5">
                      <Car className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--brand)' }} aria-hidden="true" />
                      <span className="text-[11.5px] font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                        {plateInput || carInput
                          ? [plateInput, carInput].filter(Boolean).join(' · ')
                          : 'Car plate, model & tracking link'}
                      </span>
                    </div>
                    <ChevronDown
                      className="w-3.5 h-3.5 shrink-0 transition-transform duration-200"
                      style={{
                        color: 'var(--text-muted)',
                        transform: showExtraBooking ? 'rotate(180deg)' : 'rotate(0deg)',
                      }}
                      aria-hidden="true"
                    />
                  </button>

                  {showExtraBooking && (
                    <div
                      className="px-3 pb-3 pt-2 border-t space-y-2.5"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor: 'var(--bg-surface)',
                      }}
                    >
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label
                            htmlFor="grab-plate"
                            className="block text-[10.5px] font-bold mb-1"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            Car Plate
                          </label>
                          <input
                            id="grab-plate"
                            type="text"
                            placeholder="VKL 8492"
                            value={plateInput}
                            onChange={(e) => setPlateInput(e.target.value.toUpperCase())}
                            className="fs-input font-mono-num uppercase text-xs !py-2 !px-2.5"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="grab-car"
                            className="block text-[10.5px] font-bold mb-1"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            Car Model
                          </label>
                          <input
                            id="grab-car"
                            type="text"
                            placeholder="White Bezza"
                            value={carInput}
                            onChange={(e) => setCarInput(e.target.value)}
                            className="fs-input text-xs !py-2 !px-2.5"
                          />
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="share-ride-link"
                          className="flex items-center gap-1 text-[10.5px] font-bold mb-1"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          <Link2 className="w-3 h-3" style={{ color: 'var(--brand)' }} aria-hidden="true" />
                          <span>“Share My Ride” Link (Optional)</span>
                        </label>
                        <div className="flex gap-1.5">
                          <input
                            id="share-ride-link"
                            type="text"
                            value={shareLinkInput}
                            onChange={(e) => setShareLinkInput(e.target.value)}
                            placeholder="Paste share link..."
                            className="fs-input flex-1 text-xs !py-2 !px-2.5"
                          />
                          <button
                            type="button"
                            disabled={!shareLinkInput.trim() || sharingLiveLink}
                            onClick={() => void handleShareLiveRideLink()}
                            className="px-3 rounded-xl text-xs font-extrabold border-0 cursor-pointer shrink-0 disabled:opacity-45 fs-focus-ring"
                            style={{
                              backgroundColor: 'var(--brand)',
                              color: 'var(--brand-text)',
                            }}
                          >
                            {sharingLiveLink ? '...' : 'Share'}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Clear Hierarchy Action Footer: compact Save + prominent primary status CTA */}
                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    disabled={savingBooking}
                    onClick={() => handleSaveBookingDetails()}
                    className="py-2.5 px-4 rounded-2xl text-xs font-extrabold border cursor-pointer shrink-0 whitespace-nowrap"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    Save
                  </button>

                  {lobby.status === 'open' || lobby.status === 'ready' ? (
                    <button
                      type="button"
                      disabled={savingBooking}
                      onClick={() => handleSaveBookingDetails('booked')}
                      className="flex-1 py-2.5 px-3 rounded-2xl text-xs font-extrabold cursor-pointer whitespace-nowrap"
                      style={{
                        backgroundColor: 'var(--brand)',
                        color: 'var(--brand-text)',
                      }}
                    >
                      Mark {handoffProvider.shortName} Booked
                    </button>
                  ) : lobby.status === 'booked' ? (
                    <button
                      type="button"
                      disabled={savingBooking}
                      onClick={() => handleSaveBookingDetails('on_the_way')}
                      className="flex-1 py-2.5 px-3 rounded-2xl text-xs font-extrabold cursor-pointer whitespace-nowrap"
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
                      className="flex-1 py-2.5 px-3 rounded-2xl text-xs font-extrabold cursor-pointer whitespace-nowrap"
                      style={{
                        backgroundColor: 'var(--brand)',
                        color: 'var(--brand-text)',
                      }}
                    >
                      Arrived &amp; Complete
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* Leave / Seat Lock section */}
          {lobby.status !== 'completed' && (
            isSeatLocked ? (
              <div
                className="rounded-3xl p-4 border space-y-2.5"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="flex items-start gap-2.5">
                  <Lock
                    className="w-4 h-4 shrink-0 mt-0.5"
                    style={{ color: 'var(--brand)' }}
                    aria-hidden="true"
                  />
                  <div>
                    <div className="text-xs font-extrabold">Seat Locked — Ride Already Booked</div>
                    <p
                      className="text-[11px] m-0 mt-0.5 leading-relaxed"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      Leaving is locked once the driver is booked to protect co-riders from
                      last-minute flaking. Need help? Coordinate with your host in lobby chat.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('chat')}
                  className="w-full py-2.5 rounded-2xl text-xs font-extrabold flex items-center justify-center gap-1.5 border cursor-pointer fs-focus-ring"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                  Open Lobby Chat
                </button>
              </div>
            ) : (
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
                {myParticipant?.isReady && displayParticipants.length > 1 && ['open', 'ready'].includes(lobby.status) && (
                  <p
                    className="text-[11px] text-center m-0"
                    style={{ color: 'var(--amber)' }}
                  >
                    You’ve tapped Ready — leaving now applies a 15-min cooldown.
                  </p>
                )}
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
            )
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
            <div
              className="flex items-center justify-center gap-1.5 text-[10.5px] font-semibold"
              style={{ color: 'var(--text-muted)' }}
            >
              <Lock className="w-3 h-3 shrink-0" style={{ color: 'var(--brand)' }} aria-hidden="true" />
              <span>Phone numbers stay private — coordinate safely here in FairShare chat</span>
            </div>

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
                placeholder={`Message your ${provider.name} group...`}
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

      {/* Verified Rider Profile & Host Controls Modal (Phone Kept Private) */}
      <ModalDialog
        open={Boolean(inspectRider)}
        onClose={() => setInspectRider(null)}
        title={inspectRider?.fullName ?? ''}
        subtitle={
          inspectRider
            ? `${inspectRider.tpNumber} · ${inspectRider.isHost ? 'Ride Booker / Host' : 'Verified APU Co-Rider'}`
            : undefined
        }
      >
        {inspectRider && (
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
              {(Boolean(inspectRider.hasSelfieBadge) ||
                isPhotoVerified(inspectRider.photoVerified)) && (
                <span
                  className="inline-flex items-center gap-1 text-xs font-bold px-3 py-1 rounded-full"
                  style={{ backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }}
                >
                  <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  Selfie Verified
                </span>
              )}
              {inspectRider.isReady && (
                <span
                  className="text-xs font-bold px-3 py-1 rounded-full"
                  style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
                >
                  Ready at Stop
                </span>
              )}
            </div>

            {/* TP-Linked Reliability Record */}
            <div className="w-full grid grid-cols-3 gap-2">
              <div
                className="rounded-2xl p-2.5 border text-center"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="text-sm font-black font-mono-num" style={{ color: 'var(--brand)' }}>
                  {inspectRider.ridesCompleted ?? 0}
                </div>
                <div className="text-[10px] font-semibold mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  Shared Rides
                </div>
              </div>
              <div
                className="rounded-2xl p-2.5 border text-center"
                style={{
                  backgroundColor:
                    (inspectRider.lateCancels ?? 0) > 0 ? 'var(--amber-soft)' : 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div
                  className="text-sm font-black font-mono-num"
                  style={{
                    color:
                      (inspectRider.lateCancels ?? 0) > 0 ? 'var(--amber)' : 'var(--text-primary)',
                  }}
                >
                  {inspectRider.lateCancels ?? 0}
                </div>
                <div className="text-[10px] font-semibold mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  Late Cancels
                </div>
              </div>
              <div
                className="rounded-2xl p-2.5 border text-center"
                style={{
                  backgroundColor:
                    inspectRider.unpaidFlagged || (inspectRider.unpaidFlags ?? 0) > 0
                      ? 'var(--danger-soft)'
                      : 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div
                  className="text-sm font-black font-mono-num"
                  style={{
                    color:
                      inspectRider.unpaidFlagged || (inspectRider.unpaidFlags ?? 0) > 0
                        ? 'var(--danger)'
                        : 'var(--text-primary)',
                  }}
                >
                  {Math.max(inspectRider.unpaidFlags ?? 0, inspectRider.unpaidFlagged ? 1 : 0)}
                </div>
                <div className="text-[10px] font-semibold mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  Unpaid Flags
                </div>
              </div>
            </div>

            {/* Phone privacy guarantee + in-app chat CTA */}
            <div
              className="w-full rounded-2xl p-3 border text-left flex items-start gap-2.5"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <Lock
                className="w-4 h-4 shrink-0 mt-0.5"
                style={{ color: 'var(--brand)' }}
                aria-hidden="true"
              />
              <div className="text-[11.5px] leading-snug" style={{ color: 'var(--text-secondary)' }}>
                <strong style={{ color: 'var(--text-primary)' }}>Phone number kept private.</strong>{' '}
                Coordinate safely inside the FairShare lobby chat without sharing personal contact details.
              </div>
            </div>

            {inspectRider.userId !== effectiveUserId && (
              <div className="w-full space-y-2">
                {!isRideEnded && (
                  <button
                    type="button"
                    onClick={() => {
                      setInspectRider(null);
                      setActiveTab('chat');
                    }}
                    className="w-full py-2.5 px-3 rounded-2xl text-xs font-extrabold border-0 flex items-center justify-center gap-1.5 cursor-pointer fs-focus-ring"
                    style={{
                      backgroundColor: 'var(--brand)',
                      color: 'var(--brand-text)',
                    }}
                  >
                    <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                    Message in Lobby Chat
                  </button>
                )}

                {/* Host anti-flaking action: remove unresponsive rider before booking */}
                {isHost &&
                  !inspectRider.isHost &&
                  ['open', 'ready'].includes(lobby.status) && (
                    <button
                      type="button"
                      disabled={actionBusyRiderId === inspectRider.userId}
                      onClick={() => void handleRemoveParticipant(inspectRider)}
                      className="w-full py-2.5 px-3 rounded-2xl text-xs font-extrabold border-0 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 fs-focus-ring"
                      style={{
                        backgroundColor: 'var(--danger-soft)',
                        color: 'var(--danger)',
                      }}
                    >
                      <UserMinus className="w-3.5 h-3.5" aria-hidden="true" />
                      {actionBusyRiderId === inspectRider.userId
                        ? 'Removing...'
                        : 'Remove Unresponsive Rider'}
                    </button>
                  )}

                {/* Host payment accountability controls once ride is booked / on_the_way / completed */}
                {isHost &&
                  !inspectRider.isHost &&
                  !inspectRider.hasPaid &&
                  ['booked', 'on_the_way', 'completed'].includes(lobby.status) && (
                    <div className="grid grid-cols-1 gap-2 pt-1">
                      <button
                        type="button"
                        disabled={actionBusyRiderId === inspectRider.userId}
                        onClick={() => void handleConfirmPaymentDirect(inspectRider)}
                        className="w-full py-2.5 px-3 rounded-2xl text-xs font-extrabold border flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 fs-focus-ring"
                        style={{
                          backgroundColor: 'var(--brand-soft)',
                          borderColor: 'color-mix(in srgb, var(--brand) 30%, transparent)',
                          color: 'var(--brand)',
                        }}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        Confirm Payment Received ({formatRm(breakdown.perPersonCurrent)})
                      </button>

                      {!inspectRider.unpaidFlagged && (
                        <button
                          type="button"
                          disabled={actionBusyRiderId === inspectRider.userId}
                          onClick={() => void handleFlagUnpaid(inspectRider)}
                          className="w-full py-2.5 px-3 rounded-2xl text-xs font-extrabold border-0 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 fs-focus-ring"
                          style={{
                            backgroundColor: 'var(--danger-soft)',
                            color: 'var(--danger)',
                          }}
                        >
                          <Flag className="w-3.5 h-3.5" aria-hidden="true" />
                          {actionBusyRiderId === inspectRider.userId
                            ? 'Flagging...'
                            : 'Flag Unpaid Share on APU Account'}
                        </button>
                      )}
                    </div>
                  )}
              </div>
            )}
          </div>
        )}
      </ModalDialog>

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
      <ModalDialog
        open={Boolean(receiptTargetRider)}
        onClose={() => {
          if (!uploadingReceipt) {
            setReceiptTargetRider(null);
          }
        }}
        title="Upload Payment Receipt"
        subtitle={`Confirm ${formatRm(breakdown.perPersonCurrent)} transfer to ${hostParticipant?.fullName ?? 'Ride Booker'}`}
      >
        {receiptTargetRider && (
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
                      Upload DuitNow / TnG / Bank Receipt *
                    </div>
                    <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      Screenshot must show RM {breakdown.perPersonCurrent.toFixed(2)} transfer success
                    </div>
                  </div>
                </label>

                {/* Host override: confirm directly if they already saw the transfer on their phone */}
                {isHost && receiptTargetRider.userId !== effectiveUserId && (
                  <button
                    type="button"
                    disabled={actionBusyRiderId === receiptTargetRider.userId}
                    onClick={() => void handleConfirmPaymentDirect(receiptTargetRider)}
                    className="w-full py-2.5 px-4 rounded-2xl text-xs font-extrabold border flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 fs-focus-ring"
                    style={{
                      backgroundColor: 'var(--brand-soft)',
                      borderColor: 'color-mix(in srgb, var(--brand) 30%, transparent)',
                      color: 'var(--brand)',
                    }}
                  >
                    <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                    {actionBusyRiderId === receiptTargetRider.userId
                      ? 'Confirming...'
                      : `Host: Confirm Received ${formatRm(breakdown.perPersonCurrent)} Directly`}
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </ModalDialog>

      {/* Payment Receipt Proof Lightbox Viewer */}
      <ModalDialog
        open={Boolean(viewReceiptRider && isFareScreenshotImage(viewReceiptRider.paymentReceiptUrl))}
        onClose={() => setViewReceiptRider(null)}
        title={viewReceiptRider ? `${viewReceiptRider.fullName}’s Receipt` : ''}
        subtitle={`Verified payment proof · ${formatRm(breakdown.perPersonCurrent)} share`}
      >
        {viewReceiptRider && isFareScreenshotImage(viewReceiptRider.paymentReceiptUrl) && (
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
        )}
      </ModalDialog>
    </div>
  );
}

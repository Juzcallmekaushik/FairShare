import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Car,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  LogOut,
  MapPin,
  MessageCircle,
  QrCode,
  Send,
  ShieldCheck,
  Sparkles,
  UserPlus,
  Wallet,
} from 'lucide-react';
import { QUICK_CHAT_CHIPS } from '../data/stops';
import { dataService } from '../lib/dataService';
import {
  buildGrabDeepLink,
  calculateFareBreakdown,
  formatRm,
  getInitials,
  getRouteEndpoints,
  isPaymentQrImage,
  timeAgo,
} from '../lib/utils';
import { ModalDialog } from './ModalDialog';
import type {
  LobbyStatus,
  RideLobby,
  RideMessage,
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

  // Host booking / fare editor state
  const [fareInput, setFareInput] = useState(
    String(lobby.actualFareRm ?? lobby.estimatedFareRm)
  );
  const [tollInput, setTollInput] = useState(String(lobby.tollRm || 0));
  const [plateInput, setPlateInput] = useState(lobby.grabPlate);
  const [carInput, setCarInput] = useState(lobby.grabCarModel);
  const [savingBooking, setSavingBooking] = useState(false);

  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [payQrOpen, setPayQrOpen] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setFareInput(String(lobby.actualFareRm ?? lobby.estimatedFareRm));
    setTollInput(String(lobby.tollRm || 0));
    setPlateInput(lobby.grabPlate);
    setCarInput(lobby.grabCarModel);
  }, [lobby.actualFareRm, lobby.estimatedFareRm, lobby.tollRm, lobby.grabPlate, lobby.grabCarModel]);

  useEffect(() => {
    if (activeTab === 'chat') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, activeTab]);

  const isHost = lobby.hostId === currentUser.id;
  const hostParticipant = lobby.participants.find((p) => p.isHost);
  const myParticipant = lobby.participants.find((p) => p.userId === currentUser.id);
  const route = getRouteEndpoints(lobby.stopId, lobby.direction);
  const breakdown = calculateFareBreakdown(lobby);
  const stepIdx = getStepIndex(lobby.status);
  const seatsLeft = Math.max(0, lobby.maxSeats - lobby.participants.length);
  const isDemo = !dataService.isLiveMode();

  const flashNotice = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback(null), 2600);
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

  const handleTogglePaid = async (targetUserId: string, currentVal: boolean) => {
    await dataService.toggleParticipantFlag(
      lobby.id,
      targetUserId,
      'hasPaid',
      !currentVal
    );
    await onRefresh();
  };

  const handleSaveBookingDetails = async (nextStatus?: LobbyStatus) => {
    setSavingBooking(true);
    try {
      const parsedFare = Number(fareInput);
      const parsedToll = Number(tollInput);
      await dataService.updateLobbyBooking(
        lobby.id,
        {
          actualFareRm: Number.isFinite(parsedFare) && parsedFare > 0 ? parsedFare : lobby.estimatedFareRm,
          tollRm: Number.isFinite(parsedToll) && parsedToll >= 0 ? parsedToll : 0,
          grabPlate: plateInput.trim().toUpperCase(),
          grabCarModel: carInput.trim(),
          ...(nextStatus ? { status: nextStatus } : {}),
        },
        currentUser
      );
      await onRefresh();
      flashNotice(nextStatus ? `Status updated to ${nextStatus.replace('_', ' ')}` : 'Fare & Grab details saved!');
    } finally {
      setSavingBooking(false);
    }
  };

  const handleSendChat = async (e?: FormEvent, presetText?: string) => {
    e?.preventDefault();
    const text = (presetText ?? chatText).trim();
    if (!text) return;
    setSendingMsg(true);
    try {
      await dataService.sendMessage(currentUser, lobby.id, text);
      if (!presetText) setChatText('');
      await onRefresh();
    } finally {
      setSendingMsg(false);
    }
  };

  const handleLeave = async () => {
    const confirmMsg = isHost
      ? 'Cancel this ride lobby for everyone?'
      : 'Leave this Grab ride lobby?';
    if (!window.confirm(confirmMsg)) return;
    await dataService.leaveLobby(currentUser, lobby.id);
    onLeftLobby();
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

  const grabRouteText = `Pickup: ${route.pickup} (${lobby.meetingPoint})\nDropoff: ${route.dropoff}`;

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
              Code #{lobby.shortCode} · {lobby.participants.length}/{lobby.maxSeats} seats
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
              {messages.length}
            </span>
          </button>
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
                <span className="truncate font-semibold">{lobby.meetingPoint}</span>
              </div>
              {lobby.genderPreference === 'ladies_only' && (
                <span
                  className="text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0"
                  style={{ backgroundColor: 'var(--rose-soft)', color: 'var(--rose)' }}
                >
                  Ladies Only
                </span>
              )}
            </div>
          </div>

          {/* Car Plate Spotlight (once Grab booked) */}
          {(lobby.grabPlate || lobby.grabCarModel) && (
            <div
              className="rounded-3xl p-4 border-2 flex items-center justify-between gap-3"
              style={{
                backgroundColor: 'var(--brand-soft)',
                borderColor: 'var(--brand)',
              }}
            >
              <div>
                <div
                  className="text-[11px] font-extrabold uppercase tracking-wider"
                  style={{ color: 'var(--brand)' }}
                >
                  Grab Car Confirmed
                </div>
                <div className="text-xl font-black font-mono-num tracking-wider mt-0.5">
                  {lobby.grabPlate || 'Plate Pending'}
                </div>
                {lobby.grabCarModel && (
                  <div className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
                    {lobby.grabCarModel}
                  </div>
                )}
              </div>
              <div
                className="w-12 h-12 rounded-2xl flex items-center justify-center"
                style={{ backgroundColor: 'var(--brand)', color: 'var(--brand-text)' }}
              >
                <Car className="w-6 h-6" />
              </div>
            </div>
          )}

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
                Riders ({lobby.participants.length}/{lobby.maxSeats})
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
              {lobby.participants.map((rider, i) => {
                const canTogglePaid =
                  isHost || rider.userId === currentUser.id;
                return (
                  <div
                    key={rider.id}
                    className="rounded-2xl p-3 flex items-center justify-between gap-2.5"
                    style={{ backgroundColor: 'var(--bg-elevated)' }}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className="w-9 h-9 rounded-full flex items-center justify-center text-xs font-extrabold shrink-0"
                        style={{
                          backgroundColor: rider.isHost
                            ? 'var(--brand)'
                            : 'var(--bg-surface)',
                          color: rider.isHost
                            ? 'var(--brand-text)'
                            : 'var(--text-primary)',
                        }}
                      >
                        {getInitials(rider.fullName)}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-extrabold flex items-center gap-1.5 truncate">
                          <span className="truncate">
                            {rider.fullName}
                            {rider.userId === currentUser.id ? ' (You)' : ''}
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
                    </div>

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
                          disabled={!canTogglePaid}
                          onClick={() => handleTogglePaid(rider.userId, rider.hasPaid)}
                          className="text-[10px] font-extrabold px-2.5 py-1 rounded-lg border cursor-pointer disabled:cursor-default"
                          style={
                            rider.hasPaid
                              ? {
                                  backgroundColor: 'var(--brand)',
                                  color: 'var(--brand-text)',
                                  borderColor: 'var(--brand)',
                                }
                              : {
                                  backgroundColor: 'var(--bg-surface)',
                                  color: 'var(--amber)',
                                  borderColor: 'var(--border-subtle)',
                                }
                          }
                        >
                          {rider.hasPaid ? 'Paid ✓' : 'Unpaid'}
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
                  <span>Seat #{lobby.participants.length + idx + 1} — Open for APU student</span>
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
                {lobby.actualFareRm ? 'Actual Grab Fare' : 'Estimated Fare'}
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

          {/* Grab Handoff & Host Controls */}
          <section
            className="rounded-3xl p-4 border space-y-3"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <h2 className="text-sm font-extrabold m-0 flex items-center gap-1.5">
              <Sparkles className="w-4 h-4" style={{ color: 'var(--brand)' }} />
              Grab Booking Handoff
            </h2>

            <div className="grid grid-cols-2 gap-2">
              <a
                href={buildGrabDeepLink(lobby.stopId, lobby.direction)}
                className="py-3 px-3 rounded-2xl text-xs font-extrabold flex items-center justify-center gap-1.5 no-underline"
                style={{
                  backgroundColor: 'var(--brand)',
                  color: 'var(--brand-text)',
                }}
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open Grab App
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

            {/* Host-only Grab plate & actual fare editor */}
            {isHost && lobby.status !== 'completed' && (
              <div
                className="pt-3 mt-1 border-t space-y-3"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="text-xs font-bold" style={{ color: 'var(--text-secondary)' }}>
                  Host Controls — Enter Grab Details After Booking
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="fare-actual" className="block text-[11px] font-bold mb-1">
                      Actual Fare (RM)
                    </label>
                    <input
                      id="fare-actual"
                      type="number"
                      min="1"
                      step="0.1"
                      value={fareInput}
                      onChange={(e) => setFareInput(e.target.value)}
                      className="fs-input font-mono-num"
                    />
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
                      placeholder="e.g. VKL 8492"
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
                      placeholder="White Bezza"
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
                      Mark Grab Booked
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
            <button
              type="button"
              onClick={handleLeave}
              className="w-full py-3 rounded-2xl text-xs font-bold flex items-center justify-center gap-1.5 border cursor-pointer"
              style={{
                backgroundColor: 'var(--danger-soft)',
                borderColor: 'transparent',
                color: 'var(--danger)',
              }}
            >
              <LogOut className="w-3.5 h-3.5" />
              {isHost ? 'Cancel Ride Lobby' : 'Leave Ride Lobby'}
            </button>
          )}
        </div>
      ) : (
        /* Group Chat Panel */
        <div className="flex-1 flex flex-col justify-between">
          <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
            {messages.map((m) => {
              const isMine = m.userId === currentUser.id;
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
                placeholder="Message your Grab group..."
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

            <p className="text-xs m-0 leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              Once you’ve transferred, tap <strong>Mark Paid</strong> in the riders list so the
              booker knows you’ve settled.
            </p>
          </div>
        </ModalDialog>
      )}
    </div>
  );
}

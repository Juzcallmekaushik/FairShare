import { useId, useMemo, useState, type ChangeEvent } from 'react';
import {
  Camera,
  Check,
  ChevronDown,
  ExternalLink,
  Loader2,
  TrendingDown,
} from 'lucide-react';
import {
  RIDE_PROVIDERS,
  buildProviderBookingLink,
  getRideProvider,
  type RideProviderMeta,
} from '../data/providers';
import { getStopById } from '../data/stops';
import { analyzeFareScreenshot } from '../lib/fareVerification';
import { notifyInApp } from '../lib/inAppNotification';
import { formatRm, getRouteEndpoints } from '../lib/utils';
import { ModalDialog } from './ModalDialog';
import type {
  Direction,
  FareSpotQuote,
  RideLobby,
  RideProvider,
  VehicleType,
} from '../types';

interface LiveFareCompareCardProps {
  stopId: string;
  direction: Direction;
  lobbies: RideLobby[];
  fareQuotes: FareSpotQuote[];
  clockTick: number;
  onSpotFare: (input: {
    stopId: string;
    direction: Direction;
    rideProvider: RideProvider;
    vehicleType: VehicleType;
    fareRm: number;
  }) => Promise<void>;
}

const LIVE_WINDOW_MS = 30 * 60_000; // 30 mins counts as "Live"

// Typical Klang Valley / Bukit Jalil relative pricing vs. Grab baseline when no live quote exists yet
const PROVIDER_ESTIMATE_MULTIPLIER: Record<RideProvider, number> = {
  grab: 1.0,
  airasia: 0.92,
  bolt: 0.9,
  maxim: 0.87,
  indrive: 0.84,
};

function estimateProviderFareRm(
  stopMin: number,
  stopMax: number,
  providerId: RideProvider,
  vehicleType: VehicleType
): number {
  const base4 = (stopMin + stopMax) / 2;
  const vehicleBase = vehicleType === 'grab_6' ? Math.max(base4 + 5, base4 * 1.38) : base4;
  const raw = vehicleBase * (PROVIDER_ESTIMATE_MULTIPLIER[providerId] ?? 1);
  // Round to nearest RM 0.50 (minimum RM 5.00)
  return Math.max(5, Math.round(raw * 2) / 2);
}

interface ProviderQuoteSummary {
  provider: RideProviderMeta;
  mode: 'live' | 'avg' | 'est';
  fareRm: number;
  perPaxRm: number;
  updatedAt?: string;
  sampleCount: number;
}

export function LiveFareCompareCard({
  stopId,
  direction,
  lobbies,
  fareQuotes,
  clockTick,
  onSpotFare,
}: LiveFareCompareCardProps) {
  const [vehicleType, setVehicleType] = useState<VehicleType>('grab_4');
  const [expanded, setExpanded] = useState(false);
  const [spotModalOpen, setSpotModalOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [copiedProvider, setCopiedProvider] = useState<RideProvider | null>(null);
  const fileInputId = useId();

  const stop = getStopById(stopId);
  const route = getRouteEndpoints(stopId, direction);
  const seatDivisor = vehicleType === 'grab_6' ? 6 : 4;

  // Combine crowdsourced fare quotes + verified lobby fares for this stop, direction & vehicle size
  const providerSummaries = useMemo<ProviderQuoteSummary[]>(() => {
    const cutoffLive = clockTick - LIVE_WINDOW_MS;

    type FarePoint = {
      rideProvider: RideProvider;
      fareRm: number;
      createdAt: string;
      ts: number;
    };

    const points: FarePoint[] = [];

    for (const q of fareQuotes) {
      if (q.stopId !== stopId || q.direction !== direction || q.vehicleType !== vehicleType) {
        continue;
      }
      if (!Number.isFinite(q.fareRm) || q.fareRm <= 0) continue;
      points.push({
        rideProvider: q.rideProvider,
        fareRm: q.fareRm,
        createdAt: q.createdAt,
        ts: new Date(q.createdAt).getTime(),
      });
    }

    for (const l of lobbies) {
      if (
        l.status === 'cancelled' ||
        l.stopId !== stopId ||
        l.direction !== direction ||
        l.vehicleType !== vehicleType
      ) {
        continue;
      }
      const fare = Number(l.actualFareRm ?? l.estimatedFareRm);
      if (!Number.isFinite(fare) || fare <= 0) continue;
      points.push({
        rideProvider: l.rideProvider,
        fareRm: fare,
        createdAt: l.createdAt,
        ts: new Date(l.createdAt).getTime(),
      });
    }

    return RIDE_PROVIDERS.map((provider) => {
      const matching = points
        .filter((p) => p.rideProvider === provider.id)
        .sort((a, b) => b.ts - a.ts);

      const livePoints = matching.filter((p) => p.ts >= cutoffLive);
      if (livePoints.length > 0) {
        const latest = livePoints[0];
        return {
          provider,
          mode: 'live',
          fareRm: latest.fareRm,
          perPaxRm: latest.fareRm / seatDivisor,
          updatedAt: latest.createdAt,
          sampleCount: livePoints.length,
        };
      }

      if (matching.length > 0) {
        const avg = matching.reduce((acc, p) => acc + p.fareRm, 0) / matching.length;
        return {
          provider,
          mode: 'avg',
          fareRm: avg,
          perPaxRm: avg / seatDivisor,
          updatedAt: matching[0].createdAt,
          sampleCount: matching.length,
        };
      }

      const estFare = estimateProviderFareRm(
        stop.typicalFareMin,
        stop.typicalFareMax,
        provider.id,
        vehicleType
      );
      return {
        provider,
        mode: 'est',
        fareRm: estFare,
        perPaxRm: estFare / seatDivisor,
        sampleCount: 0,
      };
    });
  }, [
    fareQuotes,
    lobbies,
    stopId,
    direction,
    vehicleType,
    clockTick,
    seatDivisor,
    stop.typicalFareMin,
    stop.typicalFareMax,
  ]);

  const liveCount = providerSummaries.filter((s) => s.mode === 'live').length;

  // Identify the cheapest live provider, else cheapest historical avg, else cheapest estimate
  const cheapestProviderId = useMemo<RideProvider | null>(() => {
    const liveCandidates = providerSummaries.filter((s) => s.mode === 'live');
    const avgCandidates = providerSummaries.filter((s) => s.mode === 'avg');
    const pool =
      liveCandidates.length > 0
        ? liveCandidates
        : avgCandidates.length > 0
          ? avgCandidates
          : providerSummaries;

    if (pool.length === 0) return null;
    const sorted = [...pool].sort((a, b) => a.fareRm - b.fareRm);
    return sorted[0].provider.id;
  }, [providerSummaries]);

  const handleOpenAppCopy = (providerId: RideProvider) => {
    const routeText = `${route.pickup} → ${route.dropoff}`;
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(routeText).catch(() => {});
    }
    setCopiedProvider(providerId);
    window.setTimeout(() => {
      setCopiedProvider((cur) => (cur === providerId ? null : cur));
    }, 1800);
  };

  const handleSpotFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const result = await analyzeFareScreenshot(file, vehicleType);
      if (result.ok && result.detectedFareRm !== undefined) {
        const provider = result.detectedProvider ?? 'grab';
        await onSpotFare({
          stopId,
          direction,
          rideProvider: provider,
          vehicleType,
          fareRm: result.detectedFareRm,
        });
        notifyInApp({
          tone: 'success',
          title: `Posted ${getRideProvider(provider).name}: ${formatRm(result.detectedFareRm)}`,
        });
        setSpotModalOpen(false);
      } else {
        notifyInApp({
          tone: 'error',
          title: result.summary || 'Screenshot rejected',
          message:
            result.reason ||
            'Please upload a fresh (<10 mins) Grab, Bolt, inDrive, AirAsia Move, or Maxim fare screenshot.',
        });
      }
    } catch (err) {
      notifyInApp({
        tone: 'error',
        title: 'Could not verify fare screenshot',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const cheapestSummary = useMemo(
    () => providerSummaries.find((s) => s.provider.id === cheapestProviderId) ?? null,
    [providerSummaries, cheapestProviderId]
  );

  return (
    <>
      <section
        className="rounded-2xl px-3 py-2 border"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        {/* Clean Compact Header */}
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            className="flex items-center gap-2.5 min-w-0 flex-1 text-left bg-transparent border-0 p-0 cursor-pointer fs-focus-ring rounded-lg"
          >
            <div
              className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
              style={{
                backgroundColor: 'var(--brand-soft)',
                color: 'var(--brand)',
              }}
            >
              <TrendingDown className="w-3.5 h-3.5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-extrabold leading-tight">Live Fares</span>
                {liveCount > 0 && (
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                )}
              </div>
              <div
                className="text-[11px] font-semibold truncate leading-tight mt-0.5"
                style={{
                  color:
                    cheapestSummary && cheapestSummary.mode !== 'est'
                      ? 'var(--brand)'
                      : 'var(--text-muted)',
                }}
              >
                {cheapestSummary
                  ? cheapestSummary.mode === 'est'
                    ? `Est. from ~${formatRm(cheapestSummary.perPaxRm)}/pax`
                    : `${cheapestSummary.provider.shortName} · ${formatRm(cheapestSummary.perPaxRm)}/pax`
                  : 'Compare 5 ride apps'}
              </div>
            </div>
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setSpotModalOpen(true);
              }}
              className="py-1.5 px-2.5 rounded-full text-[11px] font-extrabold inline-flex items-center gap-1 border-0 cursor-pointer transition-transform active:scale-[0.97] fs-focus-ring"
              style={{
                backgroundColor: 'var(--brand)',
                color: 'var(--brand-text)',
              }}
            >
              <Camera className="w-3 h-3" aria-hidden="true" />
              <span>Spot</span>
            </button>

            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              aria-expanded={expanded}
              aria-label={expanded ? 'Collapse live fares' : 'Expand live fares'}
              className="w-7 h-7 rounded-full flex items-center justify-center border-0 cursor-pointer fs-focus-ring"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                color: 'var(--text-secondary)',
              }}
            >
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform ${expanded ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>

        {/* Expandable 5-App Fare Comparison */}
        {expanded && (
          <div className="pt-2.5 mt-2 border-t space-y-2" style={{ borderColor: 'var(--border-subtle)' }}>
            <div className="flex items-center justify-between gap-2">
              <div
                className="inline-flex p-0.5 rounded-lg"
                style={{ backgroundColor: 'var(--bg-elevated)' }}
                role="group"
                aria-label="Vehicle size for fare comparison"
              >
                {(['grab_4', 'grab_6'] as const).map((vt) => {
                  const active = vehicleType === vt;
                  return (
                    <button
                      key={vt}
                      type="button"
                      onClick={() => setVehicleType(vt)}
                      className="px-2.5 py-1 rounded-md text-[11px] font-bold border-0 cursor-pointer transition-all fs-focus-ring"
                      style={
                        active
                          ? {
                              backgroundColor: 'var(--bg-surface)',
                              color: 'var(--text-primary)',
                              boxShadow: '0 1px 2px rgba(15, 31, 24, 0.08)',
                            }
                          : {
                              backgroundColor: 'transparent',
                              color: 'var(--text-muted)',
                            }
                      }
                    >
                      {vt === 'grab_4' ? '4-Seat' : '6-Seat'}
                    </button>
                  );
                })}
              </div>
              <span className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                Split ÷ {seatDivisor}
              </span>
            </div>

            <div
              className="rounded-xl border divide-y overflow-hidden"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              {providerSummaries.map((item) => {
                const { provider, mode, perPaxRm } = item;
                const isCheapest = cheapestProviderId === provider.id;
                const isEstimate = mode === 'est';
                const link = buildProviderBookingLink(provider.id, stopId, direction);
                const isCopied = copiedProvider === provider.id;

                return (
                  <a
                    key={provider.id}
                    href={link.href}
                    target={link.isExternalWeb ? '_blank' : undefined}
                    rel={link.isExternalWeb ? 'noreferrer' : undefined}
                    onClick={() => handleOpenAppCopy(provider.id)}
                    className="flex items-center justify-between gap-3 px-3 py-2.5 no-underline transition-colors fs-focus-ring"
                    style={{
                      backgroundColor: isCheapest
                        ? 'color-mix(in srgb, var(--brand-soft) 55%, var(--bg-surface))'
                        : 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: provider.accent }}
                        aria-hidden="true"
                      />
                      <span className="text-[13px] font-bold truncate">{provider.shortName}</span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {isCopied ? (
                        <span
                          className="inline-flex items-center gap-1 text-xs font-bold"
                          style={{ color: 'var(--brand)' }}
                        >
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          Copied
                        </span>
                      ) : (
                        <span
                          className="text-[13px] font-extrabold font-mono-num"
                          style={{
                            color: isCheapest
                              ? 'var(--brand)'
                              : isEstimate
                                ? 'var(--text-secondary)'
                                : 'var(--text-primary)',
                          }}
                        >
                          {isEstimate ? `~${formatRm(perPaxRm)}/pax` : `${formatRm(perPaxRm)}/pax`}
                        </span>
                      )}
                      <ExternalLink
                        className="w-3.5 h-3.5 shrink-0"
                        style={{ color: 'var(--text-muted)' }}
                        aria-hidden="true"
                      />
                    </div>
                  </a>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Spot a Live Fare Modal (OCR Verified, Zero Image Storage) */}
      <ModalDialog
        open={spotModalOpen}
        onClose={() => {
          if (!uploading) setSpotModalOpen(false);
        }}
        title="Spot a Live Fare"
        subtitle={`${stop.shortName} ${direction === 'to_apu' ? '→ APU Campus' : '← APU Campus'} · ${vehicleType === 'grab_4' ? '4-Seater' : '6-Seater'}`}
      >
        <div className="space-y-4">
          <p className="text-xs m-0 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            Upload a fresh (<strong>&lt;10 mins</strong>) fare screenshot from{' '}
            <strong>Grab, Bolt, inDrive, AirAsia Move, or Maxim</strong>. FairShare auto-detects the app and
            price so students at {stop.shortName} can see who’s cheapest right now.
          </p>

          {uploading ? (
            <div
              role="status"
              aria-live="polite"
              className="rounded-2xl p-6 border flex flex-col items-center justify-center gap-2 text-center"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <Loader2
                className="w-5 h-5 animate-spin"
                style={{ color: 'var(--brand)' }}
                aria-hidden="true"
              />
              <span className="text-xs font-bold" style={{ color: 'var(--text-secondary)' }}>
                Scanning app, RM fare &amp; timestamp...
              </span>
            </div>
          ) : (
            <>
              <label
                htmlFor={fileInputId}
                className="fs-file-trigger w-full py-5 px-4 rounded-2xl border border-dashed flex flex-col items-center justify-center gap-2 text-center cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              >
                <input
                  id={fileInputId}
                  type="file"
                  accept="image/*"
                  onChange={handleSpotFileChange}
                  disabled={uploading}
                  className="visually-hidden"
                />
                <div
                  className="w-10 h-10 rounded-xl flex items-center justify-center"
                  style={{ backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }}
                >
                  <Camera className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <div className="text-xs font-extrabold">Upload Fare Screenshot</div>
                  <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    Only the verified RM price is saved — screenshot isn’t stored
                  </div>
                </div>
              </label>
            </>
          )}
        </div>
      </ModalDialog>
    </>
  );
}

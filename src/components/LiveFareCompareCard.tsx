import { useId, useMemo, useState, type ChangeEvent } from 'react';
import {
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  Loader2,
  Sparkles,
  TrendingDown,
  XCircle,
} from 'lucide-react';
import {
  RIDE_PROVIDERS,
  buildProviderBookingLink,
  getRideProvider,
  type RideProviderMeta,
} from '../data/providers';
import { getStopById } from '../data/stops';
import { analyzeFareScreenshot, type FareAnalysisResult } from '../lib/fareVerification';
import { formatRm, getRouteEndpoints, timeAgo } from '../lib/utils';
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

interface ProviderQuoteSummary {
  provider: RideProviderMeta;
  mode: 'live' | 'avg' | 'empty';
  fareRm: number | null;
  perPaxRm: number | null;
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
  const [analysis, setAnalysis] = useState<FareAnalysisResult | null>(null);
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

      return {
        provider,
        mode: 'empty',
        fareRm: null,
        perPaxRm: null,
        sampleCount: 0,
      };
    });
  }, [fareQuotes, lobbies, stopId, direction, vehicleType, clockTick, seatDivisor]);

  const liveCount = providerSummaries.filter((s) => s.mode === 'live').length;

  // Identify the cheapest live provider (or cheapest historical average if >= 2 averages exist)
  const cheapestProviderId = useMemo<RideProvider | null>(() => {
    const liveCandidates = providerSummaries.filter(
      (s) => s.mode === 'live' && s.fareRm !== null
    );
    const pool =
      liveCandidates.length > 0
        ? liveCandidates
        : providerSummaries.filter((s) => s.mode === 'avg' && s.fareRm !== null);

    if (pool.length === 0) return null;
    const sorted = [...pool].sort((a, b) => (a.fareRm ?? Infinity) - (b.fareRm ?? Infinity));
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
    setAnalysis(null);
    try {
      const result = await analyzeFareScreenshot(file, vehicleType);
      setAnalysis(result);
      if (result.ok && result.detectedFareRm !== undefined) {
        const provider = result.detectedProvider ?? 'grab';
        await onSpotFare({
          stopId,
          direction,
          rideProvider: provider,
          vehicleType,
          fareRm: result.detectedFareRm,
        });
        window.setTimeout(() => {
          setSpotModalOpen(false);
          setAnalysis(null);
        }, 900);
      }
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
        {/* Ultra-Compact Single-Strip Header (matches Remind-Me height) */}
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            className="flex items-center gap-2 min-w-0 flex-1 text-left bg-transparent border-0 p-0 cursor-pointer fs-focus-ring rounded-lg"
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
                <span className="text-[11.5px] font-extrabold truncate leading-tight">
                  Live Fares
                </span>
                {liveCount > 0 && (
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                )}
                {cheapestSummary && cheapestSummary.perPaxRm !== null && (
                  <span
                    className="text-[10px] font-extrabold font-mono-num px-1.5 py-0.25 rounded-full shrink-0"
                    style={{
                      backgroundColor: 'var(--brand-soft)',
                      color: 'var(--brand)',
                    }}
                  >
                    {cheapestSummary.provider.shortName} {formatRm(cheapestSummary.perPaxRm)}/p
                  </span>
                )}
              </div>
              <div
                className="text-[10.5px] truncate leading-tight mt-0.5"
                style={{ color: 'var(--text-muted)' }}
              >
                {cheapestSummary && cheapestSummary.fareRm !== null
                  ? `Best ${formatRm(cheapestSummary.fareRm)} total · Tap to compare 5 apps`
                  : 'Compare Grab, Bolt, inDrive, AirAsia & Maxim'}
              </div>
            </div>
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setAnalysis(null);
                setSpotModalOpen(true);
              }}
              className="py-1 px-2.5 rounded-full text-[10.5px] font-extrabold inline-flex items-center gap-1 border-0 cursor-pointer transition-transform active:scale-[0.97] fs-focus-ring"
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
                      className="px-2 py-0.5 rounded-md text-[10.5px] font-bold border-0 cursor-pointer transition-all fs-focus-ring"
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
              <span className="text-[10px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                Split ÷ {seatDivisor} · Tap app to check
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
                const { provider, mode, fareRm, perPaxRm, updatedAt } = item;
                const isCheapest = cheapestProviderId === provider.id && fareRm !== null;
                const link = buildProviderBookingLink(provider.id, stopId, direction);
                const isCopied = copiedProvider === provider.id;

                return (
                  <a
                    key={provider.id}
                    href={link.href}
                    target={link.isExternalWeb ? '_blank' : undefined}
                    rel={link.isExternalWeb ? 'noreferrer' : undefined}
                    onClick={() => handleOpenAppCopy(provider.id)}
                    className="flex items-center justify-between gap-2 px-3 py-2 no-underline transition-colors fs-focus-ring"
                    style={{
                      backgroundColor: isCheapest
                        ? 'color-mix(in srgb, var(--brand-soft) 50%, var(--bg-surface))'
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
                      <span className="text-xs font-extrabold truncate">{provider.shortName}</span>
                      {isCheapest && (
                        <span
                          className="inline-flex items-center gap-0.5 text-[9.5px] font-extrabold px-1.5 py-0.25 rounded-full shrink-0"
                          style={{
                            backgroundColor: 'var(--brand)',
                            color: 'var(--brand-text)',
                          }}
                        >
                          <Sparkles className="w-2.5 h-2.5" aria-hidden="true" />
                          Best
                        </span>
                      )}
                      {fareRm !== null && (
                        <span
                          className="text-[10px] font-medium truncate"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          {mode === 'live' && updatedAt ? timeAgo(updatedAt) : 'Avg'}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {isCopied ? (
                        <span
                          className="inline-flex items-center gap-1 text-[11px] font-bold"
                          style={{ color: 'var(--brand)' }}
                        >
                          <Check className="w-3 h-3" aria-hidden="true" />
                          Copied
                        </span>
                      ) : fareRm !== null && perPaxRm !== null ? (
                        <div className="flex items-baseline gap-1.5 font-mono-num">
                          <span className="text-xs font-black tracking-tight">
                            {formatRm(fareRm)}
                          </span>
                          <span
                            className="text-[10.5px] font-bold"
                            style={{ color: 'var(--brand)' }}
                          >
                            {formatRm(perPaxRm)}/{seatDivisor === 6 ? '6p' : '4p'}
                          </span>
                        </div>
                      ) : (
                        <span
                          className="text-[11px] font-semibold"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          Check
                        </span>
                      )}
                      <ExternalLink
                        className="w-3 h-3 shrink-0"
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
              {analysis && (
                <div
                  className="rounded-2xl p-3.5 border space-y-2.5"
                  style={{
                    backgroundColor: analysis.ok
                      ? 'var(--brand-soft)'
                      : 'color-mix(in srgb, var(--danger-soft) 35%, var(--bg-surface))',
                    borderColor: analysis.ok
                      ? 'color-mix(in srgb, var(--brand) 35%, transparent)'
                      : 'color-mix(in srgb, var(--danger) 35%, transparent)',
                  }}
                >
                  <div
                    className="text-xs font-extrabold flex items-center gap-1.5"
                    style={{ color: analysis.ok ? 'var(--brand)' : 'var(--danger)' }}
                  >
                    {analysis.ok ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    ) : (
                      <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                    )}
                    <span>
                      {analysis.ok && analysis.detectedFareRm !== undefined
                        ? `Posted ${getRideProvider(analysis.detectedProvider).name}: ${formatRm(analysis.detectedFareRm)}`
                        : analysis.summary}
                    </span>
                  </div>
                  {!analysis.ok && analysis.reason && (
                    <p
                      className="text-[11px] m-0 leading-snug"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {analysis.reason}
                    </p>
                  )}
                </div>
              )}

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

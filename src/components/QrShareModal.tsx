import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, MessageCircle, Share2 } from 'lucide-react';
import { getRideProvider } from '../data/providers';
import { buildShareUrl, formatRm, calculateFareBreakdown, getRouteEndpoints } from '../lib/utils';
import { BrandMark } from './BrandMark';
import { ModalDialog } from './ModalDialog';
import type { RideLobby } from '../types';

interface QrShareModalProps {
  open: boolean;
  onClose: () => void;
  lobby: RideLobby | null;
}

export function QrShareModal({ open, onClose, lobby }: QrShareModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const shareUrl = lobby ? buildShareUrl(lobby.shortCode) : '';

  useEffect(() => {
    if (!open || !lobby) return;
    let cancelled = false;
    QRCode.toDataURL(shareUrl, {
      width: 240,
      margin: 2,
      color: {
        dark: '#064e3b',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });

    return () => {
      cancelled = true;
    };
  }, [open, lobby, shareUrl]);

  if (!lobby) return null;

  const route = getRouteEndpoints(lobby.stopId, lobby.direction, lobby.meetingPoint);
  const breakdown = calculateFareBreakdown(lobby);
  const seatsLeft = Math.max(0, lobby.maxSeats - lobby.participants.length);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored
    }
  };

  const provider = getRideProvider(lobby.rideProvider);
  const seatsPhrase =
    seatsLeft > 0
      ? `${seatsLeft} seat${seatsLeft === 1 ? '' : 's'} left`
      : 'Ride lobby';
  const whatsappText = `${seatsPhrase} from ${route.pickup} → ${route.dropoff} (~${formatRm(breakdown.perPersonFull)}/pax on ${provider.name}${lobby.departureLabel ? ` · ${lobby.departureLabel}` : ''}) — join: ${shareUrl}`;
  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(whatsappText)}`;

  const handleNativeShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: `Join my FairShare ${provider.name} (${route.pickup} → ${route.dropoff})`,
          text: `${seatsLeft} seat${seatsLeft === 1 ? '' : 's'} left! Split ${provider.name} ~${formatRm(breakdown.perPersonFull)}/pax. Code: ${lobby.shortCode}`,
          url: shareUrl,
        });
      } catch {
        // User dismissed share sheet
      }
    } else {
      void handleCopy();
    }
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={`Scan to Join This ${provider.name}`}
      subtitle="Show this QR to APU students waiting beside you"
    >
      <div className="text-center space-y-4">
        <div
          className="inline-flex flex-col items-center p-4 rounded-3xl border bg-white"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="mb-2">
            <BrandMark size="sm" />
          </div>
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt={`QR code to join FairShare lobby ${lobby.shortCode}`}
              className="w-52 h-52 rounded-xl"
            />
          ) : (
            <div className="w-52 h-52 flex items-center justify-center text-xs text-slate-500">
              Generating QR...
            </div>
          )}
          <div className="mt-2 font-mono-num text-xl font-extrabold tracking-[0.2em] text-emerald-900">
            {lobby.shortCode}
          </div>
        </div>

        <div
          className="rounded-2xl p-3 text-xs space-y-1"
          style={{ backgroundColor: 'var(--bg-elevated)' }}
        >
          <div className="font-extrabold">
            {route.pickup} → {route.dropoff}
          </div>
          <div style={{ color: 'var(--text-secondary)' }}>
            {seatsLeft} {seatsLeft === 1 ? 'seat' : 'seats'} open · Est.{' '}
            <span className="font-mono-num font-bold" style={{ color: 'var(--brand)' }}>
              {formatRm(breakdown.perPersonFull)}/pax
            </span>
          </div>
        </div>

        <div className="space-y-2">
          <a
            href={whatsappHref}
            target="_blank"
            rel="noreferrer"
            className="w-full py-3 px-4 rounded-2xl text-xs font-extrabold flex items-center justify-center gap-1.5 no-underline transition-transform active:scale-[0.98] fs-focus-ring"
            style={{
              backgroundColor: '#16a34a',
              color: '#ffffff',
            }}
          >
            <MessageCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Share to WhatsApp Group</span>
          </a>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className="py-2.5 px-3 rounded-2xl text-xs font-extrabold border flex items-center justify-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5" style={{ color: 'var(--brand)' }} />
                  Link Copied!
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy Link
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleNativeShare}
              className="py-2.5 px-3 rounded-2xl text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: 'var(--brand-soft)',
                color: 'var(--brand)',
              }}
            >
              <Share2 className="w-3.5 h-3.5" />
              More Apps
            </button>
          </div>
        </div>
      </div>
    </ModalDialog>
  );
}

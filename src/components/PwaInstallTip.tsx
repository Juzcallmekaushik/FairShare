import { useEffect, useState } from 'react';
import { Download, Share, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISSED_KEY = 'fairshare_pwa_install_tip_dismissed_v1';

function isRunningStandalone(): boolean {
  if (typeof window === 'undefined') return true;
  const standaloneMedia = window.matchMedia?.('(display-mode: standalone)')?.matches;
  const iosStandalone = Boolean(
    (window.navigator as Navigator & { standalone?: boolean }).standalone
  );
  return Boolean(standaloneMedia || iosStandalone);
}

function isIosSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  const isIos = /iPad|iPhone|iPod/i.test(ua);
  const isWebKit = /WebKit/i.test(ua);
  const isOtherIosBrowser = /CriOS|FxiOS|OPiOS|EdgiOS/i.test(ua);
  return isIos && isWebKit && !isOtherIosBrowser;
}

function loadDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Compact, dismissible "Add to Home Screen" tip for first-time mobile web visitors.
 * Automatically hidden once installed as a PWA or dismissed.
 */
export function PwaInstallTip() {
  const [dismissed, setDismissed] = useState<boolean>(() => loadDismissed());
  const [standalone, setStandalone] = useState<boolean>(() => isRunningStandalone());
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installing, setInstalling] = useState(false);

  const ios = isIosSafari();

  useEffect(() => {
    if (standalone || dismissed) return;

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const handleInstalled = () => {
      setStandalone(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, [standalone, dismissed]);

  if (standalone || dismissed) return null;
  // On non-iOS browsers without an active install prompt, show concise browser menu tip only on mobile
  const canDirectInstall = Boolean(deferredPrompt);

  const handleDismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISSED_KEY, '1');
    } catch {
      // Ignore storage errors
    }
  };

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    setInstalling(true);
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setStandalone(true);
      }
      setDeferredPrompt(null);
    } catch {
      // Ignore dismissed prompt
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div
      className="rounded-2xl px-3 py-2 border flex items-center justify-between gap-2"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="flex items-center gap-2 min-w-0 flex-1">
        <span
          className="w-7 h-7 rounded-xl flex items-center justify-center shrink-0"
          style={{ backgroundColor: 'var(--brand-soft)', color: 'var(--brand)' }}
          aria-hidden="true"
        >
          {ios ? <Share className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
        </span>
        <div className="min-w-0 leading-tight">
          <div className="text-[11.5px] font-extrabold truncate" style={{ color: 'var(--text-primary)' }}>
            Add FairShare to Home Screen
          </div>
          <div className="text-[10.5px] truncate mt-0.5" style={{ color: 'var(--text-muted)' }}>
            {ios
              ? 'Tap Share → Add to Home Screen for reliable alerts'
              : canDirectInstall
                ? '1-tap install for faster launch & bus-stop alerts'
                : 'Browser menu (⋮) → Add to Home Screen'}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1 shrink-0">
        {canDirectInstall && (
          <button
            type="button"
            disabled={installing}
            onClick={() => void handleInstall()}
            className="px-2.5 py-1 rounded-xl text-[11px] font-extrabold border-0 cursor-pointer whitespace-nowrap transition-transform active:scale-[0.97]"
            style={{
              backgroundColor: 'var(--brand)',
              color: 'var(--brand-text)',
            }}
          >
            {installing ? '...' : 'Install'}
          </button>
        )}
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Dismiss install tip"
          className="w-6 h-6 rounded-lg flex items-center justify-center border-0 bg-transparent cursor-pointer"
          style={{ color: 'var(--text-muted)' }}
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

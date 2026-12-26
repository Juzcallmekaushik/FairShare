import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, CheckCircle2, X, XCircle } from 'lucide-react';
import {
  subscribeInAppNotifications,
  type InAppNotification,
} from '../lib/inAppNotification';

/**
 * Global floating in-app notification banner.
 * Uses native `popover="manual"` so it enters the browser Top Layer and renders
 * smoothly ABOVE any open `<dialog>` modal (e.g. Create Ride, Spot Live Fare, Receipt Upload).
 */
export function InAppNotificationHost() {
  const [active, setActive] = useState<InAppNotification | null>(null);
  const [visible, setVisible] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);
  const dismissTimerRef = useRef<number | null>(null);
  const cleanupTimerRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (dismissTimerRef.current !== null) {
      window.clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
    if (cleanupTimerRef.current !== null) {
      window.clearTimeout(cleanupTimerRef.current);
      cleanupTimerRef.current = null;
    }
  }, []);

  const hidePopoverSafe = useCallback(() => {
    const el = popoverRef.current as (HTMLDivElement & {
      hidePopover?: () => void;
    }) | null;
    if (!el) return;
    try {
      if (el.matches(':popover-open') && typeof el.hidePopover === 'function') {
        el.hidePopover();
      }
    } catch {
      // Ignore unsupported Popover API environments
    }
  }, []);

  const dismiss = useCallback(() => {
    clearTimers();
    setVisible(false);
    cleanupTimerRef.current = window.setTimeout(() => {
      hidePopoverSafe();
      setActive(null);
    }, 240);
  }, [clearTimers, hidePopoverSafe]);

  useEffect(() => {
    return subscribeInAppNotifications((notif) => {
      clearTimers();
      setActive(notif);

      // Re-promote popover to the very top of the top-layer stack (above any active <dialog>)
      window.requestAnimationFrame(() => {
        const el = popoverRef.current as (HTMLDivElement & {
          showPopover?: () => void;
          hidePopover?: () => void;
        }) | null;
        if (el && typeof el.showPopover === 'function') {
          try {
            if (el.matches(':popover-open') && typeof el.hidePopover === 'function') {
              el.hidePopover();
            }
            el.showPopover();
          } catch {
            // Fallback to fixed z-index positioning
          }
        }
        setVisible(true);
      });

      dismissTimerRef.current = window.setTimeout(() => {
        dismiss();
      }, notif.durationMs);
    });
  }, [clearTimers, dismiss]);

  useEffect(() => clearTimers, [clearTimers]);

  const tone = active?.tone ?? 'info';
  const accentColor =
    tone === 'error'
      ? 'var(--danger)'
      : tone === 'success'
        ? 'var(--brand)'
        : 'var(--brand)';
  const iconBg =
    tone === 'error'
      ? 'var(--danger-soft)'
      : 'var(--brand-soft)';
  const borderColor =
    tone === 'error'
      ? 'color-mix(in srgb, var(--danger) 35%, var(--border-subtle))'
      : tone === 'success'
        ? 'color-mix(in srgb, var(--brand) 35%, var(--border-subtle))'
        : 'var(--border-subtle)';

  return (
    <div
      ref={popoverRef}
      popover="manual"
      data-visible={visible ? 'true' : 'false'}
      aria-live={tone === 'error' ? 'assertive' : 'polite'}
      role={tone === 'error' ? 'alert' : 'status'}
      className="fs-inapp-notif"
    >
      {active && (
        <div
          className="fs-inapp-notif-card rounded-2xl px-3.5 py-3 border flex items-start gap-2.5"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor,
            color: 'var(--text-primary)',
          }}
        >
          <span
            className="w-7 h-7 rounded-xl flex items-center justify-center shrink-0 mt-0.5"
            style={{ backgroundColor: iconBg, color: accentColor }}
            aria-hidden="true"
          >
            {tone === 'error' ? (
              <XCircle className="w-4 h-4" />
            ) : tone === 'success' ? (
              <CheckCircle2 className="w-4 h-4" />
            ) : (
              <Bell className="w-4 h-4" />
            )}
          </span>

          <div className="min-w-0 flex-1 overflow-hidden">
            <div
              className="text-xs font-extrabold leading-snug break-words [overflow-wrap:anywhere]"
              style={{ color: tone === 'error' ? 'var(--danger)' : 'var(--text-primary)' }}
            >
              {active.title}
            </div>
            {active.message && (
              <p
                className="text-[11px] m-0 mt-0.5 leading-snug break-words [overflow-wrap:anywhere]"
                style={{ color: 'var(--text-secondary)' }}
              >
                {active.message}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={dismiss}
            aria-label="Dismiss notification"
            className="w-6 h-6 rounded-lg flex items-center justify-center shrink-0 cursor-pointer border-0 bg-transparent transition-opacity hover:opacity-75"
            style={{ color: 'var(--text-muted)' }}
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

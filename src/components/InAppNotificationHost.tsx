import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { AlertTriangle, Bell, CheckCircle2, X, XCircle } from 'lucide-react';
import {
  subscribeInAppNotifications,
  type InAppNotification,
  type InAppNotifTone,
} from '../lib/inAppNotification';

const MAX_VISIBLE_TOASTS = 3;

interface ToastEntry {
  notif: InAppNotification;
  visible: boolean;
  paused: boolean;
  remainingMs: number;
  startedAt: number;
  dragY: number;
}

function getToneStyles(tone: InAppNotifTone) {
  switch (tone) {
    case 'error':
      return {
        accent: 'var(--danger)',
        iconBg: 'var(--danger-soft)',
        border: 'color-mix(in srgb, var(--danger) 32%, var(--border-subtle))',
        titleColor: 'var(--danger)',
        Icon: XCircle,
      };
    case 'warning':
      return {
        accent: 'var(--warning)',
        iconBg: 'var(--warning-soft)',
        border: 'color-mix(in srgb, var(--warning) 35%, var(--border-subtle))',
        titleColor: 'var(--text-primary)',
        Icon: AlertTriangle,
      };
    case 'success':
      return {
        accent: 'var(--brand)',
        iconBg: 'var(--brand-soft)',
        border: 'color-mix(in srgb, var(--brand) 32%, var(--border-subtle))',
        titleColor: 'var(--text-primary)',
        Icon: CheckCircle2,
      };
    default:
      return {
        accent: 'var(--brand)',
        iconBg: 'var(--brand-soft)',
        border: 'color-mix(in srgb, var(--brand) 20%, var(--border-subtle))',
        titleColor: 'var(--text-primary)',
        Icon: Bell,
      };
  }
}

/**
 * Global floating in-app notification stack.
 * Uses native `popover="manual"` so it enters the browser Top Layer and renders
 * above any open `<dialog>` modal, with swipe-to-dismiss on mobile and hover/focus pause.
 */
export function InAppNotificationHost() {
  const [toasts, setToasts] = useState<ToastEntry[]>([]);
  const popoverRef = useRef<HTMLDivElement>(null);
  const timersRef = useRef<Map<number, number>>(new Map());
  const cleanupTimersRef = useRef<Map<number, number>>(new Map());
  const dragStateRef = useRef<{ id: number; startY: number } | null>(null);

  const clearTimerFor = useCallback((id: number) => {
    const t = timersRef.current.get(id);
    if (t !== undefined) {
      window.clearTimeout(t);
      timersRef.current.delete(t);
      timersRef.current.delete(id);
    }
    const ct = cleanupTimersRef.current.get(id);
    if (ct !== undefined) {
      window.clearTimeout(ct);
      cleanupTimersRef.current.delete(id);
    }
  }, []);

  const hidePopoverIfEmpty = useCallback((nextCount: number) => {
    if (nextCount > 0) return;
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

  const dismiss = useCallback(
    (id: number) => {
      clearTimerFor(id);
      setToasts((prev) => prev.map((t) => (t.notif.id === id ? { ...t, visible: false } : t)));
      const cleanupId = window.setTimeout(() => {
        cleanupTimersRef.current.delete(id);
        setToasts((prev) => {
          const next = prev.filter((t) => t.notif.id !== id);
          hidePopoverIfEmpty(next.length);
          return next;
        });
      }, 220);
      cleanupTimersRef.current.set(id, cleanupId);
    },
    [clearTimerFor, hidePopoverIfEmpty]
  );

  const scheduleDismiss = useCallback(
    (id: number, delayMs: number) => {
      const existing = timersRef.current.get(id);
      if (existing !== undefined) {
        window.clearTimeout(existing);
      }
      const timerId = window.setTimeout(() => {
        timersRef.current.delete(id);
        dismiss(id);
      }, Math.max(400, delayMs));
      timersRef.current.set(id, timerId);
    },
    [dismiss]
  );

  const pauseToast = useCallback((id: number) => {
    const existing = timersRef.current.get(id);
    if (existing !== undefined) {
      window.clearTimeout(existing);
      timersRef.current.delete(id);
    }
    setToasts((prev) =>
      prev.map((t) => {
        if (t.notif.id !== id || t.paused) return t;
        const elapsed = Math.max(0, Date.now() - t.startedAt);
        return {
          ...t,
          paused: true,
          remainingMs: Math.max(600, t.remainingMs - elapsed),
        };
      })
    );
  }, []);

  const resumeToast = useCallback(
    (id: number) => {
      setToasts((prev) =>
        prev.map((t) => {
          if (t.notif.id !== id || !t.paused) return t;
          scheduleDismiss(id, t.remainingMs);
          return {
            ...t,
            paused: false,
            startedAt: Date.now(),
          };
        })
      );
    },
    [scheduleDismiss]
  );

  useEffect(() => {
    return subscribeInAppNotifications((notif) => {
      const now = Date.now();
      setToasts((prev) => {
        const trimmed = prev.slice(-(MAX_VISIBLE_TOASTS - 1));
        const evicted = prev.slice(0, Math.max(0, prev.length - (MAX_VISIBLE_TOASTS - 1)));
        for (const old of evicted) {
          clearTimerFor(old.notif.id);
        }
        return [
          ...trimmed,
          {
            notif,
            visible: false,
            paused: false,
            remainingMs: notif.durationMs,
            startedAt: now,
            dragY: 0,
          },
        ];
      });

      scheduleDismiss(notif.id, notif.durationMs);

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
        setToasts((prev) =>
          prev.map((t) => (t.notif.id === notif.id ? { ...t, visible: true } : t))
        );
      });
    });
  }, [clearTimerFor, scheduleDismiss]);

  useEffect(() => {
    return () => {
      for (const t of timersRef.current.values()) window.clearTimeout(t);
      for (const t of cleanupTimersRef.current.values()) window.clearTimeout(t);
      timersRef.current.clear();
      cleanupTimersRef.current.clear();
    };
  }, []);

  const handlePointerDown = (id: number, e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    dragStateRef.current = { id, startY: e.clientY };
    pauseToast(id);
  };

  const handlePointerMove = (id: number, e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current || dragStateRef.current.id !== id) return;
    const delta = Math.min(18, e.clientY - dragStateRef.current.startY);
    setToasts((prev) => prev.map((t) => (t.notif.id === id ? { ...t, dragY: delta } : t)));
  };

  const handlePointerUp = (id: number, e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current || dragStateRef.current.id !== id) return;
    const delta = e.clientY - dragStateRef.current.startY;
    dragStateRef.current = null;
    if (delta < -26) {
      dismiss(id);
      return;
    }
    setToasts((prev) => prev.map((t) => (t.notif.id === id ? { ...t, dragY: 0 } : t)));
    resumeToast(id);
  };

  return (
    <div
      ref={popoverRef}
      popover="manual"
      role="region"
      aria-label="Notifications"
      className="fs-inapp-notif"
    >
      <div className="fs-inapp-notif-stack">
        {toasts.map(({ notif, visible, paused, dragY }) => {
          const { accent, iconBg, border, titleColor, Icon } = getToneStyles(notif.tone);
          const isError = notif.tone === 'error';
          return (
            <div
              key={notif.id}
              data-visible={visible ? 'true' : 'false'}
              data-paused={paused ? 'true' : 'false'}
              aria-live={isError ? 'assertive' : 'polite'}
              role={isError ? 'alert' : 'status'}
              onMouseEnter={() => pauseToast(notif.id)}
              onMouseLeave={() => resumeToast(notif.id)}
              onFocusCapture={() => pauseToast(notif.id)}
              onBlurCapture={() => resumeToast(notif.id)}
              onPointerDown={(e) => handlePointerDown(notif.id, e)}
              onPointerMove={(e) => handlePointerMove(notif.id, e)}
              onPointerUp={(e) => handlePointerUp(notif.id, e)}
              onPointerCancel={(e) => handlePointerUp(notif.id, e)}
              className="fs-inapp-notif-card relative overflow-hidden rounded-2xl px-3.5 py-3 border flex items-start gap-3 touch-pan-x select-none"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--bg-surface) 92%, transparent)',
                borderColor: border,
                color: 'var(--text-primary)',
                transform: visible
                  ? `translate3d(0, ${dragY}px, 0) scale(1)`
                  : 'translate3d(0, -14px, 0) scale(0.96)',
                opacity: visible ? Math.max(0.25, 1 - Math.abs(Math.min(0, dragY)) / 70) : 0,
              }}
            >
              {/* Left tone accent pill */}
              <span
                className="absolute left-0 top-2.5 bottom-2.5 w-1 rounded-r-full"
                style={{ backgroundColor: accent }}
                aria-hidden="true"
              />

              <span
                className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ml-0.5"
                style={{ backgroundColor: iconBg, color: accent }}
                aria-hidden="true"
              >
                <Icon className="w-4 h-4" />
              </span>

              <div className="min-w-0 flex-1 overflow-hidden">
                <div
                  className="text-[13px] font-extrabold leading-snug break-words [overflow-wrap:anywhere]"
                  style={{ color: titleColor }}
                >
                  {notif.title}
                </div>
                {notif.message && (
                  <p
                    className="text-[11.5px] m-0 mt-0.5 leading-snug break-words [overflow-wrap:anywhere]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {notif.message}
                  </p>
                )}
                {notif.action && (
                  <button
                    type="button"
                    onClick={() => {
                      notif.action?.onClick();
                      dismiss(notif.id);
                    }}
                    className="mt-2 inline-flex items-center px-2.5 py-1 rounded-lg text-[11px] font-bold border-0 cursor-pointer transition-opacity hover:opacity-85"
                    style={{ backgroundColor: iconBg, color: accent }}
                  >
                    {notif.action.label}
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => dismiss(notif.id)}
                aria-label="Dismiss notification"
                className="w-7 h-7 rounded-xl flex items-center justify-center shrink-0 cursor-pointer border-0 bg-transparent transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                style={{ color: 'var(--text-muted)' }}
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>

              {/* Subtle auto-dismiss progress bar */}
              <span
                className="fs-inapp-notif-progress"
                style={{
                  backgroundColor: accent,
                  animationDuration: `${notif.durationMs}ms`,
                }}
                aria-hidden="true"
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

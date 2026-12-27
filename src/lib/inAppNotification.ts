export type InAppNotifTone = 'error' | 'success' | 'info' | 'warning';

export interface InAppNotificationAction {
  label: string;
  onClick: () => void;
}

export interface InAppNotificationInput {
  tone?: InAppNotifTone;
  title: string;
  message?: string;
  durationMs?: number;
  action?: InAppNotificationAction;
}

export interface InAppNotification {
  id: number;
  tone: InAppNotifTone;
  title: string;
  message?: string;
  durationMs: number;
  action?: InAppNotificationAction;
}

type Listener = (notif: InAppNotification) => void;

const listeners = new Set<Listener>();
let nextNotifId = 1;

/**
 * Triggers a floating top-layer in-app notification banner (works even over open modals).
 */
export function notifyInApp(input: InAppNotificationInput | string): void {
  const normalized: InAppNotificationInput =
    typeof input === 'string' ? { tone: 'info', title: input } : input;

  const tone: InAppNotifTone = normalized.tone ?? 'info';
  const defaultDuration =
    tone === 'error'
      ? 5600
      : normalized.action
        ? 5200
        : normalized.message
          ? 4400
          : 3400;

  const payload: InAppNotification = {
    id: nextNotifId++,
    tone,
    title: normalized.title,
    message: normalized.message,
    durationMs: normalized.durationMs ?? defaultDuration,
    action: normalized.action,
  };

  for (const listener of listeners) {
    listener(payload);
  }
}

export function subscribeInAppNotifications(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

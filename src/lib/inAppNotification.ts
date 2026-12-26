export type InAppNotifTone = 'error' | 'success' | 'info';

export interface InAppNotificationInput {
  tone?: InAppNotifTone;
  title: string;
  message?: string;
  durationMs?: number;
}

export interface InAppNotification {
  id: number;
  tone: InAppNotifTone;
  title: string;
  message?: string;
  durationMs: number;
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
    tone === 'error' ? 5600 : normalized.message ? 4200 : 3200;

  const payload: InAppNotification = {
    id: nextNotifId++,
    tone,
    title: normalized.title,
    message: normalized.message,
    durationMs: normalized.durationMs ?? defaultDuration,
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

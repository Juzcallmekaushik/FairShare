export type MobileNotificationPermission = NotificationPermission | 'unsupported';

export interface MobileNotificationPayload {
  title: string;
  body: string;
  tag: string;
  url?: string;
  renotify?: boolean;
  onWindowClick?: () => void;
}

export function getMobileNotificationPermission(): MobileNotificationPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestMobileNotificationPermission(): Promise<MobileNotificationPermission> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission !== 'default') {
    return Notification.permission;
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

/**
 * Dispatches an OS-level mobile/desktop PWA notification via the active Service Worker
 * (preferred for mobile notification tray + click-to-open via sw-notifications.js),
 * falling back to window.Notification if needed.
 */
export async function dispatchMobileNotification(
  payload: MobileNotificationPayload
): Promise<'sw' | 'window' | 'in_app_only'> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'in_app_only';
  }
  if (Notification.permission !== 'granted') {
    return 'in_app_only';
  }

  const options: NotificationOptions & { renotify?: boolean } = {
    body: payload.body,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: payload.tag,
    ...(payload.renotify ? { renotify: true } : {}),
    data: { url: payload.url || '/app' },
  };

  if ('serviceWorker' in navigator) {
    try {
      const reg =
        (await Promise.race([
          navigator.serviceWorker.ready,
          new Promise<undefined>((resolve) => window.setTimeout(() => resolve(undefined), 2000)),
        ])) ?? (await navigator.serviceWorker.getRegistration());
      if (reg && 'showNotification' in reg) {
        await reg.showNotification(payload.title, options);
        return 'sw';
      }
    } catch {
      // Fallback to direct Notification API
    }
  }

  try {
    const n = new Notification(payload.title, options);
    n.onclick = () => {
      window.focus();
      payload.onWindowClick?.();
      n.close();
    };
    return 'window';
  } catch {
    return 'in_app_only';
  }
}

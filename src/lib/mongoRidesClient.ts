import { isSupabaseConfigured, supabase } from './supabase';

// Cache whether /api/rides explicitly reported MONGODB_NOT_CONFIGURED (e.g. local dev without MONGODB_URI).
// Never flip this on transient network errors, 502s, or valid JSON 404s like "Ride lobby not found.".
let mongoRidesUnavailable = false;

export type MongoApiResult<T> =
  | { available: true; data: T }
  | { available: false };

async function getAccessToken(): Promise<string | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

export function isMongoRidesEnabled(): boolean {
  return !mongoRidesUnavailable;
}

function isLocalhost(): boolean {
  if (typeof window === 'undefined') return false;
  const h = window.location.hostname;
  return h === 'localhost' || h === '127.0.0.1';
}

export async function mongoRidesPublicGet<T>(
  query: string
): Promise<MongoApiResult<T>> {
  if (mongoRidesUnavailable || typeof window === 'undefined') {
    return { available: false };
  }
  try {
    const res = await fetch(`/api/rides?${query}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    const contentType = res.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');

    if (!isJson) {
      if (isLocalhost() && (res.status === 404 || res.status === 200)) {
        mongoRidesUnavailable = true;
      }
      return { available: false };
    }

    const json = (await res.json()) as T & { error?: string };
    if (res.status === 503 && json.error === 'MONGODB_NOT_CONFIGURED') {
      mongoRidesUnavailable = true;
      return { available: false };
    }
    if (!res.ok) return { available: false };
    return { available: true, data: json };
  } catch {
    return { available: false };
  }
}

export async function mongoRidesGet<T>(
  query: string
): Promise<MongoApiResult<T>> {
  if (mongoRidesUnavailable || typeof window === 'undefined') {
    return { available: false };
  }
  const token = await getAccessToken();
  if (!token) {
    throw new Error('Your session expired. Please refresh or sign in again.');
  }

  try {
    const res = await fetch(`/api/rides?${query}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    });

    const contentType = res.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');

    if (!isJson) {
      // Only treat non-JSON as missing /api/rides middleware on plain localhost dev
      if (isLocalhost() && (res.status === 404 || res.status === 200)) {
        mongoRidesUnavailable = true;
        return { available: false };
      }
      throw new Error(`Server temporarily unavailable (${res.status}). Please retry.`);
    }

    const json = (await res.json()) as T & { error?: string };
    if (res.status === 503 && json.error === 'MONGODB_NOT_CONFIGURED') {
      mongoRidesUnavailable = true;
      return { available: false };
    }

    if (!res.ok) {
      throw new Error(json.error || `Rides API error (${res.status})`);
    }
    return { available: true, data: json };
  } catch (err) {
    if (err instanceof TypeError) {
      throw new Error('Network error — check your connection and try again.');
    }
    throw err;
  }
}

export async function mongoRidesPost<T>(
  body: Record<string, unknown>
): Promise<MongoApiResult<T>> {
  if (mongoRidesUnavailable || typeof window === 'undefined') {
    return { available: false };
  }
  const token = await getAccessToken();
  if (!token) {
    throw new Error('Your session expired. Please refresh or sign in again.');
  }

  try {
    const res = await fetch('/api/rides', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
    });

    const contentType = res.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');

    if (!isJson) {
      if (isLocalhost() && (res.status === 404 || res.status === 200)) {
        mongoRidesUnavailable = true;
        return { available: false };
      }
      throw new Error(`Server temporarily unavailable (${res.status}). Please retry.`);
    }

    const json = (await res.json()) as T & { error?: string };
    if (res.status === 503 && json.error === 'MONGODB_NOT_CONFIGURED') {
      mongoRidesUnavailable = true;
      return { available: false };
    }

    if (!res.ok) {
      throw new Error(json.error || `Rides API error (${res.status})`);
    }
    return { available: true, data: json };
  } catch (err) {
    if (err instanceof TypeError) {
      throw new Error('Network error — check your connection and try again.');
    }
    throw err;
  }
}

import { isSupabaseConfigured, supabase } from './supabase';

// Cache whether /api/rides (MongoDB) is available in this environment so plain local
// `npm run dev` (without Vercel serverless or MONGODB_URI) falls back to Supabase immediately.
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
    if (res.status === 404 || res.status === 405 || res.status === 503) {
      let bodyErr = '';
      try {
        const json = (await res.json()) as { error?: string };
        bodyErr = json.error || '';
      } catch {
        // non-JSON 404
      }
      if (res.status === 404 || res.status === 405 || bodyErr === 'MONGODB_NOT_CONFIGURED') {
        mongoRidesUnavailable = true;
        return { available: false };
      }
    }
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      mongoRidesUnavailable = true;
      return { available: false };
    }
    if (!res.ok) return { available: false };
    const json = (await res.json()) as T;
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
  if (!token) return { available: false };

  try {
    const res = await fetch(`/api/rides?${query}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    });

    if (res.status === 404 || res.status === 405 || res.status === 503) {
      let bodyErr = '';
      try {
        const json = (await res.json()) as { error?: string };
        bodyErr = json.error || '';
      } catch {
        // non-JSON 404 from Vite dev server
      }
      if (
        res.status === 404 ||
        res.status === 405 ||
        bodyErr === 'MONGODB_NOT_CONFIGURED'
      ) {
        mongoRidesUnavailable = true;
        return { available: false };
      }
    }

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      // Vite SPA fallback returned index.html
      mongoRidesUnavailable = true;
      return { available: false };
    }

    const json = (await res.json()) as T & { error?: string };
    if (!res.ok) {
      throw new Error(json.error || `Rides API error (${res.status})`);
    }
    return { available: true, data: json };
  } catch (err) {
    if (err instanceof TypeError) {
      // Network/local dev failure -> fallback to Supabase
      return { available: false };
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
  if (!token) return { available: false };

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

    if (res.status === 404 || res.status === 405 || res.status === 503) {
      let bodyErr = '';
      try {
        const json = (await res.json()) as { error?: string };
        bodyErr = json.error || '';
      } catch {
        // non-JSON 404 from Vite dev server
      }
      if (
        res.status === 404 ||
        res.status === 405 ||
        bodyErr === 'MONGODB_NOT_CONFIGURED'
      ) {
        mongoRidesUnavailable = true;
        return { available: false };
      }
    }

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      mongoRidesUnavailable = true;
      return { available: false };
    }

    const json = (await res.json()) as T & { error?: string };
    if (!res.ok) {
      throw new Error(json.error || `Rides API error (${res.status})`);
    }
    return { available: true, data: json };
  } catch (err) {
    if (err instanceof TypeError) {
      return { available: false };
    }
    throw err;
  }
}

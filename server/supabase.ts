import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export const SUPABASE_URL = (process.env.SUPABASE_URL || 'placeholder').trim();
export const SUPABASE_ANON_KEY = (process.env.SUPABASE_ANON_KEY || 'placeholder').trim();

export function isSupabaseConfigured(): boolean {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return false;
  if (SUPABASE_URL.toLowerCase() === 'placeholder' || SUPABASE_ANON_KEY.toLowerCase() === 'placeholder') {
    return false;
  }
  try {
    const parsed = new URL(SUPABASE_URL);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/** Creates an anon-level Supabase client (used for login and public portal RPC). */
export function createAnonClient(): SupabaseClient {
  if (!isSupabaseConfigured()) {
    throw new Error('Supabase is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY in your environment.');
  }
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

/** Creates a user-scoped Supabase client using the caller's verified JWT token. */
export function createAuthedClient(accessToken: string): SupabaseClient {
  if (!isSupabaseConfigured()) {
    throw new Error('Supabase is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY in your environment.');
  }
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
}

/** Fetches all rows from a table using pagination to bypass Supabase's 1000-row cap. */
export async function fetchAllRows<T = Record<string, unknown>>(
  client: SupabaseClient,
  tableName: string,
  orderColumn?: string,
  ascending = true
): Promise<T[]> {
  const all: T[] = [];
  const pageSize = 1000;
  let from = 0;
  let safety = 0;

  while (safety < 200) {
    safety += 1;
    let query = client.from(tableName).select('*').range(from, from + pageSize - 1);
    if (orderColumn) {
      query = query.order(orderColumn, { ascending });
    }
    const { data, error } = await query;
    if (error) {
      throw new Error(`Failed loading ${tableName}: ${error.message}`);
    }
    const chunk = (data || []) as T[];
    all.push(...chunk);
    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return all;
}

/** Fetches all rows matching an equality filter in 1000-row pages (bypasses Supabase cap). */
export async function fetchAllByEq<T = Record<string, unknown>>(
  client: SupabaseClient,
  tableName: string,
  eqColumn: string,
  eqValue: string,
  orderColumn?: string,
  ascending = true
): Promise<T[]> {
  const all: T[] = [];
  const pageSize = 1000;
  let from = 0;
  let safety = 0;

  while (safety < 200) {
    safety += 1;
    let query = client
      .from(tableName)
      .select('*')
      .eq(eqColumn, eqValue)
      .range(from, from + pageSize - 1);
    if (orderColumn) {
      query = query.order(orderColumn, { ascending });
    }
    const { data, error } = await query;
    if (error) {
      throw new Error(`Failed loading ${tableName}: ${error.message}`);
    }
    const chunk = (data || []) as T[];
    all.push(...chunk);
    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return all;
}

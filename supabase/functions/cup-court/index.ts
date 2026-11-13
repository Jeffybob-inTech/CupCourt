import { createClient } from '@supabase/supabase-js';
import { makeGuestEndpoint } from '../_shared/guest-endpoint.ts';
import type { GuestRpcResult } from '../_shared/guest-endpoint.ts';

const url = Deno.env.get('SUPABASE_URL');
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
if (!url || !serviceKey) throw new Error('Supabase server credentials are required.');

const supabase = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
Deno.serve(makeGuestEndpoint({
  pepper: Deno.env.get('CUP_COURT_RATE_PEPPER') || serviceKey,
  origins: (Deno.env.get('CUP_COURT_ORIGINS') || '').split(',').map(origin => origin.trim()).filter(Boolean),
  async rpc(args) {
    const { data, error } = await supabase.rpc('cup_court_guest', args);
    if (error) throw new Error(error.code);
    return data as GuestRpcResult;
  },
}));

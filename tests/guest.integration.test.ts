// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeGuestEndpoint } from '../supabase/functions/_shared/guest-endpoint.ts';
import type { GuestRpcResult } from '../supabase/functions/_shared/guest-endpoint.ts';

const origin = 'https://cup-court.example';
const db = new PGlite();
let handle: ReturnType<typeof makeGuestEndpoint>;
const valid = { family: 'court', action: 'judge', title: 'Guest Court', description: 'Nominate a judge for an imaginary pet show.' };
const other = { ...valid, title: 'Another Guest Card' };

beforeAll(async () => {
  await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  await db.exec(await readFile('supabase/migrations/20261113000100_catalog_and_submissions.sql', 'utf8'));
  await db.exec(await readFile('supabase/migrations/20261113000200_party_mix_seed.sql', 'utf8'));
  handle = makeGuestEndpoint({
    origins: [origin], pepper: 'only-for-tests',
    async rpc(args) {
      return db.transaction(async transaction => {
        await transaction.exec('set local role service_role;');
        const { rows } = await transaction.query<{ result: GuestRpcResult }>(
          'select public.cup_court_guest($1, $2, $3, $4, $5, $6, $7::jsonb, $8) as result',
          [args.p_operation, args.p_client, args.p_code, args.p_host_hash, args.p_submission,
            args.p_status, args.p_draft ? JSON.stringify(args.p_draft) : null, args.p_request_id].map(value => value ?? null),
        );
        return rows[0].result;
      });
    },
  });
}, 30_000);
afterAll(() => db.close());

async function invoke(operation: string, fields: object = {}, token?: string, address = 'test-ingress') {
  const response = await handle(new Request('https://example.test/function', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', 'cf-connecting-ip': address, ...(token ? { 'x-host-token': token } : {}) },
    body: JSON.stringify({ operation, ...fields }),
  }));
  return { status: response.status, data: await response.json() };
}

describe('guest endpoint with PostgreSQL', () => {
  it('loads the published catalog and denies anonymous writes and private table reads', async () => {
    await db.exec(`insert into public.cards (family, primary_action, title, description) values ('personal', 'perform', 'Private card', 'Keep this private');`);
    await db.exec('set role anon;');
    try {
      const { rows } = await db.query<{ count: number }>('select count(*)::int as count from public.cards');
      expect(rows[0].count).toBe(45);
      await expect(db.exec("update public.cards set title = 'Changed';")).rejects.toThrow(/permission denied/);
      await expect(db.exec('select * from public.submission_sessions;')).rejects.toThrow(/permission denied/);
      await expect(db.exec('select * from public.card_submissions;')).rejects.toThrow(/permission denied/);
      await expect(db.exec("select public.cup_court_guest('list', repeat('a', 64));")).rejects.toThrow(/permission denied/);
    } finally { await db.exec('reset role;'); }
  });

  it('submits, deduplicates retries, approves or rejects with a host capability, and keeps approvals out of the catalog', async () => {
    const room = await invoke('create');
    expect(room.status).toBe(201);
    const { code, token } = room.data;
    expect(code).toMatch(/^[a-f0-9]{20}$/);
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    const stored = await db.query<{ host_secret_hash: string }>('select host_secret_hash from public.submission_sessions where public_code = $1', [code]);
    expect(stored.rows[0].host_secret_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(stored.rows[0].host_secret_hash).not.toBe(token);
    expect(await invoke('status', { code })).toEqual({ status: 200, data: { open: true } });
    const requestId = crypto.randomUUID();
    expect((await invoke('submit', { code, draft: valid, trap: '', requestId })).status).toBe(201);
    expect((await invoke('submit', { code, draft: valid, trap: '', requestId })).status).toBe(200);
    expect((await invoke('submit', { code, draft: other, trap: '', requestId: crypto.randomUUID() })).status).toBe(201);
    expect((await invoke('list', { code })).status).toBe(403);
    expect((await invoke('list', { code }, 'a'.repeat(64))).status).toBe(403);
    const pending = await invoke('list', { code }, token);
    expect(pending.status).toBe(200);
    expect(pending.data).toHaveLength(2);
    const first = pending.data.find((item: { draft: { title: string } }) => item.draft.title === valid.title);
    const second = pending.data.find((item: { draft: { title: string } }) => item.draft.title === other.title);
    const approved = { code, id: first.id, status: 'approved' };
    expect((await invoke('review', approved)).status).toBe(403);
    expect((await invoke('review', approved, token)).data.status).toBe('approved');
    expect((await invoke('review', approved, token)).status).toBe(200);
    expect((await invoke('review', { ...approved, status: 'rejected' }, token)).status).toBe(409);
    expect((await invoke('review', { code, id: second.id, status: 'rejected' }, token)).data.status).toBe('rejected');
    expect((await db.query('select 1 from public.cards where title = $1', [valid.title])).rows).toHaveLength(0);
    expect((await invoke('close', { code }, token)).status).toBe(200);
    expect((await invoke('status', { code })).data.open).toBe(false);
    expect((await invoke('submit', { code, draft: valid, trap: '', requestId: crypto.randomUUID() })).status).toBe(404);
  });

  it('enforces payload and origin checks, rejects a host from another room, and rate-limits repeats', async () => {
    const { data } = await invoke('create', {}, undefined, 'limit-test');
    const second = await invoke('create', {}, undefined, 'limit-test');
    const { code, token } = data;
    expect((await invoke('list', { code }, second.data.token)).status).toBe(403);
    expect((await invoke('submit', { code, draft: { ...valid, action: 'record' }, trap: '', requestId: crypto.randomUUID() })).status).toBe(400);
    expect((await invoke('submit', { code, draft: valid, trap: 'filled', requestId: crypto.randomUUID() })).status).toBe(400);
    expect((await invoke('submit', { code, draft: { ...valid, description: 'x'.repeat(9000) }, trap: '', requestId: crypto.randomUUID() })).status).toBe(400);
    const response = await handle(new Request('https://example.test/function', { method: 'OPTIONS', headers: { origin: 'https://other.example' } }));
    expect(response.status).toBe(403);
    for (let index = 0; index < 15; index++) {
      expect((await invoke('submit', { code, draft: valid, trap: '', requestId: crypto.randomUUID() }, undefined, 'rate-client')).status).toBe(201);
    }
    expect((await invoke('submit', { code, draft: valid, trap: '', requestId: crypto.randomUUID() }, undefined, 'rate-client')).status).toBe(429);
    expect((await invoke('list', { code }, token)).data).toHaveLength(15);
  });
});

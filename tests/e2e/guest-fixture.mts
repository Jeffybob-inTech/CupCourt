import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { makeGuestEndpoint } from '../../supabase/functions/_shared/guest-endpoint.ts';
import type { GuestRpcResult } from '../../supabase/functions/_shared/guest-endpoint.ts';

const db = new PGlite();
await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
await db.exec(await readFile('supabase/migrations/20261113000100_catalog_and_submissions.sql', 'utf8'));
await db.exec(await readFile('supabase/migrations/20261113000200_party_mix_seed.sql', 'utf8'));
const handle = makeGuestEndpoint({
  origins: ['http://127.0.0.1:4397'],
  pepper: 'playwright-local-only',
  async rpc(args) {
    return db.transaction(async transaction => {
      await transaction.exec('set local role service_role;');
      const { rows } = await transaction.query<{ response: GuestRpcResult }>(
        'select public.cup_court_guest($1, $2, $3, $4, $5, $6, $7::jsonb, $8) as response',
        [args.p_operation, args.p_client, args.p_code, args.p_host_hash, args.p_submission,
          args.p_status, args.p_draft ? JSON.stringify(args.p_draft) : null, args.p_request_id].map(value => value ?? null),
      );
      return rows[0].response;
    });
  },
});

createServer(async (req, res) => {
  const port = 4398;
  try {
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
    if (url.pathname === '/functions/v1/cup-court') {
      const response = await handle(new Request(url, {
        method: req.method,
        headers: new Headers(req.headers as Record<string, string>),
        ...(req.method === 'POST' ? { body: Readable.toWeb(req), duplex: 'half' } : {}),
      } as RequestInit));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(await response.text());
    } else if (url.pathname === '/rest/v1/card_packs') {
      const { rows } = await db.query(`
        select p.slug, p.name, p.description, jsonb_agg(jsonb_build_object('weight', pc.weight, 'cards', to_jsonb(c)) order by c.slug) as pack_cards
        from public.card_packs p join public.pack_cards pc on pc.pack_id = p.id join public.cards c on c.id = pc.card_id
        where p.is_public and p.is_active and c.is_published and c.is_active group by p.id order by p.slug
      `);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' });
      res.end(req.method === 'OPTIONS' ? '' : JSON.stringify(rows));
    } else { res.writeHead(200); res.end('ready'); }
  } catch {
    res.writeHead(500);
    res.end('Fixture failed.');
  }
}).listen(4398, '127.0.0.1');

import { z } from 'zod';
import { submissionSchema } from './card-schema.ts';
import type { GuestDraft } from './card-schema.ts';

const code = z.string().regex(/^[a-f0-9]{20}$/);
const credential = /^[a-f0-9]{64}$/;
const requestSchema = z.discriminatedUnion('operation', [
  z.strictObject({ operation: z.literal('create') }),
  z.strictObject({ operation: z.literal('status'), code }),
  z.strictObject({ operation: z.literal('submit'), code, draft: submissionSchema, trap: z.literal(''), requestId: z.uuid() }),
  z.strictObject({ operation: z.literal('list'), code }),
  z.strictObject({ operation: z.literal('review'), code, id: z.uuid(), status: z.enum(['approved', 'rejected']) }),
  z.strictObject({ operation: z.literal('close'), code }),
]);
type Operation = z.infer<typeof requestSchema>['operation'];
export interface GuestRpcInput {
  p_operation: Operation;
  p_client: string;
  p_code?: string;
  p_host_hash?: string;
  p_submission?: string;
  p_status?: string;
  p_draft?: GuestDraft;
  p_request_id?: string;
}
export interface GuestRpcResult {
  status: number;
  body: unknown;
}
interface Dependencies {
  rpc: (input: GuestRpcInput) => Promise<GuestRpcResult>;
  pepper: string;
  origins: string[];
}

const encoder = new TextEncoder();
const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
async function hash(value: string) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));
}
function randomHex(bytes: number) {
  return hex(crypto.getRandomValues(new Uint8Array(bytes)));
}

async function readBody(request: Request) {
  const limit = 4096;
  const reader = request.body?.getReader();
  if (!reader || Number(request.headers.get('content-length')) > limit) throw new Error('body');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let body = '';
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    bytes += chunk.value.length;
    if (bytes > limit) {
      await reader.cancel();
      throw new Error('body');
    }
    body += decoder.decode(chunk.value, { stream: true });
  }
  return JSON.parse(body + decoder.decode());
}

export function makeGuestEndpoint({ rpc, pepper, origins }: Dependencies) {
  return async function handle(request: Request): Promise<Response> {
    const origin = request.headers.get('origin');
    const allowedOrigin = !origin || !origins.length || origins.includes(origin);
    const headers: Record<string, string> = {
      'Access-Control-Allow-Headers':
        'content-type, apikey, authorization, x-client-info, x-host-token, x-player-token',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      Vary: 'Origin',
    };
    if (origin && allowedOrigin) headers['Access-Control-Allow-Origin'] = origin;
    const respond = (status: number, body: unknown) => Response.json(body, { status, headers });
    if (!allowedOrigin) return respond(403, { error: 'This site is not authorized to use the guest server.' });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'POST') return respond(405, { error: 'Use POST for this endpoint.' });
    if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
      return respond(415, { error: 'Send a JSON request.' });
    }
    const data = requestSchema.safeParse(await readBody(request).catch(() => null));
    if (!data.success) return respond(400, { error: 'Check the room code and card fields. Recording cards cannot be submitted here.' });
    const input = data.data;
    const token = request.headers.get('x-host-token');
    if ((input.operation === 'list' || input.operation === 'review' || input.operation === 'close')
      && (!token || !credential.test(token))) return respond(403, { error: 'A valid host credential is required.' });

    // The room and global database budgets also apply when an ingress does not
    // provide a stable client address.
    const address = request.headers.get('cf-connecting-ip') ?? request.headers.get('x-real-ip') ?? 'unknown';
    const args: GuestRpcInput = {
      p_operation: input.operation,
      p_client: await hash(pepper + '\n' + address.slice(0, 64)),
      ...('code' in input ? { p_code: input.code } : {}),
    };
    try {
      if (input.operation === 'create') {
        const hostToken = randomHex(32);
        const result = await rpc({ ...args, p_code: randomHex(10), p_host_hash: await hash(hostToken) });
        const body = result.body as { code: string; expiresAt: string };
        return result.status === 201
          ? respond(201, { code: body.code, expiresAt: body.expiresAt, token: hostToken })
          : respond(result.status, result.body);
      }
      if (token && (input.operation === 'list' || input.operation === 'review' || input.operation === 'close')) {
        args.p_host_hash = await hash(token);
      }
      if (input.operation === 'submit') {
        args.p_draft = input.draft;
        args.p_request_id = input.requestId;
      }
      if (input.operation === 'review') {
        args.p_submission = input.id;
        args.p_status = input.status;
      }
      const result = await rpc(args);
      return respond(result.status, result.body);
    } catch {
      return respond(503, { error: 'The guest server is temporarily unavailable.' });
    }
  };
}

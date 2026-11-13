import { z } from 'zod';
import { submissionSchema } from './card-schema.ts';

export const roomCodeSchema = z.string().regex(/^[a-f0-9]{20}$/);
export const roomTokenSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const playerNameSchema = z.string().trim().max(24).regex(/^[^\x00-\x1f\x7f]*$/u);
export const hostRoomSchema = z.strictObject({
  code: roomCodeSchema, token: roomTokenSchema, expiresAt: z.string(),
});
export type GuestRoom = z.infer<typeof hostRoomSchema>;

export const guestSubmissionSchema = z.strictObject({
  id: z.uuid(), draft: submissionSchema,
  status: z.enum(['pending', 'approved', 'rejected']), createdAt: z.string(),
});
export type GuestSubmission = z.infer<typeof guestSubmissionSchema>;

const player = z.strictObject({ id: z.uuid(), name: playerNameSchema.min(1) });
export const playerRoomSchema = z.strictObject({
  player, prompts: z.array(guestSubmissionSchema),
});
export type PlayerRoom = z.infer<typeof playerRoomSchema>;

export const roomRosterSchema = z.strictObject({
  open: z.boolean(),
  players: z.array(player.extend({ connected: z.boolean() })),
  prompts: z.array(guestSubmissionSchema.extend({ playerName: playerNameSchema.nullable() })),
});
export type RoomRoster = z.infer<typeof roomRosterSchema>;

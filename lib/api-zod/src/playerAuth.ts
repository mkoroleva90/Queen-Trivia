import * as zod from "zod";

// POST /api/auth/login
export const PlayerLoginBody = zod.object({
  code: zod.string().min(1),
  name: zod.string().max(50).optional(),
  // A Card Draw rejoin code from the host: comes back as the player who
  // already has this name in the game, instead of joining as a new one.
  rejoinCode: zod.string().max(32).optional(),
});
export type PlayerLoginBody = zod.infer<typeof PlayerLoginBody>;

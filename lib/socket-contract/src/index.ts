/**
 * @workspace/socket-contract
 *
 * Single source of truth for the Socket.IO event contract shared by the
 * server, the web app, and the mobile app.
 *
 * Rules:
 *  - Do not add events here that do not exist in the running system.
 *  - Do not change string values — they must stay byte-identical to what the
 *    server and clients already emit / subscribe to, or live gameplay breaks.
 *  - Payload shapes must match what the server actually sends (checked by the
 *    generic safeEmit helper in api-server/src/lib/socket.ts).
 *
 * Removed from all three original copies:
 *  - "player:joined" — was declared in all three type maps but was never
 *    emitted by the server and never subscribed to by either client.
 */

// ── Server → Client ──────────────────────────────────────────────────────────

export type ServerToClientEvents = {
  "game:started": (payload: { gameId: number; topic: string }) => void;
  "game:ended": (payload: { gameId: number }) => void;
  "answer:submitted": (payload: {
    gameId: number;
    questionId: number;
    playerName: string;
  }) => void;
  /** Emitted only to the game host's private room after grading an answer. */
  "answer:graded": (payload: {
    gameId: number;
    questionId: number;
    playerName: string;
    isCorrect: boolean;
  }) => void;
  /** Emitted after a host resolves an answer previously awaiting manual review. */
  "answer:reviewed": (payload: {
    gameId: number;
    questionId: number;
    playerName: string;
    isCorrect: boolean;
  }) => void;
  /** Emitted when a host removes a player. Clients check userId against their own. */
  "player:kicked": (payload: { gameId: number; userId: number }) => void;
  /**
   * Card Draw: the game moved to a new revision (a card was opened, locked,
   * revealed or put away). Sent to everyone in the game room. It carries no
   * content: each client refetches the snapshot for its own role.
   */
  "round:changed": (payload: { gameId: number; revision: number }) => void;
  /**
   * Card Draw, host room only: a response to the card in play was recorded.
   * It does not say whose or what; the host screen refetches its snapshot.
   */
  "round:progress": (payload: { gameId: number; revision: number }) => void;
};

// ── Client → Server ──────────────────────────────────────────────────────────

export type ClientToServerEvents = {
  "lobby:join": () => void;
  /**
   * Join a game's room. With `ack`, the server answers whether this socket is
   * in the room once the join has been decided.
   */
  "game:join": (gameId: number, ack?: (joined: boolean) => void) => void;
};

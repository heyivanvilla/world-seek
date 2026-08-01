// Shared types used by BOTH the Socket.IO server and the React client.

export type Phase = "lobby" | "hiding" | "finding" | "results" | "finished";

export interface Settings {
  /** Points awarded for a perfect guess. Fixed — see FIXED_SCORING. */
  maxPoints: number;
  /** Distance (km) controlling how fast the score decays. Fixed — see FIXED_SCORING. */
  scoreScaleKm: number;
  /** Number of rounds in a solo game (the game picks one location per round). Fixed. */
  soloRounds: number;
  /** Whether in-game text chat is enabled. */
  textChat: boolean;
  /** Whether in-game voice chat (WebRTC) is enabled. */
  voiceChat: boolean;
}

/**
 * The scoring rules, which are deliberately NOT configurable. Every solo score
 * lands on a shared leaderboard, so it only means something if every run was
 * played under the same rules. `sanitizeSettings` drops these keys from client
 * payloads and `startSolo` re-asserts them, so there is no path — UI or crafted
 * socket message — that changes them.
 */
export const FIXED_SCORING = {
  maxPoints: 5000,
  scoreScaleKm: 2000,
  soloRounds: 5,
} as const;

export const DEFAULT_SETTINGS: Settings = {
  ...FIXED_SCORING,
  textChat: true,
  voiceChat: false,
};

// ---------------------------------------------------------------------------
// Chat
// ---------------------------------------------------------------------------

export interface ChatMessage {
  id: string;
  playerId: string;
  playerName: string;
  emoji: string;
  text: string;
  ts: number;
}

/**
 * "multiplayer" = the classic hide & seek (players hide, others guess).
 * "solo" = the game picks a random location each round and the lone player guesses.
 */
export type GameMode = "solo" | "multiplayer";

export interface LatLng {
  lat: number;
  lng: number;
}

export interface HidingSpot extends LatLng {
  /** Street View panorama id at this spot (broadcast to guessers instead of coords). */
  panoId: string;
}

export interface Guess extends LatLng {
  distanceKm: number;
  points: number;
}

// ---------------------------------------------------------------------------
// Server-internal model (never sent verbatim to clients).
// ---------------------------------------------------------------------------

export interface Player {
  id: string;
  name: string;
  emoji: string; // chosen avatar id (see src/shared/emojis.ts); unique per room
  sessionToken: string; // secret — never projected
  isGameMaster: boolean;
  connected: boolean;
  socketId: string | null; // live socket, for per-player emits
  hiding: HidingSpot | null; // secret until results
  hasHidden: boolean;
  guesses: Record<string, Guess>; // targetPlayerId -> this player's guess
  // Current-round in-progress pin, streamed to watchers as they place/drag it.
  // Cleared on confirm; validated against the live target so it can't bleed rounds.
  livePin: { targetId: string; lat: number; lng: number } | null;
  totalScore: number;
}

export interface Room {
  code: string;
  phase: Phase;
  mode: GameMode; // decided at game:start (solo when the host is alone)
  settings: Settings;
  gameMasterId: string;
  players: Player[];
  order: string[]; // shuffled player ids being guessed, one per round (multiplayer)
  currentRound: number; // index into order (multiplayer) or 0..soloRounds-1 (solo)
  targets: HidingSpot[]; // solo only: the system-picked location per round
  /**
   * Solo only: whether this game's final score has already been written to the
   * leaderboard. One submission per game — and it survives a refresh, so the
   * finished screen doesn't re-prompt for initials that were already entered.
   */
  leaderboardSubmitted: boolean;
}

// ---------------------------------------------------------------------------
// Public projection (what a given client actually receives).
// ---------------------------------------------------------------------------

export interface PublicPlayer {
  id: string;
  name: string;
  emoji: string;
  isGameMaster: boolean;
  connected: boolean;
  hasHidden: boolean;
  totalScore: number;
}

export interface CurrentTarget {
  id: string;
  name: string;
  emoji: string;
  panoId: string; // imagery only; coords never sent here
}

export interface PublicGuess extends LatLng {
  playerId: string;
  name: string;
  emoji: string;
  distanceKm: number;
  points: number;
}

export interface RoundResult {
  targetId: string;
  targetName: string;
  targetEmoji: string;
  real: LatLng; // revealed only in results
  guesses: PublicGuess[];
}

/**
 * A live "follow-along" pin shown to watchers (the target + already-guessed
 * players) during the finding phase. Only ever sent to people who can no longer
 * guess this round, so it can't be used to copy positions.
 */
export interface LiveGuess extends LatLng {
  playerId: string;
  name: string;
  emoji: string;
  confirmed: boolean; // false = still placing (transparent), true = locked in (solid)
}

export interface PublicState {
  code: string;
  phase: Phase;
  solo: boolean; // true when this is a single-player game (system-picked locations)
  settings: Settings;
  gameMasterId: string;
  players: PublicPlayer[];

  youId: string;
  youEmoji: string; // viewer's own avatar — for their dropped pin
  youAreGameMaster: boolean;

  // hiding phase
  youHaveHidden: boolean;
  hiddenCount: number;
  expectedHiders: number;

  // finding phase
  currentRound: number;
  totalRounds: number;
  currentTarget: CurrentTarget | null; // null when you are the target
  youAreTarget: boolean;
  youHaveGuessed: boolean;
  guessedCount: number;
  expectedGuessers: number;
  // Live pins of the other hunters — populated only for watchers (target or
  // already-guessed); empty for active guessers and outside the finding phase.
  livePins: LiveGuess[];

  // results phase
  result: RoundResult | null;

  // finished phase (solo)
  leaderboardSubmitted: boolean;
}

// ---------------------------------------------------------------------------
// Socket payloads
// ---------------------------------------------------------------------------

export type CreateAck =
  | { ok: true; code: string; sessionToken: string; playerId: string }
  // "server_full": at capacity (room cap or per-socket limit) — try again later.
  // "budget": this month's Google Maps budget is spent, so the site is closed
  // until the 1st. Not retriable; the client shows the self-host page.
  | { ok: false; error: "server_full" | "budget" };

export type JoinError =
  | "not_found"
  | "in_progress"
  | "name_taken"
  | "emoji_taken"
  | "full";

export type JoinAck =
  | { ok: true; sessionToken: string; playerId: string }
  // takenEmojis included on emoji_taken so the picker can refresh its disabled set.
  | { ok: false; error: JoinError; takenEmojis?: string[] };

export type PeekAck =
  | { ok: true; takenEmojis: string[] }
  | { ok: false };

export type ReconnectAck =
  | { ok: true; playerId: string }
  | { ok: false; error: "not_found" | "bad_token" };

// Acknowledgement for fire-and-forget game actions (start/hide/guess/next/lobby).
// Lets the client tell a dropped or stale seat (`not_seated` — retriable after a
// reconnect) apart from a genuine refusal (`rejected` — wrong phase / not host)
// or a spent Maps budget (`budget` — never retriable, shows the self-host page).
export type ActionAck =
  | { ok: true }
  | { ok: false; reason: "not_seated" | "rejected" | "budget" };

// ---------------------------------------------------------------------------
// Leaderboard
// ---------------------------------------------------------------------------

/** One recorded solo score. Persisted verbatim — see src/server-logic/leaderboard.ts. */
export interface ScoreEntry {
  /** Stable id, so the client can find "you" inside a list of identical initials. */
  id: string;
  /** Exactly 3 characters, A-Z. */
  initials: string;
  /** Avatar id (see src/shared/emojis.ts). */
  emoji: string;
  score: number;
  /** Epoch ms. Also the tiebreaker: an earlier run holds the higher rank. */
  ts: number;
}

export type BoardAck =
  | { ok: true; top: ScoreEntry[]; total: number }
  | { ok: false };

export type SubmitScoreAck =
  | { ok: true; entry: ScoreEntry; rank: number; total: number; top: ScoreEntry[] }
  // "rejected": not a finished solo game, or a zero score.
  // "bad_initials": not three letters, or on the blocklist.
  | { ok: false; error: "rejected" | "bad_initials" | "already_submitted" };

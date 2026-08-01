import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { ScoreEntry } from "../shared/types";

// The all-time solo high-score table — the arcade cabinet kind: finish a run,
// punch in three letters, see where you landed.
//
// Solo is the only eligible mode, because it's the only one where every player
// faces the same task under the same rules. A multiplayer score depends on who
// else was in the room and where they chose to hide, so it isn't comparable to
// anyone else's. The scoring constants themselves are pinned in FIXED_SCORING
// (src/shared/types.ts) for the same reason.
//
// Deliberately NOT defended against: the solo location is generated in the
// player's own browser (src/lib/soloLocation.ts) and sent up via `solo:target`,
// so a scripted client can generate a spot and then guess it exactly for a
// perfect run. Closing that needs server-side Street View access, which this
// architecture doesn't have — the server has no Google credentials at all. A
// partial mitigation here would only look like a defence.

// Where the board lives. Must be on a persistent volume — see logBoardAtBoot.
const STATE_PATH = process.env.LEADERBOARD_STATE_PATH || "/data/leaderboard.json";

// Ceiling on stored entries. Every score is kept (an arcade board records runs,
// not players — the same initials can hold ten spots), but not forever: past
// this the lowest scores fall off, which caps the file at roughly 1 MB.
const MAX_ENTRIES = 10_000;

/** How many ranks the board shows before it skips ahead to the viewer's own. */
export const BOARD_SIZE = 50;

/** Three-letter combinations we'd rather not immortalise on a public board. */
const BLOCKED = new Set([
  "ASS", "CUM", "CNT", "DIK", "FAG", "FUC", "FUK", "FUX", "GAY", "JAP",
  "JEW", "KKK", "KYS", "NIG", "PIS", "POO", "SEX", "SHT", "SPC", "TIT",
  "TWT", "VAG", "WOP", "WTF",
]);

interface BoardFile {
  version: 1;
  entries: ScoreEntry[];
}

// Set once if the file turns out to be unusable, so the warning is logged a
// single time rather than on every submission.
let degraded = false;
// Whether we picked up an existing board at boot. False on a genuine first run —
// but also after a redeploy that threw away a non-persistent /data, which is the
// failure this flag exists to expose.
let restored = false;

function degrade(action: string, err: unknown): void {
  if (degraded) return;
  degraded = true;
  console.error(
    `[leaderboard] cannot ${action} ${STATE_PATH} — high scores are now held ` +
      `IN MEMORY ONLY and will be lost on restart. Mount a writable volume and ` +
      `set LEADERBOARD_STATE_PATH.`,
    err,
  );
}

/** True only for an entry with every field present and the right shape. */
function isEntry(v: unknown): v is ScoreEntry {
  if (typeof v !== "object" || v === null) return false;
  const e = v as Record<string, unknown>;
  return (
    typeof e.id === "string" &&
    typeof e.initials === "string" &&
    e.initials.length === 3 &&
    typeof e.emoji === "string" &&
    typeof e.score === "number" &&
    Number.isFinite(e.score) &&
    typeof e.ts === "number" &&
    Number.isFinite(e.ts)
  );
}

/**
 * Highest score first; ties go to whoever got there first. That's the arcade
 * convention, and it also makes rank stable: an existing entry can never be
 * pushed down by a newcomer who merely matched it.
 */
function byRank(a: ScoreEntry, b: ScoreEntry): number {
  return b.score - a.score || a.ts - b.ts;
}

function load(): ScoreEntry[] {
  try {
    const raw = JSON.parse(readFileSync(STATE_PATH, "utf8")) as Partial<BoardFile>;
    if (!Array.isArray(raw?.entries)) return [];
    // Drop anything malformed rather than refusing the whole file: one corrupt
    // row shouldn't cost everyone else their score.
    const entries = raw.entries.filter(isEntry).sort(byRank).slice(0, MAX_ENTRIES);
    restored = true;
    return entries;
  } catch (err) {
    // A missing file on first boot is normal, not a degradation.
    if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") degrade("read", err);
    return [];
  }
}

/**
 * Persist synchronously and atomically (write a sibling temp file, then rename,
 * so a crash mid-write can never leave a truncated board). Submissions happen
 * once per finished solo game, so there's no reason to batch — and writing
 * immediately means a SIGTERM can't lose someone's run.
 */
function save(): void {
  const tmp = `${STATE_PATH}.tmp`;
  const file: BoardFile = { version: 1, entries };
  try {
    mkdirSync(dirname(STATE_PATH), { recursive: true });
    writeFileSync(tmp, JSON.stringify(file), "utf8");
    renameSync(tmp, STATE_PATH);
  } catch (err) {
    // Fail soft: a disk problem must never take the game down.
    degrade("write", err);
  }
}

// Held sorted at all times, so `top` is a slice and `rank` is an index.
let entries = load();

/**
 * Clean a client-supplied string into board initials, or null if it isn't
 * usable. Letters only, uppercased, and exactly three of them.
 */
export function normalizeInitials(raw: string): string | null {
  const letters = raw.toUpperCase().replace(/[^A-Z]/g, "");
  if (letters.length !== 3) return null;
  if (BLOCKED.has(letters)) return null;
  return letters;
}

/** The highest `limit` scores, best first. */
export function topScores(limit: number = BOARD_SIZE): ScoreEntry[] {
  return entries.slice(0, limit);
}

/** How many runs have ever been recorded. */
export function totalScores(): number {
  return entries.length;
}

export interface Placement {
  entry: ScoreEntry;
  /** 1-based position across the whole board, not just the visible top. */
  rank: number;
  total: number;
  top: ScoreEntry[];
}

/**
 * Record a run and report where it landed. The caller is responsible for having
 * established that this is a finished solo game — and for passing a score read
 * off the server's own room state, never one supplied by the client.
 */
export function submitScore(initials: string, emoji: string, score: number): Placement {
  const entry: ScoreEntry = {
    id: randomUUID(),
    initials,
    emoji,
    score,
    ts: Date.now(),
  };
  entries.push(entry);
  entries.sort(byRank);
  // Trim from the bottom. Done before computing the rank so a submission that
  // didn't make the cut reports its true position rather than a phantom one.
  if (entries.length > MAX_ENTRIES) entries = entries.slice(0, MAX_ENTRIES);
  save();

  const index = entries.findIndex((e) => e.id === entry.id);
  return {
    entry,
    // -1 means the score fell off the bottom of a full board; report it as one
    // past the last recorded rank rather than as rank 0.
    rank: index >= 0 ? index + 1 : entries.length + 1,
    total: entries.length,
    top: topScores(),
  };
}

/**
 * Log the board's state at startup. Worth doing loudly for the same reason as
 * the Maps budget: a file on a non-persistent path fails *silently* — it writes
 * fine, it just isn't the same file next time. Seeing "no saved leaderboard"
 * after every deploy is the tell that scores are quietly being thrown away.
 */
export function logBoardAtBoot(): void {
  console.log(
    `[leaderboard] ${entries.length} score(s) loaded from ${STATE_PATH}` +
      (entries.length ? ` — top score ${entries[0].score.toLocaleString()}` : ""),
  );
  if (!restored && !degraded) {
    console.log(
      `[leaderboard] no saved board at ${STATE_PATH} — starting empty. Normal ` +
        `on a first deploy. If you see this after EVERY deploy, ${STATE_PATH} ` +
        `is not on a persistent volume and high scores are being lost.`,
    );
  }
}

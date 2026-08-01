// Input validation for untrusted socket payloads.
//
// Every Socket.IO handler is a public endpoint any client (or script) can call
// with arbitrary JSON. These helpers are the trust boundary: they coerce or
// reject hostile input BEFORE it reaches the game logic, so a bad packet is a
// no-op instead of a crash (e.g. `name.trim()` on a number) or corrupted state
// (NaN scores, injected settings keys, unbounded strings).

import { DEFAULT_SETTINGS, type HidingSpot, type LatLng, type Settings } from "./types";

/** Coerce any value to a trimmed, length-capped string (never throws). */
export function toSafeString(v: unknown, maxLen: number): string {
  if (typeof v !== "string") return "";
  return v.slice(0, maxLen);
}

/** True only for a real, finite number in [min, max]. */
function isFiniteInRange(v: unknown, min: number, max: number): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
}

/** Validate a lat/lng pair is real, finite, and within Earth's bounds. */
export function isValidLatLng(v: unknown): v is LatLng {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return isFiniteInRange(o.lat, -90, 90) && isFiniteInRange(o.lng, -180, 180);
}

/** Validate a hiding spot: valid coords + a bounded, non-empty panoId string. */
export function isValidHidingSpot(v: unknown): v is HidingSpot {
  if (!isValidLatLng(v)) return false;
  const pano = (v as unknown as Record<string, unknown>).panoId;
  return typeof pano === "string" && pano.length > 0 && pano.length <= 256;
}

/** Extract a clean {lat,lng} (drops any extra attacker-supplied keys). */
export function pickLatLng(v: LatLng): LatLng {
  return { lat: v.lat, lng: v.lng };
}

/** Extract a clean hiding spot (only the fields the game uses). */
export function pickHidingSpot(v: HidingSpot): HidingSpot {
  return { lat: v.lat, lng: v.lng, panoId: v.panoId };
}

/**
 * Whitelist client-supplied settings. Only chat is actually a player choice, so
 * only chat survives: the scoring fields (maxPoints, scoreScaleKm, soloRounds)
 * are fixed constants on DEFAULT_SETTINGS and are NOT accepted from the wire.
 *
 * They used to be, even though no UI ever exposed them — which meant a crafted
 * socket payload could run a 20-round, 1,000,000-point solo game and own the
 * leaderboard outright. A board is only meaningful if everyone played the same
 * game, so the rules stop being negotiable here, at the trust boundary. That
 * also keeps the Maps budget honest: game:start charges soloUnits(soloRounds)
 * before the game transitions, so a client-supplied round count would be spent
 * before any later guard could reject it.
 */
export function sanitizeSettings(v: unknown): Partial<Settings> {
  if (typeof v !== "object" || v === null) return {};
  const o = v as Record<string, unknown>;
  const out: Partial<Settings> = {};

  if (typeof o.textChat === "boolean") out.textChat = o.textChat;
  if (typeof o.voiceChat === "boolean") out.voiceChat = o.voiceChat;

  return out;
}

/** The default settings, exported for callers that want the full clean object. */
export { DEFAULT_SETTINGS };

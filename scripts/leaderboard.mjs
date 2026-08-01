// End-to-end exercise of the solo leaderboard over Socket.IO.
// Plays real solo games (sending solo:target directly, which is what the browser
// does after resolving Street View) and asserts the submission guards.
import { io } from "socket.io-client";

const URL = process.env.SMOKE_URL || "http://localhost:3000";
let failures = 0;
function check(label, cond, extra = "") {
  if (cond) console.log(`  ok   ${label}`);
  else {
    failures++;
    console.log(`  FAIL ${label} ${extra}`);
  }
}

// Every socket keeps its most recent state on `s.latest`, so assertions can read
// it without racing the broadcast that produced it.
function connect() {
  return new Promise((res) => {
    const s = io(URL, { transports: ["websocket"] });
    s.on("state", (st) => (s.latest = st));
    s.on("connect", () => res(s));
  });
}
const settle = () => new Promise((r) => setTimeout(r, 120));

/**
 * Emit and wait for the ack — but never forever. A handler that returns without
 * acking leaves the promise pending, which in the app is a button stuck on
 * "Loading…" and here would be a suite that hangs instead of failing. Time out
 * so that shows up as a named failure on the check that caused it.
 */
const ACK_TIMEOUT_MS = 3000;
const withTimeout = (p, label) =>
  Promise.race([
    p,
    new Promise((res) =>
      setTimeout(() => res({ ok: false, error: `NO ACK after ${ACK_TIMEOUT_MS}ms (${label})` }), ACK_TIMEOUT_MS),
    ),
  ]);
const ack = (s, ev, p) =>
  withTimeout(
    new Promise((res) => (p === undefined ? s.emit(ev, res) : s.emit(ev, p, res))),
    ev,
  );

/** Play a full 5-round solo game; returns the socket, parked at "finished". */
async function playSolo(name, guessOffsetDeg) {
  const s = await connect();
  const created = await ack(s, "game:create", { gmName: name });
  if (!created.ok) throw new Error(`create failed: ${created.error}`);
  const started = await ack(s, "game:start");
  if (!started.ok) throw new Error(`start failed: ${started.reason}`);

  for (let round = 0; round < 5; round++) {
    const lat = 40 + round;
    const lng = -74 + round;
    await ack(s, "solo:target", { lat, lng, panoId: `fake-pano-${round}` });
    await ack(s, "guess:confirm", { lat: lat + guessOffsetDeg, lng });
    await ack(s, "round:next");
  }
  await settle();
  return { s, code: created.code, state: s.latest };
}

console.log(`\nLeaderboard smoke against ${URL}\n`);

// --- 1. settings lock ------------------------------------------------------
{
  const s = await connect();
  await ack(s, "game:create", {
    gmName: "Cheater",
    settings: { maxPoints: 1000000, scoreScaleKm: 40000, soloRounds: 20, textChat: false },
  });
  await settle();
  const st = s.latest;
  check("crafted maxPoints ignored", st.settings.maxPoints === 5000, `got ${st.settings.maxPoints}`);
  check("crafted scoreScaleKm ignored", st.settings.scoreScaleKm === 2000);
  check("crafted soloRounds ignored", st.settings.soloRounds === 5);
  check("textChat still honoured", st.settings.textChat === false);
  await ack(s, "game:close");
  s.close();
}

// --- 2. a good run submits and ranks ---------------------------------------
let goodRank;
{
  const { s, state } = await playSolo("Ivan", 0.05); // very close guesses
  check("solo reaches finished", state?.phase === "finished");
  check("score accumulated", (state?.players[0].totalScore ?? 0) > 0, `= ${state?.players[0].totalScore}`);
  check("not yet submitted", state?.leaderboardSubmitted === false);

  // Spaced out: the submit endpoint is rate limited, and a refusal still costs
  // an attempt (which is the point — invalid initials shouldn't be free to spam).
  const bad = await ack(s, "leaderboard:submit", { initials: "A1" });
  check("two letters rejected", !bad.ok && bad.error === "bad_initials", JSON.stringify(bad));

  await new Promise((r) => setTimeout(r, 600));
  const blocked = await ack(s, "leaderboard:submit", { initials: "ass" });
  check("blocklist rejected", !blocked.ok && blocked.error === "bad_initials", JSON.stringify(blocked));

  await new Promise((r) => setTimeout(r, 600));
  const res = await ack(s, "leaderboard:submit", { initials: "iva" });
  check("submit ok", res.ok, JSON.stringify(res));
  check("initials uppercased", res.ok && res.entry.initials === "IVA");
  check("score is the server's, not the client's", res.ok && res.entry.score === state.players[0].totalScore);
  check("rank is 1-based", res.ok && res.rank >= 1);
  goodRank = res.ok ? res.rank : null;

  await new Promise((r) => setTimeout(r, 600));
  const dupe = await ack(s, "leaderboard:submit", { initials: "IVA" });
  check("second submit refused", !dupe.ok && dupe.error === "already_submitted", JSON.stringify(dupe));

  await settle();
  check("flag broadcast to client", s.latest?.leaderboardSubmitted === true);

  await ack(s, "game:close");
  s.close();
}

// --- 3. mid-game and multiplayer submissions are refused -------------------
{
  const s = await connect();
  await ack(s, "game:create", { gmName: "Early" });
  await ack(s, "game:start");
  await ack(s, "solo:target", { lat: 10, lng: 10, panoId: "p" });
  await ack(s, "guess:confirm", { lat: 10.1, lng: 10 });
  const mid = await ack(s, "leaderboard:submit", { initials: "MID" });
  check("mid-game submit refused", !mid.ok && mid.error === "rejected", JSON.stringify(mid));
  await ack(s, "game:close");
  s.close();
}
{
  const host = await connect();
  const c = await ack(host, "game:create", { gmName: "Host" });
  const guest = await connect();
  await ack(guest, "game:join", { code: c.code, name: "Guest", emoji: "1f98a" });
  const mp = await ack(host, "leaderboard:submit", { initials: "MPP" });
  check("multiplayer submit refused", !mp.ok && mp.error === "rejected", JSON.stringify(mp));
  await ack(host, "game:close");
  host.close();
  guest.close();
}

// --- 4. a weak run ranks below, board reads publicly -----------------------
{
  const { s, state } = await playSolo("Weak", 20); // a whole continent off
  const res = await ack(s, "leaderboard:submit", { initials: "LOW" });
  check("weak run submits", res.ok, JSON.stringify(res));
  check(
    "weak run ranks below the strong one",
    res.ok && goodRank != null && res.rank > goodRank,
    res.ok ? `low=${res.rank} good=${goodRank}` : "",
  );
  await ack(s, "game:close");
  s.close();
}
{
  const anon = await connect(); // never joined a game

  // Both client call shapes must ack. src/lib/socket.ts has two emitters:
  // emitAction omits the payload slot, emitAck always sends one (as `undefined`).
  // A handler that binds its first parameter to the callback works for one and
  // silently never acks for the other, leaving the caller's promise pending
  // forever — which is a button stuck on "Loading…" with no error to show.
  const noPayload = await withTimeout(
    new Promise((res) => anon.emit("leaderboard:top", res)),
    "leaderboard:top (no payload slot)",
  );
  check("acks when called without a payload slot", noPayload?.ok === true, JSON.stringify(noPayload));

  await new Promise((r) => setTimeout(r, 300));
  const undefPayload = await withTimeout(
    new Promise((res) => anon.emit("leaderboard:top", undefined, res)),
    "leaderboard:top (undefined payload slot)",
  );
  check("acks when called with an undefined payload slot", undefPayload?.ok === true, JSON.stringify(undefPayload));

  await new Promise((r) => setTimeout(r, 300));
  const board = await ack(anon, "leaderboard:top");
  check("anonymous read works", board.ok, JSON.stringify(board));
  check("board has entries", board.ok && board.total >= 2, `total=${board.total}`);
  check("board sorted desc", board.ok && board.top.every((e, i, a) => i === 0 || a[i - 1].score >= e.score));
  check("board capped at 50", board.ok && board.top.length <= 50, `len=${board.ok && board.top.length}`);
  anon.close();
}

console.log(failures ? `\n${failures} FAILURE(S)\n` : "\nall passed\n");
process.exit(failures ? 1 : 0);

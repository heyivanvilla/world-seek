import { randomUUID } from "node:crypto";
import type { Server, Socket } from "socket.io";
import type {
  ActionAck,
  BoardAck,
  ChatMessage,
  CreateAck,
  HidingSpot,
  JoinAck,
  LatLng,
  PeekAck,
  ReconnectAck,
  Room,
  Settings,
  SubmitScoreAck,
} from "../src/shared/types";
import {
  addChatMessage,
  bindSocket,
  deleteRoom,
  getChatHistory,
  getRoom,
  lookupSocket,
  saveRoom,
  unbindSocket,
} from "../src/server-logic/store";
import {
  addPlayer,
  allConnectedHidden,
  allGuessed,
  connectedPlayers,
  createRoom,
  findByToken,
  findPlayer,
  nextRound,
  nextSoloRound,
  recordGuess,
  recordHide,
  recordLivePin,
  recordSoloGuess,
  recordSoloTarget,
  removePlayer,
  returnToLobby,
  scoreRound,
  scoreSoloRound,
  startFinding,
  startGame,
  takenEmojis,
} from "../src/server-logic/transitions";
import { projectFor } from "../src/server-logic/projection";
import { roomCount } from "../src/server-logic/store";
import {
  budgetStatus,
  chargeIfAffordable,
  multiplayerUnits,
  soloUnits,
} from "../src/server-logic/budget";
import {
  normalizeInitials,
  submitScore,
  topScores,
  totalScores,
} from "../src/server-logic/leaderboard";
import {
  isValidHidingSpot,
  isValidLatLng,
  pickHidingSpot,
  pickLatLng,
  sanitizeSettings,
  toSafeString,
} from "../src/shared/validate";

// Cap on total concurrent rooms. Past this, game:create is refused with a
// friendly "server full" rather than letting memory grow unbounded.
const MAX_ROOMS = 5000;
// Hard ceiling on concurrent socket connections — a memory floor that holds
// regardless of how rooms are created (proxy-safe: counts real sockets).
const MAX_CONNECTIONS = 4000;
// Per-socket room-creation limits so a single connection can't consume the whole
// global room budget (one socket previously created thousands unchecked).
const MAX_ROOMS_PER_SOCKET = 50;
const CREATE_MIN_INTERVAL_MS = 1000;

/**
 * Per-socket rate limiter. Returns false (drop the event) if this socket used
 * the same key more recently than minIntervalMs ago. Keeps floods (preview
 * spam, chat spam) from turning one client into a broadcast amplifier.
 */
function rateOk(socket: Socket, key: string, minIntervalMs: number): boolean {
  const data = socket.data as Record<string, number>;
  const now = Date.now();
  const last = data[key] ?? 0;
  if (now - last < minIntervalMs) return false;
  data[key] = now;
  return true;
}

function broadcastState(io: Server, room: Room): void {
  for (const p of room.players) {
    if (p.connected && p.socketId) {
      io.to(p.socketId).emit("state", projectFor(room, p.id));
    }
  }
}

/** End a game for everyone: tell each live client to go home, then drop the room. */
function closeRoom(io: Server, room: Room): void {
  for (const p of room.players) {
    if (p.connected && p.socketId) {
      io.to(p.socketId).emit("game:closed");
      unbindSocket(p.socketId);
    }
  }
  deleteRoom(room.code);
}

/** Resolve which room/player a socket is currently seated at. */
function seat(socket: Socket): { room: Room; playerId: string } | null {
  const binding = lookupSocket(socket.id);
  if (!binding) return null;
  const room = getRoom(binding.code);
  if (!room) return null;
  if (!findPlayer(room, binding.playerId)) return null;
  return { room, playerId: binding.playerId };
}

function isGameMaster(room: Room, playerId: string): boolean {
  return room.gameMasterId === playerId;
}

type AckFn = (res: ActionAck) => void;

/** Invoke an action ack if the client supplied one (older clients may not). */
function reply(cb: AckFn | undefined, res: ActionAck): void {
  if (typeof cb === "function") cb(res);
}

export function registerHandlers(io: Server): void {
  io.on("connection", (socket: Socket) => {
    // Shed load past the connection ceiling before doing any work for this socket.
    if (io.engine.clientsCount > MAX_CONNECTIONS) {
      socket.disconnect(true);
      return;
    }
    socket.on(
      "game:create",
      (
        payload: { gmName: string; gmEmoji?: string; settings?: Partial<Settings> },
        ack: (res: CreateAck) => void,
      ) => {
        // The month's Google Maps budget is spent — close the door on new games.
        // This charges nothing (the meter runs at game:start, where the player
        // count is known); it just saves people from filling a lobby that can
        // never start. Rooms created before the cap stay joinable and playable.
        if (budgetStatus().exhausted) return ack({ ok: false, error: "budget" });

        // Refuse new rooms past the global cap, the per-socket lifetime limit, or
        // faster than one per second — so neither total memory nor a single
        // socket can run away. All surface the same "server full" to the client.
        const data = socket.data as Record<string, number>;
        if (
          roomCount() >= MAX_ROOMS ||
          (data.roomsCreated ?? 0) >= MAX_ROOMS_PER_SOCKET ||
          !rateOk(socket, "create", CREATE_MIN_INTERVAL_MS)
        ) {
          return ack({ ok: false, error: "server_full" });
        }
        const { room, player } = createRoom(
          toSafeString(payload?.gmName, 24),
          sanitizeSettings(payload?.settings),
          typeof payload?.gmEmoji === "string" ? payload.gmEmoji : undefined,
        );
        data.roomsCreated = (data.roomsCreated ?? 0) + 1;
        player.socketId = socket.id;
        saveRoom(room);
        bindSocket(socket.id, room.code, player.id);
        ack({ ok: true, code: room.code, sessionToken: player.sessionToken, playerId: player.id });
        broadcastState(io, room);
      },
    );

    // Lightweight pre-join read so an unjoined client can grey out taken emojis.
    socket.on(
      "game:peek",
      (payload: { code: string }, ack: (res: PeekAck) => void) => {
        // Throttle so peek can't be used to hammer/enumerate room codes.
        if (!rateOk(socket, "peek", 300)) return ack({ ok: false });
        const room = getRoom(toSafeString(payload?.code, 32));
        if (!room) return ack({ ok: false });
        ack({ ok: true, takenEmojis: takenEmojis(room) });
      },
    );

    socket.on(
      "game:join",
      (
        payload: { code: string; name: string; emoji?: string },
        ack: (res: JoinAck) => void,
      ) => {
        const room = getRoom(toSafeString(payload?.code, 32));
        if (!room) return ack({ ok: false, error: "not_found" });
        const result = addPlayer(
          room,
          toSafeString(payload?.name, 24),
          typeof payload?.emoji === "string" ? payload.emoji : undefined,
        );
        if (!result.ok) {
          // On an emoji clash, hand back the fresh taken set so the picker updates.
          return ack(
            result.error === "emoji_taken"
              ? { ok: false, error: result.error, takenEmojis: takenEmojis(room) }
              : { ok: false, error: result.error },
          );
        }
        result.player.socketId = socket.id;
        saveRoom(room);
        bindSocket(socket.id, room.code, result.player.id);
        ack({
          ok: true,
          sessionToken: result.player.sessionToken,
          playerId: result.player.id,
        });
        broadcastState(io, room);
        if (room.settings.textChat) {
          socket.emit("chat:history", getChatHistory(room.code));
        }
      },
    );

    socket.on(
      "game:reconnect",
      (
        payload: { code: string; sessionToken: string },
        ack: (res: ReconnectAck) => void,
      ) => {
        const room = getRoom(toSafeString(payload?.code, 32));
        if (!room) return ack({ ok: false, error: "not_found" });
        const player = findByToken(room, toSafeString(payload?.sessionToken, 64));
        if (!player) return ack({ ok: false, error: "bad_token" });
        player.connected = true;
        player.socketId = socket.id;
        bindSocket(socket.id, room.code, player.id);
        ack({ ok: true, playerId: player.id });
        broadcastState(io, room);
        if (room.settings.textChat) {
          socket.emit("chat:history", getChatHistory(room.code));
        }
      },
    );

    // Game actions reply with an ack. A missing seat is reported as `not_seated`
    // (the socket was dropped server-side, e.g. a backgrounded tab) so the client
    // can re-establish its session and replay — rather than the tap vanishing.
    // Starting a game is where the Google Maps bill is actually incurred, so it
    // is also where the monthly budget is metered. The charge is sized by the
    // player count — a 10-player game costs five times a 2-player one — which is
    // only known here, at start.
    socket.on("game:start", (cb?: AckFn) => {
      const s = seat(socket);
      if (!s) return reply(cb, { ok: false, reason: "not_seated" });
      // Re-check startGame's own preconditions up front. A charge can't be
      // undone once the room has moved out of the lobby, so everything that
      // could refuse the start has to be settled *before* we take the money.
      const active = connectedPlayers(s.room).length;
      if (!isGameMaster(s.room, s.playerId) || s.room.phase !== "lobby" || active < 1)
        return reply(cb, { ok: false, reason: "rejected" });

      // A lone host plays solo — startGame decides this the same way — and a
      // solo session costs a fraction of a full lobby, so it's metered at its
      // own (much lower) rate rather than as one player-game.
      const units =
        active === 1 ? soloUnits(s.room.settings.soloRounds) : multiplayerUnits(active);
      if (!chargeIfAffordable(units)) return reply(cb, { ok: false, reason: "budget" });

      // Guarded above, so this can't fail; kept as a backstop rather than
      // assuming it away.
      if (!startGame(s.room)) return reply(cb, { ok: false, reason: "rejected" });
      broadcastState(io, s.room);
      reply(cb, { ok: true });
    });

    socket.on("hide:confirm", (spot: HidingSpot, cb?: AckFn) => {
      const s = seat(socket);
      if (!s) return reply(cb, { ok: false, reason: "not_seated" });
      if (!isValidHidingSpot(spot)) return reply(cb, { ok: false, reason: "rejected" });
      if (!recordHide(s.room, s.playerId, pickHidingSpot(spot)))
        return reply(cb, { ok: false, reason: "rejected" });
      if (allConnectedHidden(s.room)) startFinding(s.room);
      broadcastState(io, s.room);
      reply(cb, { ok: true });
    });

    // Solo: the lone player's browser resolves a random Street View location (the
    // server has no Google access of its own) and sends it up to seed the round.
    socket.on("solo:target", (spot: HidingSpot, cb?: AckFn) => {
      const s = seat(socket);
      if (!s) return reply(cb, { ok: false, reason: "not_seated" });
      if (!isValidHidingSpot(spot)) return reply(cb, { ok: false, reason: "rejected" });
      if (!recordSoloTarget(s.room, pickHidingSpot(spot)))
        return reply(cb, { ok: false, reason: "rejected" });
      broadcastState(io, s.room);
      reply(cb, { ok: true });
    });

    // A guesser's pin moving in real time — broadcast to watchers (the target +
    // already-guessed players). High-frequency and best-effort: no ack/replay,
    // throttled on the client. A dropped preview just means a skipped frame.
    socket.on("guess:preview", (at: LatLng) => {
      // Server-side throttle: one preview per socket per 50ms. The client already
      // caps itself at 100ms; this stops a scripted client from turning a single
      // socket into a broadcast amplifier (one preview fans out to every player).
      if (!rateOk(socket, "preview", 50)) return;
      const s = seat(socket);
      if (!s) return;
      if (!isValidLatLng(at)) return;
      if (!recordLivePin(s.room, s.playerId, pickLatLng(at))) return;
      broadcastState(io, s.room);
    });

    socket.on("guess:confirm", (at: LatLng, cb?: AckFn) => {
      const s = seat(socket);
      if (!s) return reply(cb, { ok: false, reason: "not_seated" });
      if (!isValidLatLng(at)) return reply(cb, { ok: false, reason: "rejected" });
      const coords = pickLatLng(at);
      if (s.room.mode === "solo") {
        // One guesser, no waiting: a successful guess ends the round immediately.
        if (!recordSoloGuess(s.room, s.playerId, coords))
          return reply(cb, { ok: false, reason: "rejected" });
        scoreSoloRound(s.room, s.playerId);
        broadcastState(io, s.room);
        return reply(cb, { ok: true });
      }
      if (!recordGuess(s.room, s.playerId, coords))
        return reply(cb, { ok: false, reason: "rejected" });
      if (allGuessed(s.room)) scoreRound(s.room);
      broadcastState(io, s.room);
      reply(cb, { ok: true });
    });

    socket.on("round:next", (cb?: AckFn) => {
      const s = seat(socket);
      if (!s) return reply(cb, { ok: false, reason: "not_seated" });
      const advance = s.room.mode === "solo" ? nextSoloRound : nextRound;
      if (!isGameMaster(s.room, s.playerId) || !advance(s.room))
        return reply(cb, { ok: false, reason: "rejected" });
      broadcastState(io, s.room);
      reply(cb, { ok: true });
    });

    socket.on("game:returnToLobby", (cb?: AckFn) => {
      const s = seat(socket);
      if (!s) return reply(cb, { ok: false, reason: "not_seated" });
      if (!isGameMaster(s.room, s.playerId) || !returnToLobby(s.room))
        return reply(cb, { ok: false, reason: "rejected" });
      broadcastState(io, s.room);
      reply(cb, { ok: true });
    });

    // Host ends the game for everyone — all live clients get sent home.
    socket.on("game:close", (cb?: AckFn) => {
      const s = seat(socket);
      if (!s) return reply(cb, { ok: false, reason: "not_seated" });
      if (!isGameMaster(s.room, s.playerId))
        return reply(cb, { ok: false, reason: "rejected" });
      closeRoom(io, s.room);
      reply(cb, { ok: true });
    });

    // A player leaves; the rest keep playing (or the game ends if too few remain).
    socket.on("game:leave", (cb?: AckFn) => {
      const s = seat(socket);
      if (!s) return reply(cb, { ok: false, reason: "not_seated" });
      // A leaving host = closing for everyone (defensive; the client routes here too).
      if (isGameMaster(s.room, s.playerId)) {
        closeRoom(io, s.room);
        return reply(cb, { ok: true });
      }

      const { removed, wasCurrentTarget } = removePlayer(s.room, s.playerId);
      if (!removed) return reply(cb, { ok: false, reason: "rejected" });
      unbindSocket(socket.id);

      // Room empty -> just drop it.
      if (s.room.players.length === 0) {
        deleteRoom(s.room.code);
        return reply(cb, { ok: true });
      }

      const active = connectedPlayers(s.room).length;
      const inProgress = s.room.phase !== "lobby" && s.room.phase !== "finished";

      // A game in progress can't continue with one player -> end it for the rest.
      if (inProgress && active < 2) {
        closeRoom(io, s.room);
        return reply(cb, { ok: true });
      }

      // Re-evaluate the phase transitions the leaver may have been blocking.
      if (s.room.phase === "hiding") {
        if (allConnectedHidden(s.room)) startFinding(s.room);
      } else if (s.room.phase === "finding") {
        if (wasCurrentTarget && s.room.currentRound >= s.room.order.length) {
          s.room.phase = "finished";
        } else if (allGuessed(s.room)) {
          scoreRound(s.room);
        }
      } else if (s.room.phase === "results" && wasCurrentTarget) {
        s.room.phase =
          s.room.currentRound >= s.room.order.length ? "finished" : "finding";
      }

      broadcastState(io, s.room);
      reply(cb, { ok: true });
    });

    // ---------------------------------------------------------------------------
    // Leaderboard
    // ---------------------------------------------------------------------------

    // Public read — anyone can look at the board without playing, so this
    // deliberately doesn't require a seat.
    //
    // Socket.IO always puts the ack callback last, but whether there's a payload
    // slot ahead of it depends on the caller: emitAck always sends one (even as
    // `undefined`), emitAction omits it. Binding a fixed first parameter to the
    // callback silently breaks for one of them — the handler returns without
    // ever acking and the caller's promise stays pending forever, which is a
    // button stuck on "Loading…" with no error. Read it off the end instead.
    socket.on("leaderboard:top", (...args: unknown[]) => {
      const ack = args[args.length - 1];
      if (typeof ack !== "function") return;
      const reply = ack as (res: BoardAck) => void;
      // Short enough not to bite a player navigating between the board and the
      // scores; long enough that it can't be used as a broadcast amplifier.
      if (!rateOk(socket, "board", 250)) return reply({ ok: false });
      reply({ ok: true, top: topScores(), total: totalScores() });
    });

    // Record a finished solo run. The score is read off the server's own room
    // state — never from the payload — so the only thing the client contributes
    // is three letters.
    socket.on(
      "leaderboard:submit",
      (payload: { initials: string }, ack: (res: SubmitScoreAck) => void) => {
        if (typeof ack !== "function") return;
        // A refusal still costs an attempt, so this can't be used to hunt for
        // an accepted spelling — but it's short enough that a player who hits
        // the blocklist can retype three letters and try again immediately.
        if (!rateOk(socket, "submit", 400)) return ack({ ok: false, error: "rejected" });
        const s = seat(socket);
        if (!s) return ack({ ok: false, error: "rejected" });

        // Solo only, and only once the run is actually over: a mid-game
        // submission would bank a partial score, and multiplayer scores aren't
        // comparable to anyone else's (see leaderboard.ts).
        if (s.room.mode !== "solo" || s.room.phase !== "finished")
          return ack({ ok: false, error: "rejected" });
        if (s.room.leaderboardSubmitted) return ack({ ok: false, error: "already_submitted" });

        const player = findPlayer(s.room, s.playerId);
        if (!player || player.totalScore <= 0) return ack({ ok: false, error: "rejected" });

        const initials = normalizeInitials(toSafeString(payload?.initials, 8));
        if (!initials) return ack({ ok: false, error: "bad_initials" });

        // Set before writing, so a duplicate event racing this one is refused
        // rather than recording the same run twice.
        s.room.leaderboardSubmitted = true;
        const placement = submitScore(initials, player.emoji, player.totalScore);
        ack({ ok: true, ...placement });
        broadcastState(io, s.room);
      },
    );

    // ---------------------------------------------------------------------------
    // Text chat
    // ---------------------------------------------------------------------------

    socket.on("chat:send", (payload: { text: string }) => {
      // Throttle to ~4 messages/sec per socket so chat can't be flooded.
      if (!rateOk(socket, "chat", 250)) return;
      const s = seat(socket);
      if (!s || !s.room.settings.textChat) return;
      const text = toSafeString(payload?.text, 500).trim();
      if (!text) return;
      const player = findPlayer(s.room, s.playerId);
      if (!player) return;
      const msg: ChatMessage = {
        id: randomUUID(),
        playerId: s.playerId,
        playerName: player.name,
        emoji: player.emoji,
        text,
        ts: Date.now(),
      };
      addChatMessage(s.room.code, msg);
      for (const p of s.room.players) {
        if (p.connected && p.socketId) {
          io.to(p.socketId).emit("chat:message", msg);
        }
      }
    });

    // ---------------------------------------------------------------------------
    // Voice chat signaling (server relays only — never handles audio data)
    // ---------------------------------------------------------------------------

    socket.on("voice:offer", (payload: { to: string; sdp: RTCSessionDescriptionInit }) => {
      const s = seat(socket);
      if (!s || !s.room.settings.voiceChat) return;
      const target = findPlayer(s.room, payload?.to ?? "");
      if (!target?.socketId || !target.connected) return;
      io.to(target.socketId).emit("voice:offer", { from: s.playerId, sdp: payload.sdp });
    });

    socket.on("voice:answer", (payload: { to: string; sdp: RTCSessionDescriptionInit }) => {
      const s = seat(socket);
      if (!s || !s.room.settings.voiceChat) return;
      const target = findPlayer(s.room, payload?.to ?? "");
      if (!target?.socketId || !target.connected) return;
      io.to(target.socketId).emit("voice:answer", { from: s.playerId, sdp: payload.sdp });
    });

    socket.on("voice:ice", (payload: { to: string; candidate: RTCIceCandidateInit }) => {
      const s = seat(socket);
      if (!s || !s.room.settings.voiceChat) return;
      const target = findPlayer(s.room, payload?.to ?? "");
      if (!target?.socketId || !target.connected) return;
      io.to(target.socketId).emit("voice:ice", { from: s.playerId, candidate: payload.candidate });
    });

    socket.on("disconnect", () => {
      const binding = lookupSocket(socket.id);
      unbindSocket(socket.id);
      if (!binding) return;
      const room = getRoom(binding.code);
      if (!room) return;
      const player = findPlayer(room, binding.playerId);
      if (player && player.socketId === socket.id) {
        player.connected = false;
        player.socketId = null;
        // A disconnect can unblock a waiting phase: if everyone still connected
        // has already confirmed, advance automatically rather than leaving the
        // game stuck waiting for a player who just left.
        if (room.phase === "hiding" && allConnectedHidden(room)) startFinding(room);
        else if (room.phase === "finding" && allGuessed(room)) scoreRound(room);
        broadcastState(io, room);
      }
    });
  });
}

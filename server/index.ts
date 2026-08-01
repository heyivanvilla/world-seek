import { createServer } from "http";
import { parse } from "url";
import next from "next";
import { Server } from "socket.io";
import { registerHandlers } from "./handlers";
import { sweepIdleRooms } from "../src/server-logic/store";
import { budgetStatus, logBudgetAtBoot } from "../src/server-logic/budget";
import { logBoardAtBoot } from "../src/server-logic/leaderboard";

const dev = process.env.NODE_ENV !== "production";
const port = parseInt(process.env.PORT || "3000", 10);

// Last-resort safety net: a bug in any socket handler must never take the whole
// process (and every live game) down. Without this, an unhandled throw inside a
// listener is fatal in production (plain `tsx server/index.ts` installs no
// handler and exits). Log and keep serving instead.
process.on("uncaughtException", (err) => {
  console.error("[uncaughtException]", err);
});
process.on("unhandledRejection", (reason) => {
  console.error("[unhandledRejection]", reason);
});

// Drop rooms that have sat with no connected players for this long, so closed
// tabs and abandoned games can't leak memory forever.
const IDLE_ROOM_TTL_MS = 30 * 60 * 1000; // 30 minutes
const SWEEP_INTERVAL_MS = 5 * 60 * 1000; // every 5 minutes

const app = next({ dev });
const handle = app.getRequestHandler();

app.prepare().then(() => {
  const server = createServer((req, res) => {
    // Maps budget status, for the landing page (and for eyeballing the meter
    // against the Cloud console). Deliberately served from the custom server
    // rather than a Next route handler under src/app/api: Next bundles app
    // routes through its own module registry, so a route handler would get a
    // *second* instance of budget.ts — with counters permanently at zero.
    if (req.method === "GET" && parse(req.url!).pathname === "/api/budget") {
      res.writeHead(200, {
        "content-type": "application/json",
        "cache-control": "no-store",
      });
      res.end(JSON.stringify(budgetStatus()));
      return;
    }
    handle(req, res, parse(req.url!, true));
  });

  const io = new Server(server, {
    // Dev: allow any origin. Prod: lock to ALLOWED_ORIGIN (e.g. https://worldseek.example.com);
    // falls back to same-origin reflection if unset.
    cors: { origin: dev ? "*" : process.env.ALLOWED_ORIGIN || true },
    // Cap inbound message size (default is 1 MB) so a client can't push huge
    // payloads through chat or the voice-signaling relay.
    maxHttpBufferSize: 256 * 1024,
    // Drop dead connections a little sooner than the default so leaked sockets
    // free their room slot promptly.
    pingTimeout: 20000,
  });
  registerHandlers(io);

  const sweeper = setInterval(() => {
    const dropped = sweepIdleRooms(IDLE_ROOM_TTL_MS);
    if (dropped > 0) console.log(`[sweep] dropped ${dropped} idle room(s)`);
  }, SWEEP_INTERVAL_MS);
  sweeper.unref?.();

  server.listen(port, () => {
    console.log(`> World Seek ready on http://localhost:${port}`);
    logBudgetAtBoot();
    logBoardAtBoot();
  });
});

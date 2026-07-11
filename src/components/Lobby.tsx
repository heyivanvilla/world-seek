"use client";

import { useState } from "react";
import QRCode from "react-qr-code";
import type { PublicState } from "@/shared/types";
import PlayerList from "./PlayerList";

interface Props {
  state: PublicState;
  onStart: () => void;
  speakingIds?: Set<string>;
}

export default function Lobby({ state, onStart, speakingIds }: Props) {
  const [copied, setCopied] = useState(false);
  const [showQR, setShowQR] = useState(false);
  const isGM = state.youAreGameMaster;
  // Alone in the room? Starting runs a solo game (the server decides the mode by
  // connected count, so this label is just a hint — it can't force solo).
  const isSolo = state.players.length < 2;
  const gameUrl = typeof window !== "undefined" ? window.location.href : "";

  function copyLink() {
    navigator.clipboard?.writeText(gameUrl).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  return (
    <>
      <div className="center-screen">
        <div className="stack" style={{ width: 440, gap: 20 }}>
          <div className="stack" style={{ gap: 6 }}>
            <h1 className="title">Lobby</h1>
            <div
              className="row"
              style={{ gap: 10, justifyContent: "space-between", alignItems: "stretch" }}
            >
              <span className="code-pill">{state.code}</span>
              <div className="row" style={{ gap: 8, alignItems: "stretch" }}>
                <button
                  className="secondary qr-button"
                  onClick={() => setShowQR(true)}
                  aria-label="Show QR code to join"
                >
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    aria-hidden="true"
                  >
                    <path d="M4 8V5a1 1 0 0 1 1-1h3" />
                    <path d="M20 8V5a1 1 0 0 0-1-1h-3" />
                    <path d="M4 16v3a1 1 0 0 0 1 1h3" />
                    <path d="M20 16v3a1 1 0 0 1-1 1h-3" />
                    <rect x="9" y="9" width="6" height="6" />
                  </svg>
                </button>
                <button className="secondary" onClick={copyLink}>
                  {copied ? "Copied!" : "Copy invite link"}
                </button>
              </div>
            </div>
          </div>

          <div className="card stack">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <span className="eyebrow">Players ({state.players.length})</span>
              <span className="muted">1 solo · 2–12 multiplayer</span>
            </div>
            <PlayerList players={state.players} speakingIds={speakingIds} />
          </div>

          {isGM ? (
            <div className="card stack">
              <button onClick={onStart}>
                {isSolo ? "Play solo" : "Start game"}
              </button>
              {isSolo && (
                <p className="muted" style={{ margin: 0, fontSize: 23 }}>
                  No one else here — you'll guess random spots the game picks. Invite
                  someone to play head-to-head instead.
                </p>
              )}
            </div>
          ) : (
            <div className="card">
              <p className="muted" style={{ margin: 0 }}>
                Waiting for the host to start the game…
              </p>
            </div>
          )}
        </div>
      </div>

      {showQR && (
        <div className="qr-overlay">
          <button
            className="ghost modal-x"
            onClick={() => setShowQR(false)}
            aria-label="Close"
          >
            ✕
          </button>
          <h2 className="title" style={{ fontSize: 22 }}>
            Scan to join
          </h2>
          <div className="qr-code-wrap">
            <QRCode
              value={gameUrl}
              size={256}
              fgColor="#14110d"
              bgColor="#f4ecd8"
              style={{ width: "min(70vw, 60vh, 420px)", height: "auto" }}
            />
          </div>
          <span className="code-pill">{state.code}</span>
        </div>
      )}
    </>
  );
}

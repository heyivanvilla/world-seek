"use client";

import { useState } from "react";
import type { BoardAck, PublicState, ScoreEntry, SubmitScoreAck } from "@/shared/types";
import { emitAck, emitAction } from "@/lib/socket";
import { emojiUrl } from "@/shared/emojis";
import InitialsEntry from "./InitialsEntry";
import Leaderboard, { MEDALS, type Placement } from "./Leaderboard";

interface Props {
  state: PublicState;
  onReturnToLobby: () => void;
}

export default function FinalScores({ state, onReturnToLobby }: Props) {
  // state.players already arrives sorted by score desc.
  const ranked = state.players;
  const topScore = ranked[0]?.totalScore ?? 0;
  const winners = ranked.filter((p) => p.totalScore === topScore && topScore > 0);

  const [board, setBoard] = useState<{ top: ScoreEntry[]; total: number } | null>(null);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const [skipped, setSkipped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Only a finished solo run earns a spot — the server enforces this too. A
  // score of zero means every guess missed the planet's worth of scale, which
  // isn't worth a slot on the board.
  const canSubmit = state.solo && !state.leaderboardSubmitted && topScore > 0 && !skipped;

  async function save(initials: string) {
    setBusy(true);
    setError(null);
    const res = await emitAck<SubmitScoreAck>("leaderboard:submit", { initials });
    if (!res.ok) {
      setBusy(false);
      setError(
        res.error === "bad_initials"
          ? "Pick three letters (A–Z) — and keep it clean."
          : res.error === "already_submitted"
            ? "This run is already on the board."
            : "Couldn't save that score. Try again?",
      );
      return;
    }
    setBusy(false);
    setPlacement({ entry: res.entry, rank: res.rank });
    setBoard({ top: res.top, total: res.total });
  }

  async function openBoard() {
    setBusy(true);
    setError(null);
    const res = await emitAction<BoardAck>("leaderboard:top");
    setBusy(false);
    // Never leave the button silently doing nothing — a refused read (rate limit,
    // dropped socket) has to say so rather than look like a dead control.
    if (res.ok) setBoard({ top: res.top, total: res.total });
    else setError("Couldn't load the high scores. Try again?");
  }

  const lobbyButton = state.youAreGameMaster ? (
    <button onClick={onReturnToLobby}>Back to lobby</button>
  ) : (
    <p className="muted">Waiting for the host to return to the lobby…</p>
  );

  if (board) {
    return (
      <Leaderboard
        top={board.top}
        total={board.total}
        you={placement}
        footer={
          <div className="stack" style={{ gap: 10 }}>
            <button className="secondary" onClick={() => setBoard(null)}>
              Back to scores
            </button>
            {lobbyButton}
          </div>
        }
      />
    );
  }

  return (
    <div className="center-screen">
      <div className="stack" style={{ width: "100%", maxWidth: 420, gap: 20 }}>
        <div className="stack" style={{ gap: 4 }}>
          <h1 className="title" style={{ fontSize: 34 }}>
            🏆 Game over
          </h1>
          <p className="muted" style={{ margin: 0 }}>
            {state.solo
              ? `You scored ${topScore.toLocaleString()} points!`
              : winners.length === 1
                ? `${winners[0].name} wins!`
                : `It's a tie: ${winners.map((w) => w.name).join(", ")}`}
          </p>
        </div>

        <div className="card">
          <div className="score-list">
            {ranked.map((p, i) => (
              <div key={p.id} className="player-row">
                <div className="row" style={{ gap: 10 }}>
                  <span className="player-rank">{MEDALS[i] ?? `${i + 1}.`}</span>
                  <span className="roster-avatar" aria-hidden="true">
                    <img className="emoji-img" src={emojiUrl(p.emoji)} alt="" />
                  </span>
                  <strong className="player-name">{p.name}</strong>
                  {p.id === state.youId && <span className="badge">you</span>}
                </div>
                <strong className="player-score">{p.totalScore.toLocaleString()}</strong>
              </div>
            ))}
          </div>
        </div>

        {canSubmit ? (
          <InitialsEntry
            score={topScore}
            busy={busy}
            error={error}
            onSave={save}
            onSkip={() => setSkipped(true)}
          />
        ) : (
          <>
            <button className="secondary" onClick={openBoard} disabled={busy}>
              {busy ? "Loading…" : "View high scores"}
            </button>
            {error && (
              <p className="muted" role="alert" style={{ margin: 0, color: "var(--danger)" }}>
                {error}
              </p>
            )}
            {lobbyButton}
          </>
        )}
      </div>
    </div>
  );
}

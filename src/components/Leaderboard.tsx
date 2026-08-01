"use client";

import { useEffect, useRef, type ReactNode } from "react";
import type { ScoreEntry } from "@/shared/types";

export const MEDALS = ["🥇", "🥈", "🥉"];

export interface Placement {
  entry: ScoreEntry;
  rank: number;
}

interface Props {
  top: ScoreEntry[];
  total: number;
  /** The viewer's own run, if they just recorded one. */
  you?: Placement | null;
  footer?: ReactNode;
}

function Row({ entry, rank, isYou }: { entry: ScoreEntry; rank: number; isYou: boolean }) {
  return (
    <div className={`player-row${isYou ? " is-you" : ""}`}>
      <div className="row" style={{ gap: 10 }}>
        <span className="player-rank">{MEDALS[rank - 1] ?? `${rank}.`}</span>
        {/* No avatar and no "you" badge — three letters and a number is the
            whole point of an arcade board, and the row is already tinted and
            ringed by .is-you. */}
        <strong className="player-initials">{entry.initials}</strong>
      </div>
      <strong className="player-score">{entry.score.toLocaleString()}</strong>
    </div>
  );
}

export default function Leaderboard({ top, total, you, footer }: Props) {
  const yourRow = useRef<HTMLDivElement>(null);

  // If the viewer made the board, put their row on screen without making them
  // hunt through fifty entries for it.
  useEffect(() => {
    yourRow.current?.scrollIntoView({ block: "center" });
  }, []);

  // Whether their run is already somewhere in the list above. If not, it gets
  // its own row below the gap — the "you didn't make the cut, but here you are"
  // half of the arcade board.
  const madeTheBoard = !!you && top.some((e) => e.id === you.entry.id);

  return (
    <div className="center-screen" style={{ background: "var(--bg)" }}>
      <div className="stack" style={{ width: "100%", maxWidth: 420, gap: 20 }}>
        <div className="stack" style={{ gap: 4, textAlign: "center" }}>
          <h1 className="title" style={{ fontSize: 34 }}>
            All time high scores
          </h1>
          <p className="muted" style={{ margin: 0 }}>
            {total === 0
              ? "Nobody has played solo yet."
              : `${total.toLocaleString()} run${total === 1 ? "" : "s"} recorded`}
          </p>
        </div>

        {top.length > 0 && (
          <div className="card stack" style={{ gap: 12 }}>
            <div className="score-list" style={{ maxHeight: "50vh", overflowY: "auto" }}>
              {top.map((entry, i) => {
                const isYou = you?.entry.id === entry.id;
                return (
                  <div key={entry.id} ref={isYou ? yourRow : undefined}>
                    <Row entry={entry} rank={i + 1} isYou={isYou} />
                  </div>
                );
              })}
            </div>

            {you && !madeTheBoard && (
              <div className="score-list" style={{ gap: 6 }}>
                <div className="board-gap" aria-hidden="true">
                  ⋯
                </div>
                <Row entry={you.entry} rank={you.rank} isYou />
              </div>
            )}
          </div>
        )}

        {footer}
      </div>
    </div>
  );
}

"use client";

import type { PublicState } from "@/shared/types";
import { formatDistance } from "@/shared/scoring";
import { emojiUrl } from "@/shared/emojis";
import MapPicker, { type MapLine, type MapMarker } from "./MapPicker";

const PALETTE = [
  "#4a5d2f", "#9a3324", "#c8843d", "#3a5a6e", "#7d5a3a", "#5e7540",
  "#a8553d", "#2f4858", "#b8862f", "#6b4226", "#436b56", "#8c3d2e",
];

interface Props {
  state: PublicState;
  onNext: () => void;
}

export default function ResultsPhase({ state, onNext }: Props) {
  const result = state.result;
  const isLast = state.currentRound + 1 >= state.totalRounds;

  if (!result) {
    return (
      <div className="center-screen">
        <p className="muted">Tallying the round…</p>
      </div>
    );
  }

  const colorFor = (i: number) => PALETTE[i % PALETTE.length];

  const markers: MapMarker[] = [
    {
      lat: result.real.lat,
      lng: result.real.lng,
      // Solo has no real opponent — the "target" is just DEFAULT_EMOJI, which
      // is also whatever avatar the player left selected, so an emoji marker
      // here reads as "guessing against yourself". A plain map pin instead
      // reads as what it actually is: the spot, not a player.
      icon: state.solo ? undefined : result.targetEmoji,
      size: 54, // hider's real spot, rendered larger
      title: state.solo ? "The real spot" : `${result.targetName}'s real hiding spot`,
    },
    ...result.guesses.map((g) => ({
      lat: g.lat,
      lng: g.lng,
      icon: g.emoji,
      title: `${g.name} · ${formatDistance(g.distanceKm)} · ${g.points} pts`,
    })),
  ];

  const lines: MapLine[] = result.guesses.map((g, i) => ({
    from: { lat: g.lat, lng: g.lng },
    to: result.real,
    color: colorFor(i),
  }));

  return (
    <div className="full-bleed">
      <div className="split">
        <div style={{ position: "relative" }}>
          <div className="overlay-top overlay-top--emoji">
            {!state.solo && (
              <span className="emoji-inline" aria-hidden="true">
                <img className="emoji-img" src={emojiUrl(result.targetEmoji)} alt="" />
              </span>
            )}
            <span>
              {state.solo ? (
                <>This was the spot 📍</>
              ) : (
                <>
                  <strong>{result.targetName}</strong> was hiding here 📍
                </>
              )}
            </span>
          </div>
          <MapPicker markers={markers} lines={lines} fitToContent />
        </div>
        <div
          style={{
            padding: 24,
            overflowY: "auto",
            background: "var(--bg)",
            display: "flex",
            flexDirection: "column",
            gap: 16,
          }}
        >
          <div className="stack score-list" style={{ gap: 4 }}>
            <span className="muted">
              Round {state.currentRound + 1} of {state.totalRounds}
            </span>
            <h2 className="title" style={{ fontSize: 22 }}>
              This round's guesses
            </h2>
          </div>

          <div className="score-list">
            {result.guesses.map((g) => (
              <div key={g.playerId} className="player-row">
                <div className="row" style={{ gap: 8 }}>
                  <span className="roster-avatar" aria-hidden="true">
                    <img className="emoji-img" src={emojiUrl(g.emoji)} alt="" />
                  </span>
                  <strong className="player-name">{g.name}</strong>
                  <span className="muted">{formatDistance(g.distanceKm)}</span>
                </div>
                <strong className="player-score">+{g.points.toLocaleString()}</strong>
              </div>
            ))}
          </div>

          <div className="score-list">
            <strong className="muted">Standings</strong>
            {state.players.map((p) => (
              <div key={p.id} className="player-row">
                <div className="row" style={{ gap: 8 }}>
                  <span className="roster-avatar" aria-hidden="true">
                    <img className="emoji-img" src={emojiUrl(p.emoji)} alt="" />
                  </span>
                  <span className="player-name">{p.name}</span>
                  {p.id === state.youId && <span className="badge">you</span>}
                </div>
                <strong className="player-score">{p.totalScore.toLocaleString()}</strong>
              </div>
            ))}
          </div>

          <div className="score-list">
            {state.youAreGameMaster ? (
              <button onClick={onNext}>
                {isLast ? "See final scores" : "Next round"}
              </button>
            ) : (
              <p className="muted">Waiting for the host to continue…</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

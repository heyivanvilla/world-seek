"use client";

import { useEffect, useRef, useState } from "react";
import {
  SLOTS,
  deleteBack,
  emptyInitials,
  focusSlot,
  initialsValue,
  isComplete,
  moveCaret,
  typeLetters,
} from "@/lib/initials";

interface Props {
  score: number;
  busy?: boolean;
  error?: string | null;
  onSave: (initials: string) => void;
  onSkip: () => void;
}

/**
 * The arcade cabinet's three-letter name entry: arrows (or a tap) move the
 * cursor between slots, and typing overwrites the slot under it.
 *
 * The visible slots are painted divs; an invisible input behind them owns focus
 * and the keyboard. It's deliberately NOT the source of truth — a text input
 * inserts and shifts, which is the wrong model for fixed slots. Instead it's
 * kept holding just the character under the cursor, pre-selected, so a keystroke
 * replaces it and reports itself through onChange. That works with a phone's
 * soft keyboard, which doesn't reliably deliver usable keydown events.
 */
export default function InitialsEntry({ score, busy, error, onSave, onSkip }: Props) {
  const [state, setState] = useState(emptyInitials);
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const ready = isComplete(state);

  // Re-arm the input after every change: hold the character under the cursor and
  // select it, so the next keystroke replaces it rather than appending. Done
  // imperatively (the input is uncontrolled) because React would otherwise
  // restore the value after the browser has already replaced the selection.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.value = state.letters[state.caret] ?? "";
    el.setSelectionRange(0, el.value.length);
  }, [state]);

  function jumpTo(index: number) {
    setState((s) => focusSlot(s, index));
    inputRef.current?.focus();
  }

  function submit() {
    if (!ready || busy) return;
    onSave(initialsValue(state));
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    // The arrows have to be intercepted: left to a text input means "move within
    // the value", which would drop the selection that makes typing overwrite.
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      setState((s) => moveCaret(s, -1));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      setState((s) => moveCaret(s, 1));
    } else if (e.key === "Backspace") {
      e.preventDefault();
      setState(deleteBack);
    } else if (e.key === "Enter") {
      e.preventDefault();
      submit();
    }
  }

  return (
    <div className="card stack" style={{ gap: 14, alignItems: "center" }}>
      <span className="eyebrow" style={{ textAlign: "center" }}>
        {score.toLocaleString()} points — enter your initials
      </span>

      <div className="initials-field">
        <div className="initials-slots">
          {Array.from({ length: SLOTS }, (_, i) => (
            <span
              key={i}
              className={`initials-slot${focused && i === state.caret ? " is-active" : ""}`}
              // pointerDown, not click: preventDefault stops the browser pulling
              // focus off the input, and calling focus() inside the gesture is
              // what keeps a phone's keyboard open.
              onPointerDown={(e) => {
                e.preventDefault();
                jumpTo(i);
              }}
            >
              {state.letters[i]}
            </span>
          ))}
        </div>
        <input
          ref={inputRef}
          className="initials-input"
          defaultValue=""
          onChange={(e) => setState((s) => typeLetters(s, e.target.value))}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={onKeyDown}
          aria-label="Your initials, three letters"
          autoFocus
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          inputMode="text"
          name="initials"
          autoComplete="off"
          data-1p-ignore
          data-lpignore="true"
          data-bwignore
        />
      </div>

      {error && (
        <p className="muted" role="alert" style={{ margin: 0, color: "var(--danger)" }}>
          {error}
        </p>
      )}

      <div className="row" style={{ gap: 10, width: "100%" }}>
        <button className="secondary" style={{ flex: 1 }} onClick={onSkip} disabled={busy}>
          Skip
        </button>
        <button style={{ flex: 1 }} onClick={submit} disabled={!ready || busy}>
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
}

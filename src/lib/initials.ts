// Arcade three-letter entry, as a pure state machine.
//
// The cabinet model: a cursor sits on one of three slots, the arrows move it,
// and typing overwrites whatever is under it and steps right. There's no insert
// and no shifting — every slot is a fixed position — which is why this can't
// just lean on a text input's native behaviour, where typing inserts and the
// caret follows the string's length.

export const SLOTS = 3;

export interface InitialsState {
  /** One entry per slot; "" for an empty slot. Always SLOTS long. */
  letters: string[];
  /** Which slot the cursor is on, 0..SLOTS-1. Independent of how many are filled. */
  caret: number;
}

export function emptyInitials(): InitialsState {
  return { letters: Array(SLOTS).fill(""), caret: 0 };
}

const clamp = (n: number) => Math.max(0, Math.min(SLOTS - 1, n));

/** Move the cursor by `delta` slots, stopping at the ends rather than wrapping. */
export function moveCaret(state: InitialsState, delta: number): InitialsState {
  return { ...state, caret: clamp(state.caret + delta) };
}

/** Put the cursor on a specific slot — what a tap on that slot does. */
export function focusSlot(state: InitialsState, index: number): InitialsState {
  return { ...state, caret: clamp(index) };
}

/**
 * Write typed text at the cursor, overwriting. Handles one keystroke and a
 * multi-character paste the same way: letters land in consecutive slots from
 * the cursor, anything that isn't A-Z is dropped, and the overflow past the
 * last slot is discarded.
 *
 * The cursor ends on the slot after the last one written, so typing three
 * letters leaves it on the last slot rather than off the end — there is nowhere
 * past the end to be, and a cursor that vanished is what made the old version
 * look finished and uneditable.
 */
export function typeLetters(state: InitialsState, raw: string): InitialsState {
  const chars = raw.toUpperCase().replace(/[^A-Z]/g, "").split("");
  if (chars.length === 0) return state;

  const letters = [...state.letters];
  let i = state.caret;
  for (const ch of chars) {
    if (i >= SLOTS) break;
    letters[i] = ch;
    i += 1;
  }
  return { letters, caret: clamp(i) };
}

/**
 * Backspace. Clears the slot under the cursor if it has a letter, otherwise
 * steps left and clears that one — the behaviour of a cursor that's already
 * sitting on a blank. Not needed to correct a mistake (moving and retyping
 * does that), but a hardware keyboard's backspace should never feel dead.
 */
export function deleteBack(state: InitialsState): InitialsState {
  const letters = [...state.letters];
  if (letters[state.caret]) {
    letters[state.caret] = "";
    return { letters, caret: state.caret };
  }
  const caret = clamp(state.caret - 1);
  letters[caret] = "";
  return { letters, caret };
}

/** The value to submit — only meaningful once every slot is filled. */
export function initialsValue(state: InitialsState): string {
  return state.letters.join("");
}

export function isComplete(state: InitialsState): boolean {
  return state.letters.every((l) => l !== "");
}

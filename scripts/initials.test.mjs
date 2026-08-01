// Unit test for the arcade initials state machine (src/lib/initials.ts).
// Run with:  npx tsx scripts/initials.test.mjs
import {
  deleteBack,
  emptyInitials,
  focusSlot,
  initialsValue,
  isComplete,
  moveCaret,
  typeLetters,
} from "../src/lib/initials.ts";

let failures = 0;
function check(label, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) console.log(`  ok   ${label}`);
  else {
    failures++;
    console.log(`  FAIL ${label}\n         got ${a}\n         want ${e}`);
  }
}
const show = (s) => `${s.letters.map((l) => l || "_").join("")}@${s.caret}`;

console.log("\nInitials entry state machine\n");

// --- the sequence from the bug report ---------------------------------------
// "type I R V, arrow back twice to the first one, type a letter, it overrides"
{
  let s = emptyInitials();
  check("starts empty, cursor on slot 0", show(s), "___@0");

  s = typeLetters(s, "I");
  check("typing advances the cursor", show(s), "I__@1");
  s = typeLetters(s, "R");
  check("second letter", show(s), "IR_@2");
  s = typeLetters(s, "V");
  // Cursor stays on the last slot rather than running off the end — there's
  // nowhere past slot 2, and a vanished cursor is what looked "locked".
  check("third letter leaves the cursor on the last slot", show(s), "IRV@2");
  check("complete", isComplete(s), true);
  check("value", initialsValue(s), "IRV");

  s = moveCaret(s, -1);
  s = moveCaret(s, -1);
  check("two arrows back reaches the first slot", show(s), "IRV@0");

  s = typeLetters(s, "A");
  check("typing overrides in place and steps right", show(s), "ARV@1");
  check("value after the edit", initialsValue(s), "ARV");
  check("still complete — overwrite never empties a slot", isComplete(s), true);
}

// --- cursor bounds ----------------------------------------------------------
{
  let s = emptyInitials();
  check("left of the first slot stops", show(moveCaret(s, -1)), "___@0");
  check("far right clamps to the last slot", show(moveCaret(s, 99)), "___@2");
  s = focusSlot(emptyInitials(), 2);
  check("tapping a slot moves the cursor there", show(s), "___@2");
  check("tapping out of range clamps", show(focusSlot(s, 7)), "___@2");
  // Typing on the last slot overwrites it repeatedly rather than overflowing.
  s = typeLetters(typeLetters(s, "X"), "Y");
  check("typing past the end overwrites the last slot", show(s), "__Y@2");
}

// --- input cleaning ---------------------------------------------------------
{
  const s = emptyInitials();
  check("lowercase is upcased", show(typeLetters(s, "q")), "Q__@1");
  check("digits and punctuation are dropped", show(typeLetters(s, "4")), "___@0");
  check("empty input is a no-op", show(typeLetters(s, "")), "___@0");
  check("a paste fills consecutive slots", show(typeLetters(s, "abc")), "ABC@2");
  check("a paste is cleaned then filled", show(typeLetters(s, "a1b2c3d")), "ABC@2");
  check(
    "a paste from the middle only fills what fits",
    show(typeLetters(focusSlot(s, 1), "xyz")),
    "_XY@2",
  );
}

// --- backspace (secondary — editing is meant to be move-and-retype) ---------
{
  let s = typeLetters(emptyInitials(), "IRV");
  check("backspace clears the slot under the cursor", show(deleteBack(s)), "IR_@2");
  s = deleteBack(deleteBack(s));
  check("backspace on an empty slot steps left and clears", show(s), "I__@1");
  s = deleteBack(deleteBack(deleteBack(s)));
  check("backspace at the start bottoms out", show(s), "___@0");
  check("incomplete after deleting", isComplete(s), false);
}

console.log(failures ? `\n${failures} FAILURE(S)\n` : "\nall passed\n");
process.exit(failures ? 1 : 0);

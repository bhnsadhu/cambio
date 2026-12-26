/**
 * Repeatable strength check for today's live seats. Leave the original
 * frozen experiments and their one-time outputs untouched. Both orders
 * of each deal use equal reaction times, with split credit for ties.
 */
import { addAudit, BEGINNER, emptyAudit, fmt, LEVELS, levelSide, pct, tasksFor, type Matchup, type Side } from "./play";
import { play, summarize } from "./run";

const easy: Side = { label: "Easy", difficulty: "easy" };
const medium: Side = { label: "Medium", difficulty: "medium" };
const hard: Side = { label: "Hard", difficulty: "hard" };
const oldMedium = levelSide("medium", "C0");
const oldHard = levelSide("hard", "C0");
const pairs: [Side, Side][] = [
  [easy, BEGINNER], [medium, BEGINNER], [hard, BEGINNER],
  [medium, easy], [hard, medium],
  [oldMedium, BEGINNER], [oldHard, BEGINNER],
  [medium, oldMedium], [hard, oldHard],
];
const matchups: Matchup[] = pairs.map(([a, b]) => ({ id: `${a.label} vs ${b.label}`, a, b }));
const sets = [{ name: "paired", from: 911001, count: 400 }];
const tasks = tasksFor(matchups, sets);
// Count each opportunity once, excluding reference and frozen seats.
for (const task of tasks) {
  const { a, b } = task.matchup;
  task.audit = !a.strategy && !b.strategy && !b.beginner;
}
const { results, rounds, calls } = await play(tasks);
for (const row of summarize(matchups, rounds, calls, sets)) {
  console.log(`${row.id.padEnd(24)} ${fmt(row.shareA)} over ${row.rounds} rounds`);
}
if (calls.some((call) => !call.passesGate)) throw new Error("A bot called outside the shared Cambio rule.");
console.log(`All ${calls.length} bot calls passed the shared rule.`);
for (const level of LEVELS) {
  const totals = emptyAudit();
  for (const result of results) if (result.audit) addAudit(totals, result.audit[level]);
  const { effortFocused, effortRolls, effortChanged, stickTargetsNotRemembered } = totals;
  if (!effortRolls || effortChanged || stickTargetsNotRemembered) throw new Error(`Invalid ${level} decision audit`);
  console.log(`${level} focused on ${effortFocused}/${effortRolls} opportunities (${pct(effortFocused / effortRolls)}).`);
}

# House bots

How the house bots decide, what they are allowed to know, and how their strength is measured. Back to the [README](../README.md). The full evaluation, with its hypotheses, intervals and data, is in [the bot evaluation](experiments/bot-evaluation.md).

The bots choose from information they could legitimately observe: opening peeks, their own draws, private power reveals, face up discards, and public card movements. Each bot's strategy receives a separate observation containing only that seat's remembered or currently revealed faces and public information. Unseen faces, deck order, other players' private reveals, and other bots' memories are excluded before evaluating moves or rechecking a Cambio call. Hard's 100% strategy still estimates unknown cards; it cannot see them.

All difficulties use the same rules engine as humans. Fairness tests change hidden faces, reverse the deck, and replace opponents' private knowledge without changing the bot's observation, moves, or call assessment. Additional tests throw on any attempted secret read and check that unpeeked cards, face down gifts, blind swaps, and penalties do not grant new knowledge.

| Level | How it plays |
| --- | --- |
| **Easy, 50%** | Uses the full strategy on half of its tactical opportunities. Remembers only its two most recently seen cards, misses sticks, skips useful powers, and sometimes keeps a mediocre draw without checking what it replaces. Slowest reactions. |
| **Medium, 75%** | Uses the full strategy on three quarters of its tactical opportunities. Remembers its own revealed cards plus six opponent cards, counts public discards, and makes targeted attacks and swaps, with occasional lapses. |
| **Hard, 100%** | Always uses the full strategy and retains every legitimately observed face. Counts every seen card, infers likely quality from public keeps and pushes, compares moves against every opponent, sets up matching sticks, and avoids discards that could let opponents shed cards. Fastest reactions. |

## How a level chooses a move

The percentages control how often a seat applies its full strategy to a replacement, power, stick or gift. Rechecking a position after a pause or a change of server worker keeps the same roll. Easy often overlooks a useful play. Medium has fewer lapses. Hard evaluates every opportunity. A stick requires a remembered match at all three levels.

Easy uses the tactical rules throughout. On focused draws, Medium takes a known replacement chosen by the rules. Hard compares smaller trades against alternatives and keeps a known swing of seven points or more. Both preserve a discard that sets up a remembered stick. For the remaining choices, each level's own model ranks up to six moves from the same information available to that player. The ranking cannot override the rules to put an equal or worse card into a known slot in its own hand or an equal or better one into an opponent's known slot.

The draw policy is `draw_v1` in [bots.ts](../src/lib/game/bots.ts). Powers, sticks and gifts keep the shared evaluator. In particular, a jack or queen can swap cards between two opponents to take the lead. The earlier experiment that let the model decide powers missed this move. The [original evaluation](experiments/bot-evaluation.md) still uses its explicit frozen rules and model configurations.

All three levels use the same Cambio rule. A deterministic belief rollout compares the bot's estimated hand against every opponent, including their best improving replacement on one final draw. Calling requires an estimated lead, at least 64% winning belief and 80% belief of winning or finishing within one point. There is no random call, absolute score cutoff, or late round fallback. Hard's information is better; its permission to call recklessly is not greater. The reducer checks the assessment again on every commit attempt, so a human stick or concurrent update can cancel an obsolete call.

An opponent can still change the outcome on their final turn. In the [original benchmark](experiments/bot-evaluation.md) the bots won 54.0% of their calls despite an average estimated chance of 87.0%. The alternative call model sometimes called on a known losing hand. Every live level keeps `gate_v1`.

## Measuring the levels

Run `npm run check:levels` to replay [the live comparison](../scripts/levels/check-live.ts). It uses 400 deals (seeds 911001 through 911400), each played twice with the seats reversed. Every matchup has two seats per side. A tie splits the win. The harness gives every player the same reaction time so a fast stick alone cannot explain the difference. Intervals are 95% intervals over the paired deals.

The [beginner reference](../src/lib/game/reference-beginner.ts) remembers the two opening cards, replaces its highest known card with a lower draw, skips powers and never sticks. It is a simulated player. The targets come from the [original ladder](../scripts/levels/ladder.ts).

| Matchup | Target win share | Measured share | 95% interval |
| --- | --- | --- | --- |
| Easy vs beginner | 45% to 85% | 57.1% | 54.1% to 60.0% |
| Medium vs beginner | 65% to 95% | 76.9% | 74.4% to 79.4% |
| Hard vs beginner | At least 85% | 87.6% | 85.4% to 89.8% |
| Medium vs Easy | 65% to 90% | 82.1% | 79.7% to 84.6% |
| Hard vs Medium | 55% to 75% | 65.8% | 62.7% to 68.8% |

On the same deals, the earlier rules alone earned 76.1% for Medium and 80.1% for Hard against the beginner. Hard earned 58.1% against its previous version (55.0% to 61.2%). Medium earned 51.4% against its previous version (48.2% to 54.5%), so a direct improvement for Medium remains uncertain. Easy kept the same decision rules.

Across the two matchups between adjacent levels, Easy applied its full strategy on 36,644 of 73,397 recorded opportunities (49.9%), Medium on 96,013 of 130,362 (73.7%) and Hard on all 59,175. The harness counts each opportunity once and uses deterministic rolls. The [controlled tests](../src/lib/game/bot-difficulty.test.ts) check the exact 50%, 75% and 100% thresholds on evenly spaced inputs. Across all nine matchups, every one of the 2,012 bot calls passed the shared rule.

## At the table

Cameron uses Quiff, Camila uses Curls and Cami uses Ponytail. Camille fills the fourth bot seat if every human leaves during a round. Existing saved bot seats receive the same mapping when projected, and human avatar choices remain independent.

Easy takes 1.35 times the base thinking time, Medium takes the base time and Hard takes 0.7 times the base. The planned wait for a stick is 3.2 to 5.2 seconds on Easy, 2.0 to 3.4 on Medium and 1.2 to 2.1 on Hard. Actual times also include server and network delays.

When multiple reactions are ready, the earliest due move goes first. Expired deadlines take precedence. The server waits at least 700 milliseconds between bot moves in one run and checks the table again after waiting. If the table version changes before a move commits, the bot reconsiders it.

After every human action, the server starts a bot runner with `waitUntil`. A 20 second database lease keeps it to one runner per game. If a runner dies, the lease expires and the next action or a client nudge starts another.

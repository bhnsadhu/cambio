import { describe, expect, it } from "vitest";
import { act, card, makeCtx, player, rigDeck, started, table } from "../game/testkit";
import { projectFor } from "../game/view";
import { diffFlights, flightPath, land, NOTHING_FLYING, takeFlights, type FlightSpec } from "./flights";

/**
 * The bookkeeping for cards crossing the table. The rest of the flight layer
 * is DOM work; this is the part that decides what is in the air, and getting
 * it wrong shows up as a movement played twice.
 */

const spec = (version: number, card: string, to = `slot:p1:0`): FlightSpec =>
  ({ id: `${version}:${card}`, from: "deck", to, face: null, delay: 0, duration: 280 });

/** A round's deal: sixteen cards from the deck into four hands. */
const deal = (version: number): FlightSpec[] =>
  Array.from({ length: 16 }, (_, i) => spec(version, `c${i}`, `slot:p${i % 4}:${Math.floor(i / 4)}`));

describe("what is in the air", () => {
  it("takes up a batch once", () => {
    const batch = deal(2);
    const air = takeFlights(NOTHING_FLYING, batch, "peek");
    expect(air.list).toHaveLength(16);
    // The same batch offered again is already spoken for.
    expect(takeFlights(air, batch, "peek")).toBe(air);
  });

  it("does not deal the round a second time when the peek ends", () => {
    // The phase moves a render before the specs that belong with it do, so
    // the batch on hand at the peek's end is still the deal that has already
    // flown and landed. Changing phase must not put it back in the air.
    const batch = deal(2);
    const dealt = takeFlights(NOTHING_FLYING, batch, "peek");
    const landed = land(dealt, new Set(batch.map((s) => s.id)));
    expect(landed.list).toHaveLength(0);

    const playing = takeFlights(landed, batch, "playing");
    expect(playing.list).toHaveLength(0);
    expect(playing.phase).toBe("playing");

    // And the empty batch that arrives on the next render changes nothing.
    expect(takeFlights(playing, [], "playing").list).toHaveLength(0);
  });

  it("keeps a card that is still in the air when the phase changes", () => {
    const batch = [spec(4, "c1", "slot:p2:1")];
    const air = takeFlights(NOTHING_FLYING, batch, "playing");
    expect(takeFlights(air, batch, "final").list).toEqual(batch);
  });

  it("clears the air at a round boundary", () => {
    const air = takeFlights(NOTHING_FLYING, deal(2), "peek");
    expect(takeFlights(air, [], "scoring").list).toHaveLength(0);
    expect(takeFlights(air, [], "lobby").list).toHaveLength(0);
  });

  it("a card moving again replaces its own flight rather than doubling it", () => {
    const first = takeFlights(NOTHING_FLYING, [spec(4, "c1", "slot:p2:1")], "playing");
    const again = takeFlights(first, [spec(5, "c1", "discard")], "playing");
    expect(again.list).toHaveLength(1);
    expect(again.list[0].id).toBe("5:c1");
  });

  it("leaves other cards alone while one of them moves again", () => {
    const first = takeFlights(NOTHING_FLYING, [spec(4, "c1"), spec(4, "c2", "slot:p3:0")], "playing");
    const again = takeFlights(first, [spec(5, "c1", "discard")], "playing");
    expect(again.list.map((s) => s.id).sort()).toEqual(["4:c2", "5:c1"]);
  });

  it("a landing nobody is waiting on changes nothing", () => {
    const air = takeFlights(NOTHING_FLYING, [spec(4, "c1")], "playing");
    expect(land(air, new Set(["9:nope"]))).toBe(air);
  });

  it("settles immediately when motion is reduced and never replays skipped cards", () => {
    const batch = deal(4);
    const active = takeFlights(NOTHING_FLYING, batch, "ready");
    const settled = takeFlights(active, batch, "ready", true);
    expect(settled.list).toHaveLength(0);
    expect(takeFlights(settled, batch, "ready").list).toHaveLength(0);
    expect(takeFlights(NOTHING_FLYING, batch, "ready", true).list).toHaveLength(0);
  });
});

describe("motion from table updates", () => {
  it("fits a delayed deal before the opening peek and skips expired deals", () => {
    const ctx = makeCtx();
    const { state, hostId } = table(ctx);
    const lobby = projectFor(state, 1, hostId, ctx.now);
    const dealt = act(state, hostId, { type: "start" }, ctx);
    const readyAt = dealt.dealingUntil!;
    const late = diffFlights(lobby, projectFor(dealt, 2, hostId, readyAt - 900), hostId);
    expect(late).toHaveLength(16);
    expect(late.every((f) => f.delay + f.duration <= 900 && !f.face)).toBe(true);
    expect(diffFlights(lobby, projectFor(dealt, 2, hostId, readyAt), hostId)).toEqual([]);
  });

  it("carries the moving draw into a fast push, including for opponents and stale private views", () => {
    const ctx = makeCtx();
    const { state, ids: [actor, target] } = started(ctx);
    const displaced = player(state, target).hand[0]!;
    const drawn = act(state, actor, { type: "draw" }, ctx);
    const pushed = act(drawn, actor, { type: "swap", cardId: displaced }, ctx);
    for (const viewer of [actor, target]) {
      const prior = projectFor(state, 1, viewer, ctx.now);
      const holding = projectFor(drawn, 2, viewer, ctx.now);
      const after = projectFor(pushed, 3, viewer, ctx.now);
      const slot = `slot:${target}:0`;
      const hand = viewer === actor ? "drawn" : `held:${actor}`;
      const drawing = diffFlights(prior, { ...holding, private: prior.private }, viewer);
      expect(drawing).toMatchObject([{ from: "deck", to: hand, face: null }]);
      const replacement = diffFlights(holding, { ...after, private: holding.private }, viewer);
      expect(replacement).toMatchObject([
        { from: hand, to: slot, face: null },
        { from: slot, to: "discard", face: { id: displaced } },
      ]);
      const first = takeFlights(NOTHING_FLYING, drawing, "playing");
      const redirected = takeFlights(first, replacement, "playing");
      expect(redirected.list).toHaveLength(2);
      expect(redirected.list[0].carry).toBe(drawing[0].id);
      expect(land(redirected, new Set([drawing[0].id]))).toBe(redirected);
    }
  });

  it("sends a penalty from the deck without revealing the missed card or moving the held draw", () => {
    const ctx = makeCtx();
    const { state, ids: [actor] } = started(ctx);
    const miss = player(state, actor).hand[0]!;
    const top = card("top", state.cards[miss].rank === "2" ? "3" : "2");
    state.cards[top.id] = top;
    state.discard.push(top.id);
    const holding = act(rigDeck(state, [card("penalty", "6"), card("drawn", "4")]), actor, { type: "draw" }, ctx);
    const penalized = act(holding, actor, { type: "stick", cardId: miss }, ctx);
    const before = projectFor(holding, 1, actor, ctx.now);
    const after = projectFor(penalized, 2, actor, ctx.now);
    expect(diffFlights(before, after, actor)).toMatchObject([{ from: "deck", to: `slot:${actor}:4`, face: null }]);
  });

  it("scales a held card to the pile and separates opposite swap paths", () => {
    const a = { left: 30, top: 10, width: 60, height: 84 };
    const b = { ...a, left: 230 };
    const held = { left: 0, top: 0, width: 30, height: 42 };
    const { frames } = flightPath(held, a, false);
    expect(frames[0].transform).toBe("translate3d(0px, 0px, 0) scale(0.5, 0.5)");
    expect(frames.at(-1)!.transform).toBe("translate3d(45px, 31px, 0) scale(1, 1)");
    const left = flightPath(a, b, true).frames;
    const right = flightPath(b, a, true).frames;
    const mid = Math.floor(left.length / 2);
    expect(left[mid].transform).toMatch(/^translate3d\(100px, -/);
    expect(right[mid].transform).toMatch(/^translate3d\(-100px, \d/);
  });
});

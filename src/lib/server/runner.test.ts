import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEAL_MS, OPENING_PEEK_MS, TURN_TIMEOUT_MS } from "@/lib/game/engine";
import { act, card, dealt, makeCtx, started } from "@/lib/game/testkit";
import type { GameState } from "@/lib/game/types";
import { rpc } from "./db";
import { runBots } from "./runner";
import { loadById, runAction } from "./store";

vi.mock("server-only", () => ({}));
vi.mock("./db", () => ({ rpc: vi.fn() }));
vi.mock("./store", () => ({ loadById: vi.fn(), runAction: vi.fn() }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  vi.mocked(rpc).mockResolvedValue(true);
});
afterEach(() => { vi.useRealTimers(); });

// Keep the real planner and clock logic, stopping once the runner acts.
function runUntilAction(state: GameState, now: number) {
  vi.setSystemTime(now);
  const row = { id: "game", code: state.code, state, version: 1, botLockUntil: null };
  vi.mocked(loadById).mockImplementation(async () => vi.mocked(runAction).mock.calls.length ? null : row);
  const running = runBots(row.id);
  return { row, running };
}

function matchingFive(state: GameState, seat: number) {
  const bot = state.players[seat];
  const seen = bot.hand[2]!;
  state.cards.top = card("top", "5");
  state.discard = ["top"];
  state.cards[seen] = card(seen, "5");
  state.botKnown = { [bot.id]: [seen] };
  return seen;
}

describe("bot runner timing", () => {
  it("keeps the same decisions and delays through worker handoffs, with fresh rolls each round", async () => {
    const ctx = makeCtx();
    const { state } = started(ctx, 3);
    const bot = state.players[3];
    bot.difficulty = "easy";
    matchingFive(state, bot.seat);
    const attempt = async () => {
      vi.mocked(runAction).mockClear();
      const { running } = runUntilAction(state, ctx.now);
      await vi.runAllTimersAsync();
      await running;
      return { move: vi.mocked(runAction).mock.calls[0][1].action.type, delay: Date.now() - ctx.now };
    };
    const outcomes = new Set<string>();
    for (let round = 1; round <= 8; round++) {
      state.round = round;
      const first = await attempt();
      outcomes.add(first.move);
      expect(await attempt()).toEqual(first);
    }
    expect(outcomes).toEqual(new Set(["stick", "timeout"]));
  });

  it("honors the fastest reaction after a slow read and rechecks the table during the action gap", async () => {
    const ctx = makeCtx();
    const { state } = started(ctx, 1);
    const [, medium, hard] = state.players;
    state.turn!.playerId = medium.id;
    hard.difficulty = "hard";
    const seen = matchingFive(state, hard.seat);

    const { row, running } = runUntilAction(state, ctx.now);
    vi.mocked(loadById).mockResolvedValue(row).mockResolvedValueOnce(row).mockImplementationOnce(async () => {
      // Hard's stick (at most 2.1s) and Medium's draw (at least 2.2s) are both due.
      vi.setSystemTime(ctx.now + 3_500);
      return row;
    });
    vi.mocked(runAction).mockImplementationOnce(async () => {
      row.state = act(state, hard.id, { type: "stick", cardId: seen }, ctx);
      row.version++;
      setTimeout(() => { row.state.paused = true; row.version++; }, 100);
      return { row, result: { state: row.state, changed: true } };
    });
    await vi.runAllTimersAsync();
    await running;

    expect(runAction).toHaveBeenCalledExactlyOnceWith(row.id, expect.objectContaining({
      playerId: hard.id, action: { type: "stick", cardId: seen },
    }), 1);
    expect(row.state.paused).toBe(true);
  });

  it("closes an expired final window before overdue sticks after a delayed read", async () => {
    const ctx = makeCtx();
    const { state } = started(ctx, 3);
    const bot = state.players[3];
    bot.difficulty = "hard";
    state.phase = "final";
    state.turn = null;
    state.stickWindowUntil = ctx.now + 1_000;
    matchingFive(state, bot.seat);
    const { row, running } = runUntilAction(state, ctx.now);
    vi.mocked(loadById).mockResolvedValueOnce(row).mockImplementationOnce(async () => {
      vi.setSystemTime(ctx.now + 3_000);
      return row;
    });
    await vi.runAllTimersAsync();
    await running;
    expect(vi.mocked(runAction).mock.calls[0][1].action.type).toBe("timeout");
  });

  it("notices Cambio during a human turn and gives the next bot its normal thinking time", async () => {
    const ctx = makeCtx();
    const { state, hostId } = started(ctx, 1);
    const { row, running } = runUntilAction(state, ctx.now);
    await vi.advanceTimersByTimeAsync(1_000);
    ctx.tick(1_000);
    row.state = act(state, hostId, { type: "callCambio" }, ctx);
    row.version++;
    await vi.runAllTimersAsync();
    await running;

    expect(runAction).toHaveBeenCalledWith(row.id, expect.objectContaining({
      playerId: state.players[1].id, action: { type: "draw" },
    }), row.version);
    const elapsed = Date.now() - ctx.now;
    expect(elapsed).toBeGreaterThanOrEqual(2_200);
    expect(elapsed).toBeLessThanOrEqual(2_000 + 3_400);
  });

  it("respects the full idle deadline and renews the lease less often than it checks the table", async () => {
    const ctx = makeCtx();
    const { state } = started(ctx, 1);
    const { running } = runUntilAction(state, ctx.now);
    await vi.runAllTimersAsync();
    await running;

    expect(vi.mocked(runAction).mock.calls[0][1].action.type).toBe("timeout");
    expect(Date.now() - ctx.now).toBe(TURN_TIMEOUT_MS);
    const renewals = vi.mocked(rpc).mock.calls.filter(([, args]) => args.p_renew);
    expect(renewals.length).toBeGreaterThan(0);
    expect(renewals.length).toBeLessThanOrEqual(3);
  });

  it("advances at the end of the full opening peek", async () => {
    const ctx = makeCtx();
    const { state } = dealt(ctx, 1);
    ctx.tick(DEAL_MS);
    const { running } = runUntilAction(state, ctx.now);
    await vi.runAllTimersAsync();
    await running;

    expect(vi.mocked(runAction).mock.calls[0][1].action.type).toBe("advance");
    expect(Date.now() - ctx.now).toBe(OPENING_PEEK_MS);
  });
});

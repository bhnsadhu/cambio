import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEAL_MS, OPENING_PEEK_MS, TURN_TIMEOUT_MS } from "@/lib/game/engine";
import { act, dealt, makeCtx, started } from "@/lib/game/testkit";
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

describe("bot runner timing", () => {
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
    }));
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

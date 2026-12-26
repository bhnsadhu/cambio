import { beforeEach, describe, expect, it, vi } from "vitest";
import { card, makeCtx, started } from "@/lib/game/testkit";
import { rpc } from "./db";
import { runAction } from "./store";

vi.mock("server-only", () => ({}));
vi.mock("./db", () => ({ rpc: vi.fn() }));

beforeEach(() => { vi.mocked(rpc).mockReset(); });

describe("bot plans and concurrent table changes", () => {
  it.each(["before load", "during commit", "at expiry"])("returns a stale stick to the planner %s", async (when) => {
    const { state } = started(makeCtx(), 1);
    const bot = state.players[1];
    const seen = bot.hand[2]!;
    state.cards[seen] = card(seen, "5");
    state.cards.top = card("top", when === "before load" ? "6" : "5");
    state.discard = ["top"];
    if (when === "at expiry") {
      state.phase = "final";
      state.turn = null;
      state.stickWindowUntil = Date.now() - 1;
    }
    const version = when === "before load" ? 2 : 1;
    vi.mocked(rpc).mockResolvedValueOnce([{ id: "game", code: state.code, version, state, bot_lock_until: null }])
      .mockResolvedValueOnce(null); // A concurrent discard won the commit race.
    await expect(runAction("game", {
      playerId: bot.id, actionId: "bot-stick", action: { type: "stick", cardId: seen },
    }, 1)).rejects.toMatchObject({ code: "STALE_BOT_PLAN" });
    const calls = vi.mocked(rpc).mock.calls.map(([name]) => name);
    expect(calls).toEqual(when === "during commit" ? ["game_load", "game_commit"] : ["game_load"]);
  });

  it("still retries a human action if another seat commits first", async () => {
    const { state, hostId } = started(makeCtx(), 1);
    const row = { id: "game", code: state.code, version: 1, state, bot_lock_until: null };
    vi.mocked(rpc).mockResolvedValueOnce([row]).mockResolvedValueOnce(null)
      .mockResolvedValueOnce([{ ...row, version: 2 }]).mockResolvedValueOnce(3);
    const result = await runAction("game", { playerId: hostId, actionId: "draw", action: { type: "draw" } });
    expect(result.row.version).toBe(3);
    expect(result.row.state.turn?.stage).toBe("decide");
  });
});

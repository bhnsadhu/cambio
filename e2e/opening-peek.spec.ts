import { expect, test } from "@playwright/test";
import { act, makeCtx, player, table } from "../src/lib/game/testkit";
import { projectFor } from "../src/lib/game/view";

test("a seated player sees the ready countdown and opening cards even without realtime", async ({ page }) => {
  const ctx = makeCtx(1, Date.now() - 5_000);
  const { state: lobby, hostId: me, ids } = table(ctx, 2);
  let state = act(lobby, me, { type: "start" }, ctx);
  ctx.now = Date.now();
  state = act(state, me, { type: "ready" }, ctx);
  const host = player(state, me);
  const seat = { playerId: me, name: host.name, token: host.token! };
  await page.addInitScript(({ code, seat }) => {
    localStorage.setItem(`cambio:seat:${code}`, JSON.stringify(seat));
    localStorage.setItem("cambio:prefs", JSON.stringify({ onboarded: true }));
  }, { code: state.code, seat });
  await page.routeWebSocket(/\/realtime\/v1\/websocket/, (socket) => socket.close());
  await page.route("**/api/account", (route) => route.fulfill({ json: { profile: null, username: null } }));
  const path = `**/api/games/${state.code}/state`;
  let version = 1;
  await page.route(path, (route) => route.fulfill({ json: { view: projectFor(state, version, me, Date.now()), me, seat } }));
  await page.goto(`/g/${state.code}`);

  const actions = page.getByRole("region", { name: "Round actions" });
  await expect(actions).toContainText("Waiting on P2");
  await expect(actions.getByRole("timer")).toHaveText(/^Starts in \d+s$/);
  await expect(page.locator('button[data-face="up"]')).toHaveCount(0);
  // A friend readies immediately after our poll, leaving the longest wait for the next one.
  await page.waitForResponse(path, { timeout: 2_500 });
  ctx.now = Date.now();
  state = act(state, ids[1], { type: "ready" }, ctx);
  version++;
  const hand = page.getByRole("region", { name: "Host's hand" });
  await expect(hand.locator('button[data-face="up"]')).toHaveCount(2, { timeout: 2_500 });
  await expect(page.locator('button[data-face="up"]')).toHaveCount(2);
  await expect(actions.getByRole("timer")).toHaveCount(0);
});

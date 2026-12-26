import { expect, test } from "@playwright/test";
import { act, makeCtx, player, table } from "../src/lib/game/testkit";
import { projectFor } from "../src/lib/game/view";

test("the opening peek stays readable after tapping ready at the bottom of a short screen", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  const ctx = makeCtx(1, Date.now() - 5_000);
  const { state: lobby, hostId: me } = table(ctx, 1);
  let state = act(lobby, me, { type: "start" }, ctx);
  const host = player(state, me);
  const seat = { playerId: me, name: host.name, token: host.token! };
  await page.addInitScript(({ code, seat }) => {
    localStorage.setItem(`cambio:seat:${code}`, JSON.stringify(seat));
    localStorage.setItem("cambio:prefs", JSON.stringify({ onboarded: true }));
  }, { code: state.code, seat });
  await page.routeWebSocket(/\/realtime\/v1\/websocket/, (socket) => socket.close());
  await page.route("**/api/account", (route) => route.fulfill({ json: { profile: null, username: null } }));
  const response = () => ({ view: projectFor(state, state.phase === "ready" ? 1 : 2, me, Date.now()), me, seat });
  await page.route(`**/api/games/${state.code}/state`, (route) => route.fulfill({ json: response() }));
  await page.route(`**/api/games/${state.code}/actions`, (route) => {
    ctx.now = Date.now();
    state = act(state, me, route.request().postDataJSON().action, ctx);
    return route.fulfill({ json: response() });
  });
  await page.goto(`/g/${state.code}`);
  const ready = page.getByRole("button", { name: "I'm ready" });
  await expect(ready).toBeEnabled();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(ready).toBeInViewport();
  await ready.click();
  const reveal = page.getByRole("region", { name: "Card reveal" });
  for (const card of host.hand.slice(2)) {
    const rank = reveal.getByText(state.cards[card!].rank, { exact: true });
    await expect(rank).toBeInViewport({ ratio: 0.99, timeout: 2_500 });
  }
  // Subsequent timer ticks must not override the player's own scroll.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(reveal).not.toBeInViewport();
  const countdown = await reveal.innerText();
  await expect(reveal).not.toHaveText(countdown, { timeout: 1_000 });
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

import { expect, test } from "@playwright/test";
import { act, card, makeCtx, player, rigDeck, started } from "../src/lib/game/testkit";
import { projectFor } from "../src/lib/game/view";

test("a quick placement continues the draw through a scroll and settles when motion is reduced", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const ctx = makeCtx(1, Date.now() - 10_001);
  const { state: game, hostId: me } = started(ctx);
  let state = rigDeck(game, [card("draw", "5")]);
  let version = 1;
  const host = player(state, me);
  const seat = { playerId: me, name: host.name, token: host.token! };
  await page.addInitScript(({ code, seat }) => {
    localStorage.setItem(`cambio:seat:${code}`, JSON.stringify(seat));
    localStorage.setItem("cambio:prefs", JSON.stringify({ onboarded: true }));
    // Freeze just the moving card so the test can place it at an exact point
    // on its path even when the browser is busy.
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      const animation = animate.call(this, frames, options);
      if (this.hasAttribute("data-flight-to")) {
        animation.pause();
        animation.currentTime = 0;
      }
      return animation;
    };
  }, { code: state.code, seat });
  await page.routeWebSocket(/\/realtime\/v1\/websocket/, (socket) => socket.close());
  await page.route("**/api/account", (route) => route.fulfill({ json: { profile: null, username: null } }));
  const response = () => ({ view: projectFor(state, version, me, Date.now()), me, seat });
  await page.route(`**/api/games/${state.code}/state`, (route) => route.fulfill({ json: response() }));
  await page.route(`**/api/games/${state.code}/actions`, (route) => {
    ctx.now = Date.now();
    state = act(state, me, route.request().postDataJSON().action, ctx);
    version++;
    return route.fulfill({ json: response() });
  });
  await page.goto(`/g/${state.code}`);
  const actions = page.getByRole("region", { name: "Round actions" });
  await actions.getByRole("button", { name: "Draw", exact: true }).click();
  const flight = page.locator("[data-flight-to]");
  await expect(flight).toHaveAttribute("data-flight-to", "drawn");
  await expect(flight).toHaveText("");
  await flight.evaluate((el) => { el.getAnimations()[0].currentTime = 140; });
  const position = () => flight.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [r.left + scrollX, r.top + scrollY, r.width, r.height];
  });
  const midDraw = await position();
  await page.evaluate(() => window.scrollTo(0, 0));
  const scrolled = await position();
  for (const [i, value] of scrolled.entries()) expect(Math.abs(value - midDraw[i])).toBeLessThan(1);
  await actions.getByRole("button", { name: /^Place .* on the pile$/ }).click();
  await expect(flight).toHaveAttribute("data-flight-to", "discard");
  const redirected = await position();
  for (const [i, value] of redirected.entries()) expect(Math.abs(value - midDraw[i])).toBeLessThan(1);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(flight).toHaveCount(0);
  const pile = page.getByRole("region", { name: "Deck and discard pile" });
  await expect(pile.getByText("5", { exact: true })).toBeVisible();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(flight).toHaveCount(0);
});

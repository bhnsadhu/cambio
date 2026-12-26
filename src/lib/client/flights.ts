import type { Card, PlayerView } from "@/lib/game/types";
import type { LocKey } from "./positions";

/**
 * Card motion is derived, never scripted: the difference between two public
 * views says which physical cards moved where. Card ids are stable, so a
 * stuck card, a blind swap or a handed over card all become flights from the
 * slot they left to the slot they landed in. This works identically for
 * bots, other humans and yourself, and needs nothing from the server.
 */

export interface FlightSpec {
  id: string;
  /** Reuse this card's moving element if another move interrupts it. */
  carry?: string;
  from: LocKey;
  to: LocKey;
  /** face up in flight (only when the value is public: landing on the pile) */
  face: Card | null;
  delay: number;
  duration: number;
}

/**
 * A card takes long enough to cross the table that the eye can follow it from
 * the hand it left to the hand it landed in. The deal's
 * sixteen cards are staggered to fit inside the engine's `DEAL_MS` window with
 * a beat to spare for the round trip.
 */
export const FLIGHT_MS = 460;
export const DEAL_MS = 380;
export const DEAL_STAGGER_MS = 90;

type Box = Pick<DOMRect, "left" | "top" | "width" | "height">;

/** Sample a quadratic arc once. WAAPI interpolates only transforms as it plays.
 * Opposite sides of a swap bow away from each other rather than colliding. */
export function flightPath(from: Box, to: Box, swap: boolean) {
  const width = Math.max(from.width, to.width);
  const height = Math.max(from.height, to.height);
  const dx = to.left + to.width / 2 - from.left - from.width / 2;
  const dy = to.top + to.height / 2 - from.top - from.height / 2;
  const distance = Math.max(1, Math.hypot(dx, dy));
  const lift = Math.min(36, distance * 0.09);
  const bend = Math.min(height * 0.6, distance * 0.35);
  const arcX = swap ? dy / distance * bend : 0;
  const arcY = swap ? -dx / distance * bend : -lift;
  const frames = Array.from({ length: 13 }, (_, i) => {
    const t = i / 12;
    const arc = 4 * t * (1 - t);
    const x = dx * t + arcX * arc;
    const y = dy * t + arcY * arc;
    const scale = 1 + 0.045 * arc;
    const sx = (from.width + (to.width - from.width) * t) / width * scale;
    const sy = (from.height + (to.height - from.height) * t) / height * scale;
    return { transform: `translate3d(${x}px, ${y}px, 0) scale(${sx}, ${sy})` };
  });
  return { width, height, frames };
}

function locate(view: PlayerView): Map<string, LocKey> {
  const m = new Map<string, LocKey>();
  for (const p of view.public.players) {
    p.hand.forEach((id, i) => { if (id) m.set(id, `slot:${p.id}:${i}`); });
  }
  if (view.public.discardTop) m.set(view.public.discardTop.id, "discard");
  // A draw is tracked by its holder below. The realtime view can beat the
  // private response, or still contain a drawn card that has just been played.
  return m;
}

export function diffFlights(prev: PlayerView, next: PlayerView, me: string | null): FlightSpec[] {
  const P = prev.public;
  const N = next.public;
  const v = N.version;
  const specs: FlightSpec[] = [];

  // Cards land as the ready check opens, not as the peek does.
  const dealt = N.phase === "ready" && (P.phase !== "ready" || N.round !== P.round);
  if (dealt) {
    // Never spend the start of a late joiner's opening peek finishing a deal.
    const remaining = (N.dealingUntil ?? N.serverNow) - N.serverNow;
    if (remaining < DEAL_MS) return specs;
    const stagger = Math.min(DEAL_STAGGER_MS, (remaining - DEAL_MS) / (4 * N.players.length - 1));
    let k = 0;
    for (let i = 0; i < 4; i++) {
      for (const p of N.players) {
        const id = p.hand[i];
        if (!id) continue;
        specs.push({ id: `${v}:${id}`, from: "deck", to: `slot:${p.id}:${i}`, face: null, delay: k++ * stagger, duration: DEAL_MS });
      }
    }
    return specs;
  }
  if (N.phase === "lobby" || N.phase === "scoring") return specs;

  const prevLoc = locate(prev);
  const nextLoc = locate(next);
  const holder = P.turn && P.turn.stage === "decide" ? P.turn.playerId : null;
  const holderKey: LocKey | null = holder ? (holder === me ? "drawn" : `held:${holder}`) : null;

  for (const [id, to] of nextLoc) {
    const from = prevLoc.get(id);
    if (from === to) continue;
    let origin: LocKey | null = from ?? null;
    if (!origin) {
      if (to === "discard") origin = holderKey;
      else if (to.startsWith("slot:")) {
        // Pushes also leave the holder's hand. A penalty, even if the player
        // is holding a draw, comes straight from the deck.
        const replaced = holderKey && N.log.some((entry) =>
          entry.kind === "swap" && entry.actorId === holder && entry.cardIds?.includes(id));
        origin = replaced ? holderKey : "deck";
      }
    }
    if (!origin) continue;
    specs.push({ id: `${v}:${id}`, from: origin, to, face: to === "discard" ? N.discardTop : null, delay: 0, duration: FLIGHT_MS });
  }

  // Every draw starts face down. Only the local player's slot reveals a face
  // after landing, and only when its private response has actually arrived.
  const t = N.turn;
  const wasHolding = P.turn && t && P.turn.playerId === t.playerId && P.turn.stage === "decide";
  if (t && t.stage === "decide" && !wasHolding) {
    const held = `held:${t.playerId}`;
    specs.push({ id: `${v}:${held}`, from: "deck", to: t.playerId === me ? "drawn" : held, face: null, delay: 0, duration: FLIGHT_MS });
  }
  return specs;
}

/* ------------------------------------------------------------------ */
/* What is in the air                                                  */
/* ------------------------------------------------------------------ */

/**
 * The cards currently crossing the table.
 *
 * A card in the air belongs to the movement that started it, not to whatever
 * view happens to be current: an action landing mid arc must not snap it into
 * its slot. Flights are held until they report a landing, and the same card
 * moving again replaces its own flight, so it is never drawn twice.
 */
export interface FlightState {
  /** the batch already taken up, held by identity rather than by value */
  seen: FlightSpec[] | null;
  phase: string | null;
  list: FlightSpec[];
}

export const NOTHING_FLYING: FlightState = { seen: null, phase: null, list: [] };

/** The physical card a flight carries, without the version that framed it. */
function cardOf(spec: FlightSpec): string {
  return spec.id.slice(spec.id.indexOf(":") + 1);
}

/**
 * Takes up a batch of movements, once.
 *
 * `seen` marks a batch as taken, so the only thing that ever adds to the air
 * is a batch this has not handled before. The phase is watched purely to
 * clear the air at a round boundary; it must never put a batch back in it,
 * because the phase changes a render before the specs that belong with it do.
 * Replaying a batch on a phase change deals the whole round a second time
 * when the opening peek ends.
 */
export function takeFlights(cur: FlightState, specs: FlightSpec[], phase: string | null, reduced = false): FlightState {
  if (cur.seen === specs && cur.phase === phase && (!reduced || !cur.list.length)) return cur;
  if (reduced || phase === "lobby" || phase === "scoring") return { seen: specs, phase, list: [] };
  if (cur.seen === specs || !specs.length) return { seen: specs, phase, list: cur.list };
  if (!cur.list.length) return { seen: specs, phase, list: specs };

  const remaining = new Set(cur.list);
  const incoming = specs.map((next) => {
    const previous = cur.list.find((s) => remaining.has(s) && (cardOf(s) === cardOf(next)
      || (cardOf(s).startsWith("held:") && s.to === next.from)));
    if (!previous) return next;
    remaining.delete(previous);
    return { ...next, carry: previous.carry ?? previous.id };
  });
  return { seen: specs, phase, list: [...remaining, ...incoming] };
}

/** Drops the flights that have reported a landing. */
export function land(cur: FlightState, landed: Set<string>): FlightState {
  if (!cur.list.some((s) => landed.has(s.id))) return cur;
  return { ...cur, list: cur.list.filter((s) => !landed.has(s.id)) };
}

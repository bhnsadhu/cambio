"use client";

import { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { PlayerView } from "@/lib/game/types";
import { diffFlights, flightPath, land, NOTHING_FLYING, takeFlights, type FlightSpec } from "@/lib/client/flights";
import { usePositions, type LocKey } from "@/lib/client/positions";
import { prefersReducedMotion } from "@/lib/client/motion";
import { CardBack, FaceCard } from "./cards";

function subscribeMotion(changed: () => void) {
  const query = window.matchMedia("(prefers-reduced-motion: reduce)");
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
}

/**
 * Works out which cards moved since the last view and flies them across the
 * table. Destinations stay invisible until their card lands. A move can
 * redirect the same card without restarting any of the others.
 */
export function useFlights(view: PlayerView | null, me: string | null) {
  const positions = usePositions();
  const reduced = useSyncExternalStore(subscribeMotion, prefersReducedMotion, () => true);

  // Keep the view before this one so a change can be described as motion.
  // Tracked by version, not object identity: the poll and every reconnect
  // re-deliver the version we already hold, and swapping the tracked view for
  // an identical one would recompute the specs and cancel cards mid-flight.
  const [track, setTrack] = useState<{ cur: PlayerView | null; prev: PlayerView | null }>({ cur: null, prev: null });
  if (track.cur?.public.version !== view?.public.version) setTrack({ cur: view, prev: track.cur });

  const specs = useMemo(() => {
    const { prev, cur } = track;
    if (!cur || !prev || prev.public.version >= cur.public.version) return [] as FlightSpec[];
    return diffFlights(prev, cur, me);
  }, [track, me]);

  useLayoutEffect(() => {
    // Remember where everything was before this view repaints things away.
    return () => { positions.snapshot(); };
  }, [track, positions]);

  // What is in the air is decided by `takeFlights`, which is pure and tested.
  const phase = view?.public.phase ?? null;
  const [flying, setFlying] = useState(NOTHING_FLYING);
  const taken = takeFlights(flying, specs, phase, reduced);
  if (taken !== flying) setFlying(taken);

  // Keep the final frame visible until the same commit that uncovers its
  // destination. Simultaneous landings share one render.
  const pendingLandings = useRef<string[]>([]);
  const flush = useRef<number | null>(null);
  const onLanded = useCallback((id: string) => {
    pendingLandings.current.push(id);
    if (flush.current !== null) return;
    flush.current = requestAnimationFrame(() => {
      flush.current = null;
      const batch = new Set(pendingLandings.current);
      pendingLandings.current = [];
      setFlying((cur) => land(cur, batch));
    });
  }, []);

  useLayoutEffect(() => () => {
    if (flush.current !== null) cancelAnimationFrame(flush.current);
    flush.current = null;
    pendingLandings.current = [];
  }, []);

  const hidden = useMemo(() => new Set<LocKey>(taken.list.map((s) => s.to)), [taken]);

  return { specs: taken.list, hidden, onLanded };
}

export function FlightLayer({ specs, onLanded }: { specs: FlightSpec[]; onLanded: (id: string) => void }) {
  const layer = useRef<HTMLDivElement>(null);
  const positions = usePositions();
  const active = useRef(new Map<HTMLElement, { id: string; animation: Animation }>());

  useLayoutEffect(() => {
    const running = active.current;
    const finish = () => { for (const { animation } of running.values()) animation.finish(); };
    window.addEventListener("resize", finish);
    return () => {
      window.removeEventListener("resize", finish);
      for (const { animation } of running.values()) animation.cancel();
      running.clear();
    };
  }, []);

  useLayoutEffect(() => {
    const root = layer.current;
    if (!root) return;
    const running = active.current;
    for (const [el, { animation }] of running) {
      if (!root.contains(el)) {
        animation.cancel();
        running.delete(el);
      }
    }
    if (!specs.length) return;

    // Measure the entire deal before writing any styles. If a card moves
    // again, start from its current animated bounds, wherever it got to.
    const origin = root.getBoundingClientRect();
    const starts = specs.map((spec, i) => {
      const el = root.children[i] as HTMLElement;
      const previous = running.get(el);
      if (previous?.id === spec.id) return null;
      const from = previous ? el.getBoundingClientRect() : spec.from === "deck"
        ? positions.rect("deck") : positions.lastRect(spec.from) ?? positions.rect(spec.from);
      const to = positions.rect(spec.to);
      return { spec, el, previous, from, to };
    });

    for (const start of starts) {
      if (!start) continue;
      const { spec, el, previous, from, to } = start;
      previous?.animation.cancel();
      if (!from || !to || document.hidden || !el.animate) {
        el.style.visibility = "hidden";
        onLanded(spec.id);
        continue;
      }
      const swap = specs.some((other) => other.from === spec.to && other.to === spec.from);
      const { width, height, frames } = flightPath(from, to, swap);
      // The layer travels with the document when a phone scrolls. Start
      // centered on the source and scale around the card's center.
      el.style.left = `${from.left - origin.left + (from.width - width) / 2}px`;
      el.style.top = `${from.top - origin.top + (from.height - height) / 2}px`;
      el.style.width = `${width}px`;
      el.style.height = `${height}px`;
      el.style.visibility = "visible";
      const animation = el.animate(frames, {
        duration: spec.duration, delay: spec.delay, easing: "cubic-bezier(0.25, 0.46, 0.45, 0.94)", fill: "both",
      });
      animation.onfinish = () => onLanded(spec.id);
      running.set(el, { id: spec.id, animation });
    }
  }, [specs, positions, onLanded]);

  return (
    <div ref={layer} className="pointer-events-none absolute top-0 left-0 z-40" aria-hidden>
      {specs.map((s) => (
        <div key={s.carry ?? s.id} className="absolute invisible" data-flight-to={s.to}>
          {s.face ? (
            <FaceCard card={s.face} size="lg" className="h-full! w-full!" />
          ) : (
            <CardBack size="lg" className="h-full! w-full!" />
          )}
        </div>
      ))}
    </div>
  );
}

"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { Card } from "@/lib/game/types";
import { LOGO, TILE_RADIUS } from "@/lib/logo/mark";
import { watchLogoMotion } from "@/lib/logo/visibility";
import { EASE_IN_OUT, EASE_OUT, ENTER_MS, LOADING_GRACE_MS, prefersReducedMotion, takeIntro } from "@/lib/client/motion";
import { CardBack, FaceCard } from "./cards";

/**
 * Cards are laid out at their real size, so a card back keeps the same
 * stripe as every other card back in the app, at any size. Only the ace's
 * face is drawn at table size and scaled, so its rank and suit keep their
 * proportions. Every mode draws this same tree; an animation only ever runs
 * on top of it and leaves it untouched when done.
 */
const FACE_REF = 66;
/** Card width below which the card back's stripe is drawn as its average tone. */
const FLAT_BELOW = 12;
const ACE: Card = { id: "logo-ace", rank: "A", suit: "S" };

function metrics(size: number) {
  const u = size / 100;
  const w = LOGO.width * u;
  const h = LOGO.height * u;
  // A ring of page black keeps overlapping cards apart; never thinner than a hairline.
  const ring = Math.max(0.75, (LOGO.gap / 2) * u);
  return {
    u, w, h,
    vars: { "--tile-w": `${w}px`, "--tile-h": `${h}px`, "--tile-r": `${LOGO.radius * u}px` } as CSSProperties,
    // On a light page the white cards also need an edge beyond the ring (see --logo-edge).
    card: { boxShadow: `0 0 0 ${ring}px var(--color-bg), 0 0 0 ${ring + 1}px var(--logo-edge), var(--shadow-card)` } as CSSProperties,
    face: {
      "--tile-w": `${FACE_REF}px`, "--tile-h": `${FACE_REF * (LOGO.height / LOGO.width)}px`, "--tile-r": `${FACE_REF * (LOGO.radius / LOGO.width)}px`,
      width: FACE_REF, height: FACE_REF * (LOGO.height / LOGO.width), transform: `scale(${w / FACE_REF})`,
    } as CSSProperties,
    faceRing: { boxShadow: `0 0 0 ${ring * (FACE_REF / w)}px var(--color-bg), 0 0 0 ${(ring + 1) * (FACE_REF / w)}px var(--logo-edge), var(--shadow-card)` } as CSSProperties,
  };
}

/** Cards leave the center in a continuous fan. The ace turns as the last card settles. */
const DECK_IN = 220;
const DEAL_GAP = 86;
const SWEEP = 440;
const FLIP_SLOW = 440;
const BREATH_MS = 5600;
const HOVER_MS = 7200;

/** A shallow arc with the same bend and lift at every size, sampled once per deal. */
function sweepFrames(i: number, u: number) {
  const card = LOGO.cards[i];
  const dx = (LOGO.deck.x - card.x) * u;
  const dy = (LOGO.deck.y - card.y - i * 0.32) * u;
  // A back looks the same either way up. Take the shorter turn out of the stack.
  const from = card.ace ? 0 : Math.round(card.rotate / 180) * 180;
  return Array.from({ length: 9 }, (_, k) => {
    const t = k / 8;
    const lift = 4 * t * (1 - t);
    const x = dx * (1 - t) + dy * 0.1 * lift;
    const y = dy * (1 - t) - dx * 0.1 * lift;
    const angle = from + (card.rotate - from) * t;
    return { transform: `translate(${x}px, ${y}px) rotate(${angle}deg) scale(${1 + 0.06 * lift})` };
  });
}

export type LogoMode = "static" | "animated" | "loading";

/**
 * The Cambio mark: eight card backs dealt into a C, the ace of spades face up
 * on top.
 *   static    the final frame, and all there is wherever the mark is small or
 *             sits beside text.
 *   animated  deals the cards from a deck at the center into the arc, then
 *             turns the ace. With `intro`, it plays once per browser session; a
 *             click replays. With `breathe`, it keeps breathing afterwards.
 *   loading   a quiet, repeating deal for waits; hidden until `visible`.
 * Reduced motion always gets the final frame.
 */
export function Logo({ size, mode = "static", tile = false, decorative = false, intro, visible = true, breathe = false, className = "" }: {
  size: number;
  mode?: LogoMode;
  /** After any deal, keep the mark slowly breathing: for a hero, never beside text. */
  breathe?: boolean;
  /** Draw the near black rounded tile behind the mark, as the icons do. */
  tile?: boolean;
  /** Beside the word Cambio, the mark is decoration and must not be read twice. */
  decorative?: boolean;
  /** Session key for a one time intro. */
  intro?: string;
  visible?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const running = useRef<Animation[]>([]);
  const dealing = useRef(false);
  // Decided once per mounted logo, so a remount in development still plays it.
  const claimed = useRef<boolean | null>(null);
  const [generation, setGeneration] = useState(0);
  const m = metrics(size);
  const u = m.u;

  const stop = useCallback(() => {
    for (const a of running.current) a.cancel();
    running.current = [];
    dealing.current = false;
  }, []);

  const deal = useCallback(() => {
    const root = ref.current;
    if (!root || typeof root.animate !== "function" || dealing.current) return;
    stop();
    dealing.current = true;
    const mark = root.querySelector<HTMLElement>("[data-logo-mark]")!;
    running.current.push(mark.animate([
      { transform: "scale(0.94)", opacity: 0 },
      { transform: "scale(1)", opacity: 1 },
    ], { duration: DECK_IN, easing: EASE_OUT, fill: "backwards" }));

    const cards = root.querySelectorAll<HTMLElement>("[data-logo-card]");
    // Dealing from underneath lets DOM order handle overlaps for the whole flight.
    cards.forEach((el, i) => {
      running.current.push(el.animate(sweepFrames(i, u), {
        delay: DECK_IN + i * DEAL_GAP, duration: SWEEP, easing: EASE_IN_OUT, fill: "backwards",
      }));
    });
    const flip = root.querySelector<HTMLElement>("[data-logo-flip]")!;
    running.current.push(flip.animate([
      { transform: "rotateY(0deg) scale(1)" },
      { transform: "rotateY(90deg) scale(1.1)" },
      { transform: "rotateY(180deg) scale(1)" },
    ], {
      duration: FLIP_SLOW, delay: DECK_IN + (cards.length - 1) * DEAL_GAP + SWEEP,
      easing: EASE_IN_OUT, fill: "backwards",
    }));

    // Paint fresh cards when the deal finishes so the resting raster matches the static logo.
    const dealt = running.current;
    void Promise.all(dealt.map((a) => a.finished)).then(() => {
      if (running.current !== dealt) return;
      stop();
      claimed.current = false;
      setGeneration((g) => g + 1);
    }, () => {});
  }, [stop, u]);

  // Each half of the ripple eases to rest before changing direction. Start
  // at the landed positions so the first idle frame doesn't nudge the cards.
  const breath = useCallback((root: HTMLElement) => {
    root.querySelectorAll<HTMLElement>("[data-logo-idle]").forEach((el, i) => {
      running.current.push(el.animate([
        { transform: "translateX(0px) rotate(0deg)" },
        { transform: `translateX(${1.2 * u}px) rotate(1deg)` },
      ], { duration: BREATH_MS / 2, delay: i * 190, direction: "alternate", iterations: Infinity, easing: EASE_IN_OUT }));
    });
    const mark = root.querySelector<HTMLElement>("[data-logo-mark]")!;
    running.current.push(mark.animate([
      { transform: "translateY(0px)" },
      { transform: `translateY(${-1.2 * u}px)` },
    ], { duration: HOVER_MS / 2, direction: "alternate", iterations: Infinity, easing: EASE_IN_OUT }));
  }, [u]);

  // Keep the silhouette visible between waves instead of blinking out on every loop.
  const loop = useCallback((root: HTMLElement) => {
    root.querySelectorAll<HTMLElement>("[data-logo-card]").forEach((el, i) => {
      const c = LOGO.cards[i];
      const dx = (LOGO.deck.x - c.x) * u;
      const dy = (LOGO.deck.y - c.y) * u;
      const at = `translate(0px, 0px) rotate(${c.rotate}deg)`;
      const delay = i * 48;
      running.current.push(el.animate([
        { transform: `translate(${dx * 0.3}px, ${dy * 0.3}px) rotate(${c.rotate}deg)`, opacity: 0 },
        { transform: at, opacity: 1 },
      ], { duration: ENTER_MS, delay, easing: EASE_OUT, fill: "backwards" }));
      running.current.push(el.animate([
        { transform: at, opacity: 1, easing: EASE_IN_OUT },
        { transform: `translate(${dx * 0.1}px, ${dy * 0.1}px) rotate(${c.rotate}deg)`, opacity: 0.55, offset: 0.25, easing: EASE_IN_OUT },
        { transform: at, opacity: 1, offset: 0.5 },
        { transform: at, opacity: 1 },
      ], { duration: 1500, delay: ENTER_MS + 350 + i * 75, iterations: Infinity }));
    });
  }, [u]);

  useLayoutEffect(() => {
    const root = ref.current;
    if (mode === "static" || !visible || !root || typeof root.animate !== "function") return;
    let first = true;
    return watchLogoMotion(root, () => {
      if (mode === "loading") return loop(root);
      if (claimed.current === null) claimed.current = intro ? takeIntro(intro) : true;
      if (first && claimed.current) deal();
      else if (breathe) breath(root);
      first = false;
    }, stop);
  }, [mode, visible, intro, breathe, generation, breath, deal, loop, stop]);

  const replay = () => { if (!prefersReducedMotion()) deal(); };

  return (
    <span
      ref={ref}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : "Cambio"}
      aria-hidden={decorative || undefined}
      data-logo={mode}
      data-logo-intro={intro}
      data-logo-flat={m.w < FLAT_BELOW || undefined}
      onClick={mode === "animated" ? replay : undefined}
      className={`relative inline-block shrink-0 align-middle ${className}`}
      style={{ width: size, height: size, visibility: visible ? undefined : "hidden" }}
    >
      {tile ? <span aria-hidden className="absolute inset-0 bg-bg" style={{ borderRadius: `${TILE_RADIUS}%` }} /> : null}
      <span key={generation} data-logo-mark aria-hidden className="absolute inset-0 block" style={m.vars}>
        {LOGO.cards.map((c, i) => (
          <span
            key={i}
            data-logo-card
            className="absolute block"
            style={{ left: c.x * u - m.w / 2, top: c.y * u - m.h / 2, width: m.w, height: m.h, transform: `rotate(${c.rotate}deg)` }}
          >
            <span data-logo-idle className="block h-full w-full">
              {c.ace ? (
                <span className="flip block h-full w-full" data-face="up">
                  <span data-logo-flip className="flip-inner block">
                    <span className="flip-side front block"><CardBack size="lg" style={m.card} /></span>
                    <span className="flip-side back block">
                      <span className="block origin-top-left" style={m.face}><FaceCard card={ACE} size="lg" style={m.faceRing} /></span>
                    </span>
                  </span>
                </span>
              ) : <CardBack size="lg" style={m.card} />}
            </span>
          </span>
        ))}
      </span>
    </span>
  );
}

/**
 * A wait worth showing. Nothing appears for the first moments, so fast loads
 * never flash it; after that the quiet logo deals above the label.
 */
export function LogoLoader({ label, size = 40, className = "" }: { label: string; size?: number; className?: string }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setShown(true), LOADING_GRACE_MS);
    return () => clearTimeout(t);
  }, []);
  return (
    <div role="status" aria-busy className={`flex flex-col items-center gap-3 ${className}`}>
      <Logo size={size} mode="loading" decorative visible={shown} />
      <p className="t-sub text-ink-2" style={{ visibility: shown ? undefined : "hidden" }}>{label}</p>
    </div>
  );
}

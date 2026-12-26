/** Run decorative motion only for the visible breakpoint and while on screen. */
export function watchLogoMotion(root: HTMLElement, start: () => void, stop: () => void) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  // Start before paint, without waiting for the observer's first notification.
  const bounds = root.getBoundingClientRect();
  let visible = bounds.width > 0 && bounds.bottom > 0 && bounds.top < window.innerHeight;
  let playing = false;
  function update() {
    const next = visible && !reduced.matches;
    if (next === playing) return;
    playing = next;
    if (next) start();
    else stop();
  }
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting && entry.boundingClientRect.width > 0;
    update();
  });
  observer.observe(root);
  reduced.addEventListener("change", update);
  update();
  return () => {
    observer.disconnect();
    reduced.removeEventListener("change", update);
    if (playing) stop();
  };
}

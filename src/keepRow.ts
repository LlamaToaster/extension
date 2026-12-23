// The line under a memory bar, shared by the popup and the web page: ticks at
// every eighth of the bar, "Use" and "Keep free" at its ends, and both amounts
// on their own side of the lever. An amount follows the lever to the end of the
// bar; the label it comes up to fades, so the amount reads over it.

/** Lever's centre to each amount, px. */
const LEVER_GAP = 8;
/** Least space between the two amounts, when an end of the bar pushes them together. */
const BETWEEN = 10;
/** A label is at full strength with this much space to its amount, px, and at FADED once they touch. */
const CLEAR = 12;
const FADED = 0.2;

export interface KeepRowSizes {
  width: number;
  use: number;
  keep: number;
  useLabel: number;
  keepLabel: number;
}

/** Left edges of the two amounts, px, and the opacity of the two labels, for a lever at x (0..1). */
export function placeKeepRow(s: KeepRowSizes, x: number): { use: number; keep: number; useLabel: number; keepLabel: number } {
  const lever = x * s.width;
  // Both stay inside the bar; near an end the outer one stops there and holds the other off.
  const keepAt = Math.min(lever + LEVER_GAP, s.width - s.keep);
  const use = Math.max(0, Math.min(lever - LEVER_GAP, keepAt - BETWEEN) - s.use);
  const keep = Math.max(keepAt, use + s.use + BETWEEN);
  const strength = (space: number) => FADED + (1 - FADED) * Math.max(0, Math.min(1, space / CLEAR));
  return { use, keep, useLabel: strength(use - s.useLabel), keepLabel: strength(s.width - s.keepLabel - (keep + s.keep)) };
}

/** Sets up one track; the function it returns puts the lever at x (0..1) with the two amounts beside it. */
export function keepRow(track: HTMLElement): (x: number, use: string, keep: string) => void {
  const el = (cls: string) => track.querySelector<HTMLElement>(cls)!;
  const useLabel = el(".lbl.use");
  const keepLabel = el(".lbl.free");
  const useVal = el(".val.use");
  const keepVal = el(".val.free");
  const lever = el(".lever");

  for (let i = 1; i < 8; i++) {
    const tick = document.createElement("i");
    tick.className = i === 4 ? "tick half" : i % 2 === 0 ? "tick quarter" : "tick";
    tick.style.left = `${i * 12.5}%`;
    track.prepend(tick);
  }

  let at = 0;
  const place = () => {
    const width = track.clientWidth;
    if (!width) return; // hidden: the observer calls again once it shows
    const p = placeKeepRow({ width, use: useVal.offsetWidth, keep: keepVal.offsetWidth, useLabel: useLabel.offsetWidth, keepLabel: keepLabel.offsetWidth }, at);
    useVal.style.transform = `translateX(${p.use}px)`;
    keepVal.style.transform = `translateX(${p.keep}px)`;
    useLabel.style.opacity = String(p.useLabel);
    keepLabel.style.opacity = String(p.keepLabel);
    // The first placement is instant: with a fade, a covered label would flash each time the popup opens.
    if (!track.classList.contains("placed")) {
      void getComputedStyle(keepLabel).opacity; // applies the opacities before the transition exists
      track.classList.add("placed");
    }
  };
  // The side panel is resizable, and text widths change when the web font arrives.
  const sizes = new ResizeObserver(place);
  for (const e of [track, useLabel, keepLabel]) sizes.observe(e);

  return (x, use, keep) => {
    at = x;
    lever.style.left = `${x * 100}%`;
    useVal.textContent = use;
    keepVal.textContent = keep;
    place();
  };
}

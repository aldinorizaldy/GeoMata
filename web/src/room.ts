/** The part of the map that stays free next to an open panel: beside it on wide screens, above it on a phone. */
export function roomBeside(panel: HTMLElement) {
  const side = panel.offsetWidth + 34;
  if (innerHeight <= 480) return { top: 84, bottom: 50, left: 34, right: side };
  if (innerWidth <= 760) return { top: 110, bottom: panel.offsetHeight + 90, left: 34, right: 34 };
  return { top: 110, bottom: innerWidth > 1150 ? 60 : 170, left: innerWidth > 1150 ? 470 : 40, right: side };
}

/** The panel grows and shrinks, and on a phone the buttons above it move along. */
export const keepSheet = (panel: HTMLElement) =>
  new ResizeObserver(() => { if (panel.offsetHeight) document.body.style.setProperty('--sheet', `${panel.offsetHeight}px`); }).observe(panel);

/** Where the map starts, in pixels from the top of the screen. */
export const mapTop = () => document.getElementById('map')!.getBoundingClientRect().top;

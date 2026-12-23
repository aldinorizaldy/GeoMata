/** The part of the map that stays free next to an open panel: beside it on wide screens, above it on a phone. */
export function roomBeside(panel: HTMLElement) {
  const side = panel.offsetWidth + 34;
  if (innerHeight <= 480) return { top: 84, bottom: 100, left: 34, right: side };
  if (innerWidth <= 760) return { top: 86, bottom: panel.offsetHeight + 100, left: 34, right: 34 };
  return { top: innerWidth > 1150 ? 70 : 200, bottom: 170, left: innerWidth > 1150 ? 430 : 40, right: side };
}

/** The panel grows and shrinks, and on a phone the buttons above it move along. */
export const keepSheet = (panel: HTMLElement) =>
  new ResizeObserver(() => { if (panel.offsetHeight) document.body.style.setProperty('--sheet', `${panel.offsetHeight}px`); }).observe(panel);

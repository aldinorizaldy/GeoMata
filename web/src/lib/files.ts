/** Which image files of a day cover a part of the map. */
import { isSouth, type MgrsTile } from './grid';
import { inside, latOf, lonOf, squaresFor, type Box, type Ring } from './mosaic';
import { listScenes, sceneMeta, type Scene, type SceneMeta } from './scenes';

export interface File { scene: SceneMeta; zone: number; south: boolean; outline?: Ring[] }
/** A point of the box, from 0 to 1 across and down. */
export const at = (b: Box, x: number, y: number): [number, number] => [lonOf(b.x0 + (b.x1 - b.x0) * x), latOf(b.y0 + (b.y1 - b.y0) * y)];
/** 17 by 17 points over a box, to see which files it needs. */
export const spotsIn = (b: Box) => Array.from({ length: 289 }, (_, i) => at(b, (i % 17) / 16, Math.floor(i / 17) / 16));

/**
 * The same choice as `filesFor`, but done as soon as the first squares cover the whole box, without waiting for
 * their neighbours. `rest` gives all files, for a strip along the edge that turns out empty.
 */
export async function filesSoon(box: Box, date: string, first = '', early = (_: Scene) => {}): Promise<{ files: File[]; rest: () => Promise<File[]> }> {
  const all = filesFor(box, date, first, early), rest = () => all, spots = spotsIn(box), squares = squaresFor(box), have: File[] = [];
  all.catch(() => {});
  const soon = (async () => {
    for (const t of squares) {
      if (t.zone !== squares[0].zone) break;
      const metas = await Promise.all((await listScenes(t, date, date)).map(sceneMeta));
      have.push(...filesIn(t, metas).filter((f) => !first || f.scene.platform === first));
      if (have.length && spots.every(([lon, lat]) => have.some((f) => inside(f.outline, lon, lat)))) return have;
    }
    return all;
  })();
  return { files: await soon, rest };
}
const filesIn = (t: MgrsTile, metas: (SceneMeta | null)[]): File[] => metas.filter((m): m is SceneMeta => !!m).sort((a, b) => b.covers - a.covers || b.seq - a.seq).map((scene) => ({ scene, zone: t.zone, south: isSouth(t.band), outline: scene.outline }));

/** Files of that day over a box, best first. One satellite goes first everywhere, so the photo does not switch between two at each square. */
export async function filesFor(box: Box, date: string, first = '', early = (_: Scene) => {}): Promise<File[]> {
  const squares = squaresFor(box), lists = squares.map((t) => listScenes(t, date, date));
  for (const l of lists) l.catch(() => {});
  const own = squares[0]?.zone, out: File[] = [];
  // The next zone only matters where the own zone has no image.
  for (const same of [true, false]) {
    const found = await Promise.all(squares.map(async (t, i) => {
      if ((t.zone === own) !== same) return [];
      const metas = await Promise.all((await lists[i]).map((s) => {
        early(s);
        return sceneMeta(s);
      }));
      return filesIn(t, metas);
    }));
    out.push(...found.flat());
    if (spotsIn(box).every(([lon, lat]) => out.some((f) => inside(f.outline, lon, lat)))) break;
  }
  return [...out.filter((f) => f.scene.platform === first), ...out.filter((f) => f.scene.platform !== first)];
}

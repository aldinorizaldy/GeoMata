/** The analysis square, and how it maps to UTM, MGRS tiles and lon/lat. */
import * as mgrs from 'mgrs';
import proj4 from 'proj4';

export interface Aoi { lon: number; lat: number; /** Side length in metres. */ size: number }

/** A north-up pixel grid in one UTM zone. (x0, y1) is the top-left corner in metres. */
export interface Grid { zone: number; south: boolean; x0: number; y1: number; res: number; w: number; h: number; /** West, south, east and north in metres of the part that has to be clear, when that is not all of it. */ part?: [number, number, number, number] }

export interface MgrsTile { zone: number; band: string; square: string }

const BANDS = 'CDEFGHJKLMNPQRSTUVWX';

export const MAX_LAT = 80;

export const isSouth = (band: string) => band < 'N';

const utm = (zone: number, south: boolean) =>
  `+proj=utm +zone=${zone}${south ? ' +south' : ''} +datum=WGS84 +units=m +no_defs`;

export const toUtm = (zone: number, south: boolean, lon: number, lat: number) =>
  proj4('WGS84', utm(zone, south), [lon, lat]) as [number, number];

export const toLonLat = (zone: number, south: boolean, x: number, y: number) =>
  proj4(utm(zone, south), 'WGS84', [x, y]) as [number, number];

export function tileAt(lon: number, lat: number): MgrsTile {
  const m = /^(\d{1,2})([A-Z])([A-Z]{2})$/.exec(mgrs.forward([lon, lat], 0));
  if (!m) throw new Error('This place is outside the area Sentinel-2 covers.');
  return { zone: Number(m[1]), band: m[2], square: m[3] };
}

/**
 * The 100 km square a point falls in when measured in a given UTM zone, which may be a neighbour of
 * the point's own zone. Sentinel-2 drops the thin slivers at zone edges and covers them this way.
 */
export function tileInZone(zone: number, band: string, lon: number, lat: number): MgrsTile | null {
  const [x, y] = toUtm(zone, isSouth(band), lon, lat);
  const col = ['ABCDEFGH', 'JKLMNPQR', 'STUVWXYZ'][(zone - 1) % 3][Math.floor(x / 100_000) - 1];
  const row = 'ABCDEFGHJKLMNPQRSTUV'[(Math.floor(y / 100_000) + (zone % 2 ? 0 : 5)) % 20];
  return col && row ? { zone, band, square: col + row } : null;
}

export const tileKey = (t: MgrsTile) => `${t.zone}/${t.band}/${t.square}`;

/**
 * Sentinel-2 tiles to try, best first.
 *
 * A tile covers its 100 km MGRS square plus 9.8 km more to the east and south. The tile holding the
 * square's north-west corner therefore holds the whole square, so it goes first. A square that
 * straddles two latitude bands is published under only one of them, so the neighbours are tried too.
 */
export function candidateTiles(aoi: Aoi): MgrsTile[] {
  const dLat = aoi.size / 2 / 111_320;
  const dLon = dLat / Math.cos((aoi.lat * Math.PI) / 180);
  const corner = [aoi.lon - dLon, aoi.lat + dLat] as const;
  const own = tileAt(aoi.lon, aoi.lat);
  // The corner is measured in the centre's zone, so a square on a zone edge still gets one grid.
  const near = aoi.lon < own.zone * 6 - 183 ? own.zone - 1 : own.zone + 1;
  const base = [own.zone, ((near + 59) % 60) + 1]
    .flatMap((z) => [tileInZone(z, own.band, ...corner), tileInZone(z, own.band, aoi.lon, aoi.lat)])
    .filter((t): t is MgrsTile => !!t);
  const out = new Map<string, MgrsTile>();
  for (const t of base) out.set(tileKey(t), t);
  for (const t of base) {
    const i = BANDS.indexOf(t.band);
    for (const band of [BANDS[i - 1], BANDS[i + 1]]) {
      // Crossing the equator changes the northing, so M and N squares are never the same place.
      if (!band || isSouth(band) !== isSouth(t.band)) continue;
      out.set(tileKey({ ...t, band }), { ...t, band });
    }
  }
  return [...out.values()];
}

/** The analysis grid. Its corner is snapped to 20 m so 10 m and 20 m bands line up exactly. */
export function makeGrid(aoi: Aoi, tile: MgrsTile, res: number): Grid {
  const south = isSouth(tile.band);
  const [x, y] = toUtm(tile.zone, south, aoi.lon, aoi.lat);
  const snap = Math.max(20, res);
  const n = Math.round(aoi.size / res);
  return {
    zone: tile.zone, south, res, w: n, h: n,
    x0: Math.round((x - aoi.size / 2) / snap) * snap,
    y1: Math.round((y + aoi.size / 2) / snap) * snap,
  };
}

export const withRes = (g: Grid, res: number): Grid =>
  ({ ...g, res, w: Math.round((g.w * g.res) / res), h: Math.round((g.h * g.res) / res) });

/** Lon/lat of the grid corners: top-left, top-right, bottom-right, bottom-left. */
export function corners(g: Grid): [[number, number], [number, number], [number, number], [number, number]] {
  const x2 = g.x0 + g.w * g.res, y0 = g.y1 - g.h * g.res;
  const mid = g.zone * 6 - 183;
  // Keep all corners on one side of the 180° line, so the square is not drawn around the world.
  const at = (x: number, y: number): [number, number] => {
    const [lon, lat] = toLonLat(g.zone, g.south, x, y);
    return [lon - 360 * Math.round((lon - mid) / 360), lat];
  };
  return [at(g.x0, g.y1), at(x2, g.y1), at(x2, y0), at(g.x0, y0)];
}

const PART = String.raw`([NSEW])?\s*(-?\d+(?:\.\d+)?)\s*(?:°\s*(?:(\d+(?:\.\d+)?)\s*['′’]\s*(?:(\d+(?:\.\d+)?)\s*(?:["″”]|'')\s*)?)?)?([NSEW])?`;
const PAIR = new RegExp(String.raw`^\s*${PART}(?:\s*[,;]\s*|\s+|(?<=[NSEW"″”])\s*)${PART}\s*$`, 'i');

/**
 * Coordinates as people paste them: "-6.2, 106.8", "6.2 S 106.8 E", degrees, minutes and seconds
 * (also with the Indonesian LU, LS, BT and BB), or a Google Maps link.
 */
export function parseLatLon(text: string): { lat: number; lon: number } | null {
  const url = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/.exec(text) ?? /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/.exec(text);
  const plain = text.replace(/L([US])(?![a-z])/gi, (_, c) => (c.toUpperCase() === 'U' ? 'N' : 'S'))
    .replace(/B([TB])(?![a-z])/gi, (_, c) => (c.toUpperCase() === 'T' ? 'E' : 'W'));
  const m = url ? ['', '', url[1], '', '', '', '', url[2], '', '', ''] : PAIR.exec(plain);
  if (!m) return null;
  const read = (i: number) => {
    const letter = (m[i] || m[i + 4] || '').toUpperCase(), min = Number(m[i + 2] || 0), sec = Number(m[i + 3] || 0);
    const size = Math.abs(Number(m[i + 1])) + min / 60 + sec / 3600;
    const negative = letter ? 'SW'.includes(letter) : m[i + 1].startsWith('-');
    return { letter, value: negative ? -size : size, ok: min < 60 && sec < 60 };
  };
  let a = read(1), b = read(6);
  if ('EW'.includes(a.letter || '-') && !'EW'.includes(b.letter || '-')) [a, b] = [b, a];
  if ('EW'.includes(a.letter || '-') || 'NS'.includes(b.letter || '-') || !a.ok || !b.ok) return null;
  return Math.abs(a.value) <= 90 && Math.abs(b.value) <= 180 ? { lat: a.value, lon: b.value } : null;
}

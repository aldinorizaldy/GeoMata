/** The page that explains how the site works, how good it is, and where it goes wrong. Its words are in the language files. */
import '@fontsource-variable/instrument-sans';
import './style.css';
import { el } from './dom';
import { fill } from './fill';
import { speak, tx, type Lang } from './lib/text';

const lang: Lang = document.documentElement.lang === 'id' ? 'id' : 'en';
const { default: text } = await (lang === 'id' ? import('./lang/id') : import('./lang/en'));
speak(text, lang);
fill(lang);

const p = (t: string) => el('p', { textContent: t }), h = (t: string) => el('h2', { textContent: t }), list = (...all: string[]) => el('ul', {}, ...all.map((t) => el('li', { textContent: t })));
const table = (head: string[], rows: string[][]) => el('div', { className: 'scroll', tabIndex: 0 }, el('table', {}, el('thead', {}, el('tr', {}, ...head.map((t) => el('th', { scope: 'col', textContent: t })))), el('tbody', {}, ...rows.map(([a, ...rest]) => el('tr', {}, el('th', { scope: 'row', textContent: a }), ...rest.map((t) => el('td', { textContent: t })))))));

document.getElementById('about')!.append(
  p(tx.ab1), p(tx.ab2),
  h(tx.abDataTitle),
  table([tx.abWhat, tx.abSource], [
    [tx.abPhotos, 'Copernicus Sentinel-2 L2A, 10 m (Element 84, AWS)'], [tx.radar, 'Copernicus Sentinel-1 RTC, 10 m (Microsoft Planetary Computer), CC BY 4.0'],
    [tx.landCover, `Impact Observatory, Microsoft, Esri, 10 m, CC BY 4.0. ${tx.abFrom2017}`], [tx.treeLoss, 'Hansen Global Forest Change v1.13, University of Maryland, 30 m, CC BY 4.0. 2001–2025'],
    [tx.elevSlope, 'Terrain Tiles on AWS (SRTM), 30 m'], [tx.abStreets, 'OpenStreetMap, OpenMapTiles, OpenFreeMap'],
  ]),
  h(tx.abChangeTitle), list(tx.abC1, tx.abC2, tx.abC3, tx.abC4, tx.abC5),
  h(tx.abAnswerTitle), list(tx.abA1, tx.abA2, tx.abA3),
  h(tx.ab2020Title), p(tx.ab20201), p(tx.ab20202),
  h(tx.abPointsTitle), p(tx.abPoints),
  h(tx.abTestTitle), p(tx.abT1), table([tx.abPlace, tx.abImages, tx.lessGreen, tx.result], text.abRows), p(tx.abT2), p(tx.abT3),
  h(tx.abLimitTitle), list(tx.abL1, tx.abL2, tx.abL3, tx.abL4, tx.abL5, tx.abL6, tx.abL7),
  h(tx.abPrivateTitle), p(tx.abPrivate), p(tx.evidence),
);
document.querySelectorAll<HTMLElement>('#langs button').forEach((b) => { b.onclick = () => { try { localStorage.setItem('geomata-lang', b.dataset.lang!); } catch { /* It cannot be remembered. */ } location.reload(); }; });

/** The start of the site: loads the one language that is needed, and then the map. */
import '@fontsource-variable/instrument-sans';
import './style.css';
import { fill } from './fill';
import { speak, type Lang } from './lib/text';

const lang: Lang = document.documentElement.lang === 'id' ? 'id' : 'en';
// Both are on their way at once. The map code needs the words when it starts, so they come first.
const { default: text } = await (lang === 'id' ? import('./lang/id') : import('./lang/en'));
speak(text, lang);
fill(lang);
await import('./explore');

import { defineConfig, type Plugin } from 'vite';

/** The page loads a small start file, which then asks for the map code and one language. This names both in the page, so that they load at the same time as the start file. */
const early = (): Plugin => ({
  name: 'early',
  transformIndexHtml: { order: 'post', handler(html, { bundle, path }) {
    if (!bundle) return html;
    const chunks = Object.values(bundle).filter((c) => c.type === 'chunk'), of = (name: string) => chunks.find((c) => c.facadeModuleId?.endsWith(name));
    const all = (file: string, seen = new Set<string>()): Set<string> => { if (!seen.has(file)) { seen.add(file); for (const i of chunks.find((c) => c.fileName === file)?.imports ?? []) all(i, seen); } return seen; };
    const main = of('/src/explore.ts'), id = of('/src/lang/id.ts'), en = of('/src/lang/en.ts');
    if (!id || !en || !main) throw new Error('The language files or the map code are not files of their own.');
    const there = [...html.matchAll(/(?:src|href)="\.\/([^"]+)"/g)].map((m) => m[1]), need = path.endsWith('/index.html') ? [...all(main.fileName)].filter((f) => !there.includes(f)) : [];
    const css = path.endsWith('/index.html') ? [...(main.viteMetadata?.importedCss ?? [])].filter((f) => !there.includes(f)) : [];
    const tag = `<script>for (const f of [${need.map((f) => `'${f}'`).join(', ')}${need.length ? ', ' : ''}document.documentElement.lang === 'id' ? '${id.fileName}' : '${en.fileName}']) document.head.append(Object.assign(document.createElement('link'), { rel: 'modulepreload', crossOrigin: '', href: './' + f }));</script>`;
    return html.replace('</head>', `  ${css.map((f) => `<link rel="stylesheet" crossorigin href="./${f}">`).join('')}${tag}\n</head>`);
  } },
});

// Relative base, so the site works at https://<user>.github.io/geomata/ and on any other host.
export default defineConfig({ base: './', plugins: [early()], worker: { format: 'es' }, build: { target: 'es2022', chunkSizeWarningLimit: 1500, rollupOptions: { input: ['index.html', 'about.html', 'site.html', 'explore.html'] } } });

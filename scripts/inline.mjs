// Inline the Vite build in dist/ into a single self-contained "Blur Studio.html".
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dist = 'dist';
let html = readFileSync(join(dist, 'index.html'), 'utf8');
html = html.replace(/<link rel="stylesheet"[^>]*href="\.?\/?([^"]+)"[^>]*>/g, (_, href) =>
  `<style>${readFileSync(join(dist, href), 'utf8')}</style>`);
html = html.replace(/<script type="module"[^>]*src="\.?\/?([^"]+)"[^>]*><\/script>/g, (_, src) =>
  `<script type="module">${readFileSync(join(dist, src), 'utf8').replace(/<\/script/gi, '<\\/script')}</script>`);
if (/(src|href)="\.?\/?assets\//.test(html)) throw new Error('Unresolved asset reference left in HTML');
writeFileSync('Blur Studio.html', html);
console.log(`Blur Studio.html written (${(html.length / 1024).toFixed(0)} KB)`);

import { readFileSync, writeFileSync } from 'node:fs';

const docs = new URL('../docs/', import.meta.url);
const html = readFileSync(new URL('index.html', docs), 'utf8');
const css = readFileSync(new URL('styles.css', docs), 'utf8');
const app = readFileSync(new URL('app.js', docs), 'utf8');
const cfg = "window.EARNHUB_CONFIG = { apiBase: '', preview: false };";

let out = html
  .replace('<link rel="stylesheet" href="styles.css" />', `<style>\n${css}\n</style>`)
  .replace('<link rel="icon" href="favicon.svg" type="image/svg+xml" />', '')
  .replace('<script src="config.js"></script>', `<script>\n${cfg}\n</script>`)
  .replace('<script type="module" src="app.js"></script>', `<script type="module">\n${app}\n</script>`);

writeFileSync(new URL('../src/client-html.js', import.meta.url),
  `// GENERATED from docs/ by scripts/build-client.mjs — the client served by the Worker.\nexport const CLIENT_HTML = ${JSON.stringify(out)};\n`);
console.log('wrote src/client-html.js', out.length, 'bytes');

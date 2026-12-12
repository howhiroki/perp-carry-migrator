// Build the static GitHub Pages site into docs/.
// The page fetches Jupiter/Phoenix/CoinGecko/Solana RPC directly from
// the browser (all CORS `*`); no server, no API key in the browser.
import { cp, mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = join(ROOT, 'docs');

await rm(DOCS, { recursive: true, force: true });
await mkdir(join(DOCS, 'src'), { recursive: true });
await cp(join(ROOT, 'public/index.html'), join(DOCS, 'index.html'));
await cp(join(ROOT, 'public/rates-client.js'), join(DOCS, 'rates-client.js'));
await cp(join(ROOT, 'src/math.js'), join(DOCS, 'src/math.js'));
await cp(join(ROOT, 'src/config.js'), join(DOCS, 'src/config.js'));
console.log('docs/ built: index.html, rates-client.js, src/math.js, src/config.js');

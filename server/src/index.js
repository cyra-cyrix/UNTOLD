// UNTOLD BRAIN v0.1 — long-lived server entry (local, Docker, Netlify Server). Vercel uses api/index.mjs instead.
import { config } from './config.js';
import { store } from './store.js';
import { createApp } from './app.js';
import { closeBrowser } from './pdf/render.js';

const app = createApp();
const server = app.listen(config.port, () => console.log(`UNTOLD BRAIN listening on http://localhost:${config.port} (model ${config.model}, chain ${config.chain}, store ${store.kind})`));
server.setTimeout(0);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { await closeBrowser(); server.close(() => process.exit(0)); });

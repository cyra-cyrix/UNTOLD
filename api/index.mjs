// Vercel Functions entry. Every /api/* request is rewritten here (see vercel.json). The app runs in relay mode on
// Vercel: one stage per request, state carried by the browser, nothing stored on the server.
import { createApp } from '../server/src/app.js';

const app = createApp();
export default app;

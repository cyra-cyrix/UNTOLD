// Vercel Functions entry. Every /api/* request is rewritten here (see vercel.json). Background work after a
// response (processing steps, chain calls) is kept alive with waitUntil.
import { waitUntil } from '@vercel/functions';
import { createApp } from '../server/src/app.js';

globalThis.__untoldKeepAlive = (promise) => waitUntil(promise);
const app = createApp();
export default app;

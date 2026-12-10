// Netlify Server entry (Early Access): runs the UNTOLD BRAIN Express app as is, on the port Netlify assigns.
// Research jobs are registered with waitUntil so the instance is not stopped mid-run.
import { getContext } from '@netlify/server';

globalThis.__untoldKeepAlive = (promise) => {
  try { getContext().waitUntil(promise); } catch { /* outside a request (local dev) */ }
};
process.env.UNTOLD_TRUST_PROXY = process.env.UNTOLD_TRUST_PROXY || 'true';

await import('../../server/src/index.js');

export const config = {
  path: '/api/*',
  includedFiles: ['../../server/assets/**', '../../server/node_modules/@sparticuz/chromium/bin/**'],
};

// Network access. When HTTPS_PROXY/HTTP_PROXY is set (corporate egress, this cloud sandbox), route fetch
// through it; otherwise use the platform fetch. Both the OpenAI client and website inspection use this.
import { EnvHttpProxyAgent, fetch as undiciFetch } from 'undici';

const proxied = Boolean(process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy);
const dispatcher = proxied ? new EnvHttpProxyAgent({ connect: { timeout: 20000 } }) : undefined;

export const netFetch = proxied ? (url, init = {}) => undiciFetch(url, { ...init, dispatcher }) : (url, init) => globalThis.fetch(url, init);
export const viaProxy = proxied;

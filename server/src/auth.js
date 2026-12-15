// Shared-passkey authentication: a signed, HttpOnly session cookie; HMAC tokens for internal chain calls.
import crypto from 'node:crypto';
import { config } from './config.js';

const COOKIE = 'untold_session';
const SESSION_DAYS = 30;
const hmac = (data) => crypto.createHmac('sha256', config.secret).update(data).digest('base64url');
const safeEqual = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

export const authConfigured = () => Boolean(config.passkey && config.secret);

export function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function issueSession(res, req) {
  const payload = Buffer.from(JSON.stringify({ iat: Date.now() })).toString('base64url');
  const token = `${payload}.${hmac(payload)}`;
  const secure = config.onVercel || req.secure || req.get('x-forwarded-proto') === 'https';
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure ? '; Secure' : ''}`);
}

export function clearSession(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

export function hasValidSession(req) {
  if (!authConfigured()) return false;
  const given = req.get('x-untold-access');
  if (given && safeEqual(given, config.passkey)) return true; // scripts / tests
  const token = parseCookies(req)[COOKIE];
  if (!token) return false;
  const [payload, sig] = token.split('.');
  if (!payload || !sig || !safeEqual(sig, hmac(payload))) return false;
  try {
    const { iat } = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return Date.now() - iat < SESSION_DAYS * 86400 * 1000;
  } catch { return false; }
}

export function checkPasskey(given) {
  return authConfigured() && safeEqual(String(given || ''), config.passkey);
}

export function requireAuth(req, res, next) {
  if (!authConfigured()) return res.status(503).json({ error: 'UNTOLD_PASSKEY is not configured on the server.' });
  if (hasValidSession(req)) return next();
  res.status(401).json({ error: 'Sign in with the team passkey.' });
}

export const internalToken = (runId) => hmac(`advance:${runId}`);
export function requireInternal(req, res, next) {
  const t = req.get('x-untold-internal') || '';
  if (authConfigured() && safeEqual(t, internalToken(req.params.id))) return next();
  res.status(401).json({ error: 'Internal call rejected.' });
}

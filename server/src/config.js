// Central configuration. Every secret comes from the environment; nothing is hard-coded.
const env = process.env;

// Vercel Functions: one invocation per request, capped at 300 s (Hobby) / 800 s (Pro), 4.5 MB request bodies,
// no memory shared between invocations. Runs are therefore processed as a chain of short invocations ("http" chain)
// with the state in the database and long OpenAI calls in background mode. A long-lived server uses an in-process loop.
const onVercel = env.VERCEL === '1';
const chain = env.UNTOLD_CHAIN || (onVercel ? 'http' : 'inline');
const stageBudgetSeconds = Number(env.UNTOLD_STAGE_BUDGET_SECONDS || (chain === 'http' ? 280 : 0)); // 0 = no per-step budget
const production = onVercel || env.NODE_ENV === 'production';

export const config = {
  port: Number(env.PORT || 8787),
  onVercel,
  chain,
  // OPENAI_API_KEY is read by the OpenAI SDK directly. We only check presence here.
  openaiKeyPresent: Boolean(env.OPENAI_API_KEY),
  // Reasoning-heavy roles (research, debate) and lighter roles (identity parsing, vision checks).
  model: env.UNTOLD_MODEL || 'gpt-5.4',
  fastModel: env.UNTOLD_FAST_MODEL || 'gpt-5.4-mini',
  // The one-minute Snapshot tier (identity + summary) runs on the fast model unless overridden.
  snapshotModel: env.UNTOLD_SNAPSHOT_MODEL || env.UNTOLD_FAST_MODEL || 'gpt-5.4-mini',
  // Shared team passkey. Required in production; a development default keeps local runs simple.
  passkey: env.UNTOLD_PASSKEY || (production ? '' : 'untold-dev'),
  // Signs session cookies and internal chain calls. Defaults to the passkey.
  secret: env.UNTOLD_SECRET || env.UNTOLD_PASSKEY || (production ? '' : 'untold-dev-secret'),
  // Persistent store: Supabase (Postgres table `runs` + bucket `untold-pdfs`). Without it, an in-memory store (dev only).
  supabaseUrl: (env.SUPABASE_URL || '').replace(/\/$/, ''),
  supabaseKey: env.SUPABASE_SERVICE_KEY || env.SUPABASE_SERVICE_ROLE_KEY || '',
  // Send only the apikey header (no Authorization). Used when a proxy injects the key into that header.
  supabaseKeyHeaderOnly: env.SUPABASE_KEY_HEADER_ONLY === '1',
  // Public base URL used for chain calls; derived from the incoming request when unset.
  selfUrl: (env.UNTOLD_SELF_URL || '').replace(/\/$/, ''),
  // How many runs may be in progress at once; the rest queue.
  maxRunning: Number(env.UNTOLD_MAX_CONCURRENT_JOBS || 2),
  uploadMaxBytes: Number(env.UNTOLD_UPLOAD_MAX_MB || (onVercel ? 4 : 10)) * 1024 * 1024,
  // Total size of one request (all files + text). Vercel rejects bodies above 4.5 MB.
  requestMaxBytes: Number(env.UNTOLD_REQUEST_MAX_MB || (onVercel ? 3 : 24)) * 1024 * 1024,
  uploadMaxFiles: 6,
  // Per-step wall-clock budget (http chain). LLM calls run in background mode and resume in the next step.
  stageBudgetMs: stageBudgetSeconds * 1000,
  llmTimeoutMs: stageBudgetSeconds ? Math.max(60_000, stageBudgetSeconds * 1000 - 20_000) : 10 * 60 * 1000,
  llmMaxRetries: stageBudgetSeconds ? 0 : 2,
  // A step older than this with no heartbeat is considered dead and is restarted by the watchdog.
  staleStepMs: Number(env.UNTOLD_STALE_STEP_MINUTES || 7) * 60 * 1000,
  // Default research geography.
  defaultRegion: 'Kochi, Kerala, India',
  // Chromium for PDF rendering. Leave unset to use Playwright's own download.
  chromiumPath: env.CHROMIUM_PATH || '',
  // Where to write temporary PDFs / HTML.
  tmpDir: env.UNTOLD_TMP_DIR || '',
  // Set UNTOLD_DEBUG=1 to keep intermediate JSON for inspection (never logs raw user input otherwise).
  debug: env.UNTOLD_DEBUG === '1',
};

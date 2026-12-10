// Central configuration. Every secret comes from the environment; nothing is hard-coded.
const env = process.env;

// Vercel Functions: one invocation per request, capped at 300 s (Hobby) / 800 s (Pro), 4.5 MB request bodies,
// no memory shared between invocations. On Vercel the app therefore defaults to "relay" mode (see relay.js).
const onVercel = env.VERCEL === '1';
const mode = env.UNTOLD_MODE || (onVercel ? 'relay' : 'server'); // 'server' = background jobs; 'relay' = one request per stage
const stageBudgetSeconds = Number(env.UNTOLD_STAGE_BUDGET_SECONDS || (onVercel ? 280 : 0)); // 0 = no per-stage budget

export const config = {
  port: Number(env.PORT || 8787),
  onVercel,
  mode,
  // OPENAI_API_KEY is read by the OpenAI SDK directly. We only check presence here.
  openaiKeyPresent: Boolean(env.OPENAI_API_KEY),
  // Reasoning-heavy roles (research, debate) and lighter roles (identity parsing, vision checks).
  model: env.UNTOLD_MODEL || 'gpt-5.4',
  fastModel: env.UNTOLD_FAST_MODEL || 'gpt-5.4-mini',
  // Optional shared access code for an internal tool. If unset, the endpoint is open (rate-limited).
  accessCode: env.UNTOLD_ACCESS_CODE || '',
  // Rate limiting for the research endpoint.
  rateLimit: {
    perIpPerHour: Number(env.UNTOLD_RATE_PER_IP_PER_HOUR || 5),
    maxConcurrentJobs: Number(env.UNTOLD_MAX_CONCURRENT_JOBS || 2),
  },
  // Jobs (inputs, uploads, PDFs) live in memory + a temp dir and are purged after this TTL.
  jobTtlMs: Number(env.UNTOLD_JOB_TTL_MINUTES || 120) * 60 * 1000,
  uploadMaxBytes: Number(env.UNTOLD_UPLOAD_MAX_MB || (onVercel ? 4 : 10)) * 1024 * 1024,
  // Total size of one request (all files + text). Vercel rejects bodies above 4.5 MB.
  requestMaxBytes: Number(env.UNTOLD_REQUEST_MAX_MB || (onVercel ? 3 : 24)) * 1024 * 1024,
  uploadMaxFiles: 6,
  // Per-stage wall-clock budget (relay mode). LLM calls are given the remaining budget as their timeout.
  stageBudgetMs: stageBudgetSeconds * 1000,
  llmTimeoutMs: stageBudgetSeconds ? Math.max(60_000, stageBudgetSeconds * 1000 - 20_000) : 10 * 60 * 1000,
  llmMaxRetries: stageBudgetSeconds ? 0 : 2,
  // Default research geography.
  defaultRegion: 'Kochi, Kerala, India',
  // Chromium for PDF rendering. Leave unset to use Playwright's own download.
  chromiumPath: env.CHROMIUM_PATH || '',
  // Where to write temporary PDFs / HTML.
  tmpDir: env.UNTOLD_TMP_DIR || '',
  // Set UNTOLD_DEBUG=1 to keep intermediate JSON for inspection (never logs raw user input otherwise).
  debug: env.UNTOLD_DEBUG === '1',
};

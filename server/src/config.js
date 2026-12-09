// Central configuration. Every secret comes from the environment; nothing is hard-coded.
const env = process.env;

export const config = {
  port: Number(env.PORT || 8787),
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
  uploadMaxBytes: Number(env.UNTOLD_UPLOAD_MAX_MB || 10) * 1024 * 1024,
  uploadMaxFiles: 6,
  // Default research geography.
  defaultRegion: 'Kochi, Kerala, India',
  // Chromium for PDF rendering. Leave unset to use Playwright's own download.
  chromiumPath: env.CHROMIUM_PATH || '',
  // Where to write temporary PDFs / HTML.
  tmpDir: env.UNTOLD_TMP_DIR || '',
  // Set UNTOLD_DEBUG=1 to keep intermediate JSON for inspection (never logs raw user input otherwise).
  debug: env.UNTOLD_DEBUG === '1',
};

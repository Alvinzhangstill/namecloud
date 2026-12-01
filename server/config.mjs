import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ENV_PATH = join(__dirname, '.env');

export function parseEnvContent(content) {
  const result = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;

    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

export function loadEnvFile(envPath = DEFAULT_ENV_PATH) {
  if (!existsSync(envPath)) return {};
  const content = readFileSync(envPath, 'utf8');
  return parseEnvContent(content);
}

function parseList(raw, fallback) {
  if (!raw) return fallback;
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function parsePositiveInt(raw, fallback) {
  const num = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(num) && num > 0 ? num : fallback;
}

export function loadConfig(overrides = {}, envPath = DEFAULT_ENV_PATH) {
  const fileEnv = loadEnvFile(envPath);
  const env = { ...fileEnv, ...process.env };

  const defaultOrigins = [
    'http://localhost:8787',
    'http://127.0.0.1:8787',
  ];

  const base = {
    host: env.HOST || '127.0.0.1',
    port: parsePositiveInt(env.PORT, 8787),
    deepseekApiKey: (env.DEEPSEEK_API_KEY || '').trim(),
    deepseekApiUrl: (env.DEEPSEEK_API_URL || 'https://api.deepseek.com/v1/chat/completions').trim(),
    deepseekModel: (env.DEEPSEEK_MODEL || 'deepseek-chat').trim(),
    allowedOrigins: parseList(env.ALLOWED_ORIGINS, defaultOrigins),
    rateLimitPerMinute: parsePositiveInt(env.RATE_LIMIT_PER_MINUTE, 6),
    rateLimitPerDay: parsePositiveInt(env.RATE_LIMIT_PER_DAY, 40),
    globalRateLimitPerDay: parsePositiveInt(env.GLOBAL_RATE_LIMIT_PER_DAY, 1500),
    trustProxy: env.TRUST_PROXY === 'true',
    serveStatic: env.SERVE_STATIC === 'true',
    requestTimeoutMs: parsePositiveInt(env.REQUEST_TIMEOUT_MS, 45000),
    maxBodyBytes: parsePositiveInt(env.MAX_BODY_BYTES, 32 * 1024),
  };

  return { ...base, ...overrides };
}

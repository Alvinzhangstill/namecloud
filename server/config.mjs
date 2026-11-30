// ============================================
// 服务端配置加载模块（零第三方依赖）
// 优先读取系统环境变量，其次读取同目录下的 .env 文件
// ============================================

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ENV_PATH = join(__dirname, '.env');

/**
 * 解析简单的 .env 文件格式（支持注释、单双引号包裹）
 */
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

/**
 * 读取 .env 文件但不覆盖已存在的系统环境变量
 */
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

/**
 * 加载最终生效的服务端配置
 */
export function loadConfig(overrides = {}, envPath = DEFAULT_ENV_PATH) {
  const fileEnv = loadEnvFile(envPath);
  const env = { ...fileEnv, ...process.env };

  const defaultOrigins = [
    'https://alvinzhangstill.github.io',
    'http://localhost:8787',
    'http://127.0.0.1:8787',
    'http://localhost:8080',
    'http://127.0.0.1:8080',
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
    trustProxy: env.TRUST_PROXY === 'true',
    serveStatic: env.SERVE_STATIC === 'true',
    requestTimeoutMs: parsePositiveInt(env.REQUEST_TIMEOUT_MS, 45000),
    maxBodyBytes: parsePositiveInt(env.MAX_BODY_BYTES, 32 * 1024),
  };

  return { ...base, ...overrides };
}

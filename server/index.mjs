// ============================================
// NameCloud 安全后端代理服务（阿里云 ECS / 本地通用）
// - 隐藏 DeepSeek API Key，仅保留在服务端环境变量
// - 服务端构造固定取名 Prompt，禁止通用大模型代理滥用
// - 支持 SSE 流式增量返回 & 普通 JSON 返回
// - 内置 CORS 白名单、请求体大小限制、按 IP 分钟/日限流
// ============================================

import http from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { loadConfig } from './config.mjs';
import { buildNamingMessages, sanitizeGeneratePayload } from './prompt.mjs';
import { createRateLimiter } from './rate-limit.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(__dirname, '..');

// 允许在 SERVE_STATIC=true 时对外提供的静态文件白名单（绝不暴露 server/ 和 .env）
const STATIC_ALLOWLIST = new Set([
  '/index.html',
  '/config.js',
  '/config.local.js',
  '/storage.js',
  '/name-engine.js',
  '/ai.js',
  '/assets/wechat-reward.jpg',
  '/privacy.html',
  '/support.html',
]);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

function isOriginAllowed(origin, allowedOrigins) {
  // 原生 App（iOS/Android）或无 Origin 请求直接放行
  if (!origin) return true;
  if (allowedOrigins.includes('*')) return true;
  return allowedOrigins.includes(origin);
}

function applyCorsHeaders(req, res, config) {
  const origin = req.headers.origin;
  if (origin && isOriginAllowed(origin, config.allowedOrigins)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function getClientIp(req, trustProxy) {
  if (trustProxy) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) {
      return xff.split(',')[0].trim();
    }
    const realIp = req.headers['x-real-ip'];
    if (typeof realIp === 'string' && realIp.trim()) {
      return realIp.trim();
    }
  }
  return req.socket?.remoteAddress || 'unknown';
}

async function readJsonBody(req, maxBytes) {
  return new Promise((resolveBody, rejectBody) => {
    let size = 0;
    const chunks = [];

    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        rejectBody(Object.assign(new Error('请求体过大'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolveBody(raw ? JSON.parse(raw) : {});
      } catch {
        rejectBody(Object.assign(new Error('请求体不是合法的 JSON'), { status: 400 }));
      }
    });

    req.on('error', (err) => {
      rejectBody(Object.assign(new Error('读取请求失败: ' + err.message), { status: 400 }));
    });
  });
}

function extractStreamDelta(line) {
  if (!line.startsWith('data:')) return '';
  const data = line.slice(5).trim();
  if (!data || data === '[DONE]') return '';
  try {
    const parsed = JSON.parse(data);
    return parsed?.choices?.[0]?.delta?.content || '';
  } catch {
    return '';
  }
}

/**
 * 创建 HTTP Server 实例（便于生产启动与自动化测试）
 */
export function createAppServer(configOverrides = {}, deps = {}) {
  const config = loadConfig(configOverrides);
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const limiter = deps.limiter || createRateLimiter({
    perMinute: config.rateLimitPerMinute,
    perDay: config.rateLimitPerDay,
  });

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = url.pathname;

      applyCorsHeaders(req, res, config);

      // 预检请求
      if (req.method === 'OPTIONS') {
        if (!isOriginAllowed(req.headers.origin, config.allowedOrigins)) {
          sendJson(res, 403, { error: '不允许的请求来源' });
          return;
        }
        res.writeHead(204);
        res.end();
        return;
      }

      // 健康检查接口
      if (req.method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, {
          ok: true,
          service: 'namecloud-api',
          keyConfigured: Boolean(config.deepseekApiKey),
          timestamp: new Date().toISOString(),
        });
        return;
      }

      // 核心取名接口
      if (req.method === 'POST' && pathname === '/api/names/generate') {
        if (!isOriginAllowed(req.headers.origin, config.allowedOrigins)) {
          sendJson(res, 403, { error: '不允许的请求来源' });
          return;
        }

        if (!config.deepseekApiKey) {
          sendJson(res, 503, { error: '服务端尚未配置大模型 API Key，请检查环境变量 DEEPSEEK_API_KEY' });
          return;
        }

        const clientIp = getClientIp(req, config.trustProxy);
        const rate = limiter.check(clientIp);
        if (!rate.allowed) {
          sendJson(res, rate.status, {
            error: rate.message,
            retryAfterSec: rate.retryAfterSec,
            remainingDay: rate.remainingDay,
          }, {
            'Retry-After': String(rate.retryAfterSec),
          });
          return;
        }

        let rawBody;
        try {
          rawBody = await readJsonBody(req, config.maxBodyBytes);
        } catch (err) {
          sendJson(res, err.status || 400, { error: err.message });
          return;
        }

        let payload;
        try {
          payload = sanitizeGeneratePayload(rawBody);
        } catch (err) {
          sendJson(res, 400, { error: err.message });
          return;
        }

        const messages = buildNamingMessages(payload);
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), config.requestTimeoutMs);
        // 客户端在响应完成前提前断开时，同步中止上游请求节省 Token
        res.on('close', () => {
          if (!res.writableEnded) controller.abort();
        });

        try {
          const upstreamBody = {
            model: config.deepseekModel,
            messages,
            temperature: 0.78,
            max_tokens: 3072,
            stream: payload.stream,
          };

          if (!payload.stream) {
            upstreamBody.response_format = { type: 'json_object' };
          }

          const upstreamRes = await fetchImpl(config.deepseekApiUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${config.deepseekApiKey}`,
            },
            body: JSON.stringify(upstreamBody),
            signal: controller.signal,
          });

          if (!upstreamRes.ok) {
            // 不向上游客户端泄露敏感底层错误细节
            const statusCode = upstreamRes.status === 429 ? 429 : 502;
            const msg = upstreamRes.status === 429
              ? '当前取名人数较多，请稍后再试'
              : `取名服务暂时不可用（${upstreamRes.status}）`;
            sendJson(res, statusCode, { error: msg });
            return;
          }

          if (payload.stream && upstreamRes.body) {
            res.writeHead(200, {
              'Content-Type': 'text/event-stream; charset=utf-8',
              'Cache-Control': 'no-cache, no-transform',
              'Connection': 'keep-alive',
              'X-Accel-Buffering': 'no',
              'X-RateLimit-Remaining-Day': String(rate.remainingDay),
            });

            const reader = upstreamRes.body.getReader();
            const decoder = new TextDecoder();
            let lineBuffer = '';

            while (true) {
              const { done, value } = await reader.read();
              if (done) break;

              lineBuffer += decoder.decode(value, { stream: true });
              const lines = lineBuffer.split('\n');
              lineBuffer = lines.pop() || '';

              for (const line of lines) {
                const delta = extractStreamDelta(line);
                if (!delta) continue;
                // 输出标准化的精简 SSE 片段，不透传任何上游无关元数据
                res.write(`data: ${JSON.stringify({ delta, choices: [{ delta: { content: delta } }] })}\n\n`);
              }
            }

            if (lineBuffer) {
              const delta = extractStreamDelta(lineBuffer);
              if (delta) {
                res.write(`data: ${JSON.stringify({ delta, choices: [{ delta: { content: delta } }] })}\n\n`);
              }
            }

            res.write('data: [DONE]\n\n');
            res.end();
            return;
          }

          // 非流式返回
          const upstreamJson = await upstreamRes.json();
          const content = upstreamJson?.choices?.[0]?.message?.content || '';
          sendJson(res, 200, {
            content,
            choices: [{ message: { content } }],
            remainingDay: rate.remainingDay,
          });
          return;
        } catch (err) {
          if (err?.name === 'AbortError') {
            if (!res.headersSent) {
              sendJson(res, 504, { error: '取名生成超时，请重试' });
            } else if (!res.writableEnded) {
              res.end();
            }
            return;
          }
          console.error('[namecloud-api] 调用上游失败:', err.message);
          if (!res.headersSent) {
            sendJson(res, 502, { error: '取名服务连接异常，请稍后重试' });
          } else if (!res.writableEnded) {
            res.end();
          }
          return;
        } finally {
          clearTimeout(timeoutId);
        }
      }

      // 可选：托管白名单静态前端页面（用于本地联调或直接在 ECS 托管网页）
      if (config.serveStatic && req.method === 'GET') {
        const targetPath = pathname === '/' ? '/index.html' : pathname;
        if (STATIC_ALLOWLIST.has(targetPath)) {
          const fullPath = join(PROJECT_ROOT, targetPath.slice(1));
          if (existsSync(fullPath)) {
            const ext = extname(fullPath);
            res.writeHead(200, {
              'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
              'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
            });
            res.end(readFileSync(fullPath));
            return;
          }
        }
      }

      sendJson(res, 404, { error: '接口不存在' });
    } catch (err) {
      console.error('[namecloud-api] 未捕获异常:', err);
      if (!res.headersSent) {
        sendJson(res, 500, { error: '服务器内部错误' });
      }
    }
  });

  return { server, config };
}

// 直接运行 `node server/index.mjs` 时启动监听
const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const { server, config } = createAppServer();
  server.listen(config.port, config.host, () => {
    console.log(`[namecloud-api] 已启动: http://${config.host}:${config.port}`);
    console.log(`[namecloud-api] API Key 状态: ${config.deepseekApiKey ? '已配置' : '未配置（请在 server/.env 中设置 DEEPSEEK_API_KEY）'}`);
    console.log(`[namecloud-api] 允许来源: ${config.allowedOrigins.join(', ')}`);
  });
}

import http from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { loadConfig } from './config.mjs';
import { buildNamingMessages, sanitizeGeneratePayload } from './prompt.mjs';
import { createRateLimiter } from './rate-limit.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(__dirname, '..');

const STATIC_ALLOWLIST = new Set([
  '/index.html',
  '/favicon.svg',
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
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

function isOriginAllowed(origin, allowedOrigins) {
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

export function createAppServer(configOverrides = {}, deps = {}) {
  const config = loadConfig(configOverrides);
  const fetchImpl = deps.fetchImpl || globalThis.fetch;
  const limiter = deps.limiter || createRateLimiter({
    perMinute: config.rateLimitPerMinute,
    perDay: config.rateLimitPerDay,
    globalPerDay: config.globalRateLimitPerDay,
  });

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = url.pathname;

      applyCorsHeaders(req, res, config);

      if (req.method === 'OPTIONS') {
        if (!isOriginAllowed(req.headers.origin, config.allowedOrigins)) {
          sendJson(res, 403, { error: '不允许的请求来源' });
          return;
        }
        res.writeHead(204);
        res.end();
        return;
      }

      if (req.method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, {
          ok: true,
          service: 'namecloud-api',
          version: '2.0.1',
          keyConfigured: Boolean(config.deepseekApiKey),
          timestamp: new Date().toISOString(),
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/names/generate') {
        if (!isOriginAllowed(req.headers.origin, config.allowedOrigins)) {
          sendJson(res, 403, { error: '不允许的请求来源' });
          return;
        }

        if (!config.deepseekApiKey) {
          sendJson(res, 503, { error: '服务暂未配置可用密钥' });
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
        res.on('close', () => {
          if (!res.writableEnded) controller.abort();
        });

        try {
          const upstreamBody = {
            model: config.deepseekModel,
            messages,
            temperature: 0.78,
            max_tokens: 3400,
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
          console.error('[namecloud-api] upstream error:', err.message);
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
      console.error('[namecloud-api] unhandled error:', err);
      if (!res.headersSent) {
        sendJson(res, 500, { error: '服务器内部错误' });
      }
    }
  });

  return { server, config };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const { server, config } = createAppServer();
  server.listen(config.port, config.host, () => {
    console.log(`[namecloud-api] listening on http://${config.host}:${config.port}`);
  });
}

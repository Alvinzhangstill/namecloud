// ============================================
// AI 调用模块 - 通过自有安全后端代理生成名字
// 支持流式增量展示，失败时回退普通请求，前端不接触任何 API Key
// ============================================

const AI = {
  async generateNames(surname = '', gender = '通用', options = {}) {
    const normalized = typeof options === 'number'
      ? { retryCount: options }
      : { retryCount: 0, onProgress: null, ...options };

    if (normalized.onProgress && this.canStream()) {
      try {
        return await this.generateStream(surname, gender, normalized);
      } catch (err) {
        // 限流、配置缺失或请求参数错误不再重复重试
        if (err?.noFallback) throw err;
        console.warn('流式生成失败，回退普通模式:', err);
      }
    }

    return this.generateRegular(surname, gender, normalized);
  },

  canStream() {
    return typeof ReadableStream !== 'undefined' && typeof TextDecoder !== 'undefined';
  },

  resolveEndpoint() {
    if (CONFIG.API_BASE_URL === null || typeof CONFIG.API_BASE_URL === 'undefined') {
      const err = new Error('尚未配置后端服务地址，请先部署阿里云 ECS 代理并配置 API_BASE_URL');
      err.noFallback = true;
      throw err;
    }
    const base = String(CONFIG.API_BASE_URL).replace(/\/+$/, '');
    return `${base}/api/names/generate`;
  },

  async generateStream(surname, gender, { onProgress }) {
    const response = await this.requestNames(surname, gender, { stream: true });
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const progressed = new Set();
    let fullContent = '';
    let lineBuffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      lineBuffer += decoder.decode(value, { stream: true });
      const lines = lineBuffer.split('\n');
      lineBuffer = lines.pop() || '';

      lines.forEach((line) => {
        const delta = this.readStreamDelta(line);
        if (!delta) return;

        fullContent += delta;
        const parsed = NameEngine.extractCompleteNameObjects(fullContent);
        const filtered = this.filterNames(parsed, surname, CONFIG.NAMES_COUNT);
        const fresh = NameEngine.takeFreshNames(filtered, progressed);

        if (fresh.length > 0) {
          onProgress(fresh, Math.min(progressed.size, CONFIG.NAMES_COUNT));
        }
      });
    }

    if (lineBuffer) {
      const delta = this.readStreamDelta(lineBuffer);
      if (delta) fullContent += delta;
    }

    let names = this.filterNames(
      NameEngine.extractCompleteNameObjects(fullContent),
      surname,
      CONFIG.NAMES_COUNT
    );

    if (names.length < CONFIG.NAMES_COUNT) {
      const extra = await this.generateRegular(surname, gender, {
        retryCount: 0,
        skipHistoryWrite: true,
      });
      names = this.mergeNames(names, extra, CONFIG.NAMES_COUNT);
      const fresh = NameEngine.takeFreshNames(names, progressed);
      if (fresh.length > 0) onProgress(fresh, names.length);
    }

    this.rememberNames(names, surname);
    return names.slice(0, CONFIG.NAMES_COUNT);
  },

  async generateRegular(surname, gender, options = {}) {
    const response = await this.requestNames(surname, gender, { stream: false });
    const data = await response.json();
    const content = data.content ?? data.choices?.[0]?.message?.content ?? '';
    const result = this.parseRegularContent(content);
    let names = this.filterNames(result.names || [], surname, CONFIG.NAMES_COUNT);

    if (names.length < CONFIG.NAMES_COUNT && (options.retryCount || 0) < 1) {
      console.warn(`仅 ${names.length} 个新名字，补充一次...`);
      const extra = await this.generateRegular(surname, gender, {
        ...options,
        retryCount: (options.retryCount || 0) + 1,
        skipHistoryWrite: true,
      });
      names = this.mergeNames(names, extra, CONFIG.NAMES_COUNT);
    }

    if (!options.skipHistoryWrite) this.rememberNames(names, surname);
    return names.slice(0, CONFIG.NAMES_COUNT);
  },

  buildRequestPayload(surname, gender, stream) {
    const discarded = Storage.getDiscarded();
    const history = Storage.getHistory();
    const givenHistory = Storage.getGivenNameHistory();

    // 合并历史与已抛弃的名字作为去重参考，交给服务端构建安全 Prompt
    const excludedNames = [...new Set([...history.slice(-100), ...discarded.names])].slice(-120);

    return {
      surname,
      gender,
      count: CONFIG.NAMES_COUNT,
      excludedNames,
      excludedGivenNames: givenHistory.slice(-120),
      excludedStyles: discarded.styles || [],
      stream,
    };
  },

  async requestNames(surname, gender, { stream }) {
    const endpoint = this.resolveEndpoint();
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(this.buildRequestPayload(surname, gender, stream)),
    });

    if (!response.ok) {
      let message = `取名请求失败（${response.status}）`;
      try {
        const errData = await response.json();
        if (errData?.error) message = errData.error;
      } catch (_) {
        // 忽略非 JSON 错误体
      }
      const err = new Error(message);
      if (response.status === 400 || response.status === 403 || response.status === 429 || response.status === 503) {
        err.noFallback = true;
      }
      throw err;
    }

    return response;
  },

  readStreamDelta(line) {
    if (!line.startsWith('data:')) return '';
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return '';

    try {
      const parsed = JSON.parse(payload);
      return parsed.delta ?? parsed.choices?.[0]?.delta?.content ?? '';
    } catch (_) {
      return '';
    }
  },

  parseRegularContent(content) {
    try {
      const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/);
      return JSON.parse(fenced ? fenced[1] : content);
    } catch (e) {
      console.error('JSON 解析失败:', content);
      throw new Error('AI 返回格式异常，请重试');
    }
  },

  filterNames(names, surname, limit) {
    return NameEngine.filterUniqueNames(names, {
      surname,
      storage: Storage,
      limit,
    });
  },

  mergeNames(primary, extra, limit) {
    const seen = new Set();
    const merged = [];

    [...primary, ...extra].forEach((item) => {
      if (!item?.name || seen.has(item.name)) return;
      seen.add(item.name);
      merged.push(item);
    });

    return merged.slice(0, limit);
  },

  rememberNames(names, surname) {
    Storage.addToHistory(names.map((item) => (surname ? surname + item.name : item.name)));
    Storage.addToGivenNameHistory(names.map((item) => item.name));
  },
};

if (typeof window !== 'undefined') {
  window.AI = AI;
}

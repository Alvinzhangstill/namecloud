const APP_CONFIG = {
  API_BASE_URL: '',
  NAMES_COUNT: 12,
  VERSION: '2.0.3',
};

function getConfig() {
  if (typeof globalThis !== 'undefined' && globalThis.CONFIG) {
    return { ...APP_CONFIG, ...globalThis.CONFIG };
  }
  return APP_CONFIG;
}

const AI = {
  getConfig,

  async generateNames(surname = '', gender = '通用', options = {}) {
    const normalized = typeof options === 'number'
      ? { retryCount: options, preferences: {} }
      : { retryCount: 0, onProgress: null, preferences: {}, ...options };

    if (normalized.onProgress && this.canStream()) {
      try {
        return await this.generateStream(surname, gender, normalized);
      } catch (err) {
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
    const cfg = getConfig();
    const base = String(cfg.API_BASE_URL || '').replace(/\/+$/, '');
    return `${base}/api/names/generate`;
  },

  async generateStream(surname, gender, { onProgress, preferences = {} }) {
    const limit = getConfig().NAMES_COUNT;
    const response = await this.requestNames(surname, gender, { stream: true, preferences });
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
        const filtered = this.filterNames(parsed, surname, limit, preferences);
        const fresh = NameEngine.takeFreshNames(filtered, progressed);

        if (fresh.length > 0) {
          onProgress(fresh, Math.min(progressed.size, limit));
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
      limit,
      preferences
    );

    if (names.length < limit) {
      const extra = await this.generateRegular(surname, gender, {
        retryCount: 0,
        skipHistoryWrite: true,
        preferences,
      });
      names = this.mergeNames(names, extra, limit);
      const fresh = NameEngine.takeFreshNames(names, progressed);
      if (fresh.length > 0) onProgress(fresh, names.length);
    }

    this.rememberNames(names, surname);
    return names.slice(0, limit);
  },

  async generateRegular(surname, gender, options = {}) {
    const limit = getConfig().NAMES_COUNT;
    const preferences = options.preferences || {};
    const response = await this.requestNames(surname, gender, { stream: false, preferences });
    const data = await response.json();
    const content = data.content ?? data.choices?.[0]?.message?.content ?? '';
    const result = this.parseRegularContent(content);
    let names = this.filterNames(result.names || [], surname, limit, preferences);

    if (names.length < limit && (options.retryCount || 0) < 1) {
      const extra = await this.generateRegular(surname, gender, {
        ...options,
        retryCount: (options.retryCount || 0) + 1,
        skipHistoryWrite: true,
      });
      names = this.mergeNames(names, extra, limit);
    }

    if (!options.skipHistoryWrite) this.rememberNames(names, surname);
    return names.slice(0, limit);
  },

  buildRequestPayload(surname, gender, stream, preferences = {}) {
    const cfg = getConfig();
    const discarded = Storage.getDiscarded();
    const history = Storage.getHistory();
    const givenHistory = Storage.getGivenNameHistory();
    const excludedNames = [...new Set([...history.slice(-100), ...discarded.names])].slice(-120);

    const payload = {
      surname,
      gender,
      count: cfg.NAMES_COUNT,
      excludedNames,
      excludedGivenNames: givenHistory.slice(-120),
      excludedStyles: discarded.styles || [],
      stream,
    };

    if (Array.isArray(preferences.preferredStyles) && preferences.preferredStyles.length > 0) {
      payload.preferredStyles = preferences.preferredStyles;
    }
    if (preferences.birthSeason) {
      payload.birthSeason = preferences.birthSeason;
    }
    if (preferences.birthMonth) {
      payload.birthMonth = Number(preferences.birthMonth);
    }
    if (preferences.nameLength === 1 || preferences.nameLength === 2) {
      payload.nameLength = preferences.nameLength;
    }
    if (preferences.fixedChar) {
      payload.fixedChar = preferences.fixedChar;
      payload.fixedPosition = preferences.fixedPosition === 'end' ? 'end' : 'start';
    }
    if (preferences.avoidChars) {
      payload.avoidChars = preferences.avoidChars;
    }
    if (preferences.wish) {
      payload.wish = preferences.wish;
    }

    return payload;
  },

  async requestNames(surname, gender, { stream, preferences = {} }) {
    const endpoint = this.resolveEndpoint();
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(this.buildRequestPayload(surname, gender, stream, preferences)),
    });

    if (!response.ok) {
      let message = `取名请求失败（${response.status}）`;
      try {
        const errData = await response.json();
        if (errData?.error) message = errData.error;
      } catch (_) {}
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

  filterNames(names, surname, limit, preferences = {}) {
    return NameEngine.filterUniqueNames(names, {
      surname,
      storage: Storage,
      limit,
      avoidChars: preferences.avoidChars || '',
      nameLength: preferences.nameLength || 0,
      fixedChar: preferences.fixedChar || '',
      fixedPosition: preferences.fixedPosition || 'start',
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
  window.APP_CONFIG = APP_CONFIG;
  window.AI = AI;
}

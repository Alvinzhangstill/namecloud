const COMMON_SURNAMES = new Set([
  '王','李','张','刘','陈','杨','赵','黄','周','吴','徐','孙','马','胡','朱','郭','何','林','罗','高',
  '梁','郑','谢','宋','唐','韩','曹','许','邓','冯','萧','程','蔡','彭','潘','袁','于','董','余','苏',
  '叶','吕','魏','蒋','田','杜','丁','沈','姜','范','江','傅','钟','卢','汪','戴','崔','任','陆','廖',
  '姚','方','金','邱','夏','谭','韦','贾','邹','石','熊','孟','秦','阎','薛','侯','雷','白','龙','段',
  '郝','孔','邵','史','毛','常','万','顾','赖','武','康','贺','严','尹','钱','施','牛','洪','龚','汤',
  '陶','黎','温','莫','易','樊','乔','文','安','殷','颜','庄','章','鲁','倪','庞','邢','俞','翟','蓝',
  '聂','齐','向','关','焦','柳','欧','尚','管','游','涂','兰','芦','季','童','梅','盛','葛','连','申',
  '欧阳','司马','上官','诸葛','东方','皇甫','尉迟','令狐','慕容','公孙',
]);

const STRONG_SURNAMES = new Set([
  '张','李','王','刘','陈','杨','赵','黄','周','吴','徐','孙','马','胡','朱','郭','何','罗','郑',
  '谢','韩','曹','许','邓','冯','程','蔡','彭','潘','董','苏','吕','魏','蒋','沈','范','傅','戴',
  '崔','任','陆','廖','姚','邱','贾','邹','熊','孟','阎','薛','侯','郝','邵','万','赖','武','贺',
  '龚','于','袁','余','杜','丁','姜','卢','汪','谭','韦','龙','段',
]);

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch (err) {
    return fallback;
  }
}

function writeJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (err) {
    return false;
  }
}

const Storage = {
  getHistory() {
    const list = readJSON('name_history', []);
    return Array.isArray(list) ? list : [];
  },
  addToHistory(names) {
    const history = this.getHistory();
    names.forEach((n) => {
      if (n && !history.includes(n)) history.push(n);
    });
    writeJSON('name_history', history.length > 500 ? history.slice(-500) : history);
  },
  isInHistory(name) {
    return this.getHistory().includes(name);
  },

  getGivenNameHistory() {
    const list = readJSON('name_given_history', []);
    return Array.isArray(list) ? list : [];
  },
  addToGivenNameHistory(givenNames) {
    const history = this.getGivenNameHistory();
    givenNames.forEach((n) => {
      if (n && !history.includes(n)) history.push(n);
    });
    writeJSON('name_given_history', history.length > 500 ? history.slice(-500) : history);
  },
  isInGivenNameHistory(givenName) {
    return this.getGivenNameHistory().includes(givenName);
  },

  getHistoryBatches() {
    const list = readJSON('name_history_batches', []);
    return Array.isArray(list) ? list : [];
  },
  addHistoryBatch(batch) {
    if (!batch || !Array.isArray(batch.names) || batch.names.length === 0) return;
    const batches = this.getHistoryBatches();
    const record = {
      id: batch.id || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      createdAt: batch.createdAt || new Date().toISOString(),
      surname: batch.surname || '',
      gender: batch.gender || '通用',
      tags: Array.isArray(batch.tags) ? batch.tags.slice(0, 6) : [],
      names: batch.names.map((item) => ({
        name: item.name,
        pinyin: item.pinyin || '',
        charAnalysis: item.charAnalysis || '',
        meaning: item.meaning || '',
        gender: item.gender || '通用',
        style: item.style || '',
        poem: item.poem || '',
        score: item.score ?? 85,
      })),
    };
    batches.unshift(record);
    writeJSON('name_history_batches', batches.slice(0, 20));
  },
  clearHistoryBatches() {
    writeJSON('name_history_batches', []);
  },

  isStrongSurname(char) {
    return STRONG_SURNAMES.has(char);
  },
  getCommonSurnames() {
    return COMMON_SURNAMES;
  },

  getFavorites() {
    const list = readJSON('name_favorites', []);
    return Array.isArray(list) ? list : [];
  },
  addFavorite(nameData) {
    const favorites = this.getFavorites();
    if (favorites.some((f) => f.name === nameData.name)) return false;
    favorites.unshift({
      ...nameData,
      pinyin: nameData.pinyin || '',
      note: nameData.note || '',
      collectedAt: new Date().toISOString(),
      personalScore: 0,
    });
    writeJSON('name_favorites', favorites);
    return true;
  },
  removeFavorite(name) {
    const favorites = this.getFavorites().filter((f) => f.name !== name);
    writeJSON('name_favorites', favorites);
  },
  updateScore(name, score) {
    const favorites = this.getFavorites();
    const item = favorites.find((f) => f.name === name);
    if (item) {
      item.personalScore = score;
      writeJSON('name_favorites', favorites);
    }
  },
  updateNote(name, note) {
    const favorites = this.getFavorites();
    const item = favorites.find((f) => f.name === name);
    if (item) {
      item.note = String(note || '').trim().slice(0, 40);
      writeJSON('name_favorites', favorites);
    }
  },
  isFavorite(name) {
    return this.getFavorites().some((f) => f.name === name);
  },

  getDiscarded() {
    const data = readJSON('name_discarded', { names: [], styles: [] });
    return {
      names: Array.isArray(data?.names) ? data.names : [],
      styles: Array.isArray(data?.styles) ? data.styles : [],
    };
  },
  discardName(name) {
    const data = this.getDiscarded();
    if (!data.names.includes(name)) {
      data.names.push(name);
      writeJSON('name_discarded', data);
    }
  },
  discardStyle(style) {
    if (!style) return;
    const data = this.getDiscarded();
    if (!data.styles.includes(style)) {
      data.styles.push(style);
      writeJSON('name_discarded', data);
    }
  },
  restoreName(name) {
    const data = this.getDiscarded();
    data.names = data.names.filter((n) => n !== name);
    writeJSON('name_discarded', data);
  },
  restoreStyle(style) {
    const data = this.getDiscarded();
    data.styles = data.styles.filter((s) => s !== style);
    writeJSON('name_discarded', data);
  },
  isDiscarded(name) {
    return this.getDiscarded().names.includes(name);
  },
  isStyleDiscarded(style) {
    return Boolean(style) && this.getDiscarded().styles.includes(style);
  },

  getTheme() {
    return readJSON('name_theme', 'auto');
  },
  setTheme(mode) {
    if (['auto', 'light', 'dark'].includes(mode)) {
      writeJSON('name_theme', mode);
    }
  },

  exportAllData() {
    return {
      app: 'NameCloud',
      version: 2,
      exportedAt: new Date().toISOString(),
      favorites: this.getFavorites(),
      discarded: this.getDiscarded(),
      historyBatches: this.getHistoryBatches(),
      history: this.getHistory(),
      givenHistory: this.getGivenNameHistory(),
    };
  },
  importAllData(payload) {
    if (!payload || typeof payload !== 'object') {
      throw new Error('备份文件格式无效');
    }

    let importedFavs = 0;
    if (Array.isArray(payload.favorites)) {
      const existing = this.getFavorites();
      const map = new Map(existing.map((item) => [item.name, item]));
      payload.favorites.forEach((item) => {
        if (!item?.name || typeof item.name !== 'string') return;
        if (!map.has(item.name)) {
          map.set(item.name, {
            name: item.name,
            pinyin: item.pinyin || '',
            charAnalysis: item.charAnalysis || '',
            meaning: item.meaning || '',
            gender: item.gender || '通用',
            style: item.style || '',
            poem: item.poem || '',
            score: Number(item.score) || 85,
            personalScore: Number(item.personalScore) || 0,
            note: String(item.note || '').slice(0, 40),
            collectedAt: item.collectedAt || new Date().toISOString(),
          });
          importedFavs += 1;
        }
      });
      writeJSON('name_favorites', [...map.values()]);
    }

    if (payload.discarded && typeof payload.discarded === 'object') {
      const current = this.getDiscarded();
      const mergedNames = [...new Set([...current.names, ...(Array.isArray(payload.discarded.names) ? payload.discarded.names : [])])];
      const mergedStyles = [...new Set([...current.styles, ...(Array.isArray(payload.discarded.styles) ? payload.discarded.styles : [])])];
      writeJSON('name_discarded', { names: mergedNames, styles: mergedStyles });
    }

    if (Array.isArray(payload.historyBatches)) {
      const existing = this.getHistoryBatches();
      const ids = new Set(existing.map((b) => b.id));
      const merged = [...existing];
      payload.historyBatches.forEach((b) => {
        if (b?.id && Array.isArray(b.names) && !ids.has(b.id)) {
          ids.add(b.id);
          merged.push(b);
        }
      });
      merged.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      writeJSON('name_history_batches', merged.slice(0, 20));
    }

    if (Array.isArray(payload.history)) {
      this.addToHistory(payload.history);
    }
    if (Array.isArray(payload.givenHistory)) {
      this.addToGivenNameHistory(payload.givenHistory);
    }

    return { importedFavs };
  },
};

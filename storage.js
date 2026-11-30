// ============================================
// 存储管理 - localStorage 安全封装
// ============================================

// 常见中文姓氏「全量版」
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

// 强姓氏列表（几乎只用作姓氏，极少用于名字的字符，用于后处理过滤）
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
    console.warn(`读取本地存储 ${key} 失败，已使用默认值:`, err);
    return fallback;
  }
}

function writeJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (err) {
    console.warn(`写入本地存储 ${key} 失败:`, err);
    return false;
  }
}

const Storage = {
  // ---------- 历史记录（完整姓名，用于去重） ----------
  getHistory() {
    const list = readJSON('name_history', []);
    return Array.isArray(list) ? list : [];
  },
  addToHistory(names) {
    const history = this.getHistory();
    names.forEach((n) => {
      if (n && !history.includes(n)) history.push(n);
    });
    // 只保留最近 500 条，防止 localStorage 膨胀
    writeJSON('name_history', history.length > 500 ? history.slice(-500) : history);
  },
  isInHistory(name) {
    return this.getHistory().includes(name);
  },

  // ---------- Given-name 历史（不含姓氏，用于跨姓氏去重） ----------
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

  // ---------- 姓氏相关工具 ----------
  isStrongSurname(char) {
    return STRONG_SURNAMES.has(char);
  },
  getCommonSurnames() {
    return COMMON_SURNAMES;
  },

  // ---------- 我的仓库（收藏） ----------
  getFavorites() {
    const list = readJSON('name_favorites', []);
    return Array.isArray(list) ? list : [];
  },
  addFavorite(nameData) {
    const favorites = this.getFavorites();
    // 避免重复收藏
    if (favorites.some((f) => f.name === nameData.name)) return false;
    favorites.push({
      ...nameData,
      collectedAt: new Date().toISOString(),
      personalScore: 0, // 用户自行打分，0 表示未打分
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
  isFavorite(name) {
    return this.getFavorites().some((f) => f.name === name);
  },

  // ---------- 抛弃池 ----------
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
};

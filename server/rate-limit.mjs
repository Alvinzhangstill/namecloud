// ============================================
// 轻量级内存限流模块（按客户端 IP 限制分钟频次与每日总额度）
// 保护 1 元产品和公网接口不被脚本盗刷
// ============================================

function getBeijingDateKey(nowMs) {
  // 使用东八区自然日重置每日额度
  const bj = new Date(nowMs + 8 * 60 * 60 * 1000);
  return bj.toISOString().slice(0, 10);
}

export function createRateLimiter({
  perMinute = 6,
  perDay = 40,
  now = () => Date.now(),
  maxEntries = 10000,
} = {}) {
  const buckets = new Map();

  function cleanup(currentMs, todayKey) {
    if (buckets.size <= maxEntries) return;
    for (const [key, entry] of buckets.entries()) {
      if (entry.dayKey !== todayKey && currentMs - entry.lastSeen > 60_000) {
        buckets.delete(key);
      }
    }
  }

  return {
    check(clientKey) {
      const currentMs = now();
      const todayKey = getBeijingDateKey(currentMs);
      cleanup(currentMs, todayKey);

      let entry = buckets.get(clientKey);
      if (!entry) {
        entry = {
          minuteTimestamps: [],
          dayKey: todayKey,
          dayCount: 0,
          lastSeen: currentMs,
        };
        buckets.set(clientKey, entry);
      }

      // 清理 60 秒之前的记录
      entry.minuteTimestamps = entry.minuteTimestamps.filter(
        (ts) => currentMs - ts < 60_000
      );

      if (entry.dayKey !== todayKey) {
        entry.dayKey = todayKey;
        entry.dayCount = 0;
      }

      entry.lastSeen = currentMs;

      if (entry.minuteTimestamps.length >= perMinute) {
        const oldest = entry.minuteTimestamps[0];
        const retryAfterSec = Math.max(1, Math.ceil((60_000 - (currentMs - oldest)) / 1000));
        return {
          allowed: false,
          status: 429,
          retryAfterSec,
          remainingDay: Math.max(0, perDay - entry.dayCount),
          message: `请求太频繁，请 ${retryAfterSec} 秒后再试`,
        };
      }

      if (entry.dayCount >= perDay) {
        return {
          allowed: false,
          status: 429,
          retryAfterSec: 3600,
          remainingDay: 0,
          message: '今日免费生成次数已达上限，明天再来吧',
        };
      }

      entry.minuteTimestamps.push(currentMs);
      entry.dayCount += 1;

      return {
        allowed: true,
        status: 200,
        retryAfterSec: 0,
        remainingDay: Math.max(0, perDay - entry.dayCount),
      };
    },
  };
}

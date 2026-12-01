function getBeijingDateKey(nowMs) {
  const bj = new Date(nowMs + 8 * 60 * 60 * 1000);
  return bj.toISOString().slice(0, 10);
}

export function createRateLimiter({
  perMinute = 6,
  perDay = 40,
  globalPerDay = 1500,
  now = () => Date.now(),
  maxEntries = 10000,
} = {}) {
  const buckets = new Map();
  let globalDayKey = getBeijingDateKey(now());
  let globalDayCount = 0;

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

      if (globalDayKey !== todayKey) {
        globalDayKey = todayKey;
        globalDayCount = 0;
      }

      if (globalDayCount >= globalPerDay) {
        return {
          allowed: false,
          status: 429,
          retryAfterSec: 3600,
          remainingDay: 0,
          globalRemaining: 0,
          message: '今日全站灵感额度已用完，明天再来吧',
        };
      }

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
          globalRemaining: Math.max(0, globalPerDay - globalDayCount),
          message: `请求太频繁，请 ${retryAfterSec} 秒后再试`,
        };
      }

      if (entry.dayCount >= perDay) {
        return {
          allowed: false,
          status: 429,
          retryAfterSec: 3600,
          remainingDay: 0,
          globalRemaining: Math.max(0, globalPerDay - globalDayCount),
          message: '今日免费生成次数已达上限，明天再来吧',
        };
      }

      entry.minuteTimestamps.push(currentMs);
      entry.dayCount += 1;
      globalDayCount += 1;

      return {
        allowed: true,
        status: 200,
        retryAfterSec: 0,
        remainingDay: Math.max(0, perDay - entry.dayCount),
        globalRemaining: Math.max(0, globalPerDay - globalDayCount),
      };
    },
  };
}

'use strict';

// 만료일은 시각이 없는 날짜다. 오늘은 사용자 지역 기준으로 구하고 날짜 차이만 UTC로 계산한다.
const SpecExpiry = (() => {
  const DAY = 86400000;
  const ALERT_DAYS = 90;
  const today = now => Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());

  function daysLeft({ expires, noExpiry }, start = today(new Date())) {
    if (noExpiry || !/^\d{4}-\d{2}-\d{2}$/.test(expires)) return null;
    const end = Date.parse(expires);
    if (!Number.isFinite(end) || new Date(end).toISOString().slice(0, 10) !== expires) return null;
    return (end - start) / DAY;
  }

  function within(items, start, min, max) {
    return items.map(x => ({ x, n: daysLeft(x, start) }))
      .filter(({ n }) => n !== null && n >= min && n <= max)
      .sort((a, b) => a.n - b.n);
  }

  function schedule(items, now = new Date()) {
    const start = today(now);
    const year = now.getFullYear() + 1;
    const month = now.getMonth();
    // 2월 29일에서 시작하면 다음 해 2월 마지막 날까지 포함한다.
    const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const end = Date.UTC(year, month, Math.min(now.getDate(), last));
    return within(items, start, 0, (end - start) / DAY);
  }

  // 홈에서는 최근 만료와 임박한 항목만 알린다.
  function reminders(items, now = new Date()) {
    return within(items, today(now), -30, ALERT_DAYS);
  }

  function urgency(n) {
    if (n == null || n > ALERT_DAYS) return '';
    return n < 0 ? 'past' : n <= 30 ? 'urgent' : 'soon';
  }

  return { daysLeft, schedule, reminders, urgency };
})();

if (typeof module !== 'undefined') module.exports = SpecExpiry;

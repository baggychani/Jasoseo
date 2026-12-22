'use strict';

// 지원서와 공유 파일에서 마감은 빈 문자열, YYYY-MM-DD 또는 YYYY-MM-DDTHH:MM이다.
const JasoDeadline = (() => {
  function isValid(value) {
    if (value === '') return true;
    if (typeof value !== 'string') return false;
    const match = /^((?!0000)\d{4}-\d{2}-\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d)?$/.exec(value);
    if (!match) return false;
    // 날짜만 UTC로 대조해 시간대 영향을 피하고 2월 30일 같은 자동 보정을 거른다.
    const date = new Date(match[1]);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === match[1];
  }

  return { isValid };
})();

if (typeof module !== 'undefined') module.exports = JasoDeadline;

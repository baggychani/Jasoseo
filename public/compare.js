// DOM, 저장소와 무관한 두 원문 비교. left는 기준본, right는 작성 중인 본문이다.
(function () {
  'use strict';

  const sentences = new Intl.Segmenter('ko', { granularity: 'sentence' });
  const letters = new Intl.Segmenter('ko', { granularity: 'grapheme' });
  const split = (segmenter, text) => Array.from(segmenter.segment(text), s => s.segment);
  const lines = text => text.match(/[^\r\n]*(?:\r\n|[\r\n])|[^\r\n]+$/gu) || [];
  const words = text => text.match(/\s+|\S+/gu) || [];

  // 문장 사이에 새 문장이 끼어도 비슷한 두 문장이 한 행에 놓이게 한다.
  // 완전 일치에 우선권을 두고 달라진 문장끼리는 공통 두 글자 묶음을 센다.
  function similarity(a, b) {
    const grams = text => {
      const pairs = new Set();
      for (let i = 1; i < text.length; i++) pairs.add(text.slice(i - 1, i + 1));
      return pairs;
    };
    const left = a.map(grams), right = b.map(grams);
    return (i, j) => {
      if (a[i].trimEnd() === b[j].trimEnd()) return 100;
      const x = left[i], y = right[j];
      let common = 0;
      for (const pair of x) if (y.has(pair)) common++;
      return 1 + Math.floor(180 * common / (x.size + y.size || 1));
    };
  }

  // 공통 앞뒤를 먼저 떼고 나머지에만 가중 최장 공통 부분 수열을 계산한다.
  // emit은 일치하는 한 쌍 또는 그 사이의 연속된 불일치 구간을 순서대로 받는다.
  function align(a, b, budget, emit, pairSimilar = false) {
    let start = 0, endA = a.length, endB = b.length;
    while (start < endA && start < endB && a[start] === b[start]) {
      emit([a[start]], [b[start]], true);
      start++;
    }
    while (start < endA && start < endB && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
    const n = endA - start, m = endB - start;
    const gap = (i, j, x, y) => {
      if (x !== i || y !== j) emit(a.slice(start + i, start + x), b.slice(start + j, start + y), false);
    };
    if (!n || !m || n * m > budget.cells) {
      if (n * m > budget.cells) budget.coarse = true;
      gap(0, 0, n, m);
    } else if (n === 1 && m === 1) {
      gap(0, 0, 1, 1);
    } else {
      budget.cells -= n * m;
      let score = null;
      if (pairSimilar) {
        const left = a.slice(start, endA), right = b.slice(start, endB);
        const cost = left.join('').length * m + right.join('').length * n;
        if (cost <= budget.similarity) {
          budget.similarity -= cost;
          score = similarity(left, right);
        }
      }
      const width = m + 1;
      const dp = new Uint32Array((n + 1) * width);
      // 일치 한 건의 점수가 불일치 쌍의 점수 총합보다 크다.
      const weight = (i, j) => a[start + i] === b[start + j] ? 100000 : score ? score(i, j) : 0;
      for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
          const k = i * width + j;
          dp[k] = Math.max(dp[k + 1], dp[k + width], dp[k + width + 1] + weight(i, j));
        }
      }
      let i = 0, j = 0, fromA = 0, fromB = 0;
      while (i < n && j < m) {
        const k = i * width + j, w = weight(i, j);
        if (w && dp[k] === dp[k + width + 1] + w) {
          gap(fromA, fromB, i, j);
          emit([a[start + i]], [b[start + j]], a[start + i] === b[start + j]);
          fromA = ++i;
          fromB = ++j;
        } else if (dp[k] === dp[k + width]) i++;
        else j++;
      }
      gap(fromA, fromB, n, m);
    }
    for (let i = endA, j = endB; i < a.length; i++, j++) emit([a[i]], [b[j]], true);
  }

  function pairRows(base, current, granularity, budget) {
    const pairs = [];
    const pair = (a, b) => {
      for (let i = 0; i < Math.max(a.length, b.length); i++) pairs.push([a[i] || '', b[i] || '']);
    };
    // 긴 원문은 그대로 보존하되 지나치게 많은 DOM 행과 문자 비교를 피한다.
    const fallback = () => {
      budget.coarse = base !== current;
      return [[base, current]];
    };
    if (base.length + current.length > 120000) return fallback();
    const a = lines(base), b = lines(current);
    if (a.length + b.length > 4000) return fallback();
    if (granularity === 'paragraph') align(a, b, budget, pair, true);
    else {
      align(a, b, budget, (x, y, same) => {
        if (same) return pair(x, y);
        const left = split(sentences, x.join('')), right = split(sentences, y.join(''));
        if (left.length + right.length > 4000) {
          budget.coarse = true;
          return pair(x, y);
        }
        align(left, right, budget, pair, true);
      });
    }
    if (pairs.length > 4000) return fallback();
    // 문단 끝에 문장을 덧붙이면 앞 문장의 개행이 추가 문장 뒤로 옮겨 간다.
    // 사이 공백을 각 추가 문장에 붙여야 한 문장만 빼도 나머지가 붙지 않는다.
    for (let i = 0; i + 1 < pairs.length; i++) {
      const row = pairs[i], next = pairs[i + 1];
      if (!row[0] || !row[1] || (next[0] && next[1])) continue;
      const added = next[0] ? 0 : 1, other = 1 - added;
      const separator = row[other].slice(row[other].trimEnd().length);
      if (row[added].slice(row[added].trimEnd().length) === separator) continue;
      let end = i + 1;
      while (end + 1 < pairs.length && !pairs[end + 1][other]) end++;
      if (!pairs[end][added].endsWith(separator)) continue;
      for (let j = end; j > i; j--) {
        const prev = pairs[j - 1][added];
        pairs[j - 1][added] = prev.trimEnd();
        pairs[j][added] = prev.slice(pairs[j - 1][added].length) + pairs[j][added];
      }
      row[other] = row[other].trimEnd();
      pairs[end][other] = separator;
      i = end - 1;
    }
    return pairs;
  }

  function side(text, start) {
    return { text, start, end: start + text.length, parts: [] };
  }

  function append(parts, type, text) {
    if (!text) return;
    const prev = parts[parts.length - 1];
    if (prev && prev.type === type) prev.text += text;
    else parts.push({ type, text });
  }

  function highlight(left, right, budget, spans) {
    let x = left.start, y = right.start;
    function add(a, b) {
      const same = a === b;
      append(left.parts, same ? 'equal' : 'delete', a);
      append(right.parts, same ? 'equal' : 'insert', b);
      const last = spans[spans.length - 1];
      if (last && last.same && same) {
        last.left.end += a.length;
        last.right.end += b.length;
      } else {
        spans.push({ same, left: { start: x, end: x + a.length }, right: { start: y, end: y + b.length } });
      }
      x += a.length;
      y += b.length;
    }
    const a = left.text, b = right.text;
    if (a === b || !a || !b) return add(a, b);
    if (a.length + b.length > 40000) {
      budget.coarse = true;
      return add(a, b);
    }
    align(words(a), words(b), budget, (u, v, same) => {
      const s = u.join(''), t = v.join('');
      if (same || !s || !t) return add(s, t);
      // 조사나 어미 한 글자만 바뀐 경우에도 한글 자모와 결합 이모지는 쪼개지 않는다.
      align(split(letters, s), split(letters, t), budget, (p, q) => add(p.join(''), q.join('')));
    });
  }

  // 같은 원문 위치에 삽입 구간이 있으면 before는 시작, after는 끝으로 매핑한다.
  function mapOffset(spans, from, offset, affinity) {
    if (from !== 'left' && from !== 'right') throw new RangeError('left 또는 right가 필요합니다.');
    if (!Number.isFinite(offset)) throw new TypeError('위치는 숫자여야 합니다.');
    if (affinity !== 'before' && affinity !== 'after') throw new RangeError('before 또는 after가 필요합니다.');
    const to = from === 'left' ? 'right' : 'left';
    const pos = Math.max(0, Math.trunc(offset));
    let lo = 0, hi = spans.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1, end = spans[mid][from].end;
      if (end < pos || (end === pos && affinity === 'after')) lo = mid + 1;
      else hi = mid;
    }
    if (lo === spans.length) return spans.length ? spans[lo - 1][to].end : 0;
    const src = spans[lo][from], dst = spans[lo][to];
    if (src.end === src.start) return dst.start;
    return dst.start + Math.round((pos - src.start) * (dst.end - dst.start) / (src.end - src.start));
  }

  /**
   * 기준본과 현재 글을 줄바꿈까지 그대로 비교한다. 모든 위치는 textarea와 같은
   * UTF-16 인덱스이며 end는 미포함이다. 양쪽 rows의 text를 각각 이어 붙이면
   * 입력과 같다. changes[id]는 변경 행 하나, mapOffset('left', n)은 오른쪽 위치다.
   * coarse가 참이면 연산량 제한으로 일부 구간을 더 크게 묶었다.
   */
  function compare(base, current, { granularity = 'sentence' } = {}) {
    if (typeof base !== 'string' || typeof current !== 'string') throw new TypeError('원문 문자열이 필요합니다.');
    if (granularity !== 'sentence' && granularity !== 'paragraph') throw new RangeError('지원하지 않는 비교 단위입니다.');
    const budget = { cells: 1000000, similarity: 1500000, coarse: false };
    const rows = [], changes = [], spans = [];
    let x = 0, y = 0;
    for (const [a, b] of pairRows(base, current, granularity, budget)) {
      const left = side(a, x), right = side(b, y);
      const type = a === b ? 'equal' : !a ? 'insert' : !b ? 'delete' : 'replace';
      const changeId = type === 'equal' ? null : changes.length;
      if (changeId !== null) changes.push({ id: changeId, rowIndex: rows.length, type, left, right });
      rows.push({ changeId, type, left, right });
      highlight(left, right, budget, spans);
      x = left.end;
      y = right.end;
    }
    return {
      base, current, granularity, rows, changes, coarse: budget.coarse,
      mapOffset: (from, offset, affinity = 'after') => mapOffset(spans, from, offset, affinity),
    };
  }

  function getChange(result, id) {
    if (!Number.isInteger(id) || !result.changes[id]) throw new RangeError('변경 구간을 찾을 수 없습니다.');
    return result.changes[id];
  }

  function applyChange(result, id) {
    const { left, right } = getChange(result, id);
    return result.current.slice(0, right.start) + left.text + result.current.slice(right.end);
  }

  /**
   * 예: const s = JasoCompare.createSession(지난제출본, 수정본);
   * s.active가 가리키는 왼쪽 문장만 s.apply()로 오른쪽에 반영한다.
   * apply/undo 후에는 s.result와 행 번호가 갱신된다. 외부 편집으로 setCurrent를
   * 호출하면 이전 편집에 대한 실행 취소 기록을 비운다. 저장은 호출자가 담당한다.
   */
  function createSession(base, current, options) {
    let result = compare(base, current, options);
    let activeId = result.changes.length ? 0 : null;
    const history = [];
    const active = () => result.changes[activeId] || null;
    function reset(a, b, granularity, offset = 0) {
      result = compare(a, b, { granularity });
      const index = result.changes.findIndex(c => c.right.start >= offset || c.right.end > offset);
      activeId = index >= 0 ? index : result.changes.length ? result.changes.length - 1 : null;
      return result;
    }
    function move(step) {
      const n = result.changes.length;
      if (n) activeId = (activeId + step + n) % n;
      return active();
    }
    return {
      get result() { return result; },
      get activeId() { return activeId; },
      get active() { return active(); },
      get canUndo() { return history.length > 0; },
      next: () => move(1),
      prev: () => move(-1),
      select(id) {
        activeId = getChange(result, id).id;
        return active();
      },
      apply(id = activeId) {
        if (id === null && !active()) return result.current;
        const { right, left } = getChange(result, id);
        const next = applyChange(result, id);
        history.push({ text: result.current, offset: right.start });
        if (history.length > 50) history.shift();
        return reset(result.base, next, result.granularity, right.start + left.text.length).current;
      },
      undo() {
        const previous = history.pop();
        if (previous) reset(result.base, previous.text, result.granularity, previous.offset);
        return result.current;
      },
      setBase(text) { return reset(text, result.current, result.granularity); },
      setCurrent(text) {
        if (text !== result.current) {
          reset(result.base, text, result.granularity, active()?.right.start);
          history.length = 0;
        }
        return result;
      },
      setGranularity(mode) { return reset(result.base, result.current, mode, active()?.right.start); },
    };
  }

  const api = { compare, applyChange, createSession };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else globalThis.JasoCompare = api;
})();

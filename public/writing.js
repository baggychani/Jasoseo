'use strict';

// 편집기·서버·테스트가 공유하는 작성 규칙.
const JasoWriting = (() => {
  const Q_STATUS = { draft: '초안', revise: '퇴고 중', done: '완료' };
  const isSubmitted = p => ['submitted', 'passed', 'failed'].includes(p.status);
  const qEmpty = q => !String(q.content || '').trim();
  // 이전 버전은 본문 입력·복원 때만 문항의 수정 시각을 기록했다.
  const hasWritten = q => !qEmpty(q) || (q.hasWritten ?? (q.updatedAt > 0));

  // q.status는 작성 중에 선택한 단계다. 제출을 취소하면 그 단계를 다시 사용한다.
  function questionState(p, q) {
    if (isSubmitted(p)) return { key: 'done', label: Q_STATUS.done, editable: false };
    if (qEmpty(q)) return hasWritten(q)
      ? { key: 'cleared', label: '본문 없음', editable: false }
      : { key: 'empty', label: '작성 전', editable: false };
    const key = Object.hasOwn(Q_STATUS, q.status) ? q.status : 'draft';
    return { key, label: Q_STATUS[key], editable: true };
  }

  // 삭제를 취소해 같은 글로 돌아오는 경우에만 이전 단계를 되살린다.
  // 실행 취소용 본문은 해당 편집 세션에서만 참조하고 지원서에는 저장하지 않는다.
  const cleared = new WeakMap();
  function setAnswer(q, content, inputType) {
    const empty = !content.trim();
    q.hasWritten = !empty || hasWritten(q);
    if (empty && !qEmpty(q) && q.status !== 'draft') {
      cleared.set(q, { content: q.content, status: q.status });
    }
    if (empty) {
      q.status = 'draft';
    } else if (qEmpty(q)) {
      const last = cleared.get(q);
      const undo = inputType === 'historyUndo' || inputType === 'historyRedo';
      q.status = undo && last?.content === content ? last.status : 'draft';
      cleared.delete(q);
    }
    q.content = content;
    q.updatedAt = Date.now();
  }

  // 편집기와 사이트별 계산법 확인에 같은 바이트 계산을 사용한다.
  function byteLen(text, enc = 'utf8', nl = 1) {
    let b = 0;
    for (const ch of String(text || '').replace(/\r\n?/g, '\n')) {
      if (ch === '\n') { b += Number(nl) || 1; continue; }
      const c = ch.codePointAt(0);
      if (enc === 'euckr') b += c < 0x80 ? 1 : 2;
      else b += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
    }
    return b;
  }

  const byteSamples = ['고양이가 식빵을 구워요.', '따끈따끈!\n한 조각 드릴까요?'];
  function detectByteRule(counts) {
    if (counts.length !== byteSamples.length || counts.some(n => !Number.isInteger(n) || n <= 0)) return null;
    const matches = [];
    for (const enc of ['utf8', 'euckr']) {
      for (const nl of [1, 2]) {
        if (byteSamples.every((s, i) => byteLen(s, enc, nl) === counts[i])) matches.push({ enc, nl });
      }
    }
    return matches.length === 1 ? matches[0] : null;
  }

  function parseQuestions(text) {
    const lines = String(text || '').split(/\r\n?|\n/).map(l => l.trim()).filter(Boolean);
    const heading = /^\[?\s*(?:Q\.?|문항|질문)?\s*\d{1,2}\s*(?:번\s*[.)\]:：]?|[.)\]:：])\s*(.*)$/i;
    const qs = [];
    let cur;
    for (const line of lines) {
      const match = line.match(heading) || line.match(/^(?:Q\.?|문항|질문)\s*\d{1,2}(?:\s+|$)(.*)$/i)
        || line.match(/^[①-⑳]\s*(.*)$/);
      if (match) {
        cur = { title: match[1].trim(), prompt: '' };
        qs.push(cur);
      } else if (cur) {
        if (!cur.title) cur.title = line;
        else cur.prompt += (cur.prompt ? '\n' : '') + line;
      }
    }
    if (!qs.length) {
      for (const line of lines) {
        if (qs.length && /^[([]?\s*(?:(?:최소|최대)\s*:?\s*\d|공백\s*(?:포함|제외)|\d[\d,]*\s*(?:글?자|바이트|bytes?))/i.test(line)) {
          const last = qs.at(-1);
          last.prompt += (last.prompt ? '\n' : '') + line;
        } else qs.push({ title: line, prompt: '' });
      }
    }
    return qs.filter(q => q.title);
  }

  function parseLimit(text, defaults) {
    const limit = { ...defaults };
    const s = text.normalize('NFKC').replace(/(\d),(?=\d{3}(?!\d))/g, '$1').replace(/\s+/g, ' ')
      // 환산 안내의 숫자를 최소·최대 분량으로 오인하지 않는다.
      .replace(/(?<!\d)1\s*글?자\s*(?:당|는|[=:])?\s*[1-4]\s*(?:바이트|bytes?)/gi, ' ');
    const range = s.match(/(\d+)\s*(글?자|바이트|bytes?)?\s*(?:[~∼–—-]|부터|에서)\s*(\d+)\s*(글?자|바이트|bytes?)/i);
    let min, max, suffix;
    if (range) {
      min = +range[1]; max = +range[3]; suffix = range[4];
    } else {
      const amounts = s.matchAll(/(?:(최소|최대)\s*:?\s*)?(\d+)\s*(글?자(?!격|기|료)|바이트|bytes?)\s*(이상|이내|이하|미만|초과|까지)?/gi);
      for (const [, prefix, amount, unit, bound] of amounts) {
        if (!prefix && !bound && amount.length === 1) continue; // 한글 1자 = 3바이트 등
        if (suffix && suffix.endsWith('자') !== unit.endsWith('자')) continue;
        suffix = unit;
        if (bound === '이상' || bound === '초과' || prefix === '최소') min = +amount + (bound === '초과' ? 1 : 0);
        else if (prefix || bound || max == null) max = +amount - (bound === '미만' ? 1 : 0);
      }
    }
    const spaces = s.match(/(?:공백|띄어쓰기|스페이스)\s*(?:을|를|:)?\s*(미포함|불포함|제외|포함)/);
    if (!suffix) {
      if (spaces && defaults.unit.startsWith('chars')) limit.unit = spaces[1] === '포함' ? 'chars' : 'charsNoSpace';
      return limit;
    }
    limit.unit = !suffix.endsWith('자') ? 'bytes' : spaces ? (spaces[1] === '포함' ? 'chars' : 'charsNoSpace')
      : defaults.unit === 'charsNoSpace' ? 'charsNoSpace' : 'chars';
    limit.min = min ?? (limit.unit === defaults.unit && defaults.min <= max ? defaults.min : 0);
    limit.max = max ?? 0;
    return limit;
  }

  // 브라우저가 한글 조합 등 여러 입력을 한 번에 취소할 수 있다. 같은 본문으로
  // 되돌아갈 때만 당시 위치를 사용한다. 삭제한 인용문을 다른 곳에서 찾지 않는다.
  const commentHistory = new WeakMap();
  function rememberRanges(q, after, inputType) {
    let history = commentHistory.get(q);
    if (!history) commentHistory.set(q, history = { undo: [], redo: [] });
    const snapshot = {
      text: q.content,
      ranges: new Map(q.comments.map(c => [c, [c.start, c.quote, c.originalQuote]])),
    };
    const stack = inputType === 'historyUndo' ? history.undo : inputType === 'historyRedo' ? history.redo : null;
    const index = stack?.findLastIndex(x => x.text === after);
    if (index >= 0) {
      const [target, ...steps] = stack.splice(index);
      const other = stack === history.undo ? history.redo : history.undo;
      other.push(snapshot, ...steps.reverse());
      return target.ranges;
    }
    history.redo.length = 0;
    history.undo.push(snapshot);
    if (history.undo.length > 48) history.undo.shift();
  }

  function setRange(c, start, quote, original) {
    c.start = start;
    c.quote = quote;
    if (original && original !== quote) c.originalQuote = original;
    else delete c.originalQuote;
  }

  // textarea와 같은 UTF-16 범위. 반복된 구절은 입력 전 선택 영역과 삭제 방향이 기준이다.
  function moveComments(q, after, selection) {
    const before = q.content;
    if (!q.comments?.length || before === after) return;
    let { start, end, inputType = '' } = selection || {};
    const restored = rememberRanges(q, after, inputType);
    const delta = after.length - before.length;
    if (start === end && delta < 0) {
      if (inputType.endsWith('Backward')) start += delta;
      if (inputType.endsWith('Forward')) end -= delta;
    }
    if (!(start >= 0 && end <= before.length && end + delta >= start &&
      after.startsWith(before.slice(0, start)) && after.endsWith(before.slice(end)))) {
      // 조합 중에는 직전 음절이 다시 쓰여 실제 변경 범위가 커서와 다를 수 있다.
      start = 0;
      end = before.length;
      while (start < before.length && before[start] === after[start]) start++;
      while (end > start && end + delta > start && before[end - 1] === after[end + delta - 1]) end--;
    }
    for (const c of q.comments) {
      const old = restored?.get(c);
      if (old) { setRange(c, ...old); continue; }
      if (c.start < 0) continue;
      const a = c.start, b = a + c.quote.length;
      if (!before.startsWith(c.quote, a)) { c.start = -1; continue; }
      // 끝에서 지운 글자를 다시 입력하면 원래 범위로 돌아간다.
      if (start === end && (start === a || start === b) && c.originalQuote?.length === c.quote.length + delta &&
          after.startsWith(c.originalQuote, a)) {
        setRange(c, a, c.originalQuote);
        continue;
      }
      if (end <= a) { c.start += delta; continue; }
      if (start >= b) continue;
      const composing = inputType === 'insertCompositionText' && c.quote.length === 1 && start === a && end === b && end + delta > start;
      if (start > a || end < b || composing) {
        // 범위 안에서 쓴 글은 포함하고, 경계를 넘어선 교체는 남아 있는 쪽만 유지한다.
        const from = start < a ? end + delta : a;
        const to = end > b ? start : b + delta;
        setRange(c, from, after.slice(from, to), c.originalQuote || c.quote);
        continue;
      }
      // 전체 붙여넣기에서도 양쪽에 한 번씩만 나오는 인용문은 계속 추적한다.
      // 중복 문구나 사라진 범위는 임의로 연결하지 않고 원래 인용문을 남긴다.
      const found = after.indexOf(c.quote);
      c.start = found >= 0 && before.indexOf(c.quote) === c.start && before.lastIndexOf(c.quote) === c.start &&
        after.lastIndexOf(c.quote) === found ? found : -1;
    }
  }
  return { Q_STATUS, isSubmitted, qEmpty, hasWritten, questionState, setAnswer,
    parseLimit, parseQuestions, byteLen, byteSamples, detectByteRule, moveComments };
})();

if (typeof module !== 'undefined') module.exports = JasoWriting;

'use strict';

// .jasoseo 한 건에는 양식과 선택한 답변·링크만 담는다. 백업·보관본과는 별개다.
const JasoseoFile = (() => {
  const deadline = typeof module === 'undefined' ? JasoDeadline : require('./deadline');
  const MAX_BYTES = 5 * 1024 * 1024;
  const MAX_QUESTIONS = 500;
  const defaults = { unit: 'bytes', min: 0, max: 1000, enc: 'utf8', nl: 1 };

  function checkSize(text) {
    if (text.length > MAX_BYTES || new TextEncoder().encode(text).length > MAX_BYTES) {
      throw new Error('지원서 파일은 5MB까지 사용할 수 있습니다.');
    }
  }

  function fields(value, allowed, label) {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        Object.keys(value).some(key => !allowed.includes(key))) {
      throw new Error(`${label} 형식이 올바르지 않습니다.`);
    }
  }

  function text(value, label, max = MAX_BYTES) {
    if (typeof value !== 'string' || value.includes('\0')) throw new Error(`${label} 형식이 올바르지 않습니다.`);
    if (value.length > max) throw new Error(`${label} 길이가 너무 깁니다.`);
  }

  function checkLink(value) {
    text(value, '지원 페이지 링크', 16384);
    let url;
    try { url = new URL(value); } catch { /* 아래에서 같은 안내를 표시한다. */ }
    if (!url || !/^https?:\/\/[^/\\\s]/i.test(value) || /[\s\\\x00-\x1f]/.test(value) || url.username || url.password) {
      throw new Error('지원 페이지 링크는 로그인 정보가 없는 http 또는 https 주소만 사용할 수 있습니다.');
    }
  }

  function checkLimit(limit, label) {
    fields(limit, ['unit', 'min', 'max', 'enc', 'nl'], label);
    const { unit, min, max, enc, nl } = limit;
    if (!['bytes', 'chars', 'charsNoSpace', 'none'].includes(unit) ||
        !['utf8', 'euckr'].includes(enc) || ![1, 2].includes(nl) ||
        !Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 0 || max < 0 ||
        (max > 0 && min > max) || (unit === 'none' && (min || max))) {
      throw new Error(`${label}을 확인해 주세요.`);
    }
  }

  function checkQuestions(questions) {
    if (!Array.isArray(questions)) throw new Error('문항 목록 형식이 올바르지 않습니다.');
    if (questions.length > MAX_QUESTIONS) throw new Error(`지원서 한 건에 문항을 ${MAX_QUESTIONS}개까지 담을 수 있습니다.`);
  }

  function validate(file) {
    if (file?.format !== 'jasoseo') throw new Error('자소서랍에서 내보낸 지원서 파일(.jasoseo)을 선택해 주세요.');
    if (file.version !== 1) throw new Error('지원하지 않는 지원서 파일 버전입니다.');
    fields(file, ['format', 'version', 'answers', 'project'], '지원서 파일');
    if (typeof file.answers !== 'boolean') throw new Error('답변 포함 여부를 확인할 수 없습니다.');
    const p = file.project;
    fields(p, ['name', 'role', 'deadline', 'url', 'defaultLimit', 'questions'], '지원 정보');
    text(p.name, '기관·회사명', 1024);
    if (!p.name.trim()) throw new Error('기관·회사명을 입력해 주세요.');
    text(p.role, '지원 직종·분야', 1024);
    if (!deadline.isValid(p.deadline)) throw new Error('마감 날짜와 시간을 확인해 주세요.');
    if (Object.hasOwn(p, 'url')) checkLink(p.url);
    checkLimit(p.defaultLimit, '기본 분량 기준');
    checkQuestions(p.questions);
    const keys = ['title', 'prompt', 'limit'];
    if (file.answers) keys.push('content');
    for (const [i, q] of p.questions.entries()) {
      const label = `${i + 1}번 문항`;
      fields(q, keys, label);
      text(q.title, label + ' 제목', 16384);
      text(q.prompt, label + ' 질문 원문');
      checkLimit(q.limit, label + ' 분량 기준');
      if (file.answers) text(q.content, label + ' 답변');
    }
    return file;
  }

  // 예전 지원서의 빠진 설정은 편집기와 같이 기본값을 상속한다.
  function copyLimit(source, base = defaults) {
    const { unit = base.unit, min = base.min, max = base.max, enc = base.enc, nl = base.nl } = source ?? {};
    return { unit, min: unit === 'none' ? 0 : min, max: unit === 'none' ? 0 : max, enc, nl };
  }

  // 분량의 최소가 최대보다 크면 기준으로 쓸 수 없으므로 최대만 남긴다.
  function usableLimit(limit) {
    return limit.max > 0 && limit.min > limit.max ? { ...limit, min: 0 } : limit;
  }

  // 예전에 잘못 저장된 값 때문에 내 지원서를 꺼내지 못하는 일이 없게, 내보낼 때 빼는 항목을 알린다.
  function repairs(p) {
    const base = copyLimit(p.defaultLimit);
    const limits = [base, ...p.questions.map(q => copyLimit(q.limit, base))];
    return {
      deadline: !deadline.isValid(p.deadline ?? ''),
      limit: limits.some(limit => usableLimit(limit) !== limit),
    };
  }

  function pack(p, { answers = false, link = false, limits = true } = {}) {
    checkQuestions(p?.questions);
    // v1과 호환되도록 분량을 뺀 양식은 전체와 각 문항을 모두 '제한 없음'으로 저장한다.
    const defaultLimit = limits ? copyLimit(p.defaultLimit) : copyLimit({ unit: 'none' });
    const due = p.deadline ?? '';
    const project = {
      name: p.name, role: p.role ?? '', deadline: deadline.isValid(due) ? due : '',
      ...(link === true && p.url ? { url: p.url } : {}),
      defaultLimit: usableLimit(defaultLimit),
      questions: p.questions.map(q => ({
        title: q.title ?? '', prompt: q.prompt ?? '', limit: usableLimit(copyLimit(limits ? q.limit : null, defaultLimit)),
        ...(answers === true ? { content: q.content ?? '' } : {}),
      })),
    };
    const file = validate({ format: 'jasoseo', version: 1, answers, project });
    checkSize(JSON.stringify(file, null, 2));
    return file;
  }

  function parse(source) {
    if (typeof source !== 'string') throw new Error('지원서 파일을 읽을 수 없습니다.');
    checkSize(source);
    let file;
    try { file = JSON.parse(source.replace(/^\uFEFF/, '')); }
    catch { throw new Error('지원서 파일을 읽을 수 없습니다. .jasoseo 파일을 확인해 주세요.'); }
    return validate(file);
  }

  // 가져올 때도 답변과 링크는 별도로 선택한다. 새 ID와 시각은 서버가 부여한다.
  function toProject(file, { answers = false, link = false } = {}) {
    const p = validate(file).project;
    return {
      name: p.name, role: p.role, deadline: p.deadline, url: link === true ? p.url ?? '' : '',
      defaultLimit: copyLimit(p.defaultLimit), status: 'writing', pinned: false, memo: '', memoRich: null,
      questions: p.questions.map(q => ({
        title: q.title, prompt: q.prompt, limit: copyLimit(q.limit),
        content: answers === true && file.answers ? q.content : '',
        status: 'draft', memo: '', memoRich: null, comments: [], materialIds: [],
      })),
    };
  }

  return { MAX_BYTES, pack, repairs, parse, toProject };
})();

if (typeof module !== 'undefined') module.exports = JasoseoFile;

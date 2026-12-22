'use strict';

// 화면과 로컬 PDF에서 같은 양식을 사용한다. 외부 파일의 문자열은 텍스트로만 출력한다.
const TransferDocument = (() => {
  const escape = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  const calendar = '<svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><rect x="2.4" y="4" width="15.2" height="14" rx="2"/><path d="M2.5 8h15M6 2v4m8-4v4"/></svg>';
  const n = v => Number(v).toLocaleString('ko-KR');

  function dateLabel(value) {
    if (!value) return '';
    const [date, time] = value.split('T');
    return date.replaceAll('-', '. ') + '.' + (time ? ' ' + time : '') + ' 마감';
  }

  function rule({ min, max, unit, enc, nl }) {
    if (unit === 'none') return '제한 없음';
    const type = unit === 'bytes' ? '바이트' : '자';
    const count = min && max ? `${n(min)}~${n(max)}${type}` : max ? `${n(max)}${type} 이내`
      : min ? `${n(min)}${type} 이상` : '제한 없음';
    if (unit === 'bytes') return count + ` · 한글 ${enc === 'euckr' ? 2 : 3}B · 줄바꿈 ${n(nl)}B`;
    return count + (unit === 'charsNoSpace' ? ' · 공백 제외' : ' · 공백 포함');
  }

  function html({ project: p, answers }) {
    return `<article class="xfer-paper">
      <header class="xfer-title">
        <h2>${escape(p.name)}</h2>
        ${p.role ? `<p>${escape(p.role)}</p>` : ''}
        ${p.deadline ? `<div>${calendar}${escape(dateLabel(p.deadline))}</div>` : ''}
        ${p.url ? `<div class="xfer-url">지원 페이지 · ${escape(p.url)}</div>` : ''}
      </header>
      ${p.questions.map((q, i) => `<section class="xfer-question">
        <div class="xfer-intro">
          <span class="xfer-index">${String(i + 1).padStart(2, '0')}</span>
          <div class="xfer-subject">
            <h3>${escape(q.title || '제목 없음')}</h3>
            <span>${escape(rule(q.limit))}</span>
          </div>
          ${q.prompt ? `<p class="xfer-prompt">${escape(q.prompt)}</p>` : ''}
        </div>
        ${answers && q.content ? `<div class="xfer-answer">${escape(q.content)}</div>`
          : '<div class="xfer-lines" aria-label="빈 답변"><i></i><i></i><i></i><i></i></div>'}
      </section>`).join('')}
    </article>`;
  }

  function text({ project: p, answers }, stamp, measure) {
    const lines = [[p.name, p.role].filter(Boolean).join(' — '), stamp];
    if (p.deadline) lines.push(dateLabel(p.deadline));
    if (p.url) lines.push(p.url);
    lines.push('', '기본 분량 · ' + rule(p.defaultLimit));
    p.questions.forEach((q, i) => {
      lines.push('', '='.repeat(40), `${i + 1}. ${q.title || '제목 없음'}`);
      if (q.prompt) lines.push(q.prompt);
      const used = answers ? `작성 ${n(measure(q.content, q.limit))}${q.limit.unit === 'bytes' ? '바이트' : '자'} · ` : '';
      lines.push('(' + used + rule(q.limit) + ')');
      if (answers) lines.push('', q.content || '');
    });
    return lines.join('\n').replace(/\r\n?|\n/g, '\r\n');
  }

  return { html, text, rule };
})();

if (typeof module !== 'undefined') module.exports = TransferDocument;

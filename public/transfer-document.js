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

  function html({ project: p, answers }, { limits = true, lines = true } = {}) {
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
            ${limits ? '<span>' + escape(rule(q.limit)) + '</span>' : ''}
          </div>
          ${q.prompt ? `<p class="xfer-prompt">${escape(q.prompt)}</p>` : ''}
        </div>
        ${answers && q.content.trim() ? `<div class="xfer-answer">${escape(q.content)}</div>`
          : lines ? '<div class="xfer-lines" aria-label="빈 답변"><i></i><i></i><i></i><i></i></div>' : ''}
      </section>`).join('')}
    </article>`;
  }

  function text({ project: p, answers }, stamp, measure, { limits = true } = {}) {
    const lines = [[p.name, p.role].filter(Boolean).join(' — '), stamp];
    if (p.deadline) lines.push(dateLabel(p.deadline));
    if (p.url) lines.push(p.url);
    if (limits) lines.push('', '기본 분량 · ' + rule(p.defaultLimit));
    p.questions.forEach((q, i) => {
      lines.push('', '='.repeat(40), `${i + 1}. ${q.title || '제목 없음'}`);
      if (q.prompt) lines.push(q.prompt);
      if (limits) {
        const used = answers ? `작성 ${n(measure(q.content, q.limit))}${q.limit.unit === 'bytes' ? '바이트' : '자'} · ` : '';
        lines.push('(' + used + rule(q.limit) + ')');
      }
      if (answers) lines.push('', q.content || '');
    });
    return lines.join('\n').replace(/\r\n?|\n/g, '\r\n');
  }

  // 날짜·버전·확장자를 유지하고 Windows에서 쓸 수 없는 문자를 정리한다.
  function filename({ project: p, answers }, format, date, version) {
    const clean = value => [...(value || '').normalize('NFC')
      .replace(/[\\/:*?"<>|\u0000-\u001f\u202a-\u202e\u2066-\u2069]+/g, ' ')
      .replace(/\s+/g, ' ').trim().replace(/^[. ]+|[. ]+$/g, '')].slice(0, 32).join('').trim();
    const company = clean(p.name) || '지원서', role = clean(p.role);
    const name = role && role !== company ? company + '_' + role : company;
    const prefix = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(name) ? '지원서_' : '';
    return prefix + [name, answers ? '답변포함' : '양식', date, version].filter(Boolean).join('_') + '.' + format;
  }

  const pageNumbers = '@page { @bottom-center { content: counter(page) " / " counter(pages); font: 9pt "Pretendard Variable", sans-serif; color: #51545d; } }';
  return { html, text, rule, filename, pageNumbers };
})();

if (typeof module !== 'undefined') module.exports = TransferDocument;

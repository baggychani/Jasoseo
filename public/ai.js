// 오른쪽 패널 ChatGPT 탭 (DailyLanguages ai.js를 자소서용으로 옮김)
// - 로그인 토큰은 서버(chatgpt.js)에만. 화면은 문맥(지금 문항·본문·메모·소재)과 대화만 만들어 보냄
// - 대화는 지원서마다 이 브라우저(localStorage)에 보관. 문맥은 지원서 전체
// app.js 다음에 읽힘 (S, $, $$, esc, fmt, api, toast, store, curProject, curQuestion, measure, limitText, UNIT_LABEL, MAT_FIELDS, renderTabBody 사용)
'use strict';

const AI = { connected: false, name: null, email: null, model: null, usageUrl: 'https://chatgpt.com/settings/usage' };
const AI_P = { key: null, msgs: [], busy: null, sel: null, draft: '', models: null, modelErr: '' };
const GPT_MARK = '<svg class="gpt-mark" viewBox="0 0 16 16" aria-hidden="true"><path d="M6.5 1.8l1.1 3.1 3.1 1.1-3.1 1.1-1.1 3.1-1.1-3.1-3.1-1.1 3.1-1.1zM12 9.2l.6 1.7 1.7.6-1.7.6-.6 1.7-.6-1.7-1.7-.6 1.7-.6z" fill="currentColor"/></svg>';
const AI_MAX_KEEP = 80, AI_MAX_SEND = 40;

const aiTabOpen = () => S.prefs.tab === 'ai' && !S.prefs.sideHidden && !!$('#tab-body');
const aiRedraw = () => { if (aiTabOpen()) renderTabBody(); };

async function loadAI() {
  try {
    const r = await fetch('/api/ai');
    if (r.ok) Object.assign(AI, await r.json());
  } catch { /* noop */ }
  if (!AI.connected) AI_P.models = null;
  aiRedraw();
}

// ── 로그인: 서버가 Chrome(없으면 Edge·기본 브라우저)으로 OpenAI 로그인 화면을 엶
// 다른 브라우저라 알림이 안 올 수 있으니 끝날 때까지 상태를 살핌. 서버가 못 열면 새 창 → 그것도 막히면 이 창에서 다녀옴
let aiLoggingIn = false, aiLoginWatch = 0;
async function aiLogin() {
  let r;
  try { r = await api('POST', '/ai/login', { open: true }); } catch (e) { toast(e.message || '로그인 화면을 열지 못했어요', 'error'); return; }
  aiLoggingIn = true;
  clearInterval(aiLoginWatch);
  const end = Date.now() + 10 * 60 * 1000;
  aiLoginWatch = setInterval(async () => {
    if (Date.now() > end) { aiLoggingIn = false; clearInterval(aiLoginWatch); return; }
    try {
      const s = await (await fetch('/api/ai')).json();
      if (s.connected) { clearInterval(aiLoginWatch); aiLoggingIn = false; loadAI(); }
    } catch { /* noop */ }
  }, 2000);
  if (r.opened) { toast(`${r.opened}에서 ChatGPT 로그인 창을 열었어요`); return; }
  const w = window.open(r.url, '_blank');
  if (w) { try { w.opener = null; } catch { /* noop */ } return; }
  try { sessionStorage.setItem('js-ai-inplace', '1'); } catch { /* noop */ }
  location.assign(r.url);
}
try { new BroadcastChannel('js-ai').onmessage = () => { aiLoggingIn = false; loadAI(); }; } catch { /* noop */ }
window.addEventListener('focus', () => { if (aiLoggingIn) loadAI(); });

async function aiLogout() {
  if (!confirm('ChatGPT 연결을 끊을까요? 다시 쓰려면 로그인해야 해요.')) return;
  try { Object.assign(AI, await api('POST', '/ai/logout', {})); } catch { /* noop */ }
  AI_P.models = null;
  aiRedraw();
}

async function aiLoadModels() {
  if (AI_P.models || AI_P.modelErr === 'loading') return;
  AI_P.modelErr = 'loading';
  try {
    const r = await fetch('/api/ai/models');
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || '모델 목록을 못 불러왔어요');
    const j = await r.json();
    AI_P.models = j.models;
    AI.model = j.model;
    AI_P.modelErr = '';
  } catch (e) {
    AI_P.modelErr = e.message;
  }
  const sel = $('#tab-body .ai-model');
  if (sel) sel.outerHTML = aiModelSelect();
}
function aiModelSelect() {
  if (!AI_P.models) return `<select class="ai-model" disabled title="${esc(AI_P.modelErr && AI_P.modelErr !== 'loading' ? AI_P.modelErr : '')}"><option>${AI_P.modelErr && AI_P.modelErr !== 'loading' ? '모델 목록 없음' : '불러오는 중…'}</option></select>`;
  return `<select class="ai-model" data-ai-change="model" title="모델">${AI_P.models.map((m) => `<option value="${esc(m.id)}"${m.id === AI.model ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select>`;
}

// ── 질문 보내기: 답이 오는 대로 onText(지금까지 받은 글자 전체)
class AskError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
async function aiStream(body, onText, signal) {
  let r;
  try {
    r = await fetch('/api/ai/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  } catch {
    if (signal?.aborted) throw new AskError('abort', '멈췄어요.');
    throw new AskError('busy', '앱 서버와 연결이 끊겼어요.');
  }
  if (!r.ok) {
    let msg = '';
    try { msg = (await r.json()).error; } catch { /* noop */ }
    if (r.status === 401) loadAI();
    throw new AskError(r.status === 401 ? 'login' : r.status === 429 ? 'limit' : 'other', msg || '보내지 못했어요.');
  }
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '', text = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let k;
      while ((k = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, k);
        buf = buf.slice(k + 1);
        if (!line.trim()) continue;
        const m = JSON.parse(line);
        if (m.d) { text += m.d; onText(text); }
        else if (m.error) {
          if (m.code === 'login') loadAI();
          throw new AskError(m.code, m.error);
        } else if (m.done) return text;
      }
    }
  } catch (e) {
    if (e instanceof AskError) throw e;
    if (signal?.aborted) throw new AskError('abort', '멈췄어요.');
    throw new AskError('busy', '답을 받는 중에 연결이 끊겼어요.');
  }
  if (signal?.aborted) throw new AskError('abort', '멈췄어요.');
  throw new AskError('busy', '답이 중간에 끊겼어요. 다시 해 주세요.');
}

// ── 문맥: ChatGPT가 매번 받는 지금 지원서·문항 정보
function aiMatText(m) {
  const head = [m.period, m.role, (m.tags || []).map((t) => '#' + t).join(' ')].filter(Boolean).join(' · ');
  const body = [...MAT_FIELDS.map(([k, label]) => (m[k] ? `- ${label}: ${m[k]}` : '')), m.notes ? `- 메모: ${m.notes}` : ''].filter(Boolean).join('\n');
  return `### ${m.title || '제목 없는 소재'}${head ? ` (${head})` : ''}\n${body || '(내용 없음)'}`;
}
function aiLimitLine(L) {
  if (L.unit === 'none') return '분량 제한 없음 (자유 양식)';
  const how = L.unit === 'bytes' ? `바이트 (한글 ${L.enc === 'euckr' ? 2 : 3}바이트, 영문·숫자·공백 1바이트, 줄바꿈 ${L.nl}바이트)` : L.unit === 'chars' ? '글자 수, 공백 포함' : '글자 수, 공백 제외';
  return `${limitText(L)} — ${how}`;
}
function aiInstructions(p, q) {
  const qi = q ? p.questions.indexOf(q) : -1;
  // 지원서 전체에서 연결한 소재 (중복 없이, 어느 문항에 연결했는지 같이)
  const matUse = new Map();
  p.questions.forEach((x, i) => (x.materialIds || []).forEach((id) => {
    const m = S.materials.find((y) => y.id === id);
    if (!m) return;
    if (!matUse.has(m)) matUse.set(m, []);
    matUse.get(m).push(`${i + 1}번`);
  }));
  const qBlock = (x, i) => {
    const L = x.limit, u = UNIT_LABEL[L.unit] || '';
    const mats = (x.materialIds || []).map((id) => S.materials.find((m) => m.id === id)?.title).filter(Boolean);
    return `### ${i + 1}번 ${x.title || '(제목 없음)'}${i === qi ? '  ← 지금 화면에 열린 문항' : ''}
- 질문: ${x.prompt || '(질문 없음)'}
- 분량 기준: ${aiLimitLine(L)}
- 지금 분량: ${fmt(measure(x.content, L))}${u}
- 상태: ${({ draft: '초안', revise: '퇴고 중', done: '완료' })[x.status] || x.status}${mats.length ? `\n- 연결한 소재: ${mats.join(', ')}` : ''}${x.memo ? `\n- 문항 메모 · 개요:\n${x.memo}` : ''}

본문:
${x.content.trim() ? x.content : '(아직 비어 있음)'}`;
  };
  return `너는 한국어 자기소개서 첨삭 코치야. 사용자는 '자소서 작업실' 앱에서 지원서 하나를 쓰고 있고, 아래는 그 지원서 전체(모든 문항·본문·메모·소재)와 지원자의 자격·스펙 목록이야.
- 한국어로 답해. 핵심부터, 짧고 구체적으로. 필요하면 목록으로.
- 사용자의 경험·숫자·사실을 지어내지 마. 근거가 모자라면 무엇을 채워야 하는지 물어봐.
- 상투적인 표현, 과장된 수식, 기계적으로 다듬은 티가 나는 문장은 피하고 사람이 쓴 자연스러운 문장으로.
- 문항마다 분량 기준을 지켜. 글자 수·바이트는 대충 짐작하지 말고, 모르겠으면 앱의 숫자를 보라고 해.
- 지원서 전체를 보고 답해: 문항끼리 같은 경험·문장이 겹치지 않는지, 전체가 한 사람의 일관된 이야기로 읽히는지도 챙겨.
- 문항을 따로 말하지 않으면 "지금 화면에 열린 문항" 이야기로 알아들어. 사용자 질문 끝의 "(보던 문항: …)"은 그 질문을 할 때 열려 있던 문항이야.
- 본문에 바로 쓸 수 있는 문안(문항 전체나 한 문단)을 줄 때는 \`\`\`draft 코드 블록 하나에 문안만 넣어. 앱이 이 블록을 카드로 보여 주고 분량을 세어 줘. 설명은 블록 밖에 써.
- 질문 끝에 "(선택한 부분: …)"이 붙어 있으면 본문에서 그 부분을 골라 놓고 묻는 거야.

## 지원서
- 기관·회사: ${p.name || '(없음)'}
- 지원 직종·분야: ${p.role || '(없음)'}
- 진행 상태: ${P_STATUS[p.status] || p.status}
${p.deadline ? `- 마감: ${p.deadline.replace('T', ' ')}\n` : ''}${p.url ? `- 지원 페이지: ${p.url}\n` : ''}${p.memo ? `\n## 지원서 공통 메모 (기관 정보·인재상 등)\n${p.memo}\n` : ''}
## 문항 (모두 ${p.questions.length}개)${q ? ` — 지금 화면에 열린 문항은 ${qi + 1}번` : ''}

${p.questions.map(qBlock).join('\n\n')}
${matUse.size ? `\n## 이 지원서에 연결한 소재 (사용자의 실제 경험)\n${[...matUse].map(([m, where]) => `${aiMatText(m)}\n- 연결한 문항: ${where.join(', ')}`).join('\n\n')}\n` : ''}${aiSpecsText()}`;
}

// 자격·스펙 목록 (자격증 · 어학 · 수상 · 교육 · 활동 · 학력). 자격·수험 번호는 보내지 않음
function aiSpecsText() {
  const list = (S.specs || []).filter((x) => x.name);
  if (!list.length || typeof specLine !== 'function') return '';
  const order = Object.keys(SPEC_KINDS);
  const sorted = [...list].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || (b.date || '').localeCompare(a.date || ''));
  return `\n## 지원자의 자격·스펙 (앱에 정리해 둔 사실 기록 — 문항에 맞으면 활용하되, 없는 것을 지어내지 마)\n${sorted.map((x) => `- ${specLine(x, { noNumber: true, withKind: true })}`).join('\n')}\n`;
}

// ── 지원서별 대화 (이 브라우저에 보관). 문항을 옮겨 다녀도 같은 대화가 이어짐
const aiKey = (pid) => `ai-chat:${pid}`;
function aiLoadChat(key) { const v = store.get(key, []); return Array.isArray(v) ? v : []; }
function aiSaveChat(key, msgs) {
  const keep = msgs.filter((m) => m.role === 'user' || (m.role === 'assistant' && m.text));
  if (keep.length) store.set(key, keep.slice(-AI_MAX_KEEP));
  else store.del(key);
}
const aiInput = (m) => ({ role: m.role, text: m.text + (m.sel ? `\n\n(선택한 부분: ${m.sel})` : '') + (m.q ? `\n\n(보던 문항: ${m.q})` : '') });

// ── 답 글자 → 화면 (마크다운 일부). 먼저 전부 이스케이프
function aiInline(s) {
  return String(s).split(/(`[^`\n]+`)/).map((part, k) => {
    if (k % 2) return `<code>${esc(part.slice(1, -1))}</code>`;
    return esc(part)
      .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
      .replace(/(^|[^*\w])\*([^*\s][^*\n]*?)\*(?!\w)/g, '$1<i>$2</i>');
  }).join('');
}
function aiMd(src, block) {
  const lines = String(src).replace(/\r/g, '').split('\n');
  const out = [];
  let para = [], list = null, fenceNo = 0;
  const flushPara = () => { if (para.length) out.push(`<p>${para.map(aiInline).join('<br>')}</p>`); para = []; };
  const flushList = () => { if (list) out.push(`<${list.tag}>${list.items.map((x) => `<li>${aiInline(x)}</li>`).join('')}</${list.tag}>`); list = null; };
  const flush = () => { flushPara(); flushList(); };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = line.match(/^\s*```\s*([\w-]*)/);
    if (fence) {
      flush();
      const code = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i]);
      out.push(block?.(fence[1].toLowerCase(), code, fenceNo) ?? `<pre><code>${esc(code.join('\n'))}</code></pre>`);
      fenceNo++;
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      flush();
      const rows = [];
      for (; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]); i++) rows.push(lines[i]);
      i--;
      const cells = (r) => r.trim().slice(1, -1).split('|').map((c) => c.trim());
      const [head, ...rest] = rows.filter((r) => !/^\s*\|[\s:|-]+\|\s*$/.test(r)).map(cells);
      out.push(`<table><thead><tr>${(head || []).map((c) => `<th>${aiInline(c)}</th>`).join('')}</tr></thead><tbody>${rest.map((r) => `<tr>${r.map((c) => `<td>${aiInline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    const h = line.match(/^\s*#{1,6}\s+(.*)$/);
    if (h) { flush(); out.push(`<h4>${aiInline(h[1])}</h4>`); continue; }
    const ul = line.match(/^\s*[-*•]\s+(.*)$/), ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (ul || ol) {
      flushPara();
      const tag = ul ? 'ul' : 'ol';
      if (list && list.tag !== tag) flushList();
      list ||= { tag, items: [] };
      list.items.push((ul || ol)[1]);
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    if (list && /^\s{2,}\S/.test(line)) { list.items[list.items.length - 1] += ' ' + line.trim(); continue; }
    flushList();
    para.push(line);
  }
  flush();
  return out.join('');
}
// 답 속 문안 블록 ```draft → 카드 (분량 + 복사)
function aiDraftCard(lines, n) {
  const text = lines.join('\n').trim();
  if (!text) return null;
  const q = curQuestion();
  let count = '';
  if (q) {
    const L = q.limit, v = measure(text, L), max = L.unit === 'none' ? 0 : Number(L.max) || 0;
    count = `<span class="ai-dcount ${max && v > max ? 'over' : ''}">${fmt(v)}${max ? ` / ${fmt(max)}` : ''}${UNIT_LABEL[L.unit] || ''}</span>`;
  }
  return `<div class="ai-draft"><div class="ai-dtext">${esc(text).replace(/\n/g, '<br>')}</div>
    <div class="ai-dfoot">${count}<span class="grow"></span><button class="btn small" data-ai="copy-draft" data-b="${n}">복사</button></div></div>`;
}
const aiBotHTML = (m) => aiMd(m.text, (lang, lines, n) => (lang === 'draft' ? aiDraftCard(lines, n) : null));
function aiDrafts(text) {
  const out = [], lines = String(text).replace(/\r/g, '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const f = lines[i].match(/^\s*```\s*([\w-]*)/);
    if (!f) continue;
    const body = [];
    for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) body.push(lines[i]);
    out.push({ lang: f[1].toLowerCase(), text: body.join('\n').trim() });
  }
  return out;
}

function aiMsgHTML(m, k) {
  if (m.role === 'user') return `<div class="ai-m me" data-k="${k}"><div class="ai-bub">${esc(m.text).replace(/\n/g, '<br>')}</div>${m.sel ? `<div class="ai-msel">선택: ${esc(m.sel.length > 80 ? m.sel.slice(0, 80) + '…' : m.sel)}</div>` : ''}${m.q ? `<div class="ai-msel">${esc(m.q)}</div>` : ''}</div>`;
  if (m.role === 'error') {
    const act = m.code === 'login' ? '<button class="btn small" data-ai="login">다시 로그인</button>'
      : m.code === 'limit' ? `<a class="btn small" href="${esc(AI.usageUrl)}" target="_blank" rel="noopener">사용량 관리</a>` : '';
    return `<div class="ai-m err" data-k="${k}"><p>${esc(m.text)}</p>${act}</div>`;
  }
  const typing = AI_P.busy && k === AI_P.msgs.length - 1;
  return `<div class="ai-m bot ${typing ? 'typing' : ''}" data-k="${k}"><div class="md">${aiBotHTML(m)}</div><div class="ai-acts"><button class="ai-a" data-ai="copy">복사</button></div></div>`;
}

const AI_SUG_EMPTY = ['이 문항이 묻는 걸 정리해 줘', '다른 문항과 겹치지 않게 이 문항에 쓸 경험을 골라 줘', '연결한 소재로 개요 짜 줘'];
const AI_SUG_BODY = ['이 문항 첨삭해 줘', '문항 의도에 맞게 썼는지 봐 줘', '어색한 문장만 짚어 줘', '분량에 맞게 다듬어 줘'];
const AI_SUG_ALL = ['문항끼리 겹치는 경험·문장 찾아 줘', '지원서 전체를 읽고 약한 문항부터 짚어 줘'];

function aiDrawLog() {
  const log = $('#tab-body .ai-log');
  if (!log) return;
  const q = curQuestion();
  if (AI_P.msgs.length) log.innerHTML = AI_P.msgs.map(aiMsgHTML).join('');
  else {
    const p = curProject();
    const filled = p ? p.questions.filter((x) => x.content.trim()).length : 0;
    const list = [...(!q ? [] : q.content.trim() ? AI_SUG_BODY.filter((s) => q.limit.unit !== 'none' || !s.startsWith('분량')) : AI_SUG_EMPTY), ...(filled >= 2 ? AI_SUG_ALL : [])];
    log.innerHTML = `<div class="ai-empty"><p>이 지원서의 모든 문항·본문·메모·소재를 알고 있어요.${p && q ? ` 지금은 <b>${p.questions.indexOf(q) + 1}번</b> 문항을 보고 있어요.` : ''}</p>
      <div class="ai-sugs">${list.map((s) => `<button class="ai-sug" data-ai="ask">${esc(s)}</button>`).join('')}</div></div>`;
  }
  log.scrollTop = log.scrollHeight;
}
function aiDrawSel() {
  const el = $('#tab-body .ai-sel');
  if (!el) return;
  el.hidden = !AI_P.sel;
  el.querySelector('span').textContent = AI_P.sel ? `선택: ${AI_P.sel.length > 60 ? AI_P.sel.slice(0, 60) + '…' : AI_P.sel}` : '';
}
// 본문에서 고른 부분 → 질문에 붙임 (본문 칸에서 고를 때만 바뀜. 채팅 칸을 눌러도 유지)
function aiReadSel() {
  const ed = $('#ed');
  if (!ed) return;
  const t = ed.value.slice(ed.selectionStart, ed.selectionEnd).trim();
  AI_P.sel = t ? t.slice(0, 4000) : null;
  aiDrawSel();
}
for (const ev of ['mouseup', 'keyup', 'select']) document.addEventListener(ev, (e) => { if (e.target?.id === 'ed') aiReadSel(); }, true);

/** renderTabBody에서 부름 */
function renderAiTab(body) {
  const p = curProject(), q = curQuestion();
  if (!AI.connected) {
    body.innerHTML = `<div class="ai-wrap"><div class="ai-log"><div class="ai-empty ai-login">
      <p><b>ChatGPT 요금제로 바로 묻기</b></p>
      <p>Plus·Pro 계정으로 로그인하면 이 지원서 전체를 알고 있는 ChatGPT와 이야기할 수 있어요. API 키는 필요 없어요.</p>
      <button class="btn gpt" data-ai="login">${GPT_MARK}ChatGPT로 계속하기</button>
      <p class="ai-note">질문할 때 이 지원서의 문항·본문·메모·연결한 소재와 자격·스펙 목록(번호 제외)이 OpenAI로 보내져요. 로그인 정보는 이 컴퓨터에만 저장돼요.</p>
    </div></div></div>`;
    return;
  }
  if (!p) { body.innerHTML = ''; return; }
  const key = aiKey(p.id);
  if (AI_P.key !== key) {
    if (AI_P.busy && AI_P.key) { /* 받는 중인 답은 원래 문항 대화에 계속 저장됨 */ }
    AI_P.key = key;
    AI_P.msgs = aiLoadChat(key);
    AI_P.sel = null;
  }
  body.innerHTML = `<div class="ai-wrap ${AI_P.busy ? 'busy' : ''}">
    <div class="ai-h">
      <span class="ai-who" title="${esc(AI.email || '')}">${GPT_MARK}<b>${esc(AI.name || 'ChatGPT')}</b></span>
      ${aiModelSelect()}
      <span class="grow"></span>
      <button class="icon-btn" data-ai="new" title="새 대화" aria-label="새 대화"><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M8 3.2v9.6M3.2 8h9.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg></button>
      <button class="icon-btn" data-ai="logout" title="연결 끊기" aria-label="연결 끊기"><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 3H4a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h2.5M10 5l3 3-3 3M13 8H6.5"/></svg></button>
    </div>
    <div class="ai-log" aria-live="polite"></div>
    <div class="ai-foot">
      <div class="ai-sel" hidden><span></span><button class="icon-btn" data-ai="unsel" title="선택 빼기" aria-label="선택 빼기">✕</button></div>
      <div class="ai-box"><textarea class="ai-ta" rows="1" placeholder="질문하기 · Enter 보내기, Shift+Enter 줄바꿈" spellcheck="false"></textarea>
        <button class="ai-send" data-ai="send" title="${AI_P.busy ? '멈추기' : '보내기'}" aria-label="보내기"><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M8 13V3M3.8 7.2 8 3l4.2 4.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>
      <div class="ai-plan">ChatGPT 요금제 사용 중 · <a href="${esc(AI.usageUrl)}" target="_blank" rel="noopener">사용량 관리</a></div>
    </div>
  </div>`;
  const ta = $('.ai-ta', body);
  ta.value = AI_P.draft;
  aiGrow(ta);
  aiDrawSel();
  aiDrawLog();
  aiLoadModels();
}
function aiGrow(ta) { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 180) + 'px'; }

async function aiSend(raw) {
  const text = String(raw || '').trim();
  const p = curProject(), q = curQuestion();
  if (!text || AI_P.busy || !p || !AI.connected) return;
  AI_P.draft = '';
  const ta = $('#tab-body .ai-ta');
  if (ta) { ta.value = ''; aiGrow(ta); }
  const key = AI_P.key, msgs = AI_P.msgs; // 답을 받는 동안 다른 문항으로 가도 이 문항 대화에 저장
  msgs.push({ role: 'user', text, ...(q ? { q: `${p.questions.indexOf(q) + 1}번 ${q.title || ''}`.trim() } : {}), ...(AI_P.sel ? { sel: AI_P.sel } : {}) });
  AI_P.sel = null;
  aiDrawSel();
  const history = msgs.filter((m) => m.role === 'user' || m.role === 'assistant').slice(-AI_MAX_SEND);
  if (history[0]?.role === 'assistant') history.shift();
  const bot = { role: 'assistant', text: '' };
  msgs.push(bot);
  aiSaveChat(key, msgs);
  const ac = new AbortController();
  AI_P.busy = ac;
  $('#tab-body .ai-wrap')?.classList.add('busy');
  aiDrawLog();
  let frame = 0;
  try {
    await aiStream({ instructions: aiInstructions(p, q), input: history.map(aiInput) }, (t) => {
      bot.text = t;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (AI_P.msgs !== msgs) return;
        const log = $('#tab-body .ai-log'), el = log?.lastElementChild?.querySelector('.md');
        if (!el) return;
        const near = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
        el.innerHTML = aiBotHTML(bot);
        if (near) log.scrollTop = log.scrollHeight;
      });
    }, ac.signal);
  } catch (e) {
    const i = msgs.indexOf(bot);
    if (e.code === 'abort') { if (!bot.text) msgs.splice(i, 1); }
    else msgs.splice(i, 1, ...(bot.text ? [bot] : []), { role: 'error', code: e.code, text: e.message });
  } finally {
    cancelAnimationFrame(frame);
    if (AI_P.busy === ac) AI_P.busy = null;
    $('#tab-body .ai-wrap')?.classList.remove('busy');
  }
  aiSaveChat(key, msgs);
  if (AI_P.msgs === msgs) aiDrawLog();
}

async function aiCopy(text) {
  try { await navigator.clipboard.writeText(text); toast('복사했어요'); } catch { toast('복사하지 못했어요', 'error'); }
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-ai]');
  if (!b || !b.closest('#tab-body')) return;
  const act = b.dataset.ai;
  if (act === 'login') return aiLogin();
  if (act === 'logout') return aiLogout();
  if (act === 'send') return AI_P.busy ? AI_P.busy.abort() : aiSend($('#tab-body .ai-ta')?.value);
  if (act === 'ask') return aiSend(b.textContent);
  if (act === 'unsel') { AI_P.sel = null; aiDrawSel(); return; }
  if (act === 'new') {
    if (AI_P.busy || !AI_P.msgs.length || !confirm('이 지원서의 대화를 지울까요?')) return;
    AI_P.msgs = [];
    store.del(AI_P.key);
    aiDrawLog();
    return;
  }
  const m = AI_P.msgs[Number(b.closest('[data-k]')?.dataset.k)];
  if (!m) return;
  if (act === 'copy') return aiCopy(m.text);
  if (act === 'copy-draft') {
    const d = aiDrafts(m.text)[Number(b.dataset.b)];
    if (d) aiCopy(d.text);
  }
});
document.addEventListener('keydown', (e) => {
  if (!e.target.classList?.contains('ai-ta')) return;
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); aiSend(e.target.value); }
});
document.addEventListener('input', (e) => {
  if (!e.target.classList?.contains('ai-ta')) return;
  AI_P.draft = e.target.value;
  aiGrow(e.target);
});
document.addEventListener('change', async (e) => {
  if (e.target.dataset?.aiChange !== 'model') return;
  try { Object.assign(AI, await api('PUT', '/ai/model', { model: e.target.value })); toast('모델을 바꿨어요'); } catch (err) { toast(err.message, 'error'); }
});

loadAI();

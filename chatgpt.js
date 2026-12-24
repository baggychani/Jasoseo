// ChatGPT 연결 (OpenAI 'Sign in with ChatGPT') — DailyLanguages의 chatgpt.mjs를 옮겨 옴. 내 ChatGPT 요금제 사용량으로 답을 받음. API 키 없음
// - 로그인: OAuth + PKCE. 돌아오는 주소는 http://127.0.0.1:포트/auth/callback (OpenAI 규칙: localhost 말고 127.0.0.1, 경로 고정)
// - 처음 로그인하면 OpenAI가 이 설치본의 client_id를 발급 → 저장해 두고 다음부터 씀
// - 토큰은 이 컴퓨터에만 (%LOCALAPPDATA%\\Jasoseorap\\chatgpt.json). 구글 드라이브 데이터 폴더·백업·화면으로 보내지 않음
//   예전에는 config.json 옆(문서 폴더)에 두었는데, 문서 폴더가 OneDrive 백업 대상이면 클라우드로 올라갈 수 있어 옮긴다.
// - 질문은 서버가 대신 보냄 (화면 코드에는 토큰이 없음). 답은 조각조각(스트리밍) 화면으로 넘김
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { randomBytes, randomUUID, createHash } = require('crypto');

const ISSUER = (process.env.JASOSEORAP_AI_ISSUER || 'https://auth.openai.com').replace(/\/$/, '');
const API = (process.env.JASOSEORAP_AI_API || 'https://api.openai.com/v1').replace(/\/$/, '');
const RESOURCE = 'https://api.openai.com/v1';
const SCOPE = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const DYNAMIC = 'dynamic_agent_client'; // 첫 로그인 때만 (발급받은 client_id는 저장)
const CALLBACK_PATH = '/auth/callback';
const USAGE_URL = 'https://chatgpt.com/settings/usage';
// 새로 받기 전에 다시 로그인해야 하는 경우 (이 오류면 토큰을 지우고 로그인 화면으로)
const REFRESH_DEAD = new Set(['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused']);

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const rand = (n = 32) => b64url(randomBytes(n));

/** 화면에 보여 줄 오류. code: login(다시 로그인) · limit(사용 한도) · busy(잠시 뒤) · eligible(요금제) · other */
class AiError extends Error {
  constructor(code, message, status = 400) { super(message); this.code = code; this.status = status; }
}
const notConnected = () => new AiError('login', 'ChatGPT에 로그인해 주세요.', 401);
const netErr = () => new AiError('busy', 'ChatGPT에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.', 503);

/** OpenAI 오류 → 한국어 안내 */
function mapError(status, j) {
  const err = j?.error || j?.response?.error || {};
  const code = err.code || j?.code || '';
  const detail = String(j?.detail || err.message || '').slice(0, 300);
  if (code === 'subscription_sharing_usage_limit_exceeded' || status === 429)
    return new AiError('limit', 'ChatGPT 요금제 사용 한도에 도달했어요. 한도가 풀리면 다시 쓸 수 있어요.', 429);
  if (code === 'subscription_sharing_user_not_eligible')
    return new AiError('eligible', '이 ChatGPT 계정은 다른 앱에서 요금제를 쓸 수 없어요. Plus 또는 Pro 요금제가 필요해요.', 403);
  if (code === 'subscription_sharing_invalid_user' || status === 401)
    return new AiError('login', 'ChatGPT 연결이 끊겼어요. 다시 로그인해 주세요.', 401);
  if (code === 'subscription_sharing_unsupported_capability')
    return new AiError('other', `ChatGPT 요금제로는 이 요청을 보낼 수 없어요${err.param ? ` (${err.param})` : ''}.`, 400);
  if (code.endsWith('_unavailable') || status === 503 || status >= 500)
    return new AiError('busy', 'ChatGPT가 지금 응답하지 않아요. 잠시 뒤 다시 해 주세요.', 503);
  if (status === 403 || code === 'subscription_sharing_route_not_supported')
    return new AiError('other', `지금 이 계정이나 지역에서는 쓸 수 없어요.${detail ? ` (${detail})` : ''}`, 403);
  return new AiError('other', `ChatGPT 요청이 실패했어요.${detail ? ` (${detail})` : ''}`, status || 400);
}

// ── 로그인 화면 열기: 앱 창(Edge)이 아니라 평소 쓰는 브라우저에서 (ChatGPT에 이미 로그인돼 있을 가능성이 큼)
// Chrome → Edge → 윈도우 기본 브라우저. 돌아오는 주소는 이 서버라 어느 브라우저든 상관없음
function browserCandidates(env = process.env) {
  const pf = env.ProgramFiles, pf86 = env['ProgramFiles(x86)'], local = env.LOCALAPPDATA;
  return [
    ...[pf, pf86, local].filter(Boolean).map((b) => ({ name: 'Chrome', exe: path.join(b, 'Google', 'Chrome', 'Application', 'chrome.exe') })),
    ...[pf86, pf].filter(Boolean).map((b) => ({ name: 'Edge', exe: path.join(b, 'Microsoft', 'Edge', 'Application', 'msedge.exe') })),
  ];
}
const runDetached = (exe, args) => spawn(exe, args, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
/** 연 브라우저 이름. 이 컴퓨터에서 못 열면 null (화면이 앱 창에서 엶) */
function openLoginBrowser(url, { platform = process.platform, env = process.env, exists = fs.existsSync, run = runDetached } = {}) {
  if (platform !== 'win32' || !/^https?:\/\//.test(url)) return null;
  const b = browserCandidates(env).find((x) => exists(x.exe));
  if (b) { run(b.exe, [url]); return b.name; }
  run('explorer.exe', [url]);
  return '기본 브라우저';
}

/** id_token 안의 이름·이메일 (토큰 주소에서 직접 받은 것이라 표시용으로만 읽음) */
function idClaims(idToken) {
  try { return JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString('utf8')) || {}; } catch { return {}; }
}

function createChatGPT({ dir, legacyDir, oldDir, appName, log = () => {} }) {
  const FILE = path.join(dir, 'chatgpt.json');
  // 예전 위치의 로그인 정보는 새 위치로 옮긴다. 복사가 끝난 뒤에만 옛 파일을 지운다.
  if (legacyDir && path.resolve(legacyDir) !== path.resolve(dir)) {
    const old = path.join(legacyDir, 'chatgpt.json');
    try {
      if (fs.existsSync(old)) {
        fs.mkdirSync(dir, { recursive: true });
        if (!fs.existsSync(FILE)) fs.copyFileSync(old, FILE);
        fs.unlinkSync(old);
        log('ChatGPT 로그인 정보를 이 컴퓨터 전용 폴더로 옮겼습니다: ' + FILE);
      }
    } catch (e) { log('ChatGPT 로그인 정보를 옮기지 못했습니다', e.message); }
  }
  // 이름을 바꾸기 전의 폴더. 저장소에서 직접 켠 경우 설치본이 아직 쓰고 있을 수 있어 복사만 한다.
  try {
    if (oldDir && !fs.existsSync(FILE)) {
      fs.mkdirSync(dir, { recursive: true });
      fs.copyFileSync(path.join(oldDir, 'chatgpt.json'), FILE);
    }
  } catch (e) { if (e.code !== 'ENOENT') log('ChatGPT 로그인 정보를 옮기지 못했습니다', e.message); }
  const read = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch { return {}; } };
  const S = read();
  // 설치본 표시: 처음 한 번 만들고 계속 씀 (이메일 같은 개인 정보가 아닌 임의 값)
  if (!/^urn:uuid:[0-9a-f-]{36}$/.test(S.hostId || '')) S.hostId = `urn:uuid:${randomUUID()}`;
  const save = () => {
    const tmp = `${FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(S, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, FILE); // 한 번에 바꿔치기 (쓰다 꺼져도 반쯤 쓴 파일이 남지 않게)
  };
  save();

  let disco = null;
  async function discovery() {
    if (disco) return disco;
    let j;
    try {
      const r = await fetch(`${ISSUER}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error(String(r.status));
      j = await r.json();
    } catch { throw netErr(); }
    if (String(j.issuer).replace(/\/$/, '') !== ISSUER || !j.authorization_endpoint || !j.token_endpoint) throw new AiError('other', 'ChatGPT 로그인 정보를 확인하지 못했어요.', 502);
    return (disco = j);
  }

  async function tokenRequest(params) {
    const d = await discovery();
    let r;
    try {
      r = await fetch(d.token_endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: new URLSearchParams(params), signal: AbortSignal.timeout(20000),
      });
    } catch { throw netErr(); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) {
      const e = new AiError('other', 'ChatGPT 로그인을 마치지 못했어요.', 400);
      e.oauth = j.error || '';
      e.httpStatus = r.status;
      throw e;
    }
    return j;
  }

  const keep = (j) => {
    S.tokens = {
      access: j.access_token,
      refresh: j.refresh_token || S.tokens?.refresh || null,
      id: j.id_token || S.tokens?.id || null,
      scope: j.scope || S.tokens?.scope || SCOPE,
      expiresAt: Date.now() + (Number(j.expires_in) || 3600) * 1000,
    };
  };
  const forget = () => { delete S.tokens; delete S.name; delete S.email; delete S.sub; save(); };

  // ── 로그인 시작 / 돌아옴
  const pending = new Map(); // state → { verifier, nonce, redirect, clientId, at }
  /** open: 이 컴퓨터의 브라우저로 로그인 화면을 엶 (화면에서 누른 경우). 테스트는 열지 않음 */
  async function loginStart(port, { open = false } = {}) {
    const d = await discovery();
    for (const [k, v] of pending) if (Date.now() - v.at > 15 * 60 * 1000) pending.delete(k);
    while (pending.size >= 5) pending.delete(pending.keys().next().value);
    const verifier = rand(48), state = rand(24), nonce = rand(24);
    const redirect = `http://127.0.0.1:${port}${CALLBACK_PATH}`;
    const q = new URLSearchParams({
      response_type: 'code',
      client_id: S.clientId || DYNAMIC,
      redirect_uri: redirect,
      scope: SCOPE,
      resource: RESOURCE,
      state, nonce,
      code_challenge: b64url(createHash('sha256').update(verifier).digest()),
      code_challenge_method: 'S256',
      ext_agent_host_id: S.hostId,
    });
    if (!S.clientId) q.set('agent_name_hint', appName);
    pending.set(state, { verifier, nonce, redirect, clientId: S.clientId || null, at: Date.now() });
    const url = `${d.authorization_endpoint}?${q}`;
    let opened = null;
    if (open) { try { opened = openLoginBrowser(url); } catch (e) { log('로그인 브라우저 열기 실패', e.message); } }
    return { url, opened };
  }

  /** /auth/callback?code=…&state=…(&client_id=…) → { ok, message } */
  async function callback(sp) {
    const p = pending.get(sp.get('state') || '');
    if (!p) return { ok: false, message: '로그인 요청을 찾을 수 없어요. 앱에서 다시 시작해 주세요.' };
    pending.delete(sp.get('state'));
    if (sp.get('error')) return { ok: false, message: sp.get('error') === 'access_denied' ? '로그인을 취소했어요.' : `로그인하지 못했어요 (${String(sp.get('error')).slice(0, 80)}).` };
    const code = sp.get('code');
    const clientId = sp.get('client_id') || p.clientId;
    if (!code) return { ok: false, message: '로그인 결과가 비어 있어요. 다시 해 주세요.' };
    if (!clientId || clientId === DYNAMIC || !/^[A-Za-z0-9_-]{1,200}$/.test(clientId)) return { ok: false, message: '이 앱의 등록 정보를 받지 못했어요. 다시 해 주세요.' };
    let j;
    try {
      j = await tokenRequest({ grant_type: 'authorization_code', client_id: clientId, code, code_verifier: p.verifier, redirect_uri: p.redirect, resource: RESOURCE });
    } catch (e) {
      log('ChatGPT 로그인 실패', e.oauth || e.message);
      return { ok: false, message: e.message };
    }
    const c = idClaims(j.id_token);
    if (j.id_token && c.nonce && c.nonce !== p.nonce) return { ok: false, message: '로그인 확인값이 맞지 않아요. 다시 해 주세요.' };
    S.clientId = clientId;
    keep(j);
    S.sub = c.sub || null;
    S.name = c.name || null;
    S.email = c.email || null;
    save();
    log('ChatGPT 연결');
    return { ok: true, message: 'ChatGPT와 연결됐어요.' };
  }

  // ── 토큰 (만료 2분 전이면 새로 받음, 동시에 여러 번 받지 않게 하나로 묶음)
  let refreshing = null;
  async function refresh() {
    if (!S.tokens?.refresh || !S.clientId) { forget(); throw notConnected(); }
    try {
      keep(await tokenRequest({ grant_type: 'refresh_token', client_id: S.clientId, refresh_token: S.tokens.refresh, resource: RESOURCE }));
      save();
    } catch (e) {
      if (REFRESH_DEAD.has(e.oauth) || e.httpStatus === 401) {
        log('ChatGPT 토큰 만료 — 다시 로그인 필요', e.oauth || e.httpStatus);
        forget();
        throw new AiError('login', 'ChatGPT 연결이 끊겼어요. 다시 로그인해 주세요.', 401);
      }
      throw e.code === 'busy' ? e : new AiError('busy', 'ChatGPT 연결을 새로 고치지 못했어요. 잠시 뒤 다시 해 주세요.', 503);
    }
  }
  async function accessToken(force = false) {
    if (!S.tokens?.access) throw notConnected();
    if (force || S.tokens.expiresAt - Date.now() < 2 * 60 * 1000) {
      refreshing ||= refresh().finally(() => { refreshing = null; });
      await refreshing;
    }
    return S.tokens.access;
  }

  /** OpenAI API 호출. 401이면 토큰을 한 번 새로 받아 다시 */
  async function apiFetch(pathname, init = {}, signal) {
    for (let tryNo = 0; ; tryNo++) {
      signal?.throwIfAborted();
      const token = await accessToken(tryNo > 0);
      signal?.throwIfAborted();
      let r;
      try {
        r = await fetch(API + pathname, { ...init, headers: { ...init.headers, authorization: `Bearer ${token}` }, signal });
      } catch (e) {
        if (signal?.aborted) throw e;
        throw netErr();
      }
      if (r.status === 401 && tryNo === 0) { await r.body?.cancel().catch(() => {}); continue; }
      if (!r.ok) throw mapError(r.status, await r.json().catch(() => ({})));
      return r;
    }
  }

  // ── 모델 목록 (계정마다 다름, 서버가 준 순서 그대로)
  let modelCache = null;
  async function models(signal) {
    if (modelCache && Date.now() - modelCache.at < 10 * 60 * 1000) return modelCache.list;
    const timeout = AbortSignal.timeout(20000);
    const r = await apiFetch('/models', { headers: { accept: 'application/json' } }, signal ? AbortSignal.any([signal, timeout]) : timeout);
    const j = await r.json().catch(() => ({}));
    const list = (j.models || j.data || [])
      .filter((m) => (m.visibility ?? 'list') === 'list')
      .map((m) => ({ id: String(m.slug || m.id || ''), name: String(m.display_name || m.slug || m.id || '') }))
      .filter((m) => m.id);
    modelCache = { at: Date.now(), list };
    return list;
  }
  async function pickModel(signal) {
    const list = await models(signal);
    if (!list.length) throw new AiError('eligible', '이 ChatGPT 계정으로 쓸 수 있는 모델이 없어요.', 403);
    return list.some((m) => m.id === S.model) ? S.model : list[0].id;
  }

  // ── 질문 → 답 (조각마다 onDelta). input: [{ role: 'user'|'assistant', text }]
  async function chat({ instructions, input }, onDelta, signal) {
    const messages = input.map((m) => ({ role: m.role, content: m.text }));
    return streamResponse(instructions, messages, onDelta, signal);
  }

  // 증빙 판독은 별도의 한 번짜리 요청으로만 보낸다. 대화나 지원서 문맥을 합치지 않는다.
  async function readSpecImages({ instructions, images }, signal) {
    const content = [
      { type: 'input_text', text: '첨부 문서에서 확인되는 항목만 JSON으로 추출하세요.' },
      ...images.map(image_url => ({ type: 'input_image', image_url, detail: 'auto' })),
    ];
    return streamResponse(instructions, [{ role: 'user', content }], null, signal, 4096);
  }

  async function streamResponse(instructions, input, onDelta, signal, maxChars = Infinity) {
    const model = await pickModel(signal);
    const body = {
      model,
      instructions,
      input,
      store: false, // 요금제 사용: 대화를 OpenAI에 저장하지 않고 매번 전체를 보냄
      stream: true,
    };
    const sig = AbortSignal.any([signal, AbortSignal.timeout(5 * 60 * 1000)].filter(Boolean));
    const r = await apiFetch('/responses', {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'text/event-stream' }, body: JSON.stringify(body),
    }, sig);
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '', done = false, text = '';
    const handle = (raw) => {
      const data = raw.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n');
      if (!data || data === '[DONE]') return;
      let ev;
      try { ev = JSON.parse(data); } catch { return; }
      if (ev.type === 'response.output_text.delta' && typeof ev.delta === 'string') {
        if (text.length + ev.delta.length > maxChars) throw new AiError('other', '판독 결과가 너무 깁니다.', 422);
        text += ev.delta;
        onDelta?.(ev.delta);
      }
      else if (ev.type === 'response.completed') done = true;
      else if (ev.type === 'response.failed' || ev.type === 'error') throw mapError(0, ev.type === 'error' ? { error: ev.error || ev } : ev);
      else if (ev.type === 'response.incomplete') throw new AiError('other', `답이 끝까지 오지 않았어요${ev.response?.incomplete_details?.reason ? ` (${ev.response.incomplete_details.reason})` : ''}.`, 502);
    };
    try {
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) break;
        buf += dec.decode(value, { stream: true });
        if (Number.isFinite(maxChars) && buf.length > 512 * 1024) throw new AiError('other', '판독 응답이 너무 큽니다.', 422);
        let k;
        while ((k = buf.search(/\r?\n\r?\n/)) >= 0) {
          const raw = buf.slice(0, k);
          buf = buf.slice(k).replace(/^\r?\n\r?\n/, '');
          handle(raw);
        }
      }
      if (buf.trim()) handle(buf);
    } catch (e) {
      if (e instanceof AiError || signal?.aborted) throw e;
      throw new AiError('busy', '답을 받는 중에 연결이 끊겼어요. 다시 해 주세요.', 502);
    } finally { reader.cancel().catch(() => {}); }
    if (!done) throw new AiError('busy', '답이 중간에 끊겼어요. 다시 해 주세요.', 502);
    return { model, text };
  }

  async function logout() {
    const refreshToken = S.tokens?.refresh;
    if (refreshToken && S.clientId) {
      try {
        const d = await discovery();
        if (d.revocation_endpoint) {
          await fetch(d.revocation_endpoint, {
            method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ token: refreshToken, token_type_hint: 'refresh_token', client_id: S.clientId }),
            signal: AbortSignal.timeout(8000),
          });
        }
      } catch (e) { log('ChatGPT 로그아웃 알림 실패', e.message); }
    }
    modelCache = null;
    forget();
    log('ChatGPT 연결 끊음');
    return status();
  }

  function status() {
    return { connected: !!S.tokens?.access, name: S.name || null, email: S.email || null, model: S.model || null, welcomed: !!S.welcomed, usageUrl: USAGE_URL };
  }
  function setModel(id) {
    if (typeof id !== 'string' || !/^[\w.:-]{1,100}$/.test(id)) throw new AiError('other', '모델 이름을 확인해 주세요.', 400);
    S.model = id;
    save();
    return status();
  }
  function welcomed() { S.welcomed = true; save(); return status(); }

  return { status, loginStart, callback, logout, models, setModel, welcomed, chat, readSpecImages, pickModel };
}

module.exports = { createChatGPT, AiError, CALLBACK_PATH, USAGE_URL };

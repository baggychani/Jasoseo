// 자소설 개발판: 이 폴더의 코드를 배포본과 따로 켠다. 바탕화면 "자소설 개발판" → dev/launch.ps1 → 여기.
// 글은 배포본과 같은 연동 폴더를 쓴다. 개발판은 id가 다른 기기로 참여하므로, 배포본이 쓰는 중이면
// 기기 연동의 사용 표시(jasoseol.lock)가 막아 준다. 설정, 이 컴퓨터 사본, ChatGPT 로그인은 data-dev/에 따로 둔다.
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const HOME = path.join(ROOT, 'data-dev');
const CONFIG = path.join(HOME, 'config.json');
fs.mkdirSync(HOME, { recursive: true });

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const installed = readJson(path.join(process.env.LOCALAPPDATA, 'Jasoseol', 'config.json'));
// 연동 폴더가 아니면 사용 표시가 없어 배포본과 서로 덮어쓸 수 있다.
if (!installed.dataDir) throw new Error('자소설이 드라이브에 연결돼 있지 않아 개발판을 켤 수 없습니다.');
let machineId;
try { ({ machineId } = readJson(CONFIG)); } catch { /* 처음 켬 */ }
if (!machineId || machineId === installed.machineId) machineId = crypto.randomUUID();
fs.writeFileSync(CONFIG, JSON.stringify({ machineId, dataDir: installed.dataDir }, null, 2));

for (const key of Object.keys(process.env)) if (key.startsWith('JASOSEOL_')) delete process.env[key];
Object.assign(process.env, {
  PORT: process.env.PORT || '4331', // PORT를 정하면 자동 업데이트도 꺼진다.
  JASOSEOL_CONFIG: CONFIG,
  JASOSEOL_LOCAL: path.join(HOME, 'data'),
  JASOSEOL_NAME: os.hostname() + ' 개발판',
  LOCALAPPDATA: HOME, // ChatGPT 로그인과 미리보기 캐시의 위치
});

const icon = fs.readFileSync(path.join(__dirname, 'icon.png'));
const createServer = http.createServer;
http.createServer = handler => createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  const send = (status, type, body) => {
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(body);
  };
  // 창 제목이 같으면 배포본과 개발판이 서로의 창을 자기 것으로 안다.
  if (pathname === '/' || pathname === '/index.html') {
    const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8')
      .replace(/<title>.*?<\/title>/, '<title>자소설 개발판</title>')
      .replace(/<link rel="icon"[^>]*>/, '<link rel="icon" href="/dev-icon.png" type="image/png">');
    return send(200, 'text/html; charset=utf-8', html);
  }
  if (pathname === '/dev-icon.png') return send(200, 'image/png', icon);
  if (/^\/+api\/+sync\/+(?:pick|preview|connect|disconnect)(?:\/|$)/.test(pathname)) {
    return send(409, 'application/json; charset=utf-8', JSON.stringify({ error: '개발판에서는 연동을 바꿀 수 없어요. 자소설에서 바꿔 주세요.' }));
  }
  return handler(req, res);
});

require('../server.js');

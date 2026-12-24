// 자소서랍 개발판: 이 폴더의 코드를 배포본과 따로 켠다. 바탕화면 "자소서랍 개발판" → dev/launch.ps1 → 여기.
// 개발판은 정식판의 자료와 동기화 잠금을 건드리지 않는 전용 저장소를 쓴다.
'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const repo = require('./sync').repository(ROOT);
const checked = process.env.JASOSEORAB_DEV_SYNC;
const HOME = process.env.JASOSEORAB_DEV_HOME || path.join(ROOT, 'data-dev', 'sandbox');
const CONFIG = path.join(HOME, 'config.json');
fs.mkdirSync(HOME, { recursive: true });

for (const key of Object.keys(process.env)) if (key.startsWith('JASOSEORAB_')) delete process.env[key];
Object.assign(process.env, {
  PORT: process.env.PORT || '4331', // PORT를 정하면 자동 업데이트도 꺼진다.
  JASOSEORAB_CONFIG: CONFIG,
  JASOSEORAB_DATA: path.join(HOME, 'data'),
  JASOSEORAB_LOCAL: path.join(HOME, 'data'),
  JASOSEORAB_NAME: os.hostname() + ' 개발판',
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
      .replace('<html lang="ko">', `<html lang="ko" data-dev-status="${repo.describe(checked)}">`)
      .replace(/<title>.*?<\/title>/, '<title>자소서랍 개발판</title>')
      .replace(/<link rel="icon"[^>]*>/, '<link rel="icon" href="/dev-icon.png" type="image/png">');
    return send(200, 'text/html; charset=utf-8', html);
  }
  if (pathname === '/dev-icon.png') return send(200, 'image/png', icon);
  if (/^\/+api\/+sync\/+(?:pick|preview|connect|disconnect)(?:\/|$)/.test(pathname)) {
    return send(409, 'application/json; charset=utf-8', JSON.stringify({ error: '개발판에서는 연동을 바꿀 수 없어요. 자소서랍에서 바꿔 주세요.' }));
  }
  return handler(req, res);
});

require('../server.js');

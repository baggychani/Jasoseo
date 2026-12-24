'use strict';

// 설치 파일(exe)로 설치한 PC의 자동 업데이트. 새 릴리스의 설치 파일을 받아 조용히 실행한다.
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const API = 'https://api.github.com/repos/baggychani/Jasoseo/releases/tags/';
const DOWNLOAD = 'https://github.com/baggychani/Jasoseo/releases/download/';
const assetName = tag => `Jasoseorab-Setup-${tag.replace(/^v/, '')}.exe`;
const MAX_BYTES = 300 * 1024 * 1024;

// installed.json은 설치 파일을 만들 때만 넣는다. 저장소에서 바로 실행하면 없다.
function readInstall(root) {
  try {
    const { version } = JSON.parse(fs.readFileSync(path.join(root, 'installed.json'), 'utf8'));
    return parse(version) ? { version } : null;
  } catch { return null; }
}

function parse(value) {
  const match = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(value);
  return match && match.slice(1).map(Number);
}

function isNewer(tag, version) {
  const a = parse(tag), b = parse(version);
  if (!a || !b) return false;
  const i = a.findIndex((n, k) => n !== b[k]);
  return i >= 0 && a[i] > b[i];
}

async function sha256(file) {
  const hash = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

function runSetup(file) {
  // detached: 설치 파일이 이 서버를 끈 뒤에도 끝까지 실행된다.
  return spawn(file, ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/UPDATE=1'], {
    cwd: path.dirname(file), detached: true, stdio: 'ignore', windowsHide: true,
    env: { ...process.env, JASOSEORAB_UPDATE_DELAY: '1' },
  });
}

function manifest(tag, size, digest, name = assetName(tag)) {
  return Buffer.from(['baggychani/Jasoseo', 'windows-x64', tag, name, size, digest].join('\n'));
}

function setupStore({ version, dir, request = fetch, run = runSetup, publicKey = require('./release-key') }) {
  async function prepare(tag) {
    if (!isNewer(tag, version)) {
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
      return null;
    }
    const name = assetName(tag);
    const response = await request(API + encodeURIComponent(tag), {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Jasoseorab-updater' },
      redirect: 'error', signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw new Error('GitHub HTTP ' + response.status);
    const { assets, body: notes, tag_name, prerelease, draft } = await response.json();
    const asset = assets?.find(a => a.name === name);
    const digest = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest || '')?.[1];
    if (tag_name !== tag || draft !== false || prerelease !== false || !digest ||
        !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > MAX_BYTES ||
        asset.browser_download_url !== DOWNLOAD + tag + '/' + name) {
      throw new Error('릴리스에 확인할 수 있는 설치 파일이 없습니다.');
    }
    const signature = /<!-- jasoseorab-ed25519:([A-Za-z0-9+/=]+) -->/.exec(notes)?.[1];
    if (!signature || !crypto.verify(null, manifest(tag, asset.size, digest), publicKey, Buffer.from(signature, 'base64'))) {
      throw new Error('설치 파일의 배포자 서명을 확인하지 못했어요.');
    }
    const summary = (notes.match(/^- .+$/gm) || []).slice(0, 3).join('\n').replaceAll('**', '').slice(0, 360);
    const file = path.join(dir, name);
    if (await sha256(file).catch(() => '') === digest) return { tag, file, digest, summary };

    await fsp.rm(dir, { recursive: true, force: true });
    await fsp.mkdir(dir, { recursive: true });
    const body = await request(asset.browser_download_url, { signal: AbortSignal.timeout(15 * 60 * 1000) });
    if (!body.ok) throw new Error('설치 파일 HTTP ' + body.status);
    const part = file + '.part';
    let size = 0;
    await pipeline(Readable.fromWeb(body.body), async function* (source) {
      for await (const chunk of source) {
        size += chunk.length;
        if (size > asset.size) throw new Error('설치 파일 크기가 다릅니다.');
        yield chunk;
      }
    }, fs.createWriteStream(part));
    if (size !== asset.size || await sha256(part) !== digest) {
      await fsp.rm(part, { force: true });
      throw new Error('받은 설치 파일이 릴리스와 다릅니다.');
    }
    await fsp.rename(part, file);
    return { tag, file, digest, summary };
  }

  // 정상이면 설치 파일이 이 서버를 끄고 새 버전을 켠다. 여기로 돌아오면 설치가 끝나지 못한 것이다.
  async function apply({ file, digest }) {
    if (await sha256(file) !== digest) throw new Error('설치 파일이 바뀌었습니다.');
    const [code] = await once(run(file), 'exit');
    if (code) throw new Error('설치 파일 종료 코드 ' + code);
  }
  return { prepare, apply };
}

module.exports = { readInstall, isNewer, setupStore, assetName, manifest, sha256 };

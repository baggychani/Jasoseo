'use strict';

// Node 내장 모듈만 사용. 기기 잠금과 로그인 정보는 백업 대상이 아니다.
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { crc32 } = require('node:zlib');
const { pipeline } = require('node:stream/promises');

const ROOTS = new Set(['projects', 'history', 'backups', 'files', 'trash', 'materials.json', 'specs.json', 'settings.json']);
const RESTORE = Buffer.from([
  '\uFEFF자소서랍 전체 백업 복구 안내',
  '',
  '1. ZIP을 새 폴더에 풀고 data 안의 지원서, 수정 기록과 첨부파일을 확인합니다.',
  '2. 다른 기기와 작업 중인 창을 모두 닫고, 기기 연동 중이면 앱에서 먼저 연동을 끊습니다.',
  '3. 앱의 데이터 버튼에서 데이터 폴더 위치를 확인한 뒤, 앱 창을 닫고 설치 폴더의 stop.bat을 실행합니다.',
  '   설치 파일로 설치했다면 데이터 폴더는 %LOCALAPPDATA%\\Jasoseorab\\data, 설치 폴더는 %LOCALAPPDATA%\\Programs\\Jasoseorab입니다.',
  '4. 기존 data 폴더의 이름을 바꿔 보관하고, 같은 자리에 압축을 푼 data 폴더를 복사합니다. 기존 데이터와 합치지 마세요.',
  '5. start.bat으로 열어 복구 결과를 확인한 뒤 필요할 때만 기기 연동을 다시 설정합니다.',
  '',
  '별도 데이터 경로(JASOSEORAB_DATA)를 사용 중이면 그 위치에 복구하세요.',
  '지원서, 소재, 자격·스펙, 첨부파일, 수정·제출 기록, 날짜별 백업, 휴지통, 보관 설정을 포함합니다.',
  '브라우저 임시본·대화, 기기 연동과 로그인 정보는 포함하지 않습니다.',
  '개인정보와 증빙서류가 포함된 암호화되지 않은 백업입니다. 안전한 곳에 보관하세요.',
].join('\r\n'));

const changed = () => new Error('백업 중 파일이 변경됐습니다. 저장과 동기화가 끝난 후 다시 시도하세요.');
const tooLarge = () => new Error('ZIP 백업 한도(4GB 미만, 65,534개 항목 이하)를 넘었습니다. 데이터 폴더를 직접 복사해 주세요.');
const identity = (s) => [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join(':');

// 폴더 링크, 장치 이름, 경로 탈출, Windows에서 같은 이름으로 풀리는 항목을 거부한다.
async function inventory(root) {
  const entries = [];
  async function walk(rel) {
    const dir = path.join(root, rel);
    const names = new Set();
    for (const name of (await fsp.readdir(dir)).sort()) {
      if (!rel && !ROOTS.has(name)) continue;
      if (/\.tmp$/i.test(name) || /^(desktop\.ini|thumbs\.db|\.DS_Store)$/i.test(name)) continue;
      const key = name.normalize('NFC').toUpperCase();
      if (names.has(key) || /[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(name)
          || /^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[0-9¹²³]|LPT[0-9¹²³]) *(?:\.|$)/.test(key)) {
        throw new Error('Windows에서 안전하게 풀 수 없는 이름이 있습니다. ' + name);
      }
      names.add(key);
      const file = path.join(dir, name);
      const stat = await fsp.lstat(file);
      if (!stat.isDirectory() && (!stat.isFile() || stat.nlink > 1)) {
        throw new Error('백업할 수 없는 링크 또는 특수 파일입니다. ' + name);
      }
      const next = rel ? rel + '/' + name : name;
      entries.push({ name: 'data/' + next + (stat.isDirectory() ? '/' : ''), file, stat });
      if (entries.length + 2 >= 0xffff) throw tooLarge();
      if (stat.isDirectory()) await walk(next);
    }
  }
  if (!(await fsp.lstat(root)).isDirectory()) throw new Error('실제 데이터 폴더를 찾을 수 없습니다.');
  await walk('');
  return entries;
}

// ZIP32 STORE. 대용량 첨부는 한 번만 읽고 그 자리의 로컬 헤더에 CRC를 채운다.
// 디렉터리 레코드까지 모두 완성한 후에만 다운로드 응답을 시작한다.
async function writeZip(out, entries) {
  const central = [];
  let offset = 0;
  async function append(buf) {
    if (offset + buf.length >= 0xffffffff) throw tooLarge();
    await out.writeFile(buf);
    offset += buf.length;
  }
  for (const { name, file, stat, bytes } of entries) {
    const encoded = Buffer.from(name);
    const start = offset;
    const size = stat?.isFile() ? stat.size : bytes?.length || 0;
    if (offset + size >= 0xffffffff || encoded.length > 0xffff) throw tooLarge();
    const d = stat?.mtime || new Date();
    const year = Math.max(1980, Math.min(2107, d.getFullYear()));
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6); // UTF-8 파일명
    local.writeUInt16LE((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), 10);
    local.writeUInt16LE(((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(), 12);
    local.writeUInt32LE(size, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(encoded.length, 26);
    await append(local);
    await append(encoded);
    let crc = 0;
    if (bytes) {
      crc = crc32(bytes);
      await append(bytes);
    } else if (stat?.isFile()) {
      const input = await fsp.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
      try {
        if (identity(await input.stat()) !== identity(stat)) throw changed();
        for await (const chunk of input.createReadStream({ autoClose: false })) {
          crc = crc32(chunk, crc);
          await append(chunk);
        }
        if (offset - start - 30 - encoded.length !== size || identity(await input.stat()) !== identity(stat)) throw changed();
      } finally { await input.close(); }
    }
    local.writeUInt32LE(crc, 14);
    if ((await out.write(local, 14, 4, start + 14)).bytesWritten !== 4) throw new Error('백업 파일 쓰기 실패');
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50, 0);
    record.writeUInt16LE(20, 4);
    local.copy(record, 6, 4);
    record.writeUInt32LE(name.endsWith('/') ? 0x10 : 0x20, 38);
    record.writeUInt32LE(start, 42);
    central.push(Buffer.concat([record, encoded]));
  }
  const start = offset;
  for (const record of central) await append(record);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length, 8);
  end.writeUInt16LE(central.length, 10);
  end.writeUInt32LE(offset - start, 12);
  end.writeUInt32LE(start, 16);
  await append(end);
  return offset;
}

async function createBackup(dataDir) {
  if (!crc32) throw new Error('전체 백업에는 Node.js 22 이상이 필요합니다.');
  const root = path.resolve(dataDir);
  const entries = await inventory(root);
  const file = path.join(os.tmpdir(), 'jasoseorab-' + randomUUID() + '.zip');
  const out = await fsp.open(file, 'wx', 0o600);
  const dispose = () => fsp.unlink(file).catch((e) => { if (e.code !== 'ENOENT') throw e; });
  let size;
  try {
    try {
      size = await writeZip(out, [{ name: '복구안내.txt', bytes: RESTORE }, { name: 'data/' }, ...entries]);
      if ((await out.stat()).size !== size) throw new Error('전체 백업 파일 크기가 맞지 않습니다.');
    } finally { await out.close(); }
    const after = await inventory(root);
    if (entries.length !== after.length || entries.some((e, i) => e.name !== after[i].name
        || identity(e.stat) !== identity(after[i].stat))) throw changed();
  } catch (e) {
    await dispose();
    throw e;
  }
  async function send(res) {
    try {
      const date = new Date().toLocaleDateString('sv-SE');
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="jasoseorab-full-' + date + '.zip"',
        'Content-Length': size, 'Cache-Control': 'no-store',
      });
      await pipeline(fs.createReadStream(file), res);
    } catch (e) {
      res.destroy();
      throw e;
    } finally { await dispose(); }
  }
  return { path: file, size, dispose, send };
}

module.exports = { createBackup };

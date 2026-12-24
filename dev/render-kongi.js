'use strict';

// node dev/render-kongi.js <3D_Assets 경로>
// 제작 도구 전용 의존성은 playwright-core와 sharp. 앱과 설치기에는 포함하지 않는다.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright-core');
const sharp = require('sharp');
const { createKongiArt } = require('../public/kongi-character.js');

const house = '홈 Jasoseorap Home';
const materials = '소재 창고 빈 화면 Jasoseorap Empty Materials';

// Windows 아이콘의 각 크기에 독립된 투명 PNG를 넣는다. 256px은 디렉터리에서 0으로 표시한다.
function windowsIcon(entries) {
  const header = Buffer.alloc(6 + 16 * entries.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  let offset = header.length;
  for (const [i, [size, png]] of entries.entries()) {
    const pos = 6 + 16 * i;
    header[pos] = header[pos + 1] = size === 256 ? 0 : size;
    header.writeUInt16LE(1, pos + 4);
    header.writeUInt16LE(32, pos + 6);
    header.writeUInt32LE(png.length, pos + 8);
    header.writeUInt32LE(offset, pos + 12);
    offset += png.length;
  }
  return Buffer.concat([header, ...entries.map(([, png]) => png)]);
}

async function render(source) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    args: ['--disable-gpu'],
  });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error));
    await page.goto(pathToFileURL(path.join(source, '미리보기.html')).href);
    const images = await page.evaluate(async () => {
      const fonts = await document.fonts.load('800 14px Heejoy', '상황');
      if (!fonts.length) throw new Error('경험 카드 글꼴을 불러오지 못했습니다.');
      const png = (...args) => window.drawIcon(...args).toDataURL('image/png').split(',')[1];
      return [png('home', 2048, false), png('home', 960, true), png('emptyMaterials', 2160, false, 300, 216)];
    });
    if (errors.length) throw errors[0];
    return images.map(data => Buffer.from(data, 'base64'));
  } finally {
    await browser.close();
  }
}

async function main() {
  if (!process.argv[2]) throw new Error('3D_Assets 경로를 지정하세요.');
  const gallery = path.resolve(process.argv[2]);
  const original = path.join(gallery, '원본', '자소서랍 Jasoseorap');
  const source = path.join(original, 'source');
  const app = path.join(__dirname, '..', 'public');
  const preview = fs.readFileSync(path.join(source, '미리보기.html'), 'utf8');
  if (!preview.includes('kongi-character.js')) throw new Error('공통 작화를 사용하는 미리보기가 필요합니다.');

  // file:// 미리보기에도 같은 함수를 일반 스크립트로 제공한다. 별도 서버가 필요 없다.
  fs.writeFileSync(path.join(source, 'kongi-character.js'),
    '// 자소서랍 public/kongi-character.js에서 자동 생성합니다. 수정 후 dev/render-kongi.js를 실행하세요.\n' +
    createKongiArt.toString() + '\n');
  const [large, menu, card] = await render(source);
  const encode = image => image.png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer();
  const files = new Map();
  for (const [name, image] of [[house, large], [materials, card]]) {
    const png = await encode(sharp(image));
    for (const dir of [gallery, original]) files.set(path.join(dir, name + '.png'), png);
  }
  for (const size of [24, 36, 48, 72]) {
    const png = await encode(sharp(menu).resize(size));
    files.set(path.join(app, 'nav-home-' + size + '.png'), png);
    files.set(path.join(original, 'renders', house + ' - 메뉴 ' + size + 'px.png'), png);
  }
  for (const width of [360, 720, 1080]) {
    const height = width / 360 * 259;
    files.set(path.join(app, 'materials-empty-' + width + '.png'),
      await encode(sharp(card).resize(width, height, { fit: 'fill' })));
  }
  const entries = [];
  for (const size of [16, 32, 48, 64, 128, 256]) {
    entries.push([size, await encode(sharp(size <= 48 ? menu : large).resize(size))]);
  }
  files.set(path.join(original, house + '.ico'), windowsIcon(entries));
  for (const [file, data] of files) fs.writeFileSync(file, data);
  console.log('콩이 그림 ' + files.size + '개를 저장했습니다.');
}

main().catch(error => { console.error(error); process.exitCode = 1; });

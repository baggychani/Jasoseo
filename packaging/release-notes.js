'use strict';

// 지금 버전의 릴리스 설명을 출력한다: node packaging/release-notes.js
// 앱의 '새로워진 점'과 같은 public/changes.json을 쓴다.
const fs = require('node:fs');
const path = require('node:path');
const { assetName } = require('../setup-update');
const REPO = process.env.GITHUB_REPOSITORY || 'baggychani/Jasoseorab'; // Actions가 지금 이름을 넣어 준다
const PUBLIC = path.join(__dirname, '..', 'public');

function appVersion() {
  const version = /APP_VERSION = '(\d+\.\d+\.\d+)'/.exec(fs.readFileSync(path.join(PUBLIC, 'app.js'), 'utf8'))?.[1];
  if (!version) throw new Error('APP_VERSION을 읽지 못했습니다.');
  return version;
}

function readChanges() {
  return JSON.parse(fs.readFileSync(path.join(PUBLIC, 'changes.json'), 'utf8'));
}

function releaseNotes(version = appVersion(), changes = readChanges()) {
  const entry = changes.find(c => c.version === version);
  if (!entry?.items?.length) throw new Error(`public/changes.json에 ${version}의 바뀐 점이 없습니다.`);
  return `## 새로워진 점

${entry.items.map(i => `- ${i.title} · ${i.text}`).join('\n')}

## 설치와 업데이트

64비트 Windows 10·11용입니다. [설치 파일](https://github.com/${REPO}/releases/download/v${version}/${assetName(version)})을 받아 실행하세요. 쓰던 버전 위에 설치해도 글과 설정은 그대로 남습니다.

1.4.1부터는 자소서랍을 열고 ‘지금 업데이트’를 눌러도 됩니다. 1.4.0 이하는 자동으로 업데이트되지 않으니 설치 파일을 직접 실행하세요. 설치 파일에 Windows 코드 서명 인증서가 없어 첫 실행 시 보안 안내가 표시될 수 있습니다.
`;
}

module.exports = { appVersion, readChanges, releaseNotes };
if (require.main === module) process.stdout.write(process.argv[2] === '--version' ? appVersion() : releaseNotes());

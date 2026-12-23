'use strict';

// CI에서 직전 설치본의 실제 해시 재검사·설치 실행 경로를 쓴다. 공개 전이므로 배포 서버 조회만 생략한다.
const path = require('node:path');
if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('CI 전용 시험입니다.');
const app = path.join(process.env.LOCALAPPDATA, 'Programs', 'Jasoseol');
const { setupStore, readInstall } = require(path.join(app, 'setup-update'));
const { version } = readInstall(app);
const file = path.resolve(process.argv[2]);
setupStore({ version, dir: path.dirname(file) }).apply({ file, digest: process.argv[3] })
  .catch(e => { console.error(e.message); process.exitCode = 1; });

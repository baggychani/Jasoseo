'use strict';

// 공식 GitHub 저장소. 이름은 바뀔 수 있으므로 업데이트는 바뀌지 않는 번호로 확인한다.
// 이름으로 물으면 이름을 바꾼 뒤 다른 주소로 넘겨지고, 옛 이름으로 저장소를 새로 만들면 엉뚱한 곳을 보게 된다.
const ID = 1478845850; // gh api repos/<이름> --jq .id. 배포 자동화가 실제 저장소와 같은지 매번 확인한다.
const API = 'https://api.github.com/repositories/' + ID + '/releases/';
const WEB = 'https://github.com/', OWNER = 'baggychani';
const NAMES = ['Jasoseorab', 'Jasoseo']; // 새 이름, 옛 이름. Git으로 설치한 PC만 쓴다.
const REMOTES = NAMES.map(name => `${WEB}${OWNER}/${name}.git`);

const isRemote = url => NAMES.some(name =>
  [`${WEB}${OWNER}/${name}`, `${WEB}${OWNER}/${name}.git`].some(x => x.toLowerCase() === url.replace(/\/$/, '').toLowerCase()));

// 위 번호의 릴리스가 알려 준 주소만 넣는다. 저장소 이름은 무엇이든 되지만 소유자, 버전, 파일 이름은 같아야 한다.
function isDownload(url, tag, file) {
  const start = `${WEB}${OWNER}/`, end = `/releases/download/${tag}/${file}`;
  return typeof url === 'string' && url.startsWith(start) && url.endsWith(end) &&
    /^[A-Za-z0-9._-]+$/.test(url.slice(start.length, -end.length));
}

module.exports = { ID, API, REMOTES, isRemote, isDownload };

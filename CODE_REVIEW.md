# 자소서랍 1.5.0 구조 정리

홈 제목은 히조이 600, 24px 인사말로 표시한다. 펼친 메뉴와 접힌 메뉴는 같은 순서로 만든다. 보관함의 만료 일정은 오늘부터 내년 같은 날까지 포함하며 2월 29일이라면 다음 해 2월 말까지다. 홈 알림은 만료 전 90일부터 만료 후 30일까지 유지한다.

| 변경할 기능 | 관련 파일 |
|---|---|
| 화면 이동과 편집기, 공통 입력 | [app.js](public/app.js) |
| 새 지원서·지원서 설정·문항 설정 | [project-forms.js](public/project-forms.js)의 `openProjectForm`이 배경 클릭을 막고 각 폼에 입력과 제출 처리를 연결한다. |
| 공통 스타일과 화면별 스타일 | [style.css](public/style.css), [styles](public/styles/) 폴더 |
| 홈·인사말·왼쪽 내비게이션 | [home.js](public/home.js), [공통 아이콘](public/icons.js) |
| 자동 저장·복구·충돌·수정 기록 | [editor-save.js](public/editor-save.js), [임시본 저장](public/draft-store.js) |
| 오른쪽 탭 구성·제목·아이콘·화면 연결 | [editor-tools.js](public/editor-tools.js)의 `tools` |
| 소재 창고와 문항에 연결하는 소재 | [materials.js](public/materials.js) |
| 자격·스펙 보관함과 만료 계산 | [specs.js](public/specs.js), [spec-expiry.js](public/spec-expiry.js) |
| 증빙 파일 목록·첨부·저장과 파일 모음 화면 | [spec-files.js](public/spec-files.js), [spec-file-browser.js](public/spec-file-browser.js) |
| PDF 페이지 보기 | [pdf-viewer.js](public/pdf-viewer.js), [attachment-store.js](attachment-store.js), [thumbs.ps1](thumbs.ps1) |
| 증빙 판독·선택 적용 | [화면](public/spec-extract.js), [입력·결과 검증](spec-extract.js), [모델 요청](chatgpt.js) |
| 지원서 파일과 탭 개수 | [project-files.js](public/project-files.js)의 `ProjectFiles`와 [회귀 테스트](test/project-files.test.js) |
| 공통 삭제 버튼·테마 전환 | [hold-delete.js](public/hold-delete.js), [motion.js](public/motion.js), [화면 찢기](public/tear.js), [화면 그림](public/snapshot.js), [삭제 테스트](test/hold-delete.test.js) |
| 답변 검색과 휴지통 화면 | [search.js](public/search.js), [trash.js](public/trash.js) |
| 업데이트 창과 ‘새로워진 점’ | [update.js](public/update.js), [whats-new.js](public/whats-new.js), [바뀐 점 목록](public/changes.json), [회귀 테스트](test/whats-new.test.js) |
| 배포 자동화 | [release.yml](.github/workflows/release.yml), [설치 시험](packaging/test-setup.ps1), [릴리스 설명](packaging/release-notes.js) |
| HTTP 요청과 현재 데이터 폴더 선택 | [server.js](server.js) |
| 지원서와 이력, 소재·스펙, 파일, 휴지통 | [project-store.js](project-store.js), [list-store.js](list-store.js), [attachment-store.js](attachment-store.js), [trash-store.js](trash-store.js) |
| 저장 순서와 기기 전환, 잠금 검사, 복사 | [device-sync.js](device-sync.js), [sync-lock.js](sync-lock.js), [sync-storage.js](sync-storage.js), 이름 전환 [sync-rename.js](sync-rename.js), 막힌 폴더 정리 [sync-repair.js](sync-repair.js) |
| 핸드폰에서 고친 글 넣기와 고르기 | [phone-notes.js](phone-notes.js), [phone.js](public/phone.js), [회귀 테스트](test/phone-notes.test.js) |
| 공통 파일 쓰기·경로 ID 검증 | [data-files.js](data-files.js) |

서버는 폴더를 전환할 때 저장소와 기록 캐시를 함께 교체한다. [통합 테스트](test/store-integration.test.js)는 임시 폴더를 연결한 뒤 저장·첨부·복구·내보내기를 확인하고 연결을 풀어 사본까지 검사한다. 브라우저는 [index.html](public/index.html)의 순서로 각 스크립트를 실행한다. 오른쪽 도구는 개별 화면이 준비된 뒤 등록한다.

[app.js](public/app.js)에 공통 상태와 패널 너비 조절, 키보드 처리가 남아 있다. 화면 간에 공유하는 상태와 명령은 여전히 일반 스크립트에서 참조한다.

## 1.3.3 수정 내역

2026년 12월 16일에 선정한 9건을 수정했다. 아래의 1.3.2 검토는 수정 전 발생 조건을 기록한 문서다. 당시 줄 번호는 현재와 다를 수 있다.

| 영역 | 적용한 보호 조치 |
|---|---|
| Drive 연결 | [전용 폴더 식별과 구조 확인](sync-storage.js#L28), [미리보기 재검사와 명시적 덮어쓰기](device-sync.js#L193)를 적용했다. |
| Drive 잠금 | [잠금 획득](sync-lock.js#L72) 조건을 연결·사용·해제에 공통 적용했다. 강제 인수는 명시적 동작으로 한정했다. |
| 로컬 백업 | [임시 사본](sync-storage.js#L167)에 먼저 복사한다. 폴더를 읽지 못하면 교체를 중단하고 설정 저장 실패 시 이전 상태로 돌린다. |
| 창별 임시본 | [저장 키와 복구 후보](public/draft-store.js)를 분리했다. 이전 형식도 인식한다. |
| 소재·스펙 | [동일 파일에서 목록과 버전](list-store.js#L29)을 함께 생성한다. |
| 데이터 복구 | [손상된 원본](project-store.js#L200)의 보관과 대조에 실패하면 쓰기를 중단한다. |
| 수정 기록 | [저장 시점의 본문](public/editor-save.js#L507)을 고정하고 이후 편집을 별도로 추적한다. [미확인 자동 기록](public/editor-save.js#L418)은 재시도한다. |
| ChatGPT | [대화·초안·요청](public/ai.js#L190)을 지원서별로 분리하고 선택 문구가 현재 문항과 일치하는지 확인한다. |
| 설치·종료 | [프로세스 확인](stop.ps1)에 설치 경로와 사용자, 세션, 시작 시각, 부모 관계를 사용한다. |

가상 자료로 [저장·동기화](test/storage-safety.test.js), [임시본·이력](test/draft-store.test.js), [ChatGPT 전환](test/ai-session.test.js)을 확인했다. 실제 두 기기의 Drive 전파 지연과 실계정 응답은 검증하지 않았다. Drive는 편집을 한 기기씩 넘겨 쓰는 방식이다.

## 1.3.2 검토 기록

2026년 12월 16일 작업 폴더 기준. 아래 위험은 코드를 따라가며 확인한 발생 조건이다. 실제 사용자 자료의 손실 여부는 조사하지 않았다. 이번 변경에서 고친 화면 문제는 마지막에 구분했다.

## 기기 연동을 확대하기 전에

**지금은 사람마다 별도 전용 폴더를 쓰고, 한 폴더에서는 한 기기만 편집하는 편이 안전하다.** 연결을 바꾸기 전에는 저장을 마치고 전체 ZIP을 동기화 폴더 밖에 보관한다. 이미 연결했다면 확인을 위해 일부러 끊었다가 다시 연결할 필요는 없다.

1. **일반 폴더를 앱 데이터로 오인해 덮어쓸 수 있다.** 선택한 폴더에 `projects`만 있어도 그 폴더 자체가 연동 대상이 된다. 지원서가 0개면 다른 파일이나 소재·스펙이 있어도 화면은 ‘데이터 없음’으로 표시하고 덮어쓰기 재확인을 생략한다. 이때 ‘이 컴퓨터 데이터 옮기기’를 누르면 서버는 백업을 시도한 뒤 기존 `projects` 전체와 목록 두 개를 지우고 복사한다. 반대로 ‘폴더 데이터 쓰기’를 골라도 연결 시점에 `projects`가 사라지면 복사 방향이 바뀐다. 전용 폴더 식별자와 파일 구조를 확인하고, 알 수 없는 내용·읽기 오류·미리보기 이후 변경이 있으면 작업을 중단해야 한다. [대상 판정](server.js#L1049) · [미리보기와 버튼](public/sync.js#L122) · [연결과 교체](server.js#L1075)
2. **연결과 해제가 다른 기기의 잠금을 우회한다.** 연결 시 대상 복사가 잠금 획득보다 앞선다. 이후 `acquire(true)`를 호출하고, 연결 해제 중에도 잠금이 없으면 같은 호출을 한다. 다른 기기가 편집 중이거나 동기화가 덜 끝난 상태에서 진행될 수 있다. 첫 쓰기 전에 일반 잠금을 확인하고, 강제 전환은 사용자가 명시적으로 선택한 경로로 제한한다. [잠금 조건](server.js#L908) · [연결](server.js#L1099) · [해제](server.js#L1106) · [강제 전환](server.js#L1164)
3. **Drive 읽기 오류로 로컬 첨부 사본이 삭제될 수 있다.** `mirrorBig`은 원본 디렉터리 읽기 실패를 빈 배열로 바꾸고, 그 안에 없는 항목을 로컬 사본에서 삭제한다. 또 본문을 먼저 교체해 첨부 복사 실패 시 서로 다른 시점의 사본이 섞일 수 있다. 연결을 끊을 때 지원서 수만으로는 이를 걸러내지 못한다. 원본 확인 실패 시 삭제를 금지하고, 본문과 첨부를 모두 검증한 사본만 전환한다. 실패한 사본의 시각과 상태도 화면에 표시한다. [파일 비교](server.js#L944) · [사본 교체](server.js#L964) · [연결 해제](server.js#L1110)

## 저장과 복구

| 우선도 | 발생 조건과 영향 | 권장 조치 |
|---|---|---|
| 높음 | [소재·스펙 조회](server.js#L1363)가 목록과 버전을 따로 읽는다. 사이에 저장이 끝나면 이전 내용에 새 버전이 붙어 [다음 저장](server.js#L435)에서 충돌을 놓칠 수 있다. | 파일을 한 번만 읽고 같은 바이트에서 목록과 버전을 얻는다. 잘못된 형식은 빈 목록으로 취급하지 않는다. |
| 높음 | [지원서 임시본](public/app.js#L394)이 지원서 ID 하나로 두 창에서 공유된다. 한 창의 [저장 성공](public/app.js#L440)이 다른 창의 미저장 복구본을 삭제할 수 있다. 복구 선택 대기 중에는 추가 입력의 임시 저장도 건너뛴다. | 창별 임시본을 분리하고 응답받은 수정분만 지운다. 복구 대기본은 별도로 둔다. |
| 높음 | [본문](public/app.js#L419)과 [목록](public/app.js#L511)이 서버 응답 전에 저장 대기 표시를 지운다. 그 사이 [창 종료](public/app.js#L708)나 [연동 새로고침](public/sync.js#L214)이 발생하면 실패를 확인하지 못한다. [외부 변경 조회](public/app.js#L630)도 본문 저장만 기다린다. | 요청 중인 저장까지 추적한다. 목록별 저장 완료를 기다린 뒤 다시 읽고, 소재·스펙에도 복구본을 둔다. |
| 높음 | [손상된 지원서 처리](server.js#L319)가 원본 복사 실패를 무시한 채 보관 성공을 기록하고 쓰기를 계속한다. | 복사와 검증을 마치기 전까지 원본 교체를 막는다. |
| 중간 | [수동 버전 저장](public/app.js#L1398) 중 더 입력해도 응답이 오면 수정 표시가 지워진다. [문항 이탈](public/app.js#L697)은 이력 요청 실패를 무시한다. 본문이 저장돼도 최신 자동 이력이 빠질 수 있다. | 요청한 수정 번호와 현재 번호가 같을 때만 표시를 지운다. 실패한 이력은 재시도한다. |
| 중간 | [비교창의 부분 반영](public/compare-view.js#L85)은 미리보기 상태다. [수동 닫기](public/app.js#L1808)에는 확인이 있지만 [충돌창](public/app.js#L552)과 [자동 새로고침](public/sync.js#L214)은 첨삭창만 기다린다. | 미반영 편집이 있는 모든 창에 동일한 닫기·교체 규칙을 적용한다. |
| 중간 | [첨부 이름](server.js#L501)을 150자로 줄인 뒤 [중복 번호](server.js#L533)를 붙이면 다시 길이를 넘어 열기·삭제가 실패할 수 있다. `.tmp`, `desktop.ini` 등은 업로드에 성공해도 [목록](server.js#L523) 또는 [ZIP](backup.js#L40)에서 제외된다. | 중복 번호 길이를 먼저 확보한다. 지원하지 않는 파일명은 업로드 전에 안내하고 목록과 백업의 규칙을 통일한다. |

## ChatGPT와 설치

- **지원서 전환** — [대화](public/ai.js#L336)는 지원서별이지만 미전송 질문과 응답 중 상태는 공유된다. A의 초안이 B에 보이거나 B의 [보내기](public/ai.js#L426)가 A의 응답을 중지할 수 있다. 질문과 요청은 지원서별로 분리하고 선택 구절에는 문항 ID도 기록한다.
- **계정 전환** — [로그아웃](chatgpt.js#L298) 후 이전 [로그인](chatgpt.js#L161) 또는 [갱신](chatgpt.js#L191) 응답이 도착하면 토큰을 다시 기록할 수 있다. [기존 토큰 재사용](chatgpt.js#L121)은 동일 세션의 갱신에만 허용하고 이전 세션의 요청은 무효화한다.
- **시작 실패** — [로그인 설정](chatgpt.js#L75)을 읽지 못하면 빈 상태로 덮어쓰기를 시도한다. 쓰기까지 실패하면 [서버 초기화](server.js#L1422)도 중단될 수 있다. 설정 손상 시 원본을 보존하고 편집기는 독립적으로 실행한다.
- **설치·종료** — [설치](install.ps1#L41)와 [종료](stop.bat#L4)는 4321 포트를 쓰는 다른 프로그램도 강제 종료할 수 있다. 종료 스크립트는 다른 경로의 같은 이름 스크립트까지 선택할 수 있다. 실행 때 기록한 프로세스 ID, 실행 파일, 프로젝트 경로를 함께 확인한다.

## 화면과 코드 구조

- **오른쪽 탭** — 첨삭·메모의 [제목은 18px, 위 여백은 25px](public/notes.css#L93)이다. [소재·참고·점검](public/style.css#L432)은 기본 여백 16px와 12~12.5px의 소제목을 쓴다. 첫 제목과 본문 안의 소제목을 구분하고, 같은 역할의 첫 행에만 공통 높이와 여백을 적용한다. 파일 미리보기와 채팅은 공간을 넓게 쓰는 현재 구조가 적합하다.
- **프런트엔드** — [상태](public/app.js#L155), 저장, [화면 전환](public/app.js#L733), [버튼 처리](public/app.js#L2086)가 한 파일에 모여 있다. [스크립트 로드 순서](public/index.html#L24)에도 의존한다. 저장 대기·복구·충돌을 먼저 하나의 모듈로 묶고, 각 패널은 데이터 변경과 표시 여부를 나눠 처리한다. 탭을 누를 때 입력창과 미리보기를 재생성하지 않는 것이 기준이다.
- **서버** — 지원서·목록 저장, 첨부 관리, Drive 연동, HTTP 처리가 같은 파일에서 현재 데이터 경로를 공유한다. 연동 모듈에 원본과 대상 경로를 명시적으로 넘기고, 검증·복사·전환 순서를 고정한다. [원자적 JSON 쓰기](server.js#L85)와 [충돌 양쪽 보관](server.js#L341)은 유지한다.
- **배포 준비** — 현재 작업 폴더에는 `backup.js`, `public/project-files.js`, 글꼴, 테스트 등 Git 미추적 파일이 있다. 다른 기기로 옮길 때 기존 파일의 변경분만 복사하면 기능이 빠진다. 사용자 데이터와 인증 설정은 계속 제외한다.

## 이번에 수정하고 확인한 범위

- [글꼴](public/style.css#L339)은 로고 800, 홈 인사말과 [빈 화면 제목](public/style.css#L972) 600으로 구분했다. [자격·스펙](public/specs.js#L224)은 분류별 접기와 검색을 결합하고 중복 파일 이동 버튼을 제거했다. 첫 항목 입력·마지막 항목 삭제 시 CSV 내보내기도 갱신한다.
- [탭 전환](public/app.js#L1184)에서 파일 패널을 유지하고 [파일 처리](public/project-files.js#L53)를 분리했다. 같은 탭 재선택은 재요청하지 않는다. 다른 탭에서 목록으로 복귀할 때는 바뀐 목록만 다시 그린다.
- 기존 Node 테스트 42개가 통과했다. 가상 자료로 Edge에서 글꼴, 분류 접기·검색·복원, 파일 목록과 텍스트 미리보기 유지 여부를 확인했다. 실제 Drive 두 기기, 계정 전환, Windows 설치·종료, 모든 브라우저와 화면 폭은 실행 검증하지 않았다.
- 다음 회귀 테스트는 임시 폴더에서 일반 `projects` 보존, 다른 기기 잠금, 첨부 읽기 실패, 두 창에서 동시에 저장하는 경우부터 추가한다.

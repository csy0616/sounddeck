# SoundDeck

브라우저 안에서 음악을 듣고, 꾸미고, 편집하는 개인용 음악 보관함 겸 스튜디오입니다.
음원은 서버로 보내지 않고 모두 사용자의 브라우저에서 처리합니다.

## 기능

| 영역 | 내용 |
| --- | --- |
| 보관함 | 커버 플로, 노래와 앨범 보기, 검색과 정렬, 플레이리스트, 백업과 복원 |
| 곡 정보 | 앨범 커버, 제목, 아티스트, 발매일, 트랙 번호, 음반 번호, 가사(시간 맞춤 가능), 여러 곡 한 번에 편집 |
| 스튜디오 | 파형 편집(자르기, 삭제, 복사, 붙여넣기, 페이드, 뒤집기, 이어붙이기), 되돌리기, 템포와 키, BPM 찾기, 박자 눈금, 메트로놈 |
| 소리 | 좌우 밸런스와 폭, 8D 회전, 헤드폰 공간 음향, 10밴드 이퀄라이저, 저음, 선명도, 음압, 울림 |
| 녹음과 변환 | 녹음 후 바로 MP3, MP4/MOV/M4A/WAV/FLAC/OGG/WebM을 MP3(128, 192, 256, 320kbps)나 WAV로 변환 |
| 계정 | 이메일 가입과 로그인, 곡 정보와 플레이리스트, 커버를 MySQL에 동기화 |

"헤드폰 공간 음향"은 직접 만든 입체 효과이며 정식 Dolby Atmos가 아닙니다.

## 편집과 단축키

- 고른 곡의 칸을 한 번 더 누르거나 F2를 누르면 표에서 바로 고칩니다. Tab은 다음 칸, Enter는 저장, Esc는 취소입니다.
- 가사와 커버까지 고치려면 Ctrl+I를 누르거나 마우스 오른쪽 버튼 메뉴에서 정보 편집을 고릅니다.
- 앨범 화면에서 앨범을 누르면 수록곡이 열리고, 앨범 정보 편집으로 한꺼번에 고칩니다.
- 정보 편집은 Ctrl+Z로 한 단계씩 되돌리고, 처음 정보로 되돌리기로 보관함에 넣었을 때의 정보를 되살립니다. 소리 편집은 스튜디오의 원본으로 되돌리기로 풉니다.
- 곡이나 앨범을 더블클릭하면 재생됩니다.
- 전체 단축키는 사이드바의 단축키나 `?`로 봅니다. 코드는 `public/js/ui/shortcuts.js`와 `studio.js`에 있습니다.

## 음정 보정

- 스튜디오의 음정 화면에서 부른 노래를 음표로 보고, 음표를 끌거나 자동으로 맞춰 고칩니다. 녹음 화면의 음정 맞추기로 바로 열 수 있습니다.
- 음표를 복사, 잘라내기, 붙여넣기(Ctrl+C, X, V)할 수 있고, 양 끝을 끌어 길이를 바꿉니다. 다른 음표의 박자는 밀리지 않습니다.
- 음정은 YIN으로 찾고 TD-PSOLA로 옮깁니다. 외부 라이브러리 없이 `public/js/audio/pitch.js`에 직접 구현했고, 브라우저 안의 워커에서 계산합니다.
- 고치지 않은 구간은 원본 샘플을 그대로 씁니다. 목소리 하나만 담긴 소리에서 동작하고, 반주가 섞인 노래에는 맞지 않습니다.

## 기술

- **Frontend:** EJS, Bootstrap 5, Vanilla JS(ES 모듈)
- **Backend:** Node.js, Express 5, MySQL
- **Audio:** Web Audio API, WebAssembly(Signalsmith Stretch, LAME), Web Worker
- **Storage:** IndexedDB(음원과 커버), MySQL(계정, 곡 정보, 플레이리스트, 커버)

## 실행

Node.js 20.11 이상과 MySQL 8이 필요합니다.

```bash
npm install
```

MySQL에서 데이터베이스와 계정을 만듭니다.

```sql
CREATE DATABASE sounddeck CHARACTER SET utf8mb4;
CREATE USER 'sounddeck'@'localhost' IDENTIFIED BY '비밀번호';
GRANT ALL ON sounddeck.* TO 'sounddeck'@'localhost';
```

`.env.example`을 `.env`로 복사해 `DB_PASSWORD`와 `SESSION_SECRET`을 채운 뒤 실행합니다.

```bash
npm run db:init   # 테이블 만들기
npm run db:seed   # 테스트 데이터 넣기 (선택, 개발용)
npm run dev       # http://localhost:3000
npm test          # 편집 로직과 API 테스트
```

로그인 없이 화면만 보려면 `npm run build:static`으로 `dist/`를 만들어 정적 호스팅에 올리면 됩니다.

## 폴더 구조

```
sounddeck/
├─ .github/               이슈와 PR 양식
├─ app.js                 서버 시작점
├─ routes/                주소와 기능 연결
├─ controllers/           요청을 받아 검사하고 응답
├─ models/                MySQL 조회와 저장
├─ middleware/            로그인 확인, 세션, 보안 헤더, 에러 처리
├─ db/
│  ├─ connection.js       MySQL 연결 설정
│  ├─ schema.sql          테이블
│  ├─ seed.sql            개발용 테스트 데이터
│  └─ run.js              db:init, db:seed 명령
├─ views/                 EJS 화면
│  ├─ index.ejs
│  └─ partials/           header, navbar, footer와 화면별 조각
├─ public/
│  ├─ css/                common.css(공통)와 화면별 CSS
│  ├─ images/
│  ├─ js/
│  │  ├─ common.js        공통 함수
│  │  ├─ main.js          화면 전환과 시작
│  │  ├─ store.js, db.js  보관함 상태와 IndexedDB
│  │  ├─ sync.js          서버 동기화 (나중에 고친 쪽이 남음)
│  │  ├─ audio/           재생, 편집, 효과, 템포, BPM, 파일 변환
│  │  └─ ui/              화면별 동작
│  └─ vendor/             브라우저용 오픈 소스 배포 파일
├─ scripts/               vendor 복사, 정적 체험판 만들기
└─ test/                  편집 로직과 API 테스트
```

## Git 규칙

커밋은 `develop`에서 만든 작업 브랜치에 하고, PR로 `develop`에 합칩니다. `main`에는 직접 push하지 않습니다.

```bash
git checkout develop
git pull origin develop
git checkout -b feature/기능명
```

| 브랜치 | 용도 |
| --- | --- |
| `main` | 최종 제출과 배포 |
| `develop` | 개발 내용 통합 |
| `feature/기능명` | 새 기능 |
| `fix/수정명` | 버그 수정 |
| `docs/문서명` | 문서 수정 |
| `chore/작업명` | 설정, 패키지, 폴더 정리 |

커밋 메시지는 `타입: 작업 내용` 형식입니다. 예: `feat: 로그인 화면 구현`

| 타입 | 뜻 |
| --- | --- |
| `feat` | 새 기능 |
| `fix` | 버그 수정 |
| `docs` | 문서 수정 |
| `style` | CSS, 화면 스타일 수정 |
| `refactor` | 코드 구조 개선 |
| `chore` | 설정, 패키지, 폴더 정리 |
| `db` | DB 관련 작업 |

- 이슈와 PR 제목 앞에는 `[FE]`, `[BE]`, `[DB]`를 붙입니다.
- PR은 작업 브랜치에서 `develop`으로 보내고, 양식의 항목을 채웁니다.
- `node_modules/`와 `.env`는 올리지 않습니다.
- DB 구조, `package.json`, `app.js`, `common.css` 같은 공통 파일은 바꾸기 전에 먼저 공유합니다.

## 설계에서 신경 쓴 점

- **비파괴 편집:** 자르기와 페이드를 조각 목록으로만 기록해서, 되돌리기가 음원 복사 없이 바로 됩니다.
- **들리는 그대로 저장:** 미리 듣기와 내보내기가 같은 효과 그래프를 씁니다.
- **원본 음질 유지:** 편집은 32비트 실수로 계산하고, 새 곡으로 저장해도 손실이 없습니다. 원본 샘플레이트로 디코딩하고, 편집하지 않은 MP3는 다시 압축하지 않고 태그만 바꿀 수 있습니다.
- **보안:** bcrypt 해시, 로그인 때 세션 재발급, 로그인 시도 제한, Origin 확인, CSP, 사용자별 데이터 분리.

## 한계

- 음원 파일은 기기 사이에 옮겨지지 않습니다. 다른 기기에서는 백업 파일로 복원하세요.
- 브라우저가 저장 공간을 비우면 음원이 사라질 수 있습니다. 백업을 권합니다.
- 긴 파일은 메모리를 많이 씁니다. 스테레오 48kHz 기준 1분에 약 23MB입니다.
- BPM은 추정값이라 절반이나 두 배로 나올 수 있습니다.

## 사용한 오픈 소스

`public/vendor/`에 배포 파일을 그대로 담았습니다. (`npm run vendor`로 다시 만들 수 있습니다)

Bootstrap(MIT), Mediabunny와 @mediabunny/mp3-encoder(MPL-2.0, LAME은 LGPL), Signalsmith Stretch(MIT), browser-id3-writer(MIT), Pretendard(OFL-1.1)

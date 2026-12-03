# SwingLab — 나스모 정면 스윙 분석 개인 PWA

컴퓨터 없이 아이폰(iOS Safari)에서 골프존 나스모(NASMO) 정면 영상을 직접 분석하고, 구글 드라이브 전용 폴더(`SwingLab_NASMO`)에 보관하며, Gemini AI 구질 코칭과 베스트 샷 vs 미스 샷 비교를 수행하는 개인용 PWA 앱입니다.

---

## 주요 기능
- **온디바이스 정면 관절 분석 (`MediaPipe Pose Web`)**: 별도 서버 없이 아이폰 브라우저 안에서 33개 관절 추적
- **자동 구간 탐지 & 정량 지표**: 어드레스 / 테이크백 / 백스윙 탑 / 임팩트 / 팔로우스루 / 피니시 + 머리 스웨이·업다운, 체중 이동, 척추 기울기(역피벗), 핸드퍼스트, 왼팔 펴짐(치킨윙), 템포 비율
- **가이드라인 오버레이 플레이어**: 0.25x / 0.5x / 1x 슬로우모션, 프레임 단위 이동, 관절·머리박스·척추선·골반선·손궤적 토글
- **샷 비교**: 잘 맞은 샷(A) vs 미스 샷(B)을 임팩트 프레임 기준으로 자동 동기화 비교 + 지표 차이(Delta) 테이블
- **구글 드라이브 자동 보관**: 내 구글 드라이브에 `SwingLab_NASMO` 폴더를 자동 생성해 영상(`.mp4`)과 분석 결과(`.json`) 동기화
- **Gemini AI 구질 코칭**: 핵심 구간 4장 + 정량 지표 + 구질 결과 + (같은 클럽 베스트 샷이 있으면 자동 비교)를 기반으로 원인 분석 및 교정 드릴 생성

---

## 1. 무료 HTTPS 배포 (아이폰 PWA 설치용)

iOS Safari에서 PWA 설치와 구글 로그인을 사용하려면 **HTTPS 주소**가 필요합니다. 별도 빌드 없이 이 폴더(`swinglab-pwa`)를 그대로 올리면 됩니다.

### 방법 A: Cloudflare Pages (가장 간단 · 무료)
1. [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Workers & Pages** → **Create** → **Pages** → **Direct Upload**
2. 프로젝트 이름 입력 (예: `my-swinglab`) → `swinglab-pwa` 폴더를 그대로 드래그 앤 드롭 → 배포 완료
3. 생성된 `https://my-swinglab.pages.dev` 주소로 아이폰 Safari 접속!

### 방법 B: GitHub Pages (무료)
1. GitHub 새 저장소 생성 후 `swinglab-pwa` 안의 파일들을 업로드
2. 저장소 **Settings → Pages → Branch: main** 설정 → 생성된 `https://<아이디>.github.io/<저장소>/` 접속

---

## 2. 아이폰 홈 화면에 앱으로 설치
1. iPhone **Safari**에서 배포한 HTTPS 주소를 엽니다.
2. 하단 **공유 버튼(□↑)** → **홈 화면에 추가**를 탭합니다.
3. 이제 컴퓨터 없이 아이폰 홈 화면 아이콘으로 일반 앱처럼 실행할 수 있습니다.

---

## 3. 구글 드라이브 전용 폴더(`SwingLab_NASMO`) 연동 설정 (최초 1회)
1. [Google Cloud Console](https://console.cloud.google.com/)에서 새 프로젝트 생성
2. **API 및 서비스 → 라이브러리**에서 **Google Drive API** 검색 후 **사용(Enable)** 클릭
3. **OAuth 동의 화면** → 외부(External) 선택 → 앱 이름(`SwingLab`) 입력 → **테스트 사용자**에 본인 구글 이메일 추가
4. **사용자 인증 정보 → 사용자 인증 정보 만들기 → OAuth 클라이언트 ID**
   - 애플리케이션 유형: **웹 애플리케이션**
   - 승인된 자바스크립트 원본(Authorized JavaScript origins): 배포한 주소 입력 (예: `https://my-swinglab.pages.dev`)
5. 발급된 **클라이언트 ID(`...apps.googleusercontent.com`)**를 복사해 SwingLab **설정 탭**에 붙여넣고 **Google 로그인 및 연결** 클릭!

---

## 4. Gemini AI 코칭 키 설정 (최초 1회)
1. [Google AI Studio](https://aistudio.google.com/apikey)에서 무료 **Gemini API Key** 발급
2. SwingLab **설정 탭 → Gemini API Key**에 입력 후 저장 (키는 내 아이폰에만 저장됩니다)

---

## 로컬 PC 테스트 방법
```powershell
cd swinglab-pwa
python -m http.server 8080
```
브라우저에서 `http://localhost:8080` 접속

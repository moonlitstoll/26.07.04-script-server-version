# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**Media Analyzer (AI Shadowing Helper)** - Google Gemini AI 기반 오디오/비디오 분석 웹앱으로, 외국어 쉐도잉 학습을 위한 전사(transcription) 및 문장별 심층 분석 도구입니다. 주 타겟 언어는 베트남어-한국어이며, 다국어를 지원합니다.

## Commands

All commands run from this directory (`media-analyzer/`, the git repository root):

```bash
npm install        # 의존성 설치
npm run dev        # 개발 서버 (Vite)
npm run build      # 프로덕션 빌드
npm run lint       # ESLint
npm test           # vitest 1회 실행
npm run test:watch # vitest 감시 모드
npx vitest run src/utils/__tests__/speechSegments.test.js   # 파일 하나만
```

배포: **Vercel이 main 브랜치 푸시를 자동 배포한다.** `git push origin main`이 곧 배포다.
(`npm run deploy`는 안내 메시지만 출력하고 종료. `gh-pages` 브랜치는 옛 방식의 잔재 — 사용 안 함.)

## 이 파일과 작업 기록

- 이 파일에는 **꼭 지킬 규칙과 안내만** 둔다. 날짜별 작업 기록·검증 수치·경위는 `docs/작업기록.md`에 있다(2026-12-17 원문 그대로 옮김). 아래 「…」는 그 파일의 같은 이름 절이다. 손대는 기능의 절은 작업 전에 읽을 것.
- 새 기록은 `docs/작업기록.md`의 해당 절 끝에 쓰고, 여기에는 규칙 한두 줄 + 절 안내만 더한다.
- **코드를 고쳤으면 커밋 전에 `REVIEW.md`에서 고친 것에 해당하는 줄을 골라 확인한다.**
- 고장을 고쳤는데 또 생길 만한 것이면 `REVIEW.md`에 한 줄을 더한다('이것을 고쳤으면 → 저것을 확인한다', 끝에 커밋 번호 — 고친 커밋 다음에 적거나 빼도 된다). 같은 줄이 있으면 더하지 말고 그 줄을 고친다.

## 테스트 — 「테스트 (`src/utils/__tests__/`)」

- 테스트는 `src/utils/__tests__/`·`src/services/__tests__/`의 순수 함수 위주. 재생 엔진·훅·서비스는 브라우저/타이밍 의존이라 여기서 못 잡는다(수동 확인 필요).
- **테스트가 실제로 코드를 보는지 반드시 확인할 것.** ①**사본을 import 하면 안 된다** — 반드시 상대경로로 실제 소스를 import 할 것. ②**단정에 상수를 그대로 쓰면 무의미해진다** — **경계 회귀는 실측 사례를 숫자로 박아둘 것**. ③검증: 상수를 일부러 옛 값으로 되돌리고 `npm test`가 **실패하는지** 본다(변이 확인).
- 가드 테스트엔 다른 기준을 통과하는 그럴듯한 값을 쓸 것(엉뚱한 값은 다른 상한에 먼저 걸려 변이를 못 잡는다).
- 로직을 복제해 테스트하지 않는다(사본 검증). 클로저인 줄 파서(`transcribeStream` 안 `parseLine`)는 **옮기지 않고** 가짜 모델로 `transcribeWithResume` 실제 루프를 돌려 검증한다(`stage1Parsers.test.js`).
- **새 파일(untracked)에 변이를 넣고 `git checkout`으로 되돌리면 안 된다** — 변이 확인은 커밋 뒤에 하거나 사본을 떠 둘 것.
- Stage 1 줄 형식은 `services/stage1Line.js`(`LINE_REGEX`는 `[HH:MM:SS.ms]`·대괄호 안 빈칸도 받음), 숫자 병기 폭주 정리는 `stripRunawayNumberAnnotations`(**이미 저장된 대본은 고쳐지지 않는다** — 새로 전사), 끊김 이어받기는 `services/stage1Resume.js` + `gemini.js#transcribeWithResume`.

## 인터넷 없이 열기 — 「인터넷 없이 열기 (2026-11-15, `public/sw.js`)」

- **화면(HTML)은 서버 먼저, 3초 안에 못 받거나 실패하면 저장본.** 저장본 먼저 방식은 쓰지 않는다.
- **저장 목록은 빌드가 채운다**(`public/sw.js`는 틀, `vite.config.js`의 `emit-service-worker` → `src/utils/swBuild.js`). ffmpeg·`version.json`·`/api`는 저장하지 않는다. 저장본은 이번 것 + 바로 앞 것만.
- **`vercel.json`이 없는 파일을 `index.html`(200)로 돌려준다** — 설치 때 HTML이 온 자리는 실패로 보고 저장본을 통째로 버린다.
- **AI 버튼은 숨기지 않고 누를 때 안내**(`utils/online.js`). 자동 분석은 '분석 전' 그대로 두고 '멈춤' 띠 → 연결되면 `resumePaused`. **잇는 길을 새로 만들면 '이미 도는 분석이 있으면 시작 안 함'을 꼭 지킬 것(요금 두 번).**
- 개발 서버에서는 저장 담당을 등록하지 않는다. 받아오는 글꼴을 다시 넣으려면 `public/sw.js`의 저장 목록에도 글꼴 파일을 넣어야 한다.

## Architecture

### Two-Stage AI Pipeline (핵심 아키텍처)

분석은 2단계 파이프라인으로 처리됩니다:

- **Stage 1 (전사/Transcription)**: `services/gemini.js#extractTranscript` - 미디어 파일을 Gemini에 전송하여 타임스탬프 기반 전사. 스트리밍 응답을 증분 파싱하며, 환각(hallucination) 방지를 위한 3중 방어망(중복 감지, 역행 방지, 종료 마커 검증) 내장. 함수 시그니처는 `(file, apiKey, modelId, options)` — options 객체에 totalDuration, temperature, topP, signal, antiRecitation, chunkEnabled, chunkMinutes 등 포함.
- **Stage 2 (분석/Analysis)**: `services/gemini.js#analyzeBatchSentences` - 전사된 문장들을 25개씩 배칭하여 번역+의미 청크 분석. 동시 요청 수는 모델별 차등(Pro: 2, 기타: 3). 분석 결과 파싱 정규식은 `ANALYSIS_PREFIX_STRIP` 모듈 레벨 상수로 통합. 2.5 모델은 `thinkingBudget: 0`으로 불필요한 생각 토큰 절약. **주의: 9대 분석 규칙과 출력 형식 마커(`--- [INDEX] START/END ---`)는 반드시 user prompt에 포함해야 함. systemInstruction으로 옮기면 모델이 마커 형식을 따르지 않아 파싱 실패 발생.**

프롬프트는 `services/prompts.js`에 분리되어 있으며, 9대 분석 규칙(의미 청크 통합, 한자 병기 금지, 미니멀리즘 등)이 핵심입니다. Stage 1 프롬프트에는 번역 금지 규칙과 1줄 1문장 철칙이 포함됩니다.

### 프롬프트를 고칠 때 (공통 교훈)

- **예시 한 줄이 규칙 글보다 세게 먹히고, 엉뚱한 칸으로 번진다.** 지시를 세게 쓰면 오히려 틀린 게 늘었다(♪ 강화, 〈〉 '확실할 때만', `·원뜻` 이름표, 1단계 '첫 단어' 규칙 9, '6단어 이상 2청크' — 전부 시험 후 버림, 다시 제안하지 말 것).
- 예시 문장은 시험 문장과 다른 단어·문장을 써야 시험이 오염되지 않는다(`stage2ChunkRule.test.js`가 단정).
- **한 번 돌린 결과로 판단하지 말 것** — 같은 모델도 실행마다 편차가 크다(최소 3회). 확률적 이탈은 최소 수십 묶음을 돌려야 보인다.
- **결과를 모델 탓으로 돌리기 전에 어느 모델이 만든 결과인지부터 확인할 것.**

### Stage 2 단어 풀이 표기 — 「Stage 2 단어 풀이 표기 (v4, 2026-10)」

- **모든 단어를 빠짐없이, 단어마다 뜻 하나**(문법 단어도 매번), 쉼표 나열 금지. 문맥 뜻은 **`문맥 뜻←본뜻`**(본뜻으로 짐작 안 될 때만, 괄호 안에서만). **청크 뜻(굵은 글씨 뒤)에 화살표 금지.**
- 소리 닮은 한자어는 `♪`(한국어 한자 뜻풀이는 폐지, 일상에서 안 쓰는 한자어엔 금지). 합성어 부품은 `〈〉`(베트남어 음절 순서, 부품마다 제 뜻이 있을 때만, ♪ 단어엔 안 씀). 고유명사는 한글 발음만. **괄호 속 괄호 금지**(숫자 병기 `mười(10)`는 예외). ⚡ 안에는 '그 표현(원어): 뜻'만(종류·말투 꼬리표 없음).
- 안전망(`analysisParser.js`): `flattenNestedParens`는 새 응답 저장 때만(`stage2Parser`) — **옛 캐시에 쓰면 깨지므로 표시 단계에서 부르지 말 것.** `tidyGlosses`는 저장 직전 + 화면(`TranscriptItem`)·`parseChunks`(옛 캐시에도 안전). `hideAddedNote`·`fixArrows`는 **화면 전용, 저장본은 그대로**. ♪는 괄호 안 단어 풀이 전용(`stripMainNote`).
- **괄호 풀이 안의 `/` 나열은 정리하지 않는다**(옛 v3 캐시 정보가 크게 줄어든다).
- 청크 누락은 모델 버릇 → `runStage2`의 '누락 자동 재시도'(`analysisCoverage.js#shouldAdoptMissingRetry` — 빠진 단어가 줄었을 때만 채택).

### Stage 1 스트림 끊김 감지 + 이어받기 — 「Stage 1 스트림 끊김 감지 + 이어받기 (2026-09)」

- 정상 완료는 `finishReason: STOP`(또는 90% 이후 `[END_OF_AUDIO]`). 없으면 끊김(`StreamIncompleteError`). `MAX_TOKENS`·`OTHER`·반복 루프·`RECITATION`도 끊김. **SAFETY 등 그 밖의 차단과 4xx는 기존대로 오류.**
- 반복 루프 감지(`isRunawayRepeat`, `LOOP_DUP_LINES`) 때 **반드시 연결까지 끊을 것(`ctrl.abort()`)** — `break`만 하면 SDK tee 때문에 출력 한도까지 생성·과금된다.
- 이어받기는 마지막으로 온전히 받은 줄의 시작부터, 줄바꿈 전 마지막 조각은 버린다. 다시 받은 '버렸던 줄'은 원래 시각을 쓴다(`spliceResume`). 시각이 30초 넘게 거꾸로 가면(`TIMELINE_RESTART_BACK_SEC`) 끊고 이어받기, 구간 시작 1분(`RESUME_REUPLOAD_MIN_SEC`) 안에서 끊기면 처음 요청을 그대로 다시 보낸다.
- Transcribe 1도 같은 루프(`transcribeWithResume`의 `receive` = `transcribe1.js#wordsReceiver`)로 끝까지 받았는지 본다 — **끝 사유를 기록만 하고 저장하는 길을 새로 만들지 말 것.**
- 재정렬·구간 재전사/복구는 끊김을 **감지만** 한다(조용히 문장이 빠지지 않게 실패로 알림).
- 받아쓴 뒤 1분 넘게 빈 곳은 다시 듣는다(`gapRelisten.js`, 기준·한도 상수 두 줄). **있던 문장은 바꾸지 않고, 못 들은 곳은 `gapNotes`로 꼭 알린다.** 3.1 Flash Lite는 시각이 대목째 몇 분씩 어긋나기도 하니 시각만 보고 '없는 말'이라 하지 말 것(`shiftedText.js`). `onGaps`는 첫 받아쓰기만 넘긴다(두 번 듣기에 넘기면 돈이 두 번).
- 「Transcribe 1을 메인으로 쓰기 전 보완」·「통째로 빠지는 말 줄이기」: 두 번 듣기는 1단계가 3.1 Flash Lite든 Transcribe 1이든 돈다(견주기용 둘째 글만 20분씩 나눔 — 첫 받아쓰기는 나누지 말 것). 첫 대본은 빈 곳을 다시 듣기 전에 저장하고 남은 일은 `gapRest`. 빠진 말(`patchTalk.js`)은 **서로 다른 모델 둘이 같은 말이라고 할 때만 넣고, 못 채우면 꼭 알린다.** 그 노란 줄은 [복구] 단추를 눌러야만 요청이 나가고, 사용자가 고르기 전에는 대본을 안 바꾼다. 듣는 모델은 `LISTEN_MODEL`·`RESCUE_MODEL` 상수.
- 「갈린 말 가리기 (2027-01-02)」: 두 글이 다르게 적은 토막은 `settleDisputes`(값싼 모델 → 못 정한 것만 비싼 모델)가 듣고 `utils/settleTalk.js`가 낱말마다 투표로 대본을 고친다. 비싼 모델에게 들려줄 길이는 `BEST_SHARE`가 한도다(없애면 요금이 1.5배를 넘는다). 들었는데 안 넣은 말(`DROP_WORDS`)은 말없이 버리지 말고 앞 문장에 표시한다. 한 모델만 들은 말로 대본을 늘리지 않는다(`unproven`, 가장 잘 듣는 모델만 예외). 대본에 없는 글자(다른 나라 말)는 넣지 않고 표시만 한다(`hush`).

### 대용량 파일 — 「대용량 파일 지원 (File API + 청크 분할)」

- 오디오 15MB 이하 inlineData, 초과는 File API. 올리기 실패 시 다시 올리고(4xx 제외), 그래도 실패하면 14MB(`INLINE_FALLBACK_MAX_MB`) 이하만 inline, 더 크면 `UploadFailedError`. 크기 안내는 413일 때만.
- **청크 분할 전사는 설정에서 숨김 — 다시 보이게 하지 말 것**(`loadFromStorage`가 꺼짐으로 읽음, 코드는 남아 있음).
- 오디오 추출은 `extractAudioBlob` → `blobToGeminiPart` 2단계.

### Anti-RECITATION Mode (저작권 필터 회피)

`gemini.js#buildStage1Prompt` - 노래/연설 등 Gemini RECITATION 필터에 걸리는 콘텐츠를 위한 옵션 모드:
- **분절 기호 삽입**: 전사 본문의 단어 사이에 지정 기호(※ 등)를 N단어마다 삽입 → 연속 일치를 끊어 필터 우회
- **받아쓰기 재프레이밍**: 프롬프트를 "전사"가 아닌 "청취 받아쓰기 연습"으로 재정의
- 파싱 시 `makeMarkerStripper`로 기호 자동 제거 → 최종 대본에 흔적 없음
- 설정: `antiRecitation`(on/off), `markerChar`(기호 문자), `markerInterval`(삽입 간격)

### Audio Extraction

`utils/audioExtractor.js` - FFmpeg.wasm 싱글스레드:
- `extractOriginalAudio` — 비디오에서 오디오 트랙을 무변환(demuxing) 적출. SharedArrayBuffer 불필요. 실패 시 원본 파일 그대로 전송하는 폴백 존재.
- `splitAudio` — 오디오 Blob을 시간 기준으로 청크 분할 (무변환 copy). 청크 분할 전사에서 사용.

### 학습 기능 — 「학습 기능 (가리기 학습/클로즈)」

- 재료는 Stage 2 의미 청크(`parseChunks`). `buildCloze`는 시드(`idx + round + difficulty`) 난수로 **단어** 단위 가림(초급 약 25%/중급 50%/고급 75%/전체 100%).
- 하단 눈 버튼이 단계를 정한다(`drillView`, 휘발성 — 일반 화면의 `showAnalysis`·`showBreakdown`을 건드리지 않는다). 가리기를 켤 때·난이도 변경·새 문제 때는 눈 꺼짐부터. 답을 열기 전에는 분석 칸을 그리지 않는다(정답이 들어 있다).
- 오답 복습은 지웠다(`miniapp_learn_progress`는 지우지도 읽지도 않는다).
- **잠금화면 이전/다음(MediaSession)은 App 한 곳에서 한 번만 등록**하고 ref로 최신 `goPrev`/`goNext`를 부른다. 점프 시 반복 타겟 재조준(`jumpToSentence`가 `loopTargetIdxRef` 갱신).

### 문장 편집 · 다시 전사 — 「문장 편집 — 구간 재전사 · 문장 나누기 (2026-09)」

- 계산은 `utils/sentenceEdit.js`·`utils/liveMerge.js`(순수), 실행은 `useMediaAnalysis`, 화면은 `SentenceEditDialogs.jsx`. 구간 교체 규칙 = 시작 시각이 [start,end) 안인 문장만(`indicesInRange`).
- **⚠️ 구간 재전사의 이웃 조각 거르기는 `isLeakedFrom`** — `dropSimilarTo`·`isBoundaryLeakFragment`를 쓰면 안 된다(진짜 새 문장이 사라짐). 조각 0초에 찍힌 첫 줄 구제는 구간 재전사에서만.
- **저장 형식 함정**: `sanitizeData`는 `s`/`timestamp`가 `seconds`보다, `o`가 `text`보다, `a`가 `analysis`보다 우선 → 문장을 바꿀 때는 짝을 함께 바꾸고 analysis/a를 비운다.
- 끝이 잘린 문장은 `speechEnd`를 비우고 **`speechEndGraftRef`에서도 그 키를 지운다**.
- **실행취소(`makeEditUndo`)는 재분석을 먼저 abort한 뒤 그 편집만 되돌린다.** 삭제(`deleteSentences`)도 분석이 돌고 있으면(`stage2ActiveRef`) 멈추고 남은 미분석 문장을 이어서 돌린다.
- 재전사 계열은 `runRetranscribeJob` 공통 뼈대. 저장 방식은 **일부러 다르다**(문장별·복구 `persistCache`, 구간 `persistEdit`+휴지통+실행취소).
- **오래 걸리는 작업은 '지금 대본'에 넣는다**: 문장은 번호가 아니라 `lineKey`로 찾고, `ctx.live()`/`ctx.land()`로 반영, 한 번에 하나(`retranscribeQueueRef`), 실패·빈 결과는 `ctx.fail()`(분석 재개), 편집·반영은 `commitData`. '다시 전사 중' 표시는 대본을 쓰는 자리마다 `syncBusyFlags`로 맞춘다 — **빼먹으면 그 카드를 영영 못 누른다.**
- 2단계 분석도 자기 문장만 합친다(`mergeAnalysis`, `owned`). 빈 대본은 저장하지 않는다.
- **`filesRef` 거울은 `useLayoutEffect`로 맞춘다(App) — `useEffect`로 되돌리지 말 것.**
- 재분석은 옛 분석을 `_prev`에 보관(실패·중단이면 `restorePrev`), 분석 규칙 버전은 문장별 `av`. 저장 실패는 `unsavedRef` + `[data-banner="unsaved"]` 띠로 계속 보인다. 끝까지 못 받은 전사는 `metadata.incomplete` 띠.
- 녹음 소리(`captureSegmentWav`)는 끊기면 넘기지 않는다(`captureShortfall`이 받은 길이·재생 길이 **둘 다** 본다). 시작하자마자 멈춰도 문구는 '끊김'('차단'이라 하면 남은 구간 녹음이 전부 꺼진다).
- 전사 중단은 세대 번호(`stage1GenRef`)로 각 단계 뒤 확인. 첫 전사 중인 파일을 또 올리면 합류(`stage1KeysRef`, 지울 때는 자기 표시인지 확인).
- **번호 따라가기(`utils/lineAnchors.js#makeRemap`)** — 고른 문장·편집 창·반복 기준·강조는 대본이 바뀌면 같은 문장의 새 번호로 옮긴다. **번호를 오래 들고 있는 코드를 새로 만들면 여기에 물릴 것.**
- 재생 버튼은 이벤트 순간의 `v.paused`를 따른다. 멈춰 있을 땐 반복 되감기를 하지 않는다. 반복 중 ▶는 `jumpToSentence`. `_tie`는 휴지통에만(`sanitizeData`가 뗀다).
- 휴지통 복구 시 미분석 문장은 즉시 분석. **미리 듣기는 본 플레이어가 아니라 별도 `<audio>`(`usePreviewPlayer`)**.
- 문장 다시 전사는 결과를 바로 넣지 않고 '어느 글로 할까요?' 창(`retranscribeChoice.js`)을 거친다(구간 직접 정하기·빈칸 복구는 바로 넣음).

### 대본 정확도 · 2단계 파서 — 「대본 정확도 자기 검증 (커버리지 검사 + 전사의심)」

- 커버리지 배지(누락/뭉침/과분할)는 `analysisCoverage.js`. 뭉침 기준은 `chunkLimits`(재분할·배지·누락 재시도 거부가 같은 기준, 배지만 `badgeMax`). 길이는 의미 단위(`countMeaningUnits`).
- **새 문장 필드는 `sanitizeData`(mediaUtils)의 반환 객체에 명시적으로 넣어야 캐시 재로드에서 살아남는다**(화이트리스트).
- 딱지 늘리기(`suspectCheck.js`·`transcriptDiff.js`): 번역 지시로 늘리기·자동 다시 전사·3/5분 나눠 듣기는 시험에서 탈락 — **다시 제안하지 말 것.** 의심 단어 뜻 가리기는 화면만, 저장본 그대로. 까닭이 두 번 듣기뿐인 문장은 단추 대신 흐린 점(`onlyHeardDifferently`) — 누르면 같은 길. **까닭(`by`)을 새로 더하면 단추로 둘지 점으로 둘지 정할 것.**
- Stage 2 파서는 `services/stage2Parser.js#parseStage2Response`: 블록 끝은 `min(자기 END, 다음 START, 길이)`. END 없는 블록은 다음 START가 있거나 마지막 블록 + `STOP` + [번역] 줄이 있을 때만 받는다. `[번역]` 줄이 없거나 비면 실패 → 그 문장만 재요청(`formatRetry`). 관대한 정규식은 일부러 안 넣었다. 이미 오염된 캐시는 그 문장만 재분석해야 한다.
- Claude + 베트남어가 아닌 묶음엔 언어 안내 한 줄(`looksVietnamese`) — **베트남어 묶음과 Gemini 요청은 지시문이 한 글자도 안 바뀐다.**
- 규칙 13 = 뜻 단위 청크('자르면 안 되는 곳' 6가지). **분석·재분석은 전부 2단계 모델(`stage2Model`)**, 3단계는 다시 받아쓰기(소리) 전용.
- **앞으로 안내 줄·배너를 만들 때는 닫기를 처음부터 같이 만든다**(사용자 지시). 재분석 노란 줄은 `staleDismissed`.
- 한 청크 문장도 초록 원문을 보인다(`dedupeSentenceInAnalysis` 제거) — **다시 넣지 말 것.**
- 전사의심(규칙 15, 선택 출력)은 파서가 `transcriptSuspect`로 추출(옛 캐시 호환 → `ANALYSIS_VERSION` 불변). 굵은 청크에 글자·숫자가 없는 줄(`**?**: ?`)은 저장 전에 버린다(`stage2Parser#isPunctOnlyChunk`).
- 받아쓰기 찌꺼기(`km(km)`, 앞 `[Người nói] ||`)는 `utils/textTidy.js`를 `sanitizeData`가 부른다.

### 대사만 재생 — 「대사만 재생 (Speech-Only Loop)」

- `speechEnd`는 별도 감지 패스(`detectSpeechEnds`). **`endSeconds`(seconds+3 조작값)는 여전히 신뢰 금지.**
- **`utils/speechSegments.js`가 유일한 경계 계산원.** 끝 패딩 `speechTailPad`(기본 `SPEECH_TAIL_PAD` 0.5)가 곧 '대사 잘림 안전 여유'다. `GAP_SKIP_MIN`(3초)은 어디를 건너뛸지 고르는 기준일 뿐 잘림 여유가 아니다.
- 슬라이더 상한 0.9는 산술적 천장(`0.9+2.0+0.05 < 3.0`). `TAIL_PAD_MIN/MAX`는 speechSegments가 단일 출처(하드코딩 금지). **`clampTailPad`를 반드시 통과시킬 것**(로드 시점·순수 함수 양쪽).
- **⚠️ 이름 충돌**: useAudioPlayer의 지역 `tailPad`는 모든 사용자의 반복 경계 — 섞지 말 것(prop은 `speechTailPad`). `speechTailPad`·`bufferTime`은 deps에 넣고, `loopGroupSize`/`speechOnly`/`speechOnlyRef`는 ref로 읽는다(deps 금지).
- **⚠️ 단위 테스트만으로는 배선을 못 잡는다** — 배선 변경 시엔 브라우저에서 값이 엔진까지 도달하는지 직접 확인할 것. 브라우저 검증: 탭을 visible로, 무음 파일+같은 크기 `File` 주입, **점프 시각은 `currentTime` setter를 감싸 기록**(폴링 금지).
- `wrapSkipTarget`을 `gapSkipTarget`과 합치지 말 것. `target >= se` 방어는 비정렬 배열로 단정할 것. `introSkipTarget`은 첫 문장 앞 3초 넘는 빈 곳.
- **`MIN_SPEECH_SEC`(0.05초)는 `useMediaAnalysis` 병합 검증과 `speechSegments.validSpeechEnd`가 같은 상수를 써야 한다.**
- 부분 재감지(`onlyMissing`) 병합은 **`requested` 집합으로 교차 검사 필수.** 판단 불가는 `speechEndSkipped`. 선택 재감지는 클립(`clipWindowForDetection`, 오프셋 왕복, 상한은 `MAX_SENTENCE_SEC`과 같은 출처, 같은-seconds 형제 확장, 문장별 try/catch).
- '대사 끝 없음' 배지·안내는 **건너뛸 수 있는 자리에만**(`couldSkipAfter`). 직접 맞추기 값은 같은 시각 형제 전부에.
- 긴 대본(>`SPEECH_PART_MAX` 130문장)은 조각으로 나눠 감지(`speechEndParts.js`). 1단계 업로드 재사용은 `audioReuse.js`(46시간). 자동 감지는 분석이 끝나는 모든 경로에서(`autoSpeechEnds`).
- `failureNotice`는 오류 끝의 받은 글 꼬리를 **먼저 떼고** 다른 규칙을 돌린다.
- **주의 — 감지는 `isAnalyzing`을 세우지 않는다**(`speechDetectBusy`). 감지 관련 상태를 다룰 땐 두 조건을 항상 같이 검토할 것. `purgeLocal`에는 감지 가드가 없다(알려진 한계).
- `graftSpeechEnds`: 채우기만 하고 덮어쓰지 않는다, `seconds`+`text`가 둘 다 같을 때만. Stage 2 재개 경로에도 반드시 **이식본**을 넘길 것.
- **⚠️ 상태 업데이터 실행 타이밍에 의존하지 말 것** — 최신 사본 ref(`filesRef`)에서 동기적으로 읽어 계산하고, 상태에는 결과만 반영한다(업데이터는 순수하게).
- **⚠️ 음량(RMS) 기반 교차검증은 폐기 — 다시 하지 말 것.** 1단계 지시문 '첫 단어' 규칙·말소리 판별기(Silero VAD)도 안 하기로 함.
- **저장 실패는 반드시 성공 토스트보다 우선** — `persistCache`의 반환값(`{ok, reason, message}`)을 검사할 것.
- **`runStage2`의 2번째 인자는 '신원'이다** — 호출부는 항상 원본 신원(`sourceFile`/`targetFile`)을 넘길 것(메모리 적재본은 size가 달라 캐시가 쪼개진다).

### 클라우드 — 「클라우드 동기화 — 현재 **꺼짐** (2026-07)」·「클라우드 저장 규약 (다시 켤 때 — 데이터 유실 방지)」

- `services/cloudSync.js`의 `CLOUD_ENABLED = false`. 정지는 `getPassphrase()`가 `''`을 반환하는 단일 초크포인트.
- **⚠️ 금지된 대안**: 함수마다 개별 가드를 넣으면 `getFavorites`가 `[]`를 반환해 **로컬 즐겨찾기를 영구 삭제**한다.
- 다시 켤 때는 「클라우드 저장 규약」을 반드시 다시 읽을 것: `saveMeta`에 오래된 스냅샷 data를 **절대** 넘기지 말 것, `api/save-meta.js`는 기존 meta를 못 읽으면 503, blob 읽기 캐시버스트 + `cacheControlMaxAge: 60`, `partial`이면 `retryPendingUploads` **반드시 보류**, **`loadCloud`에서 대본을 로컬 캐시에 저장하면 안 된다**, `loadCloud`에는 Stage 2 재시작 가드가 없다.
- Toast: `onClose`는 내부 ref로 고정, effect deps는 `[duration]`만. Stage 2 덮어쓰기 경합 — **문장별 새 필드를 추가하면 같은 경합을 반드시 검토할 것.**

### 재생 링크(blob URL) — 「재생 링크(blob URL) 수명 관리 — 검은 화면 방지」

- 자가 복구는 `handleMediaError`(1분 안에 2회, `recoverGate`). 갈아끼울 때 자리·재생 여부를 지킨다(`prepareMediaRecover`/`pickRecover`). **지킬 것**: ① `runSync` 첫머리의 `readyState === 0 || recoverRef.current` 가드를 빼지 말 것 ② `handlePause`에서 `wantPlayAtRef`를 지우지 말 것 ③ 안 틀기로 정했으면 `setIsPlaying(false)`를 직접.
- 복구를 포기하면 재생 주소를 비운다(`giveUpMedia`). **loadCache는 낡은 URL을 재사용하지 않는다**, 옛 URL 회수는 5초 지연. **중복 항목 금지**(같은 파일은 기존 항목 갱신). `resetPlayerState`는 **duration도 반드시 0으로**.

### Data Flow & State Management — 「Data Flow & State Management」

- **State**: `App.jsx`가 최상위 상태 관리 (files 배열, activeFileId 등)
- **툴바 팝오버**: `components/ToolbarPopovers.jsx`, App의 `toolbarPopover` 하나로 한 번에 하나. **반드시 body 포털(createPortal)로 띄워야 함**(툴바가 overflow-x-auto + backdrop-blur). 가로 위치는 `placePopoverLeft`.
- **Settings**: `hooks/useSettings.js`의 `config` + `updateField`(즉시 localStorage). **토글 콜백은 반드시 `updateField('x', prev => !prev)` 형태로 쓸 것**(memo 카드 리렌더 방지). `setItem`은 try/catch.
  - **⚠️ config 경계**: '마지막 설정'으로 유지되는 게 이로운 것만 넣는다. `selectMode`·모달 열림·검색어·`drillMode`는 넣지 않는다(테스트가 단정). SettingsModal 'Cancel'은 진입 스냅샷으로 변경 필드만 되돌린다.
- **Custom Hooks**: `useMediaAnalysis` (파일 업로드/분석/취소, **순차 분석 큐**), `useMediaCache` (캐시 로드/삭제, Stage 2 abort 연동), `useAudioPlayer` (재생 제어, 싱크 엔진, `setLoopActive`로 반복 강제/복원), `useKeyboardShortcuts`, `useEscapeToClose` (모달 ESC 닫기 — 겹친 모달은 LIFO 스택으로 최상위 하나만)
- **Cache(대본 저장 칸)** — 「대본 저장 칸 (2027-01)」: `gemini_analysis_{파일명}_{크기}` 키로 IndexedDB `MediaSmartScriptsDB`에 저장, 켤 때 메모리에 올려 두고 읽는다. `utils/cacheUtils.js`의 `parseCacheEntry`/`saveCacheEntry`로 통합 관리. Stage 1 완료 시 중간 저장 후 Stage 2 진행.
  - **대본을 `localStorage`에서 바로 읽고 쓰지 말 것** — 목록·읽기·쓰기·지우기는 모두 `utils/scriptStore.js`(테스트가 단정). `localStorage`의 대본은 옮기기 전 사본이라 낡았다. 지우거나 덮지 않는다(사용자가 그 대본을 지울 때만 같이).
  - **저장 결과는 `saveCacheEntry(...).done`이 말한다** — `ok: true`만 보고 '저장됨'이라고 알리지 말 것.
  - **새 칸이 비워지면 알리고(`lostScripts`), 두 칸에서 따로 고친 글은 시각으로 고르지 않고 묻는다(`scriptAsides`·`pickScriptAside`).** 대본 목록(`miniapp_script_list`)은 새 칸에 다 적힌 뒤에만 적고, 켤 때는 새 칸보다 먼저 읽는다. 안 고른 글(`kept`)은 지우지 않는다.
  - **휴지통도 같은 코드로 따로 둔 DB(`MediaSmartTrashDB`)에 넣는다**(「휴지통도 새 저장 칸으로」). 대본 DB에 섞지 말 것. 훅에서는 `toTrash`·`fromTrash`로만 쓴다(못 적으면 알린다).
  - **영상 DB(`MediaSmartAnalyzerDB`)의 버전을 올리지 말 것** — 옛 판으로 되돌리면 영상을 하나도 못 연다.
- **Media Storage**: IndexedDB (`MediaStore.js`) - 원본 미디어 파일 blob 저장. 캐시 로드 시 미디어 복원에 사용.
- **순차 분석 큐**: `analysisQueueRef`+`processAnalysisQueue`가 하나씩 끝까지 직렬 처리(`runFullAnalysis({awaitStage2:true})`).
- **중단 스위치는 영상마다** (`Map<fileId, AbortController>`, `stage2Progress`도 fileId별) — **전역 스위치로 되돌리지 말 것.**
- **⚠️ `f.isAnalyzing`은 '전사(Stage 1) 중'만 뜻한다** — Stage 2 진행 여부는 **`stage2ActiveRef`(`Map<fileId, 실행중 개수>`)**로 판별한다.
- 저장 상태는 실제 분석된 문장 기준(`saveStatusOf`, 'partial'), 기록 창 깜박임은 지금 도는 영상만(`cacheStatusOf`, `runningKeys`). 진행 띠의 재시도 사유는 `onStatus`(묶음당 전체 기다림 상한은 아직 없다).
- 파일을 다시 올려도 남은 분석을 이어서 한다. **`loadCache`는 Stage 2가 도는 중이면 재개를 건너뛴다**(중복 분석 비용). **저절로 넘어간 대본(`goScript` → `seamless`)은 재생만 — 유료 요청(남은 분석·대사 끝 찾기)을 시작하지 않는다**, 직접 열 때만 잇는다.
- 목록 순서: 즐겨찾기 묶음 위, 각 묶음은 최근 연 순(`utils/recentOpen.js`, 기록은 `loadCache`/`loadCloud` **시작 시**).
- **Stage 2 실패 문장**: `analysisFailed` → '다시 시도' UI(`reanalyzeSentences`).

### 한 손 버튼 — 「한 손 버튼 (2026-12-08)」

- 설정은 끔/켬 + 높이·좌우·진하기(1~60%) 막대. 진하기는 눌러도 그대로 — 누를 때 진해지게 되돌리지 말 것.
- **버튼 동작은 `components/TransportButtons.jsx` 한 곳에만 둔다** — 아래 줄과 떠 있는 버튼은 App의 `transport` 묶음 하나를 받는다. 한쪽에만 동작·값을 따로 넣지 말 것(`transportShared.test.js`).
- 떠 있는 버튼은 대본 스크롤 영역의 첫 자식(높이 0 sticky) — 영역 밖에 겹쳐 올리지 말 것. 고치기 중에는 숨긴다.

### Component Props 패턴

- `SettingsModal`은 `{config, updateField, onLockVault, onClose}` props 수신 (개별 setter 대신 `updateField` 함수 사용)
- `EmptyState`도 동일하게 `{config, updateField}`로 설정을 전달
- **문장 복사 버튼 (2026-12-08 사용자 결정)**: 카드 머리 줄 오른쪽 끝 아이콘, 문장만 복사(`utils/copyText.js` — 시각·화자 빼고 한 줄, 숫자 괄호 그대로). 성공은 체크 1.5초, 안내 줄은 실패할 때만. 가리기·고치기 중 숨김. 한 손 버튼이 가리면 한 손 버튼을 좌우 막대로 비킨다(복사 아이콘 자리는 옮기지 않는다, 2026-12-20 사용자 결정).
- `TranscriptItem`은 카드 내에서 문장 종결 부호(`.` `?` `!`) 기준 시각적 줄바꿈 처리. drill 관련 props(`drillMode/difficulty/drillRound`) 추가됨. **memo 컴포넌트이므로 App은 콜백을 안정 참조(useCallback/idx는 컴포넌트 내부에서 바인딩)로 넘겨 재생 중 currentTime 틱마다 전체 카드가 리렌더되지 않게 함.**
- **모달 공통**: `SettingsModal`/`CacheHistoryModal`/`TrashModal`/`ConfirmModal`은 `useEscapeToClose` + backdrop `onClick`(내용은 `stopPropagation`)로 ESC·배경 클릭 닫기. SettingsModal의 ESC/배경은 '유지', 명시적 Cancel만 스냅샷 복원.

### Key Utilities

- `utils/mediaUtils.js` - 미디어 길이 추출(getMediaDuration), 데이터 정규화(sanitizeData), 타임스탬프 자동 보정, 감지결과 구제(graftSpeechEnds)
  - **⚠️ `getMediaDuration`은 반드시 타임아웃이 있어야 한다** (보임 8초/숨김 1.5초 후 WebAudio `decodeAudioData` 폴백) — 백그라운드 탭에서 메타데이터 로딩이 영영 안 끝나 8곳이 스피너만 돌며 멈췄다.
- `utils/languageUtils.js` - 행 내 반복 감지(`analyzeIntraLineRepetition`) - 환각 텍스트 필터링/축약
- `utils/timeUtils.js` - 시간 포맷 변환 (parseTime)
- `utils/cacheStatus.js` - 캐시 상태 판별(getCacheStatus), 표시명 추출(getCacheDisplayName)
- `utils/cacheUtils.js` - 캐시 엔트리 파싱(parseCacheEntry) 및 저장(saveCacheEntry)
- `utils/analysisParser.js` - 문장 analysis → 의미 청크 배열(parseChunks). 클로즈·향후 어휘 기능의 공용 부품
- `utils/clozeUtils.js` - 시드 난수(mulberry32) + 난이도별 가릴 청크 선택(buildCloze)

### 화면·디자인 — 「휴대폰 탭 크기 · 툴바 정리」·「문구·기록 창·설정 창·글꼴 마무리」·「2차 점검 뒤 고친 것」·「2차 점검 나머지」·「사용자 피드백 3건」

- **툴바는 최대한 얇게가 우선(사용자 결정)** — **대본 면적을 잡아먹는 크기 키우기는 하지 말 것.** 투명 가상요소로 누르는 자리만 넓히는 건 괜찮다(높이 0).
- 툴바는 평소 숨김(제목 줄 '도구 ▾'), 열림 여부는 일부러 저장하지 않는다. 도구 칩의 점은 가리기일 때만. 툴바 오른쪽 끝 '고치기' 버튼 한 번 = 선택 모드(`FixMenuPopover`는 지웠다). 휴지통·빠진 대사는 고치기 줄 오른쪽(`selectRowExtras`, 문장을 고르면 숨김). 버튼이 늘면 스크롤 말고 윗줄 빈자리 → `⋯` 메뉴.
- 진행바는 터치 끌기 동안 시각·막대만 따라가고 손을 뗄 때 한 번만 이동. 앱 루트는 `h-dvh`. 배속은 그림(`<video>`)에도 같이 건다. 영상 키우기는 같은 `<video>` 요소를 두고 배치만 바꾼다. className을 따옴표 문자열 안에 `${}`로 쓰지 말 것(lint·테스트가 못 잡음).
- **부르는 말**: 처음 하는 일은 '받아쓰기', 받아쓴 문장을 다시 하는 일·버튼·배지는 '다시 전사'. 화면 글에 '전사'·'재전사'를 따로 쓰지 않는다. 영어 껍데기는 한국어로(상표 "MediaSmart Analyzer"는 그대로).
- 베트남어 문장은 `font-medium`, 초록 청크 `font-semibold` — **다시 굵게 올리지 말 것.** 단어 풀이의 원어 단어만 하늘색(`GlossText.jsx`). "단어: 뜻 +" 한 쌍 `inline-block` 묶기는 버림 — **다시 제안하지 말 것.**
- 실행취소 토스트 10초, 떠 있는 동안 보통 안내에 덮이지 않는다(`showToast`). 저장 대본 줄은 `TranscriptRow.jsx` 하나를 첫 화면·기록 창이 같이 쓴다.
- 전사 실패 화면 문구·버튼은 `utils/failureNotice.js#stage1FailureNotice`. 배속은 `utils/playbackRates.js`(`clampRate` 거침).
- 클라우드가 꺼져 있으면 확인창 문구에 '클라우드' 말 없음, '전부 지우기'는 영상·대본 전부 지운다. 키보드 접근성: `role=button tabIndex=0` + `onKeyActivate`, 전역 `:focus-visible`.

### Keyboard Shortcuts — 「Keyboard Shortcuts (구현: `hooks/useKeyboardShortcuts.js`, 표시: `components/ShortcutsHelp.jsx`)」

Space: 재생/일시정지, Enter: 반복 방식 바꾸기(반복 버튼과 같은 순환), B: 분석 토글, ←/→: 문장 이동(묶음 반복 중엔 묶음 안에서, 2초 넘게 들었으면 ←는 그 문장 처음으로), Shift+←/→: 앞·다음 대본(묶음 반복 중엔 묶음), ↑/↓: 5초 탐색, `[`/`]`: 배속 -/+, `?`: 도움말 토글. **단축키를 추가하면 `ShortcutsHelp.jsx`의 목록도 함께 갱신할 것**(둘이 따로 관리됨). ←/→는 App의 `keyPrev`/`keyNext`, Shift는 `keyHoldPrev`/`keyHoldNext`에 위임(모드 인식).

- **단축키는 같은 일을 하는 화면 버튼과 같은 함수를 쓴다** — 버튼 동작을 바꾸면 단축키·도움말도 같이 볼 것(`shortcutsMatchButtons.test.js`). 꾹 누른 자동 반복으로는 대본을 넘기지 않고, ←의 2초 규칙도 쉰다(앞 문장으로 계속 감).

- 묶음 반복 중: 짧게 = 묶음 안에서 한 문장씩(`stepInLoopGroup`, 앵커 안 옮김), 길게(0.4초 꾹·Shift·잠금화면) = 이전·다음 묶음. 문장을 누르면 묶음 안이면 그 문장만, 밖이면 새 묶음(`tapSentence`).
- **마우스로 누른 칸에 초점이 남아 있어도 Space·Enter는 단축키다**(`inputModality.js#focusedByKeyboard`, Tab으로 온 경우만 그 칸 누르기).
- **뒤 화면을 가리는 창이 열려 있으면 쉰다**(`hasOpenModal`). **새 창을 만들면 `useEscapeToClose`를 걸 것** — 안 걸면 ESC·휴대폰 '뒤로'(`useBackButton`)가 안 되고 단축키도 뒤에서 먹는다. 팝오버는 `{ modal: false }`.
- Space·Enter·B·?는 꾹 눌러도 한 번(`e.repeat` 무시). **Ctrl·Alt·Meta와 같이 누른 키는 건드리지 않는다.**

### 라이트/다크 모드 — 「라이트/다크 모드 (2026-10-18, 가지 `dark`)」

- 설정 '화면 테마'(시스템/라이트/다크), 규칙은 `utils/theme.js`. 툴바 테마 버튼은 일부러 없다(사용자 결정). Tailwind v4라 `index.css`의 `@custom-variant dark`가 `.dark` 클래스를 본다. **`theme.js`의 규칙을 바꾸면 `index.html` 인라인 스크립트도 같이 바꿀 것.**
- 색은 라이트 클래스 옆에 `dark:` 짝을 붙인다(라이트 클래스는 바꾸지 않음). **짝 규칙**(새 화면을 만들 때 따라 쓸 것): 바탕 `bg-slate-50`/`bg-[#F8FAFC]`→`dark:bg-slate-900`, 카드 `bg-white`→`dark:bg-slate-800`, 칩 `bg-slate-100`→`dark:bg-slate-700`, 글자 `text-slate-900/800/700/600/500/400`→`dark:text-slate-100/200/300/300/400/500`, 선 `border-slate-100/200`→`dark:border-slate-700`, 강조 연한 바탕 `bg-<색>-50`→`dark:bg-<색>-950/40`, 강조 글자 `text-<색>-600/700`→`dark:text-<색>-400/300`, 현재 문장 `bg-purple-100 text-purple-700`→`dark:bg-purple-900/50 dark:text-purple-200`, `text-black`→`dark:text-white`, 모달 배경 `bg-slate-900/40`→`dark:bg-black/60`, hover `hover:bg-slate-50`→`dark:hover:bg-slate-700`. 진한 단색 버튼·영상 박스·새 버전 줄의 흰 버튼은 그대로, 화자 배지는 뒤집는다. 다크의 주황 단색 버튼은 `dark:bg-amber-500/25~30` 짝.

## Configuration — 「Configuration」·「Claude API — 2단계 분석에서만 선택 가능 (2026-10-18, 가지 `api`)」

- 모든 설정은 `useSettings` 훅에서 `config` 객체로 통합 관리
- localStorage 키는 `miniapp_` 접두사 사용 (예: `miniapp_gemini_key`, `miniapp_stage1_model`, `miniapp_anti_recitation`, `miniapp_chunk_enabled`, `miniapp_chunk_minutes`, `miniapp_loop_active`, `miniapp_playback_rate`). 캐시(`gemini_analysis_*`)만 접두사 없음. 대본은 localStorage가 아니라 IndexedDB(위 Cache).
- 모델 목록은 `constants/models.js` 단일 출처(단계별 `stages`, 시험 근거는 그 파일 머리말). **구글이 옛 이름을 다른 모델로 몰래 이어 붙이므로 실제 모델 ID만 목록에 쓴다**(응답의 `modelVersion`으로 확인). 목록 밖 저장값은 `validModel` — **기본값 자체가 목록 안에 있어야 이 폴백이 성립한다.** 옛 선택은 `migrateModelChoices()`가 한 번만 옮긴다.
- **1단계 기본값(Transcribe 1, `useSettings.js`)과 `DEFAULT_MODEL_ID`(3.1 Flash Lite, 대사 끝 찾기 등 지시문이 필요한 일)는 다른 값이다 — 같이 바꾸지 말 것.**
- **새 모델 추가 전 실측 필수** — 오류가 안 나는 것과 쓸 만한 것은 다르다(문장 수·한 줄 최대 단어 수·마지막 시각 비교, 최소 3회). 3.x 모델은 `thinkingLevel`로 가장 낮게.
- **Claude는 소리를 받지 않는다** → 전사·재전사·대사 감지는 Gemini 고정, Claude는 2단계 분석(`analyzeBatchSentences`)에서만(Sonnet 5.5 하나). 요청은 공식 SDK(`maxRetries: 0`, `timeout` 명시, `thinking: { type: 'between_tools' }`, **temperature·topP를 보내지 않는다**), 지시문·마커·파서는 Gemini와 완전히 같다. 키가 없으면 오류로 멈춘다 — **Gemini로 몰래 바꾸지 않는다**(사용자 결정).
- `gemini-transcribe-1`은 1단계만(지시문을 안 받아 앱이 단어를 문장으로 묶음). **언어를 지정하지 말 것**(`vi-VN`이면 끝을 빠뜨림).
- Vite 설정에서 `@ffmpeg/ffmpeg`, `@ffmpeg/util`은 optimizeDeps에서 제외 (WASM)

## 작업 시작 전 룰

작업을 시작하기 전에 95% 확신이 들 때까지 저에게 추가 질문을 해주세요. 확신이 안 서면 코드를 작성하지 마세요.

## Language Note

코드 주석과 프롬프트는 한국어로 작성되어 있습니다. UI는 한영 혼용이며, 프롬프트 수정 시 9대 분석 규칙의 정합성에 특히 주의해야 합니다.

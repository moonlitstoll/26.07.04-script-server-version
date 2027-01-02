// 지원 모델의 단일 출처(Single Source of Truth) — Gemini + Claude.
// 화면 표시(SettingsModal), Stage 2 동시성(useMediaAnalysis),
// 유효성 검사(gemini.js·useSettings)가 모두 이 목록을 참조한다. 모델 추가/변경 시 여기만 수정.
//
// 필드:
//  - id: API 모델 ID (Gemini 또는 Claude)
//  - provider: 'gemini'(기본) | 'claude'. Claude는 소리를 못 받아(2026-10-17 실측: audio/document/image 블록·
//    파일 API 참조 전부 400, 코드 실행 상자엔 받아쓰기 프로그램 없음+인터넷 차단) 글자만 다루는 2단계 분석 전용.
//  - stages: 이 모델을 고를 수 있는 단계 목록. 없으면 전 단계(stage1·stage2·stage3). Claude는 ['stage2']만 —
//    3단계는 다시 받아쓰기(소리) 전용이라 Gemini만. 재분석(글자)은 2026-11-23부터 2단계 모델을 따른다.
//  - name: 셀렉터에 표시되는 전체 이름
//  - shortName: 비교표에 표시되는 짧은 이름
//  - badge: 셀렉터 뱃지 라벨 ('' 이면 없음)
//  - notice: (선택) 뱃지 옆 경고 문구. 고르기 전에 알아야 할 것(예: 요금)
//  - stage2Concurrency: Stage 2(분석) 동시 요청 수
//  - thinkingLevel: (3.x 전용) 생각 단계. 3.x는 2.5의 thinkingBudget:0 대신 이 값으로 가장 낮게 내린다.
//    모델마다 허용 단계가 다르다(3.7/3.8은 'minimal' 없음 → 'low'). 없으면 모델 기본값.
//
//  - stageLabels: (선택) 단계마다 다른 뱃지·경고 { stage3: { badge, notice } }. 기준 요금이 단계마다 달라
//    1단계에선 '비쌈'인 4 Hydrogen이 3단계에선 '추천'인 식. order를 주면 그 단계 목록에서 그 순서로 앞에 온다
//    (없으면 MODELS 순서). 없는 단계는 badge/notice를 그대로 쓴다. 화면은 labelFor(model, stage)로 읽는다.
//  - info: 비교표용 { s1(전사등급), s2(분석등급), rpm, rpd, desc }
//
// [2026-12-10 목록 정리 — 단계마다 "쓸 만한 것 중 가장 싼 것"이 기본값(사용자 결정)]
// 구글이 옛 이름을 다른 모델로 몰래 이어 붙였다: 'gemini-2.5-flash' → 실제 3.5 Flash Lite(받아쓰기 정답률 92.4 → 82.6%),
// 'gemini-2.5-pro' → 실제 3.8 Flash. 화면 이름과 실제가 달라 둘 다 뺐다(저장값은 validModel이 새 기본값으로 바꾼다).
// 시험(영상 5개 × 3회, 번역 173문장 × 3회, 다시 받아쓰기 17구간 × 3회, 결과: claude study 폴더
// _workspace/boss/2026-12-10/model-all-s1·s2·s3.md):
//  - 1단계: 3.1 Flash Lite 88.1%·사고 0/15·10분 20원, 4 Hydrogen 91.6%·0/15·131원. 3.8 Flash는 안전 차단(4/15)이라
//    소리 단계에 넣지 않는다. 3 Flash·3.6 Flash·4 Neon·4 Carbon·3.1 Pro는 더 비싸고 나은 점이 없어 뺐다.
//  - 2단계: 3.1 Flash Lite 영상 1개 약 55원(뜻 틀림 적음, 욕설·비꼼 어감이 밋밋), 3.8 Flash 약 138원(질 최고,
//    2027-01부터 2배), Sonnet 5.5 약 660원.
//  - 3단계: 모델이 새 시각을 정하는 구간 다시 받아쓰기·빠진 곳 복구(10구간 × 3회, full-b-stage3-time.md)에서
//    3.1 Flash Lite가 시각 0.3초 안 84%·20초 1.6원으로 가장 정확, 4 Hydrogen은 글자 87%·15.9원.
//    2.5 Flash Lite는 문장 하나 글자(0.83)만 좋았고 시각 형식 사고(최대 16초 앞당김)·문장 1/3 누락·복구 조각 통째 비움이
//    나와 뺐다. 영어·16분 영상(full-a2-en-long.md)에서도 3.1 Flash Lite 사고 0.
//    3단계는 문제가 있을 때만 누르는 기능이라 한 번에 제대로 고쳐지는 게 중요해 기본값은 4 Hydrogen(사용자 결정):
//    빠뜨린 문장 18/123(3.1 Flash Lite 37), 시각 1초 넘게 틀림 4%(5%), 20초 15.9원.
//  - 받아쓰기 전용 gemini-3.5-transcribe는 시각이 가장 정확했지만 응답 모양(단어 시각)이 달라 새 변환 코드가 필요해 보류.
// [2026-12-11 Transcribe 1 추가 — services/transcribe1.js, 시험: _workspace/boss/2026-12-11/opt-a·opt-b]
//  API 모델 70개 중 시험 안 한 받아쓰기 후보가 gemini-transcribe-1 하나였다. 1단계 정답률 89.7%·문장 시작 0.3초 안 80%
//  (전 모델 중 1위)·10분 약 73원(추정, 요금 미공개), 3단계 빠뜨린 문장 18/123(4 Hydrogen과 같음)·일찍 찍기 0/48·20초 약 3원.
//  3.5 Transcribe보다 모든 칸에서 나아 그건 넣지 않았다. 기본값은 그대로(사용자 결정: '시각 정확' 선택지로만).
//  - 같은 날 휴대폰 확인 뒤 3단계에서는 뺐다: 5초 남짓한 문장 하나 조각에서 앞뒤 문장을 헷갈려 6번 중 4번 더 나빠짐
//    (앞 문장 겹침 2·시각 1.3초 이름 1·맞던 단어 틀림 1). 칸 B 시험은 시각만 재고 글자는 안 재서 못 잡았다.
//    다시 받아쓰기 코드의 받아쓰기 전용 분기(linesForWindow 등)는 남겨 두었다 — 지금은 3단계 목록에 없어 쓰이지 않는다.
//  - kind: 'words' = 지시문을 안 받고 단어 시각만 주는 모델. 지시문이 필요한 일(대사 끝 찾기)은 promptModelFor가 기본 모델로 돌린다.
// [2027-01-01 1단계 기본값을 Transcribe 1로 — 사용자 결정] 기본값은 hooks/useSettings.js의 DEFAULTS.stage1Model. 아래 DEFAULT_MODEL_ID는
//  지시문이 필요한 일(대사 끝 찾기)이 쓰므로 3.1 Flash Lite 그대로 둔다. 그때 잰 값: 두 번 듣기까지 10분 약 70원(3.1 Flash Lite 약 40원).
//  갈린 말 가리기(utils/settleTalk, 1단계가 Transcribe 1일 때만)가 들어간 지금은 10분 110~160원(번역 빼고, 2027-01-02).
//  시험 결과는 docs/작업기록.md 「Transcribe 1을 메인으로 쓰기 전 보완」.
// 생각 설정 함정: 3.8 Flash·4 계열은 'minimal'이면 400(→'low'), 2.5 계열은 thinkingLevel이면 400.

export const MODELS = [
    {
        id: 'gemini-3.1-flash-lite',
        name: 'Gemini 3.1 Flash Lite',
        shortName: '3.1 Flash Lite',
        badge: '추천',
        // 1단계는 Transcribe 1, 3단계는 4 Hydrogen이 기본이고 이건 싼 선택지(3단계에선 문장을 더 빠뜨림)
        stageLabels: { stage1: { badge: '저렴' }, stage3: { badge: '저렴' } },
        stage2Concurrency: 3,
        thinkingLevel: 'minimal', // 실측: minimal에서 생각 토큰 0, 400 오류 없음
        info: { s1: 'A', s2: 'A', rpm: '?', rpd: '?', desc: '2단계 기본값. 싼 모델 중 받아쓰기 1위, 번역은 어감이 조금 밋밋. 다시 받아쓰기는 문장을 더 빠뜨림' },
    },
    {
        id: 'gemini-3.8-flash',
        stages: ['stage2'], // 받아쓰기는 안전 차단으로 영상이 통째로 실패한다(재시도해도 같음)
        name: 'Gemini 3.8 Flash',
        shortName: '3.8 Flash',
        badge: '최고품질',
        notice: '약 2.5배',
        stage2Concurrency: 3,
        thinkingLevel: 'low', // 'minimal'은 400
        info: { s1: '-', s2: 'S', rpm: '?', rpd: '?', desc: '번역·풀이 질 최고. 2027-01부터 요금 2배' },
    },
    {
        id: 'gemini-4-hydrogen',
        stages: ['stage1', 'stage3'],
        name: 'Gemini 4 Hydrogen',
        shortName: '4 Hydrogen',
        badge: '최고품질',
        notice: '비쌈 · 약 6배', // 휴대폰 한 줄에 들어가게 짧게(기준: 그 단계 기본값)
        stageLabels: { stage3: { badge: '추천', notice: '', order: 0 } }, // 3단계 기본값(2026-12-10 사용자 결정)
        stage2Concurrency: 2,
        thinkingLevel: 'low', // 'minimal'은 400
        info: { s1: 'S', s2: '-', rpm: '?', rpd: '?', desc: '3단계 기본값. 글자 가장 정확·문장 덜 빠뜨림(대사 끝 찾기도 1위). 1단계에선 요금 약 6배' },
    },
    {
        id: 'gemini-transcribe-1',
        kind: 'words', // 받아쓰기 전용 — 지시문·생각 설정 없이 단어마다 시각(transcribe1.js)
        stages: ['stage1'], // 3단계에서 뺌(2026-12-11 휴대폰 확인: 문장 하나 다시 받아쓰기 6번 중 4번 더 나빠짐)
        name: 'Gemini Transcribe 1',
        shortName: 'Transcribe 1',
        badge: '시각 정확',
        notice: '10분 약 110~160원', // 갈린 말 가리기까지, 번역 빼고(2027-01-02 잰 값). 3.1 Flash Lite의 지금 값은 잰 것이 없어 몇 배인지는 안 적는다
        stageLabels: { stage1: { badge: '추천', order: 0 } }, // 1단계 기본값(2027-01-01 사용자 결정)
        stage2Concurrency: 2,
        info: { s1: 'A', s2: '-', rpm: '?', rpd: '?', desc: '1단계 기본값. 받아쓰기 전용. 문장 시작 시각이 가장 정확, 숫자는 아라비아 숫자로 씀' },
    },
    {
        // [2026-10-17 비교 시험] Circle K 25문장 + Gara 25문장 × 3회, 지시문 동일: 실패 0, 빠진 단어 0, 뭉침 0,
        // 풀이 누락 0, 슬랭(cành=천 동) 정답+⚡. Haiku는 뭉침 47/150·슬랭 오역, Opus는 2.4배 비싸고 전사의심만
        // 더 많음, Fable은 6배 비싸고 뭉침 10 → Sonnet 하나만 넣었다. 영상 1개(165문장) 약 $0.47(Flash $0.06).
        // 생각 단계는 끈다(thinking between_tools — 'disabled'는 400). temperature 등 샘플링 값은 보내지 않는다
        // (기본값이 아니면 400). 요금은 매달 받는 Max 요금제 API 크레딧에서 나간다.
        id: 'claude-sonnet-5-5',
        provider: 'claude',
        stages: ['stage2'],
        name: 'Claude Sonnet 5.5',
        shortName: 'Sonnet 5.5',
        badge: '크레딧',
        notice: '분석만 · 약 12배', // 기준: 2단계 기본값 3.1 Flash Lite(약 55원 → 약 660원)
        stage2Concurrency: 2, // 새 계정은 분당 요청 한도가 낮을 수 있어 Gemini(3)보다 하나 적게
        info: { s1: '-', s2: 'S', rpm: '50', rpd: '-', desc: '2단계 분석 전용. 단어 빠짐·뭉침 0(시험). 받아쓰기·다시 전사 불가' },
    },
];

// 유효성 검사용 ID 목록(전체). 단계별 목록은 modelsForStage / modelIdsForStage.
export const MODEL_IDS = MODELS.map(m => m.id);

export const providerOf = (modelId) => MODELS.find(m => m.id === modelId)?.provider || 'gemini';
export const isClaudeModel = (modelId) => providerOf(modelId) === 'claude';

// gemini.js가 Gemini API에 넘길 수 있는 ID만 — Claude ID가 전사 경로로 새어 들면 404가 난다
export const GEMINI_MODEL_IDS = MODELS.filter(m => m.provider !== 'claude').map(m => m.id);

// 단계('stage1'|'stage2'|'stage3')에서 고를 수 있는 모델 목록. stages가 없는 모델은 전 단계.
export function modelsForStage(stage) {
    const list = MODELS.filter(m => !m.stages || m.stages.includes(stage));
    const rank = (m) => m.stageLabels?.[stage]?.order ?? Infinity; // order 없는 모델은 MODELS 순서 그대로(안정 정렬)
    return [...list].sort((a, b) => rank(a) - rank(b));
}
export const modelIdsForStage = (stage) => modelsForStage(stage).map(m => m.id);

// 단계에 맞는 뱃지·경고(stageLabels가 있으면 그 단계 값이 우선)
export function labelFor(model, stage) {
    const o = model.stageLabels?.[stage] || {};
    return { badge: o.badge ?? model.badge ?? '', notice: o.notice ?? model.notice ?? '' };
}

// 잘못된/미지정 모델일 때의 기본값
export const DEFAULT_MODEL_ID = 'gemini-3.1-flash-lite';

// 받아쓰기 전용(단어 시각) 모델인지 — 지시문을 받지 않는다
export const isWordsModel = (modelId) => MODELS.find(m => m.id === modelId)?.kind === 'words';

// 지시문이 필요한 소리 작업(대사 끝 찾기 등)에 쓸 모델: 받아쓰기 전용 모델이면 기본 모델로 바꾼다
export const promptModelFor = (modelId) => (isWordsModel(modelId) ? DEFAULT_MODEL_ID : modelId);

// Stage 2(분석) 기본 동시 요청 수 (모델 미지정 시 폴백)
export const DEFAULT_STAGE2_CONCURRENCY = 3;

// Stage 2(분석) 동시 요청 수 — 모델별 차등 (Pro는 RPM 한도가 낮아 2)
export function getStage2Concurrency(modelId) {
    const m = MODELS.find(x => x.id === modelId);
    return m ? m.stage2Concurrency : DEFAULT_STAGE2_CONCURRENCY;
}

// 3.x 생각 단계 (없으면 null)
export function getThinkingLevel(modelId) {
    const m = MODELS.find(x => x.id === modelId);
    return m?.thinkingLevel || null;
}

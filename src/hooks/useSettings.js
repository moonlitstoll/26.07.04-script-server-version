import { useState, useCallback } from 'react';
import { clampLoopGroupSize } from '../utils/loopGroups';
import { readRepeatMode, DEFAULT_REPEAT_MODE } from '../utils/repeatMode';
import { SPEECH_TAIL_PAD, clampTailPad } from '../utils/speechSegments';
import { modelIdsForStage } from '../constants/models';
import { normalizeThemePref, DEFAULT_THEME } from '../utils/theme';
import { readFloatOn, readFloatX, clampFloatTop, clampFloatAlpha, DEFAULT_FLOAT_X, DEFAULT_FLOAT_TOP, DEFAULT_FLOAT_ALPHA } from '../utils/floatTransport';

const DEFAULTS = {
    apiKey: '',
    claudeApiKey: '', // Claude 키(2단계에서 Claude 모델을 골랐을 때만 쓴다). Gemini 키처럼 이 기기 브라우저에만 저장.
    // 2026-12-10: 1·2단계 3.1 Flash Lite(쓸 만한 것 중 가장 쌈), 3단계 4 Hydrogen(문제 있을 때만 누르니 한 번에 제대로 —
    // 3.1 Flash Lite는 구간 다시 받아쓰기에서 문장을 두 배 빠뜨림). 사용자 결정. 예전 기본값 'gemini-2.5-flash'는
    // 구글이 3.5 Flash Lite로 몰래 이어 붙여 정답률이 92 → 83%로 떨어졌다. 시험 근거는 constants/models.js 머리말.
    // 한 번 돌린 결과로 기본값을 바꾸지 말 것(영상 여러 개 × 3회 이상).
    // 2027-01-01: 1단계만 Transcribe 1로(사용자 결정). 긴 영상·더빙에서 훨씬 덜 빠뜨린다. 시끄러운 거리·사투리는 더 빠뜨린다.
    // 대사 끝 찾기처럼 지시문이 필요한 일은 여전히 models.js의 DEFAULT_MODEL_ID(3.1 Flash Lite)가 한다 — 그 값은 같이 바꾸지 말 것.
    stage1Model: 'gemini-transcribe-1', // 받아쓰기
    stage2Model: 'gemini-3.1-flash-lite', // 분석·재분석
    stage3Model: 'gemini-4-hydrogen', // 다시 받아쓰기(문장·구간·빠진 곳 복구)
    bufferTime: 0.3,
    temperature: 0.5,
    topP: 0.7,
    antiRecitation: false,
    markerChar: '\u203B', // ※
    markerInterval: 2,
    chunkEnabled: false,
    chunkMinutes: 10,
    realignEnabled: true,
    loopGroupSize: 1,   // 묶음 반복: 한 번에 반복할 문장 수 (반복 방식이 'group'일 때만 쓴다 — utils/repeatMode.loopSizeFor)
    // 반복 방식(utils/repeatMode): 'all' 전체 | 'fav' 즐겨찾기 | 'script' 이 대본 | 'line' 한 문장 | 'group' 묶음.
    // 예전 '반복 켜짐/꺼짐'(miniapp_loop_active)은 처음 읽을 때 옮긴다(꺼짐 → 이 대본).
    repeatMode: DEFAULT_REPEAT_MODE,
    speechOnlyEnabled: false, // 대사만 재생: 재생·반복 중 대사 끝~다음 대사 사이 긴 배경음악/무음 건너뛰기
    // 받아쓴 뒤 저절로 나가는 검사 둘(services/suspectCheck). 처음엔 켜짐, 끄면 그 요청을 아예 보내지 않는다(2027-01-01 사용자 결정)
    listenTwiceEnabled: true,
    askSuspectsEnabled: true,
    speechAutoDetect: false,  // 전사+분석 완료 후 대사 구간 감지 자동 실행 (감지 1회 비용 추가)
    // 대사만 재생에서 대사 끝 뒤에 더 듣는 여유(초). 기본값 출처는 speechSegments 하나뿐이다.
    speechTailPad: SPEECH_TAIL_PAD,
    // ─── 학습 화면 상태 (툴바에서 조작하지만 '마지막 설정'으로 유지되는 게 이로운 것들) ───
    // 유지하지 않는 것과의 경계: 선택 모드·모달 열림은 유지하면 앱이 이상한 화면으로
    // 시작한다(파괴적 모드로 진입). 그래서 여기 넣지 않았다 — 의도적 제외다.
    difficulty: 'easy',   // 가리기 난이도. 학습자의 실력 수준이라 안정적 선호값이다.
    showAnalysis: true,   // 번역/분석 표시. 끈 채로 열려도 원문은 보이므로 혼란이 없다.
    showBreakdown: false, // 분석의 괄호 속 요소 풀이 펼침. 기본은 접힘 — 휴대폰에서 문장 하나가 한 화면에 들어오게(2026-09).
    // 화면 테마: 'system'(기기 설정 따라감, 기본) | 'light' | 'dark'. 설정창에서만 바꾼다(툴바 버튼 없음).
    theme: DEFAULT_THEME,
    // 한 손 버튼(대본 위에 떠 있는 이전·재생·다음·반복·번역 보기): 기본 끔. 좌우는 0(왼쪽 끝)~100(오른쪽 끝), 높이는 위에서부터 %(utils/floatTransport).
    floatOn: false,
    floatX: DEFAULT_FLOAT_X,
    floatTop: DEFAULT_FLOAT_TOP,
    floatAlpha: DEFAULT_FLOAT_ALPHA,   // 평소 진하기 %(1~60)
    drillRound: 0,        // 빈칸 섞기 시드. 화면에 드러나지 않지만, 리셋되면 보던 문제가 바뀐다.
};

// 가리기 난이도 허용값. 오염된 문자열이 buildCloze로 흘러들면 출제가 깨지므로 화이트리스트로 막는다.
// 'recall'(회상)은 2026-11-18에 없어졌다 — 저장돼 있으면 '전체'로 읽는다(번역은 눈 버튼으로 켠다).
const DIFFICULTIES = ['easy', 'mid', 'hard', 'full'];

const STORAGE_KEYS = {
    apiKey: 'miniapp_gemini_key',
    claudeApiKey: 'miniapp_claude_key',
    stage1Model: 'miniapp_stage1_model',
    stage2Model: 'miniapp_stage2_model',
    stage3Model: 'miniapp_stage3_model',
    bufferTime: 'miniapp_buffer_time',
    temperature: 'miniapp_temperature',
    topP: 'miniapp_top_p',
    antiRecitation: 'miniapp_anti_recitation',
    markerChar: 'miniapp_marker_char',
    markerInterval: 'miniapp_marker_interval',
    chunkEnabled: 'miniapp_chunk_enabled',
    chunkMinutes: 'miniapp_chunk_minutes',
    realignEnabled: 'miniapp_realign_enabled',
    loopGroupSize: 'miniapp_loop_group_size',
    repeatMode: 'miniapp_repeat_mode',
    speechOnlyEnabled: 'miniapp_speech_only',
    listenTwiceEnabled: 'miniapp_listen_twice',
    askSuspectsEnabled: 'miniapp_ask_suspects',
    speechAutoDetect: 'miniapp_speech_auto_detect',
    speechTailPad: 'miniapp_speech_tail_pad',
    difficulty: 'miniapp_drill_difficulty',
    showAnalysis: 'miniapp_show_analysis',
    showBreakdown: 'miniapp_show_breakdown',
    drillRound: 'miniapp_drill_round',
    theme: 'miniapp_theme',
    floatOn: 'miniapp_float_on',
    floatX: 'miniapp_float_x',
    floatTop: 'miniapp_float_top',
    floatAlpha: 'miniapp_float_alpha',
};

const OLD_FLOAT_SIDE_KEY = 'miniapp_float_side';

// export: 저장값 파싱 규칙(기본값·화이트리스트·범위)을 테스트가 직접 검증하기 위함.
// 앱 코드에서는 useSettings 초기화에만 쓴다.
// 목록에서 빠진 모델(예: 서비스 종료된 gemini-2-flash)이 저장돼 있으면 기본값으로.
// 안 그러면 설정창에 아무 모델도 선택 안 된 채로 보인다(호출은 gemini.js가 기본값으로 폴백).
// 단계별로 목록이 다르다 — Claude는 2단계에만 있어서, 1·3단계에 Claude가 저장돼 있으면(옛 저장값·조작) 기본값으로.
const validModel = (saved, fallback, stage) => (modelIdsForStage(stage).includes(saved) ? saved : fallback);

// 2026-12-10 모델 목록 정리 때 한 번만: 저장된 단계별 모델 선택을 지워 새 기본값으로 옮긴다.
// 목록에서 빠진 모델은 validModel이 알아서 바꾸지만, 목록에 남은 Sonnet 5.5(2단계, 영상 1개 약 660원)를 고른 기기는
// 그대로 남기 때문이다(사용자 결정: PC·휴대폰 모두 옮김). 표시 키가 있으면 다시 하지 않으므로, 옮긴 뒤 사용자가
// 다른 모델을 고르면 그 선택은 유지된다.
export const MODEL_MIGRATION_KEY = 'miniapp_models_v20261210';
export function migrateModelChoices() {
    try {
        if (localStorage.getItem(MODEL_MIGRATION_KEY)) return false;
        [STORAGE_KEYS.stage1Model, STORAGE_KEYS.stage2Model, STORAGE_KEYS.stage3Model].forEach(k => localStorage.removeItem(k));
        localStorage.setItem(MODEL_MIGRATION_KEY, '1');
        return true;
    } catch {
        return false; // 저장소를 못 쓰는 환경(사생활 보호 모드 등)이면 옮기지 않고 그대로 읽는다
    }
}

// 2027-01-01 1단계 기본값을 Transcribe 1로 바꾸면서 한 번만: 옛 기본값(3.1 Flash Lite)이 저장된 기기만 새 기본값으로 옮긴다.
// 설정창에서 고르면 기본값도 저장되므로, 이걸 안 하면 쓰던 기기는 옛 기본값에 남는다. 다른 모델을 고른 기기와 2·3단계는 그대로 둔다.
// 지우기를 먼저 한다: 저장소가 꽉 차 있어도 지운 자리에 표시가 들어간다.
export const STAGE1_MIGRATION_KEY = 'miniapp_stage1_v20270101';
const OLD_STAGE1_DEFAULT = 'gemini-3.1-flash-lite';
export function migrateStage1Default() {
    try {
        if (localStorage.getItem(STAGE1_MIGRATION_KEY)) return false;
        const old = localStorage.getItem(STORAGE_KEYS.stage1Model) === OLD_STAGE1_DEFAULT;
        if (old) localStorage.removeItem(STORAGE_KEYS.stage1Model);
        localStorage.setItem(STAGE1_MIGRATION_KEY, '1');
        return old;
    } catch {
        return false;
    }
}

export function loadFromStorage() {
    migrateModelChoices();
    migrateStage1Default();
    return {
        apiKey: localStorage.getItem(STORAGE_KEYS.apiKey) || import.meta.env.VITE_GEMINI_API_KEY || DEFAULTS.apiKey,
        claudeApiKey: localStorage.getItem(STORAGE_KEYS.claudeApiKey) || DEFAULTS.claudeApiKey,
        stage1Model: validModel(localStorage.getItem(STORAGE_KEYS.stage1Model), DEFAULTS.stage1Model, 'stage1'),
        stage2Model: validModel(localStorage.getItem(STORAGE_KEYS.stage2Model), DEFAULTS.stage2Model, 'stage2'),
        stage3Model: validModel(localStorage.getItem(STORAGE_KEYS.stage3Model), DEFAULTS.stage3Model, 'stage3'),
        // parseFloat(...) || DEFAULT 패턴은 저장값 0을 falsy로 삼켜 기본값으로 되돌린다.
        // Number.isFinite로 검사해 유효한 0(예: bufferTime 0 = 여유 없이 시작)을 존중한다.
        bufferTime: (() => { const n = parseFloat(localStorage.getItem(STORAGE_KEYS.bufferTime)); return Number.isFinite(n) ? n : DEFAULTS.bufferTime; })(),
        temperature: (() => { const n = parseFloat(localStorage.getItem(STORAGE_KEYS.temperature)); return Number.isFinite(n) ? n : DEFAULTS.temperature; })(),
        topP: (() => { const n = parseFloat(localStorage.getItem(STORAGE_KEYS.topP)); return Number.isFinite(n) ? n : DEFAULTS.topP; })(),
        antiRecitation: localStorage.getItem(STORAGE_KEYS.antiRecitation) === 'true',
        markerChar: localStorage.getItem(STORAGE_KEYS.markerChar) || DEFAULTS.markerChar,
        markerInterval: localStorage.getItem(STORAGE_KEYS.markerInterval) !== null
            ? parseInt(localStorage.getItem(STORAGE_KEYS.markerInterval), 10)
            : DEFAULTS.markerInterval,
        // '긴 영상 나눠 받아쓰기'는 설정에서 숨겼다(고장 — 2026-12-13). 예전에 켜 둔 기기도 꺼진 것으로 읽는다(보이지 않는 스위치가 켜져 있으면 안 됨)
        chunkEnabled: false,
        chunkMinutes: localStorage.getItem(STORAGE_KEYS.chunkMinutes) !== null
            ? parseInt(localStorage.getItem(STORAGE_KEYS.chunkMinutes), 10)
            : DEFAULTS.chunkMinutes,
        realignEnabled: localStorage.getItem(STORAGE_KEYS.realignEnabled) !== null
            ? localStorage.getItem(STORAGE_KEYS.realignEnabled) === 'true'
            : DEFAULTS.realignEnabled,
        // 오염된 값(NaN/범위 밖)이 들어와도 허용 범위(LOOP_GROUP_MIN~MAX)로 강제 → 묶음 로직이 이상한 N을 보는 일이 없다
        loopGroupSize: localStorage.getItem(STORAGE_KEYS.loopGroupSize) !== null
            ? clampLoopGroupSize(localStorage.getItem(STORAGE_KEYS.loopGroupSize))
            : DEFAULTS.loopGroupSize,
        // 새 키가 없으면 예전 '반복 켜짐 + 묶음 수'에서 옮긴다(반복 꺼짐 → 이 대본, 켜짐 → 한 문장/묶음)
        repeatMode: readRepeatMode(
            localStorage.getItem(STORAGE_KEYS.repeatMode),
            localStorage.getItem('miniapp_loop_active'),
            localStorage.getItem(STORAGE_KEYS.loopGroupSize) !== null ? clampLoopGroupSize(localStorage.getItem(STORAGE_KEYS.loopGroupSize)) : DEFAULTS.loopGroupSize,
        ),
        speechOnlyEnabled: localStorage.getItem(STORAGE_KEYS.speechOnlyEnabled) === 'true',
        // 저장된 값이 없으면(예전부터 쓰던 기기 포함) 켜짐. 끈 것만 꺼짐으로 읽는다
        listenTwiceEnabled: localStorage.getItem(STORAGE_KEYS.listenTwiceEnabled) !== 'false',
        askSuspectsEnabled: localStorage.getItem(STORAGE_KEYS.askSuspectsEnabled) !== 'false',
        speechAutoDetect: localStorage.getItem(STORAGE_KEYS.speechAutoDetect) === 'true',
        // bufferTime의 Number.isFinite 패턴을 그대로 쓰면 안 된다 — 그건 '유효한 0 존중'이 목적이라
        // 범위 검사가 없다. 여기선 0이나 5 같은 값이 통과하면 재생 엔진이 조용히 망가지므로
        // (0 = 대사 끝나자마자 잘림, 큰 값 = 건너뛰기 자체가 사라짐) 허용 범위로 강제한다.
        speechTailPad: localStorage.getItem(STORAGE_KEYS.speechTailPad) !== null
            ? clampTailPad(localStorage.getItem(STORAGE_KEYS.speechTailPad))
            : DEFAULTS.speechTailPad,
        // 오염값은 조용히 기본값으로. 모르는 난이도가 buildCloze에 들어가면 출제가 깨진다.
        difficulty: (() => {
            const saved = localStorage.getItem(STORAGE_KEYS.difficulty);
            if (saved === 'recall') return 'full';
            return DIFFICULTIES.includes(saved) ? saved : DEFAULTS.difficulty;
        })(),
        // 기본값이 true라 `=== 'true'`를 쓰면 안 된다(키가 없을 때 false로 뒤집힘).
        showAnalysis: localStorage.getItem(STORAGE_KEYS.showAnalysis) !== null
            ? localStorage.getItem(STORAGE_KEYS.showAnalysis) === 'true'
            : DEFAULTS.showAnalysis,
        showBreakdown: localStorage.getItem(STORAGE_KEYS.showBreakdown) === 'true',
        // 세 값 외의 오염값은 'system'. index.html의 인라인 스크립트도 같은 키를 읽는다(첫 화면 번쩍임 방지).
        theme: normalizeThemePref(localStorage.getItem(STORAGE_KEYS.theme)),
        // 오염값은 끔·기본 높이로(범위 밖 높이는 가둔다 — 버튼이 화면 밖으로 나가지 않게).
        // 예전 '끔/왼쪽/오른쪽' 값은 읽기만 한다: 새 값이 없을 때 쓰던 자리를 잇는다.
        floatOn: readFloatOn(localStorage.getItem(STORAGE_KEYS.floatOn), localStorage.getItem(OLD_FLOAT_SIDE_KEY)),
        floatX: readFloatX(localStorage.getItem(STORAGE_KEYS.floatX), localStorage.getItem(OLD_FLOAT_SIDE_KEY)),
        floatTop: localStorage.getItem(STORAGE_KEYS.floatTop) !== null
            ? clampFloatTop(localStorage.getItem(STORAGE_KEYS.floatTop))
            : DEFAULT_FLOAT_TOP,
        floatAlpha: localStorage.getItem(STORAGE_KEYS.floatAlpha) !== null
            ? clampFloatAlpha(localStorage.getItem(STORAGE_KEYS.floatAlpha))
            : DEFAULT_FLOAT_ALPHA,
        drillRound: (() => {
            const n = parseInt(localStorage.getItem(STORAGE_KEYS.drillRound), 10);
            return Number.isFinite(n) && n >= 0 ? n : DEFAULTS.drillRound;
        })(),
    };
}

export const useSettings = () => {
    const [config, setConfig] = useState(loadFromStorage);

    // value에 함수를 넘기면 이전 값을 받아 계산한다(setState와 동일한 규약).
    //   updateField('showAnalysis', prev => !prev)
    // 이게 필요한 이유: 토글 콜백이 현재 값을 클로저로 잡으면 deps에 값을 넣어야 하고,
    // 그러면 콜백 참조가 매번 바뀌어 memo된 TranscriptItem들이 재생 틱마다 리렌더된다.
    // 함수형 업데이트를 쓰면 콜백을 deps 없이 안정 참조로 유지할 수 있다.
    const updateField = useCallback((field, value) => {
        setConfig(prev => {
            const nextValue = typeof value === 'function' ? value(prev[field]) : value;
            if (STORAGE_KEYS[field]) {
                // 저장 실패로 앱이 죽으면 안 된다 — 화면 상태는 그대로 반영하고 경고만 남긴다.
                // (localStorage는 대본 캐시가 5MB 한도를 쓰므로 실제로 꽉 찰 수 있고,
                //  사파리 프라이빗 모드에서는 setItem 자체가 예외를 던진다.)
                try {
                    localStorage.setItem(STORAGE_KEYS[field], String(nextValue));
                } catch (e) {
                    console.warn(`[Settings] '${field}' 저장 실패 — 이번 세션에만 적용됩니다.`, e);
                }
            }
            return { ...prev, [field]: nextValue };
        });
    }, []);

    return { config, updateField };
};

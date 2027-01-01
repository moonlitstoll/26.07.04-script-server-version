// 모델 목록 규칙 — Claude는 2단계(분석)에서만 고를 수 있고, 소리를 보내는 경로(전사·재전사·감지)엔 절대 못 들어간다.
// Claude는 소리 입력을 받지 않는다(2026-10-17 실측: Messages API audio/document/image 블록·파일 API 전부 400).
import { describe, it, expect } from 'vitest';
import {
    MODELS, MODEL_IDS, GEMINI_MODEL_IDS, DEFAULT_MODEL_ID,
    modelsForStage, modelIdsForStage, isClaudeModel, providerOf, getStage2Concurrency, labelFor,
    isWordsModel, promptModelFor,
} from '../models';

describe('Claude 모델의 자리', () => {
    it('Claude Sonnet 5.5는 목록에 있고 공급자가 claude다', () => {
        expect(MODEL_IDS).toContain('claude-sonnet-5-5');
        expect(isClaudeModel('claude-sonnet-5-5')).toBe(true);
        expect(providerOf('claude-sonnet-5-5')).toBe('claude');
    });

    it('Gemini 모델은 공급자 표시가 없어도 gemini로 본다', () => {
        expect(providerOf('gemini-2.5-flash')).toBe('gemini');
        expect(isClaudeModel('gemini-2.5-flash')).toBe(false);
        expect(isClaudeModel(undefined)).toBe(false);
    });

    it('2단계 목록에만 있고 1·3단계 목록에는 없다', () => {
        expect(modelIdsForStage('stage2')).toContain('claude-sonnet-5-5');
        expect(modelIdsForStage('stage1')).not.toContain('claude-sonnet-5-5');
        expect(modelIdsForStage('stage3')).not.toContain('claude-sonnet-5-5');
    });

    it('소리 경로의 유효 모델 목록(GEMINI_MODEL_IDS)에 Claude가 없다', () => {
        expect(GEMINI_MODEL_IDS).not.toContain('claude-sonnet-5-5');
        for (const id of GEMINI_MODEL_IDS) expect(isClaudeModel(id)).toBe(false);
    });

    // 2026-12-10부터 단계마다 목록이 다르다(시험 결과로 고름). 소리를 다루는 1·3단계엔 받아쓰기에서 안전 차단이 난
    // 3.8 Flash가 없고, 2단계엔 4 Hydrogen이 없다. 목록을 바꿀 땐 시험 근거(models.js 머리말)와 이 표를 같이 고친다.
    it('단계별 목록은 정한 대로다', () => {
        // 1단계는 Transcribe 1이 추천(맨 위, 2027-01-01 기본값)
        expect(modelIdsForStage('stage1')).toEqual(['gemini-transcribe-1', 'gemini-3.1-flash-lite', 'gemini-4-hydrogen']);
        expect(modelIdsForStage('stage2')).toEqual(['gemini-3.1-flash-lite', 'gemini-3.8-flash', 'claude-sonnet-5-5']);
        // 3단계는 4 Hydrogen이 추천(맨 위). Transcribe 1은 문장 하나 다시 받아쓰기가 약해 뺐다(2026-12-11)
        expect(modelIdsForStage('stage3')).toEqual(['gemini-4-hydrogen', 'gemini-3.1-flash-lite']);
    });

    // 구글이 옛 이름을 다른 모델로 이어 붙인 이름(화면 이름 ≠ 실제 모델)은 목록에 다시 넣지 않는다.
    it('다른 모델로 몰래 연결되는 옛 이름은 목록에 없다', () => {
        for (const id of ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-3.5-flash', 'gemini-3.7-flash', 'gemini-flash-latest']) {
            expect(MODEL_IDS, id).not.toContain(id);
        }
    });

    it('4 Hydrogen은 1단계에선 비싼 선택지, 3단계에선 추천(경고 없음)이고 3.1 Flash Lite는 2단계에서만 추천', () => {
        const h = MODELS.find(m => m.id === 'gemini-4-hydrogen');
        const l = MODELS.find(m => m.id === 'gemini-3.1-flash-lite');
        expect(labelFor(h, 'stage1')).toEqual({ badge: '최고품질', notice: '비쌈 · 약 6배' });
        expect(labelFor(h, 'stage3')).toEqual({ badge: '추천', notice: '' });
        expect(labelFor(l, 'stage1').badge).toBe('저렴');
        expect(labelFor(l, 'stage2').badge).toBe('추천');
        expect(labelFor(l, 'stage3').badge).toBe('저렴');
    });

    // 1단계 기본값(useSettings)과 다르다: 여기는 지시문이 필요한 일(대사 끝 찾기 등)이 쓴다
    it('DEFAULT_MODEL_ID는 3.1 Flash Lite 그대로다', () => {
        expect(DEFAULT_MODEL_ID).toBe('gemini-3.1-flash-lite');
    });

    it('기본 모델은 Gemini이고 세 단계 모두에 있다', () => {
        expect(isClaudeModel(DEFAULT_MODEL_ID)).toBe(false);
        for (const s of ['stage1', 'stage2', 'stage3']) expect(modelIdsForStage(s)).toContain(DEFAULT_MODEL_ID);
    });

    it('Claude의 2단계 동시 요청 수는 Gemini 기본(3)보다 작다 (새 계정 분당 한도)', () => {
        expect(getStage2Concurrency('claude-sonnet-5-5')).toBeLessThan(getStage2Concurrency('gemini-2.5-flash'));
        expect(getStage2Concurrency('claude-sonnet-5-5')).toBeGreaterThanOrEqual(1);
    });

    it('modelsForStage는 화면용 객체(name·badge)를 돌려준다', () => {
        const claude = modelsForStage('stage2').find(m => m.id === 'claude-sonnet-5-5');
        expect(claude.name).toBe('Claude Sonnet 5.5');
        expect(claude.badge).toBe('크레딧');
    });
});

// 2026-12-11: 받아쓰기 전용 Transcribe 1 — 지시문을 안 받으므로 번역(2단계)엔 없고, 지시문이 필요한 소리 작업은 기본 모델로.
describe('받아쓰기 전용 모델(Transcribe 1)', () => {
    it('1단계에만 있다 — 2단계(지시문 필요)·3단계(문장 하나 다시 받아쓰기가 약함)엔 없다', () => {
        expect(modelIdsForStage('stage1')).toContain('gemini-transcribe-1');
        expect(modelIdsForStage('stage3')).not.toContain('gemini-transcribe-1');
        expect(modelIdsForStage('stage2')).not.toContain('gemini-transcribe-1');
    });
    it('받아쓰기 전용으로 표시되고, 지시문 작업은 기본 모델로 바뀐다', () => {
        expect(isWordsModel('gemini-transcribe-1')).toBe(true);
        expect(isWordsModel('gemini-3.1-flash-lite')).toBe(false);
        expect(isWordsModel('gemini-4-hydrogen')).toBe(false);
        expect(promptModelFor('gemini-transcribe-1')).toBe(DEFAULT_MODEL_ID);
        expect(promptModelFor('gemini-4-hydrogen')).toBe('gemini-4-hydrogen');
        expect(isWordsModel(DEFAULT_MODEL_ID)).toBe(false); // 바꿔 간 곳이 또 받아쓰기 전용이면 안 된다
    });
    it('표시: 1단계 추천, 값은 3.1 Flash Lite의 약 1.8배(두 번 듣기까지 10분 약 70원 대 40원)', () => {
        const t = MODELS.find(m => m.id === 'gemini-transcribe-1');
        expect(labelFor(t, 'stage1')).toEqual({ badge: '추천', notice: '약 1.8배' });
    });
});

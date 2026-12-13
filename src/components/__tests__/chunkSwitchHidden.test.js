// 고장 난 '긴 영상 나눠 받아쓰기'(청크 분할) 스위치를 숨긴다 (2026-12-13 사용자 결정 '고장 난 스위치 숨기기: 만들기').
// 시험 결과: 고쳐도 빠진 문장이 늘었고(브이로그 1 → 4~6개), 51분 영상도 나누지 않고 끝까지 받아써졌다.
// 지키는 것 세 가지 — ①설정 창에 스위치·나누는 길이 막대가 없다 ②예전에 켜 둔 기기도 꺼진 것으로 읽는다
// ③'파일이 너무 커요' 안내에서 이 스위치를 켜라는 말만 빠지고 [설정 열기] 버튼은 남는다.
// 설정 창은 브라우저 컴포넌트라 여기서 그려 볼 수 없어 소스 글자로 단정한다.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { loadFromStorage, MODEL_MIGRATION_KEY } from '../../hooks/useSettings';
import { stage1FailureNotice } from '../../utils/failureNotice';

const settingsSrc = readFileSync(fileURLToPath(new URL('../SettingsModal.jsx', import.meta.url)), 'utf8');

const store = new Map();
beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
        clear: () => store.clear(),
    });
    store.set(MODEL_MIGRATION_KEY, '1');
});

describe('설정 창', () => {
    it('나눠 받아쓰기 스위치와 나누는 길이 막대를 그리지 않는다', () => {
        expect(settingsSrc).not.toMatch(/updateField\('chunkEnabled'/);
        expect(settingsSrc).not.toMatch(/updateField\('chunkMinutes'/);
        expect(settingsSrc).not.toMatch(/>긴 영상 나눠 받아쓰기/);
        expect(settingsSrc).not.toMatch(/나누는 길이/);
    });
    it('고급 설정 제목 줄의 차례에서도 "긴 영상 나누기"를 뺐다', () => {
        expect(settingsSrc).toContain('— 자유도 · 단어 폭 · 재청취 · 저작권 차단');
        expect(settingsSrc).not.toContain('긴 영상 나누기');
    });
});

describe('저장된 값', () => {
    it('예전에 켜 둔 기기(miniapp_chunk_enabled=true)도 꺼진 것으로 읽는다', () => {
        store.set('miniapp_chunk_enabled', 'true');
        expect(loadFromStorage().chunkEnabled).toBe(false);
    });
    it('저장값이 없어도 꺼짐', () => {
        expect(loadFromStorage().chunkEnabled).toBe(false);
    });
});

describe("'파일이 너무 커요' 안내", () => {
    // 실측 구글 오류 모양(시험 도구가 가짜로 돌려준 413 응답)
    const raw = 'Analysis failed: API Error (Stage 1): [GoogleGenerativeAI Error]: Error fetching from https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:streamGenerateContent?alt=sse: [413 ] Request entity too large';
    it('잘라서 올리라는 말만 남고 숨긴 스위치를 켜라는 말은 없다', () => {
        const n = stage1FailureNotice(raw);
        expect(n.title).toBe('파일이 너무 커요');
        // 2026-12-13: '15분'은 근거 없는 숫자라 뺐다(구글 한 요청 한도 약 20MB) — 잘라서 올리라는 말은 남는다
        expect(n.detail).toMatch(/잘라서 올려 주세요/);
        expect(n.detail).not.toMatch(/15분/);
        expect(n.detail).not.toMatch(/나눠|설정|고급/);
    });
    it('[설정 열기] 버튼은 그대로(action settings)', () => {
        expect(stage1FailureNotice(raw).action).toBe('settings');
        expect(stage1FailureNotice('API Error (Stage 1): exceeds the maximum number of tokens').action).toBe('settings');
    });
});

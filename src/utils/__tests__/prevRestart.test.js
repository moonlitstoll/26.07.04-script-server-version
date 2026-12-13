import { describe, it, expect } from 'vitest';
import { shouldRestartLine, PREV_RESTART_SEC } from '../prevRestart';

// 문장 시작 10.0초, 다음 문장 18.0초
const data = [
    { seconds: 3.0, text: 'A.' },
    { seconds: 10.0, text: 'B.' },
    { seconds: 18.0, text: 'C.' },
];

describe('⏮ 2초 규칙 (shouldRestartLine)', () => {
    it('기준은 롤플레이와 같은 2초', () => {
        expect(PREV_RESTART_SEC).toBe(2);
    });

    it('지금 문장을 2초 넘게 들었으면 처음으로', () => {
        expect(shouldRestartLine(data, 1, 12.1)).toBe(true);
        expect(shouldRestartLine(data, 1, 17.9)).toBe(true);
    });

    it('2초 이하면 원래 동작(이전 문장)', () => {
        expect(shouldRestartLine(data, 1, 10.5)).toBe(false);
        expect(shouldRestartLine(data, 1, 11.9)).toBe(false);
        // 롤플레이와 같이 '넘게'(>) — 딱 2초는 이전 문장
        expect(shouldRestartLine(data, 1, 12.0)).toBe(false);
    });

    it('⏮으로 옮긴 직후(앞 여유 자리, 문장 시작 전)는 이전 문장 — 연달아 누르면 계속 앞으로', () => {
        // 앞 여유 0.3초: 10.0 − 0.3 = 9.7
        expect(shouldRestartLine(data, 1, 9.7)).toBe(false);
    });

    it('기준은 문장 시작(seconds)이지 대본 처음이 아니다', () => {
        // 첫 문장 시작 3.0초 — 4.0초는 1초만 들은 것
        expect(shouldRestartLine(data, 0, 4.0)).toBe(false);
        expect(shouldRestartLine(data, 2, 19.0)).toBe(false);
        expect(shouldRestartLine(data, 2, 20.5)).toBe(true);
    });

    it('아직 재생 전·깨진 값이면 원래 동작', () => {
        expect(shouldRestartLine(data, -1, 50)).toBe(false);
        expect(shouldRestartLine(data, 9, 50)).toBe(false);
        expect(shouldRestartLine([], 0, 50)).toBe(false);
        expect(shouldRestartLine(null, 0, 50)).toBe(false);
        expect(shouldRestartLine(data, 1, NaN)).toBe(false);
        expect(shouldRestartLine([{ text: 'x' }], 0, 50)).toBe(false);
    });
});

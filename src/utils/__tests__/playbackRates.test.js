import { describe, it, expect } from 'vitest';
import { clampRate, stepRate, fmtRate, RATE_PRESETS, RATE_MIN, RATE_MAX } from '../playbackRates';

describe('playbackRates — 배속 범위·단계·표시', () => {
    it('범위는 예전 16칸 격자와 같은 0.5~2.0', () => {
        expect(RATE_MIN).toBe(0.5);
        expect(RATE_MAX).toBe(2.0);
        expect(clampRate(0.3)).toBe(0.5);
        expect(clampRate(2.7)).toBe(2.0);
        expect(clampRate('abc')).toBe(1.0); // 저장값이 깨졌을 때
    });
    it('−/+는 0.1씩, 끝에서 멈춘다 (부동소수 오차 없이)', () => {
        expect(stepRate(1.0, +1)).toBe(1.1);
        expect(stepRate(1.1, +1)).toBe(1.2);   // 1.1+0.1 = 1.2000000000000002 가 아니라 1.2
        expect(stepRate(0.5, -1)).toBe(0.5);
        expect(stepRate(2.0, +1)).toBe(2.0);
    });
    it('0.1 눈금 밖 값은 가까운 눈금으로 올라탄다 (휴대폰 검증 2026-12-09: 1.25에서 −를 눌러 0.7로 못 돌아옴)', () => {
        expect(stepRate(0.75, +1)).toBe(0.8);
        expect(stepRate(0.75, -1)).toBe(0.7);
        expect(stepRate(0.65, +1)).toBe(0.7);
        expect(stepRate(1.25, -1)).toBe(1.2);
        let r = 1.25; const seen = [];
        for (let i = 0; i < 6; i++) { r = stepRate(r, -1); seen.push(r); }
        expect(seen).toEqual([1.2, 1.1, 1.0, 0.9, 0.8, 0.7]);
        expect(stepRate(0.7 + 0.1 + 0.1, -1)).toBe(0.8); // 부동소수 0.8999…도 0.9 눈금으로 본다
    });
    it('프리셋은 0.5·0.7·0.8·1·1.2·1.5 (전부 0.1 단위, 2026-12-09 사용자 결정)', () => {
        expect(RATE_PRESETS).toEqual([0.5, 0.7, 0.8, 1.0, 1.2, 1.5]);
        RATE_PRESETS.forEach(r => expect(clampRate(r)).toBe(r));
    });
    it('표시는 끝 0을 뗀다', () => {
        expect(fmtRate(1)).toBe('1x');
        expect(fmtRate(0.75)).toBe('0.75x');
        expect(fmtRate(1.5)).toBe('1.5x');
        expect(fmtRate(1.1 + 0.1)).toBe('1.2x');
    });
});

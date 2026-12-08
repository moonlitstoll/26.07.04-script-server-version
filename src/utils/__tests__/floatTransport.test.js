// 한 손 버튼의 자리·크기 계산과 저장값 규칙.
// 숫자는 휴대폰에서 실제로 나오는 대본 영역 높이로 박아 둔다(상수를 그대로 단정에 쓰면 기준을 바꿔도 같이 움직인다).
import { describe, it, expect } from 'vitest';
import {
    placeFloat, clampFloatTop, normalizeFloatSide, FLOAT_ORDER, DEFAULT_FLOAT_ALPHA, clampFloatAlpha,
} from '../floatTransport';

describe('placeFloat — 버튼 묶음 자리', () => {
    it('보통 높이(520px)에서 60%면 묶음 가운데가 312px에 온다', () => {
        // 버튼 5개 × 44 + 틈 4개 × 8 = 252 → 위 = 312 − 126
        expect(placeFloat({ areaH: 520, topPct: 60 })).toEqual({ top: 186, size: 44, gap: 8, height: 252 });
    });
    it('가장 아래(90%)를 골라도 진행바 누르는 자리 위에서 멈춘다', () => {
        // 520 − 아래 여유 20 − 252 = 248
        expect(placeFloat({ areaH: 520, topPct: 90 }).top).toBe(248);
    });
    it('가장 위(10%)를 골라도 영역 위로 안 나간다', () => {
        expect(placeFloat({ areaH: 520, topPct: 10 }).top).toBe(8);
    });
    it('영역이 낮으면(영상을 키웠을 때) 간격·크기를 줄여 다 들어오게 한다', () => {
        // 여유 250 − 28 = 222 < 252 → 틈 4, 크기 (222 − 16) ÷ 5 = 41
        const r = placeFloat({ areaH: 250, topPct: 60 });
        expect(r).toEqual({ top: 9, size: 41, gap: 4, height: 221 });
        expect(r.top + r.height).toBeLessThanOrEqual(250 - 20);
    });
    it('아주 낮아도 30px보다 작게는 안 줄이고 위쪽에 붙인다', () => {
        expect(placeFloat({ areaH: 150, topPct: 60 })).toEqual({ top: 8, size: 30, gap: 4, height: 166 });
    });
    it('높이 값이 깨져 있어도 기본 60%로 계산한다', () => {
        expect(placeFloat({ areaH: 520, topPct: 'abc' }).top).toBe(186);
        expect(placeFloat({ areaH: 520, topPct: undefined }).top).toBe(186);
    });
});

describe('저장값 규칙', () => {
    it('자리는 끔·왼쪽·오른쪽만, 그 밖은 끔', () => {
        expect(normalizeFloatSide('left')).toBe('left');
        expect(normalizeFloatSide('right')).toBe('right');
        for (const bad of [null, undefined, '', 'top', 'LEFT', 'true']) expect(normalizeFloatSide(bad), String(bad)).toBe('off');
    });
    it('높이는 10~90으로 가두고 숫자가 아니면 60', () => {
        expect(clampFloatTop('35')).toBe(35);
        expect(clampFloatTop(0)).toBe(10);
        expect(clampFloatTop(500)).toBe(90);
        expect(clampFloatTop('-20')).toBe(10);
        expect(clampFloatTop('x')).toBe(60);
        expect(clampFloatTop(null)).toBe(60);
    });
});

describe('정한 것', () => {
    it('순서는 위에서부터 번역 보기 · 이전 · 재생 · 다음 · 반복', () => {
        expect(FLOAT_ORDER).toEqual(['analysis', 'prev', 'play', 'next', 'loop']);
    });
    it('진하기는 20%', () => {
        expect(DEFAULT_FLOAT_ALPHA).toBe(20);
    });

    it('진하기는 10~60%, 10% 단위로 가둔다(오염값은 기본 20%)', () => {
        expect(clampFloatAlpha(20)).toBe(20);
        expect(clampFloatAlpha('40')).toBe(40);
        expect(clampFloatAlpha(34)).toBe(30);
        expect(clampFloatAlpha(35)).toBe(40);
        expect(clampFloatAlpha(0)).toBe(10);
        expect(clampFloatAlpha(5)).toBe(10);
        expect(clampFloatAlpha(70)).toBe(60);
        expect(clampFloatAlpha(100)).toBe(60);
        expect(clampFloatAlpha('abc')).toBe(20);
        expect(clampFloatAlpha(null)).toBe(20);
    });
});

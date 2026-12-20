// 한 손 버튼의 자리·크기 계산과 저장값 규칙.
// 숫자는 휴대폰에서 실제로 나오는 대본 영역 높이로 박아 둔다(상수를 그대로 단정에 쓰면 기준을 바꿔도 같이 움직인다).
import { describe, it, expect } from 'vitest';
import {
    placeFloat, clampFloatTop, readFloatOn, readFloatX, clampFloatX, floatLeftCss, FLOAT_ORDER, DEFAULT_FLOAT_ALPHA, clampFloatAlpha,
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
    it('켬·끔: 새 값이 먼저, 없으면 예전 왼쪽·오른쪽을 켬으로, 그 밖은 끔', () => {
        expect(readFloatOn('true', null)).toBe(true);
        expect(readFloatOn('false', 'right')).toBe(false);
        expect(readFloatOn(null, 'right')).toBe(true);
        expect(readFloatOn(null, 'left')).toBe(true);
        for (const bad of [null, undefined, '', 'off', 'top', 'LEFT', 'true']) expect(readFloatOn(null, bad), String(bad)).toBe(false);
        expect(readFloatOn('abc', 'right')).toBe(true);
    });
    it('좌우: 새 값이 먼저, 없으면 예전 왼쪽은 0 · 나머지는 100(쓰던 자리 그대로)', () => {
        expect(readFloatX('84', 'right')).toBe(84);
        expect(readFloatX('0', 'right')).toBe(0);
        expect(readFloatX(null, 'left')).toBe(0);
        expect(readFloatX(null, 'right')).toBe(100);
        expect(readFloatX(null, null)).toBe(100);
        expect(readFloatX('abc', 'left')).toBe(0);
        expect(clampFloatX(-5)).toBe(0);
        expect(clampFloatX(300)).toBe(100);
        expect(clampFloatX(undefined)).toBe(100);
    });
    it('좌우 자리: 양 끝에서 버튼이 가장자리 10px 안쪽(둘레 여유 6px 빼면 4px)', () => {
        // 44 + 여유 6×2 + 끝 4×2 = 64
        expect(floatLeftCss({ xPct: 0, size: 44 })).toBe('calc(4px + (100% - 64px) * 0)');
        expect(floatLeftCss({ xPct: 100, size: 44 })).toBe('calc(4px + (100% - 64px) * 1)');
        expect(floatLeftCss({ xPct: 80, size: 30 })).toBe('calc(4px + (100% - 50px) * 0.8)');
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

    it('진하기는 1~60%, 1% 단위로 가둔다(오염값은 기본 20%)', () => {
        expect(clampFloatAlpha(20)).toBe(20);
        expect(clampFloatAlpha('40')).toBe(40);
        expect(clampFloatAlpha(34.4)).toBe(34);
        expect(clampFloatAlpha(3)).toBe(3);
        expect(clampFloatAlpha(0)).toBe(1);
        expect(clampFloatAlpha(-5)).toBe(1);
        expect(clampFloatAlpha(70)).toBe(60);
        expect(clampFloatAlpha(100)).toBe(60);
        expect(clampFloatAlpha('abc')).toBe(20);
        expect(clampFloatAlpha(null)).toBe(20);
    });
});

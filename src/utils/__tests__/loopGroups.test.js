import { describe, it, expect } from 'vitest';
import { slidingGroupBounds, stepWithinGroup, isInsideLoopGroup, pinStillPlaying } from '../loopGroups';

// 문장 시작 시각만 있으면 된다
const line = (seconds) => ({ seconds });
const plain = [0, 2, 4, 6, 8, 10, 12].map(line);                 // 7문장, 시각이 모두 다름
const siblings = [0, 2, 2, 2, 6, 8, 10].map(line);               // 1·2·3번이 같은 시각(형제 블록)

describe('stepWithinGroup — 묶음 안에서 한 칸', () => {
    const g = slidingGroupBounds(plain, 2, 3);                    // [2,3,4]

    it('묶음 경계는 [2..4]', () => {
        expect(g).toEqual({ start: 2, end: 4 });
    });

    it('다음: 묶음 안에서 한 문장 뒤로', () => {
        expect(stepWithinGroup(plain, g, 2, 1)).toBe(3);
        expect(stepWithinGroup(plain, g, 3, 1)).toBe(4);
    });

    it('마지막 문장에서 다음 → 묶음 첫 문장(묶음 밖으로 안 나간다)', () => {
        expect(stepWithinGroup(plain, g, 4, 1)).toBe(2);
    });

    it('이전: 묶음 안에서 한 문장 앞으로', () => {
        expect(stepWithinGroup(plain, g, 4, -1)).toBe(3);
        expect(stepWithinGroup(plain, g, 3, -1)).toBe(2);
    });

    it('첫 문장에서 이전 → 묶음 마지막 문장', () => {
        expect(stepWithinGroup(plain, g, 2, -1)).toBe(4);
    });

    it('지금 문장이 묶음 밖이면 묶음 안으로 끌어와서 센다', () => {
        expect(stepWithinGroup(plain, g, 0, 1)).toBe(3);          // 앞쪽 밖 → 첫 문장 기준
        expect(stepWithinGroup(plain, g, 6, 1)).toBe(2);          // 뒤쪽 밖 → 마지막 문장 기준
        expect(stepWithinGroup(plain, g, -1, -1)).toBe(4);
    });

    it('같은 시각 형제 문장은 한 칸으로 친다', () => {
        const gs = slidingGroupBounds(siblings, 0, 3);            // 끝이 형제 블록이라 [0..3]
        expect(gs).toEqual({ start: 0, end: 3 });
        expect(stepWithinGroup(siblings, gs, 0, 1)).toBe(1);      // 0 → 블록 첫 문장
        expect(stepWithinGroup(siblings, gs, 1, 1)).toBe(0);      // 블록 → 묶음 처음(블록 안 2·3번으로 안 간다)
        expect(stepWithinGroup(siblings, gs, 3, 1)).toBe(0);      // 블록 어디에 있든 같은 칸
        expect(stepWithinGroup(siblings, gs, 3, -1)).toBe(0);
        expect(stepWithinGroup(siblings, gs, 0, -1)).toBe(1);     // 처음에서 이전 → 마지막 칸의 첫 문장
    });

    it('대본 끝이라 한 문장만 남은 묶음은 그 문장으로', () => {
        const ge = slidingGroupBounds(plain, 6, 3);
        expect(ge).toEqual({ start: 6, end: 6 });
        expect(stepWithinGroup(plain, ge, 6, 1)).toBe(6);
        expect(stepWithinGroup(plain, ge, 6, -1)).toBe(6);
    });

    it('묶음이 없으면 null', () => {
        expect(stepWithinGroup(plain, null, 2, 1)).toBeNull();
        expect(stepWithinGroup(null, g, 2, 1)).toBeNull();
        expect(stepWithinGroup([], { start: 0, end: 0 }, 0, 1)).toBeNull();
    });
});

describe('isInsideLoopGroup — 누른 문장이 지금 묶음 안인가', () => {
    // 묶음 3, 기준 2번 → [2,3,4]
    it('묶음 안 문장(가운데·끝·첫 문장)은 true', () => {
        expect(isInsideLoopGroup(plain, 2, 3, 3)).toBe(true);
        expect(isInsideLoopGroup(plain, 2, 3, 4)).toBe(true);
        expect(isInsideLoopGroup(plain, 2, 3, 2)).toBe(true);
    });

    it('묶음 바로 앞·바로 뒤 문장은 false (그 문장부터 새 묶음)', () => {
        expect(isInsideLoopGroup(plain, 2, 3, 1)).toBe(false);
        expect(isInsideLoopGroup(plain, 2, 3, 5)).toBe(false);
    });

    it('같은 시각 형제는 묶음에 함께 든다: 기준 0·묶음 2 → [0..3]', () => {
        expect(isInsideLoopGroup(siblings, 0, 2, 3)).toBe(true);
        expect(isInsideLoopGroup(siblings, 0, 2, 4)).toBe(false);
    });

    it('묶음이 없으면(기준 없음·묶음 1·없는 문장) false', () => {
        expect(isInsideLoopGroup(plain, null, 3, 3)).toBe(false);
        expect(isInsideLoopGroup(plain, 2, 1, 2)).toBe(false);
        expect(isInsideLoopGroup(plain, 2, 3, 99)).toBe(false);
        expect(isInsideLoopGroup(null, 2, 3, 3)).toBe(false);
    });
});

describe('pinStillPlaying — 방금 고른 문장이 아직 나오는 중인가', () => {
    // 점검에서 나온 모양: b 5.0 · c 5.6(0.6초짜리) · d 6.2 · e 12
    const short = [0, 5, 5.6, 6.2, 12].map(line);

    it('앞 여유 구간과 그 문장 안에서는 true', () => {
        expect(pinStillPlaying(short, 2, 5.3, 0.3)).toBe(true);   // c 시작 0.3초 전(이동 직후 자리)
        expect(pinStillPlaying(short, 2, 5.9, 0.3)).toBe(true);
    });

    it('다음 문장이 시작됐으면 false — c를 누르고 1.2초 뒤(6.5초)에는 이미 d', () => {
        expect(pinStillPlaying(short, 2, 6.5, 0.3)).toBe(false);
        expect(pinStillPlaying(short, 2, 6.2, 0.3)).toBe(false);  // 경계: d 시작 순간부터 d
    });

    it('묶음 처음으로 되감겨 그 문장보다 앞에 있으면 false', () => {
        expect(pinStillPlaying(short, 3, 4.7, 0.3)).toBe(false);  // d를 골랐는데 재생은 b 앞
    });

    it('같은 시각 형제는 한 칸으로 본다 · 마지막 문장은 끝이 없다', () => {
        expect(pinStillPlaying(siblings, 1, 3, 0.3)).toBe(true);   // 1·2·3번이 2초, 다음 칸은 6초
        expect(pinStillPlaying(siblings, 1, 6, 0.3)).toBe(false);
        expect(pinStillPlaying(short, 4, 99, 0.3)).toBe(true);
    });

    it('없는 문장·숫자가 아닌 위치는 false', () => {
        expect(pinStillPlaying(short, 9, 5, 0.3)).toBe(false);
        expect(pinStillPlaying(short, 2, NaN, 0.3)).toBe(false);
        expect(pinStillPlaying(null, 2, 5, 0.3)).toBe(false);
    });
});

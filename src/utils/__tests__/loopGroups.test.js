import { describe, it, expect } from 'vitest';
import { slidingGroupBounds, stepWithinGroup } from '../loopGroups';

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

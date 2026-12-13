// 대본별 '마지막으로 듣던(하이라이트된) 문장' 기억 — 다른 대본으로 넘어가거나 다시 열 때 그 문장부터(2026-12-13).
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getLastLine, setLastLine, getLastPos, setLastPos } from '../viewPosition';
import { startLineFor } from '../repeatMode';

const store = new Map();
beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
    });
});

describe('듣던 문장 기억', () => {
    it('대본마다 따로 적고 읽는다', () => {
        setLastLine('a.mp4', 100, 7, 31.5);
        setLastLine('b.mp4', 200, 2, 4);
        expect(getLastLine('a.mp4', 100)).toEqual({ idx: 7, seconds: 31.5 });
        expect(getLastLine('b.mp4', 200)).toEqual({ idx: 2, seconds: 4 });
        expect(getLastLine('c.mp4', 300)).toBeNull();
    });
    it('보던 자리(스크롤)와 섞이지 않는다', () => {
        setLastPos('a.mp4', 100, 40, 200);
        setLastLine('a.mp4', 100, 7, 31.5);
        expect(getLastPos('a.mp4', 100).idx).toBe(40);
        expect(getLastLine('a.mp4', 100).idx).toBe(7);
    });
    it('끝까지 들은 대본(마지막 문장에서 끝남)은 다시 열면 첫 문장부터', () => {
        setLastLine('a.mp4', 100, 19, 90);
        expect(startLineFor(getLastLine('a.mp4', 100), 20)).toBe(0);
        setLastLine('a.mp4', 100, 12, 60);
        expect(startLineFor(getLastLine('a.mp4', 100), 20)).toBe(12);
    });
    it('음수·빈 이름은 적지 않는다, 깨진 저장값은 없는 것으로', () => {
        setLastLine('a.mp4', 100, -1, 0);
        setLastLine('', 100, 3, 0);
        expect(getLastLine('a.mp4', 100)).toBeNull();
        store.set('miniapp_last_line', '{broken');
        expect(getLastLine('a.mp4', 100)).toBeNull();
    });
});

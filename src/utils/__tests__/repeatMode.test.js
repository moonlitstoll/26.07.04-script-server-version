// 반복 다섯 가지와 다음·앞 대본 고르기(utils/repeatMode) — 2026-12-13 사용자 결정.
import { describe, it, expect } from 'vitest';
import {
    REPEAT_MODES, nextRepeatMode, isLoopMode, playsOn, loopSizeFor, readRepeatMode, effectiveRepeatMode,
    orderScripts, playlistFor, neighborScript, startLineFor, isFirstStop, isLastStop,
} from '../repeatMode';

describe('반복 다섯 가지', () => {
    it('단추는 넓은 것에서 좁은 것으로 돌고 묶음 다음은 전체', () => {
        expect(REPEAT_MODES).toEqual(['all', 'fav', 'script', 'line', 'group']);
        const seen = [];
        let m = 'all';
        for (let i = 0; i < 5; i++) { seen.push(m); m = nextRepeatMode(m); }
        expect(seen).toEqual(['all', 'fav', 'script', 'line', 'group']);
        expect(m).toBe('all');
    });
    it('문장 반복은 한 문장·묶음뿐, 다른 대본으로 넘어가는 것은 전체·즐겨찾기뿐', () => {
        expect(REPEAT_MODES.filter(isLoopMode)).toEqual(['line', 'group']);
        expect(REPEAT_MODES.filter(playsOn)).toEqual(['all', 'fav']);
    });
    it('묶음 문장 수: 묶음일 때만 2 이상, 그 밖에는 1', () => {
        expect(loopSizeFor('group', 5)).toBe(5);
        expect(loopSizeFor('group', 1)).toBe(2);       // 예전 저장값 1(한 문장)이어도 묶음이면 2
        expect(loopSizeFor('group', 'x')).toBe(2);
        expect(loopSizeFor('line', 5)).toBe(1);
        expect(loopSizeFor('all', 5)).toBe(1);
        expect(loopSizeFor('script', 5)).toBe(1);
    });
});

describe('예전 반복 값 옮기기', () => {
    it('새 값이 있으면 그대로', () => {
        for (const m of REPEAT_MODES) expect(readRepeatMode(m, 'true', 5)).toBe(m);
    });
    it('예전 반복 꺼짐 → 이 대본(묶음 수를 기억해 둔 경우도)', () => {
        expect(readRepeatMode(null, 'false', 1)).toBe('script');
        expect(readRepeatMode(null, 'false', 5)).toBe('script');
    });
    it('예전 반복 켜짐 → 묶음 수 1이면 한 문장, 2 이상이면 묶음', () => {
        expect(readRepeatMode(null, 'true', 1)).toBe('line');
        expect(readRepeatMode(null, 'true', 3)).toBe('group');
    });
    it('아무 값도 없거나 깨진 값이면 이 대본', () => {
        expect(readRepeatMode(null, null, 1)).toBe('script');
        expect(readRepeatMode('loop', null, 1)).toBe('script');
    });
});

describe('즐겨찾기 0개·1개', () => {
    it('즐겨찾기가 하나도 없으면 이 대본 반복처럼', () => {
        expect(effectiveRepeatMode('fav', 0)).toBe('script');
        expect(playsOn(effectiveRepeatMode('fav', 0))).toBe(false);
        expect(effectiveRepeatMode('fav', 1)).toBe('fav');
        expect(effectiveRepeatMode('all', 0)).toBe('all');
    });
    it('즐겨찾기가 1개면 그 대본만 돈다(다른 대본 없음 = null → 부른 쪽이 이 대본 처음으로)', () => {
        const isFav = (id) => id === 'b';
        const list = playlistFor('fav', null, ['a', 'b', 'c'], isFav);
        expect(list).toEqual(['b']);
        expect(neighborScript(list, 'b', 1)).toBeNull();
        expect(neighborScript(list, 'b', -1)).toBeNull();
    });
    it('즐겨찾기 모드인데 지금 대본에 별이 없으면 다음은 첫 즐겨찾기, 앞은 마지막 즐겨찾기', () => {
        const isFav = (id) => id === 'b' || id === 'd';
        const list = playlistFor('fav', null, ['b', 'd', 'a', 'c'], isFav);
        expect(neighborScript(list, 'a', 1)).toBe('b');
        expect(neighborScript(list, 'a', -1)).toBe('d');
    });
});

describe('다음·앞 대본 고르기', () => {
    const list = ['a', 'b', 'c', 'd'];
    it('바로 아래·바로 위', () => {
        expect(neighborScript(list, 'b', 1)).toBe('c');
        expect(neighborScript(list, 'b', -1)).toBe('a');
    });
    it('마지막 뒤는 첫 대본, 첫 대본 앞은 마지막 대본', () => {
        expect(neighborScript(list, 'd', 1)).toBe('a');
        expect(neighborScript(list, 'a', -1)).toBe('d');
    });
    it('목록에 하나뿐이거나 비었으면 null', () => {
        expect(neighborScript(['a'], 'a', 1)).toBeNull();
        expect(neighborScript([], 'a', 1)).toBeNull();
        expect(neighborScript(null, 'a', 1)).toBeNull();
    });
    it('즐겨찾기 반복은 별 단 대본끼리 목록의 즐겨찾기 순서로', () => {
        const isFav = (id) => ['a', 'c', 'd'].includes(id);
        const favList = playlistFor('fav', null, list, isFav);
        expect(favList).toEqual(['a', 'c', 'd']);
        expect(neighborScript(favList, 'a', 1)).toBe('c');
        expect(neighborScript(favList, 'd', 1)).toBe('a');
        expect(neighborScript(favList, 'a', -1)).toBe('d');
    });
});

describe('목록 순서', () => {
    it('목록 화면과 같다: 즐겨찾기가 위, 각 묶음은 최근에 연 순서, 기록이 같으면 원래 순서', () => {
        const recent = { a: 10, b: 30, c: 20, d: 40 };
        const isFav = (id) => id === 'a' || id === 'c';
        expect(orderScripts(['a', 'b', 'c', 'd', 'e', 'f'], isFav, recent)).toEqual(['c', 'a', 'd', 'b', 'e', 'f']);
    });
    it('목록에서 고른 순간의 순서를 지킨다 — 열어서 맨 위로 올라가도 바로 아래는 그대로', () => {
        // 목록에서 c를 고름(그 순간 순서 a,b,c,d). 열면 c가 맨 위로 올라가 지금 순서는 c,a,b,d
        const snap = ['a', 'b', 'c', 'd'];
        const now = ['c', 'a', 'b', 'd'];
        const list = playlistFor('all', snap, now, () => false);
        expect(neighborScript(list, 'c', 1)).toBe('d');
        expect(neighborScript(list, 'c', -1)).toBe('b');
    });
    it('그 뒤 새로 생긴 대본은 끝에 붙고, 지워진 대본은 빠진다', () => {
        const list = playlistFor('all', ['a', 'b', 'c'], ['n', 'a', 'c'], () => false);
        expect(list).toEqual(['a', 'c', 'n']);
    });
    it('고른 순서가 없으면(파일을 직접 올림) 지금 순서', () => {
        expect(playlistFor('all', null, ['x', 'y'], () => false)).toEqual(['x', 'y']);
    });
});

describe('다른 대본을 열 때 어느 문장부터', () => {
    it('마지막으로 하이라이트된 문장부터', () => {
        expect(startLineFor({ idx: 7, seconds: 30 }, 20)).toBe(7);
        expect(startLineFor({ idx: 0, seconds: 0 }, 20)).toBe(0);
    });
    it('끝까지 들었으면(마지막 문장) 첫 문장부터', () => {
        expect(startLineFor({ idx: 19, seconds: 90 }, 20)).toBe(0);
        expect(startLineFor({ idx: 25, seconds: 90 }, 20)).toBe(0);   // 그사이 문장이 줄었어도
    });
    it('기억이 없거나 대본이 비었으면 null(예전 방식)', () => {
        expect(startLineFor(null, 20)).toBeNull();
        expect(startLineFor({ idx: 3 }, 0)).toBeNull();
        expect(startLineFor({ idx: -1 }, 5)).toBeNull();
        expect(startLineFor({ idx: 'x' }, 5)).toBeNull();
    });
});

describe('대본의 첫 칸·마지막 칸(같은 시각 형제는 한 칸)', () => {
    const data = [{ seconds: 1 }, { seconds: 1 }, { seconds: 5 }, { seconds: 9 }, { seconds: 9 }];
    it('첫 칸', () => {
        expect(isFirstStop(data, 0)).toBe(true);
        expect(isFirstStop(data, 1)).toBe(true);
        expect(isFirstStop(data, 2)).toBe(false);
        expect(isFirstStop(data, -1)).toBe(false);   // 아직 재생 전
    });
    it('마지막 칸', () => {
        expect(isLastStop(data, 4)).toBe(true);
        expect(isLastStop(data, 3)).toBe(true);
        expect(isLastStop(data, 2)).toBe(false);
        expect(isLastStop(data, 5)).toBe(false);
        expect(isLastStop([], 0)).toBe(false);
    });
});

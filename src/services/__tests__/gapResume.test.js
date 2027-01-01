// 첫 대본 먼저 저장 + 이어 듣기(2027-01-01). 빈 곳을 다시 듣는 몇 분 사이에 앱이 꺼지면 다 받은 대본이 사라지고 받아쓰기 값을 또 냈다.
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { relistenGaps, dropFromRest } from '../gapRelisten';
import { sanitizeData } from '../../utils/mediaUtils';
import { saveCacheEntry, parseCacheEntry, readCacheMeta, setCacheGapNotes } from '../../utils/cacheUtils';

const ws = (sec, text) => text.split(' ').map((w, i) => ({ w, s: sec + i * 0.3, e: sec + i * 0.3 + 0.25 }));
const line = (seconds, text, solidEnd = seconds + 2) => ({ seconds, text, solidEnd, wordEnd: solidEnd });
// 세 문장짜리 후렴이 2분 뒤에 진짜로 되풀이되는 노래. 빈 곳 셋: 113~300, 302~500, 502~700
const SONG = ['As ẻf jừ jix gerẩz.', 'Fĩx zứzi wỵv wotỳ jûz.', 'Qaw zứzi wỵv jợf jose wẵrub.'];
const FIRST = [line(0, 'Âd zụru.', 98), ...SONG.map((t, i) => line(100 + i * 5, t, 103 + i * 5)), line(300, 'Zứq ặk jẹb.'), line(500, 'Ứr Xafaw.'), line(700, 'Syw jŷzi.')];
const ANSWER = (from) => (from < 200 ? SONG.flatMap((t, i) => ws(220 + i * 5, t)) : from < 400 ? ws(400, 'Dộj jóg pốjy.') : ws(600, 'Wûg ĭl ziwớ.'));
const go = (lines, opts = {}) => {
    const asked = [];
    const steps = [];
    const p = relistenGaps(lines, {
        duration: 702, cut: async (from) => from, onStep: s => steps.push(s),
        send: async (_, from) => { if (asked.length === opts.dieAfter) throw new DOMException('꺼짐', 'AbortError'); asked.push(Math.round(from)); return { words: ANSWER(from), finishReason: 'STOP', restarted: false }; },
        ...opts,
    });
    return p.then(r => ({ r, asked, steps }), e => ({ e, asked, steps }));
};
// 저장했다 다시 연 것처럼: JSON을 거치고 단어 시각(solidEnd)은 떨어진다
const reopened = (step) => ({ lines: sanitizeData(JSON.parse(JSON.stringify(step.lines)), 702), rest: JSON.parse(JSON.stringify(step.rest)) });
const texts = (ls) => ls.map(l => l.text);

describe('다시 듣다 꺼진 대본을 이어 듣기', () => {
    it('꺼지기 전에 들은 곳은 또 듣지 않고, 결과는 한 번에 끝낸 것과 같다', async () => {
        const whole = await go(FIRST);
        expect(whole.asked).toEqual([113, 302, 502]);
        for (const dieAfter of [0, 1, 2]) {
            const cut = await go(FIRST, { dieAfter });
            expect(cut.e.name).toBe('AbortError');
            const saved = reopened(cut.steps.at(-1));
            expect(saved.lines.every(l => l.solidEnd === undefined)).toBe(true);
            const again = await go(saved.lines, { rest: saved.rest });
            expect([...cut.asked, ...again.asked]).toEqual([113, 302, 502]);
            expect(texts(again.r.lines)).toEqual(texts(whole.r.lines)); // 진짜 되풀이된 후렴도 그대로 들어간다
            expect(texts(again.r.addedLines).sort()).toEqual(texts(whole.r.addedLines).sort()); // 앞서 끼운 문장도 '다시 들어 넣은 문장'
            expect(again.r.notes.map(n => [Math.round(n.start), Math.round(n.end), n.why])).toEqual(whole.r.notes.map(n => [Math.round(n.start), Math.round(n.end), n.why]));
        }
        expect(texts(whole.r.lines).filter(t => t === SONG[0])).toHaveLength(2);
    });
    it('이미 번역된 문장의 번역을 지우지 않는다', async () => {
        const { steps } = await go(FIRST, { dieAfter: 1 });
        const saved = reopened(steps.at(-1));
        saved.lines[0] = { ...saved.lines[0], isAnalyzed: true, translation: '뜻' };
        const { r } = await go(saved.lines, { rest: saved.rest });
        expect(sanitizeData(r.lines, 702)[0]).toMatchObject({ isAnalyzed: true, translation: '뜻' });
    });
    it('직접 듣거나 닫은 자리는 이어 들을 때 뺀다. 남은 곳이 없으면 null', async () => {
        const { steps } = await go(FIRST, { dieAfter: 1 });
        const { rest } = reopened(steps.at(-1));
        const left = dropFromRest(rest, { start: 302, end: 500 });
        expect((await go(FIRST, { rest: left })).asked).toEqual([502]);
        expect(dropFromRest(left, { start: 502, end: 700 })).toBe(null);
        expect(dropFromRest(undefined, { start: 0, end: 1 })).toBe(null);
    });
});

describe('저장본', () => {
    beforeEach(() => {
        const m = new Map();
        globalThis.localStorage = { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
    });
    const file = { name: 'a.mp4', size: 7 };
    const KEY = 'gemini_analysis_a.mp4_7';
    const rest = { duration: 702, todo: [{ gap: { start: 302, end: 500 }, from: 301.5, to: 500.5, cut: false }], missed: [], unsure: [], added: [], ends: [] };
    it('남은 일은 번역이 저장될 때도 그대로 있고, null을 주면 지워진다', () => {
        saveCacheEntry(file, FIRST, 'extracted', { gapNotes: null, gapRest: rest });
        saveCacheEntry(file, FIRST, 'analyzing');
        expect(readCacheMeta(KEY).gapRest).toEqual(rest);
        expect(parseCacheEntry(KEY).rawData).toHaveLength(7);
        saveCacheEntry(file, FIRST, 'extracted', { gapRest: null });
        expect(readCacheMeta(KEY).gapRest).toBe(undefined);
    });
    it('표시를 닫으면 남은 일도 같이 바뀐다', () => {
        saveCacheEntry(file, FIRST, 'extracted', { gapNotes: [{ start: 302, end: 500, why: 'over', had: 0 }], gapRest: rest });
        setCacheGapNotes(file, null, null);
        expect(readCacheMeta(KEY)).not.toHaveProperty('gapRest');
        expect(readCacheMeta(KEY)).not.toHaveProperty('gapNotes');
    });
});

describe('배선 (소스 단정)', () => {
    const read = (p) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
    const hook = read('src/hooks/useMediaAnalysis.js');
    const open = read('src/hooks/useMediaCache.js');
    it('다시 듣기 직전마다 대본과 남은 일을 저장하고, 끝나면 남은 일을 지운다', () => {
        const stage1 = hook.slice(hook.indexOf('const onGaps = (r)'), hook.indexOf('const rawData = resume'));
        expect(stage1).toMatch(/persistCache\(identity, first\.data, [^;]*gapRest: r\.rest \}\)/);
        expect(hook).toMatch(/persistCache\(sourceFile, data, stage1StatusOf\(data\), \{[^}]*gapRest: null \}\)/);
    });
    it('이미 도는 받아쓰기가 있으면 이어 듣기를 시작하지 않는다 (값이 두 번)', () => {
        const fn = hook.slice(hook.indexOf('const resumeRelisten = '), hook.indexOf('const stage1RunningId = '));
        expect(fn.indexOf('stage1KeysRef.current.has(')).toBeGreaterThan(0);
        expect(fn.indexOf('stage1KeysRef.current.has(')).toBeLessThan(fn.indexOf('runFullAnalysis('));
    });
    it('목록에서 열 때: 돌고 있으면 붙고, 저절로 넘어간 대본(seamless)에서는 듣지 않는다', () => {
        const tail = open.slice(open.indexOf('const hasPending = dataForStage2'));
        const at = (s) => { const i = tail.indexOf(s); expect(i, s).toBeGreaterThan(0); return i; };
        expect(at('if (runningId)')).toBeLessThan(at('} else if (seamless) {'));
        expect(at('} else if (seamless) {')).toBeLessThan(at('resumeRelisten?.('));
        expect(at('resumeRelisten?.(')).toBeLessThan(at('runStage2(id'));
    });
    it('대본을 지우면 도는 다시 듣기도 멈춘다', () => {
        const fn = hook.slice(hook.indexOf('const forgetTranscript = '), hook.indexOf('const cancelStage1 = '));
        expect(fn).toMatch(/firstDoneRef\.current\.delete\(running\); cancelStage1\(running\)/);
    });
});

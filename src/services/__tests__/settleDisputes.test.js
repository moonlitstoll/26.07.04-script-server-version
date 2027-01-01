// 갈린 말 가리기(gemini.js#settleDisputes)를 실제로 돌린다. 구글만 가짜다. 낱말은 뜻 없이 지어낸 것이다.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { checkFailNotice } from '../suspectCheck';
import { settleDisputes } from '../gemini';
import { wordList } from '../../utils/patchTalk';
import { applyEdits } from '../../utils/settleTalk';

const RATE = 16000, SEC = 120;
const AUDIO = (() => {
    const buf = new ArrayBuffer(44 + SEC * RATE * 2), v = new DataView(buf);
    const ws = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    ws(0, 'RIFF'); v.setUint32(4, buf.byteLength - 8, true); ws(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
    v.setUint16(22, 1, true); v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    ws(36, 'data'); v.setUint32(40, SEC * RATE * 2, true);
    const pcm = new Int16Array(buf, 44);
    for (let s = 0; s < SEC; s++) pcm.fill(s, s * RATE, (s + 1) * RATE);
    return new Blob([buf], { type: 'audio/wav' });
})();
const L = (seconds, text) => ({ seconds, text });
const FIRST = [L(10, 'The red lamp sits near my window.'), L(60, 'We carry seven plates into the garden.')];
const SECOND = [L(10, 'The red lamb sits near my window.'), L(60, 'We carry eleven plates into the garden.')];
const words = wordList(FIRST, null, SEC);

let sent, alone, answer; // alone = 비싼 모델에게 한 토막만 보낸 요청의 소리 길이(초)
beforeEach(() => {
    sent = []; alone = [];
    vi.stubGlobal('FileReader', class {
        async readAsDataURL(blob) { const b = Buffer.from(await blob.arrayBuffer()); this.result = `data:audio/wav;base64,${b.toString('base64')}`; this.onload?.(); this.onloadend?.(); }
    });
    vi.stubGlobal('fetch', async (url, init) => {
        const model = /models\/([^:]+):/.exec(String(url))[1];
        const from = Buffer.from(/"data":"([^"]+)"/.exec(init.body)[1].slice(0, 64), 'base64').readInt16LE(44);
        sent.push(`${model}@${from}`);
        const sounds = [...init.body.matchAll(/"data":"([^"]+)"/g)].map(m => (m[1].length * 0.75 - 44) / (RATE * 2));
        if (!model.includes('3.8') && sounds.length === 1) alone.push(Math.floor(sounds[0]));
        const r = answer(model, from);
        if (r instanceof Response) return r;
        return Response.json({ candidates: [{ content: { parts: [{ text: r.text ?? r }], role: 'model' }, finishReason: r.why || 'STOP', index: 0 }] });
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const run = (opts = {}) => settleDisputes('영상', 'fake', { words, second: SECOND, totalDuration: SEC, audio: async () => AUDIO, ...opts });
const after = (r) => applyEdits(FIRST, FIRST, words, r.edits).data.map(d => d.text);
const RIGHT = (from) => (from < 40 ? SECOND[0].text : FIRST[1].text);

describe('갈린 말 가리기 요청', () => {
    it('편이 모이면 값싼 모델에게만 묻고, 갈린 자리 둘레만 보낸다', async () => {
        answer = (_, from) => RIGHT(from);
        const r = await run();
        expect(sent.sort()).toEqual(['gemini-3.8-flash@56', 'gemini-3.8-flash@6']);
        expect(after(r)).toEqual([SECOND[0].text, FIRST[1].text]);
        expect([r.heard, r.asked]).toEqual([2, 0]);
    });
    it('편이 안 모인 토막만 가장 잘 듣는 모델에게 더 묻는다', async () => {
        answer = (model, from) => (from > 40 ? FIRST[1].text : model.includes('3.8') ? 'The red ramp sits near my window.' : SECOND[0].text);
        const r = await run();
        expect(sent.filter(x => !x.includes('3.8'))).toEqual(['gemini-4-hydrogen@6']);
        expect(after(r)).toEqual([SECOND[0].text, FIRST[1].text]);
    });
    it('값싼 모델이 막히거나 답이 덜 오면 더 잘 듣는 모델이 맡고, 둘 다 안 되면 대본을 그대로 둔다', async () => {
        answer = (model) => (model.includes('3.8') ? { text: 'The red', why: 'MAX_TOKENS' } : new Response('막힘', { status: 400 }));
        const r = await run();
        expect(sent).toHaveLength(5); // 값싼 모델 2, 묶음 1, 하나씩 2
        expect(r.edits).toEqual([]);
        expect([r.heard, r.clips.map(c => c.heard)]).toEqual([0, [false, false]]);
    });
    it('가장 잘 듣는 모델에게는 토막을 한 요청에 묶어 보내고, 번호가 안 맞으면 하나씩 다시 묻는다', async () => {
        const unsure = (from) => (from < 40 ? 'The red ramp sits near my window.' : 'We carry heaven plates into the garden.');
        answer = (model, from) => (model.includes('3.8') ? unsure(from) : `[1]\n${SECOND[0].text}\n[2]\n${FIRST[1].text}`);
        const r = await run();
        expect(sent.filter(x => !x.includes('3.8'))).toEqual(['gemini-4-hydrogen@6']);
        expect(after(r)).toEqual([SECOND[0].text, FIRST[1].text]);
        sent = [];
        let n = 0;
        answer = (model, from) => (model.includes('3.8') ? unsure(from) : n++ ? RIGHT(from) : `[2]\n${SECOND[0].text}`);
        expect(after(await run())).toEqual([SECOND[0].text, FIRST[1].text]);
        expect(sent.filter(x => !x.includes('3.8')).sort()).toEqual(['gemini-4-hydrogen@56', 'gemini-4-hydrogen@6', 'gemini-4-hydrogen@6']);
    });
    it('같은 말만 도는 답이나 사람 말보다 빠른 답은 안 쓴다', async () => {
        for (const bad of ['lamb sits near '.repeat(60), Array.from({ length: 120 }, (_, i) => `zo${i}`).join(' ')]) {
            answer = (model, from) => (from > 40 ? FIRST[1].text : model.includes('3.8') ? bad : new Response('막힘', { status: 400 }));
            const r = await run();
            expect(r.clips.map(c => c.heard)).toEqual([false, true]);
            expect(after(r)).toEqual(FIRST.map(l => l.text));
        }
    });
    it('비싼 모델에게 들려줄 길이가 모자라면 못 정한 낱말이 많은 토막부터', async () => {
        const many = SECOND[0].text.replace('red lamb sits', 'dread lamb spits');
        answer = (model, from) => (model.includes('3.8') ? (from < 40 ? 'The thread ramp slits near my window.' : 'We carry heaven plates into the garden.') : from < 40 ? many : FIRST[1].text);
        const r = await settleDisputes('영상', 'fake', { words, second: [L(10, many), SECOND[1]], totalDuration: SEC, audio: async () => AUDIO, bestSec: 0 });
        expect(r.asked).toBeGreaterThan(0);
        expect(sent.filter(x => !x.includes('3.8'))[0]).toBe('gemini-4-hydrogen@6');
    });
    it('비싼 모델에게는 모두 더해 영상 길이의 절반까지만 들려준다', async () => {
        const nouns = ['lamp', 'plate', 'tower', 'garden', 'window', 'ladder', 'basket', 'candle'];
        const lines = (x) => nouns.map((n, i) => L(5 + i * 14, `The red ${n}${x} sits near my ${n} now.`));
        answer = (model, from) => { const i = Math.round((from - 1) / 14); return model.includes('3.8') ? `The red ${nouns[i]}zo sits near my ${nouns[i]} now.` : new Response('막힘', { status: 400 }); };
        const r = await settleDisputes('영상', 'fake', { words: wordList(lines(''), null, SEC), second: lines('ka'), totalDuration: SEC, audio: async () => AUDIO });
        expect(r.clips.length).toBeGreaterThan(1);
        const all = r.clips.reduce((n, c) => n + Math.min(SEC, c.end + 4) - Math.max(0, c.start - 4), 0);
        expect(all).toBeGreaterThan(SEC / 2);
        expect(r.asked).toBeGreaterThan(0);
        // 하나씩 다시 물은 요청의 소리 길이
        expect(alone.reduce((n, x) => n + x, 0)).toBeLessThanOrEqual(SEC / 2);
    });
    it('둘째가 못 들은 자리는 묻지 않는다', async () => {
        answer = (_, from) => RIGHT(from);
        await run({ holes: [{ start: 50, end: SEC }] });
        expect(sent).toEqual(['gemini-3.8-flash@6']);
    });
    it('멈추면 오류로 끝난다', async () => {
        const ctrl = new AbortController();
        answer = (_, from) => { ctrl.abort(); return RIGHT(from); };
        await expect(run({ signal: ctrl.signal })).rejects.toMatchObject({ name: 'AbortError' });
    });
});

describe('못 들었을 때의 안내', () => {
    it('글이 갈린 곳을 절반 넘게 못 들었으면 말없이 넘기지 않는다', () => {
        expect(checkFailNotice({ unsettled: 7, words: true })).toMatch(/7곳을 다시 듣지 못했어요/);
        expect(checkFailNotice({ unsettled: 0, words: true })).toBeNull();
        expect(checkFailNotice({ failed: 'patch', unsettled: 7, words: true })).toMatch(/끝내지 못했어요/);
        const hook = readFileSync('src/hooks/useMediaAnalysis.js', 'utf8');
        expect(hook).toMatch(/if \(r\.heard \* 2 < clips\.length\) report\.unsettled = clips\.length - r\.heard;/);
    });
});

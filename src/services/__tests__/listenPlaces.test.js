// 빠진 자리 다시 듣기(gemini.js#listenPlaces)를 실제로 돌린다. 구글만 가짜다: 보낸 조각의 소리 값으로 어느 초를 잘랐는지 알아내 그때의 말을 돌려준다. 낱말은 모두 지어낸 것이다.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Buffer } from 'node:buffer';
import { listenPlaces } from '../gemini';
import { wordList, quietPlaces, patchPlaces, needsNote } from '../../utils/patchTalk';

const RATE = 16000, SEC = 600;
// 소리 값 = 몇 초째인지
const AUDIO = (() => {
    const buf = new ArrayBuffer(44 + SEC * RATE * 2), v = new DataView(buf);
    const ws = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    ws(0, 'RIFF'); v.setUint32(4, buf.byteLength - 8, true); ws(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
    v.setUint16(22, 1, true); v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    ws(36, 'data'); v.setUint32(40, SEC * RATE * 2, true);
    const pcm = new Int16Array(buf, 44);
    for (let s = 0; s < SEC; s++) pcm.fill(s, s * RATE, (s + 1) * RATE);
    return buf;
})();

const L = (seconds, text) => ({ seconds, text });
const SCRIPT = [L(100, 'Zoka mivu talen ropi.'), L(125, 'Hanu keto velim dosa.'), L(300, 'Pari luno bexa wopel girat.')];
const spans = SCRIPT.map(l => l.text.split(' ').map((_, i) => [l.seconds + i * 0.4, l.seconds + i * 0.4 + 0.3]));
const words = wordList(SCRIPT, spans, SEC);
const GAP = quietPlaces(words)[0]; // 101.5~125초

let sent, read, answer;
const reply = (said, from, asWords) => {
    const inside = said.filter(l => l.seconds >= from);
    if (!asWords) {
        const text = inside.map(l => `[00:${(l.seconds - from).toFixed(2).padStart(5, '0')}] || ${l.text}\n`).join('');
        return new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }], role: 'model' }, finishReason: 'STOP', index: 0 }] })}\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }
    const ws = inside.flatMap(l => l.text.split(' ').map((word, i) => ({ word, startOffset: `${(l.seconds - from + i * 0.4).toFixed(3)}s`, endOffset: `${(l.seconds - from + i * 0.4 + 0.3).toFixed(3)}s` })));
    return Response.json({ candidates: [{ content: { parts: [{ text: 'x', audioTranscription: { text: 'x', words: ws } }] }, finishReason: 'STOP' }] });
};

beforeEach(() => {
    sent = []; read = 0;
    vi.stubGlobal('FileReader', class {
        async readAsDataURL(blob) { const b = Buffer.from(await blob.arrayBuffer()); this.result = `data:audio/wav;base64,${b.toString('base64')}`; this.onload?.(); this.onloadend?.(); }
    });
    vi.stubGlobal('fetch', async (url, init) => {
        const asWords = String(url).includes('gemini-transcribe-1');
        const data = /"data":"([^"]+)"/.exec(init.body)[1];
        const from = Buffer.from(data.slice(0, 64), 'base64').readInt16LE(44);
        sent.push({ asWords, from });
        const said = answer(asWords, from);
        return said instanceof Response ? said : reply(said, from, asWords);
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const wavBlob = () => {
    const blob = new Blob([AUDIO], { type: 'audio/wav' }), all = blob.arrayBuffer.bind(blob);
    blob.arrayBuffer = () => { read += blob.size; return all(); };
    return blob;
};
const run = (places, second = [], opts = {}) => {
    const blob = wavBlob();
    return listenPlaces('영상', 'fake', places, { words, second, modelId: 'gemini-3.1-flash-lite', totalDuration: SEC, audio: async () => blob, ...opts });
};
const text = (r) => r.fill?.words.map(w => w.raw).join(' ') ?? null;
const NEW = L(112, 'Sibu rolan feku mida.');
const SAID = [...SCRIPT, NEW].sort((a, b) => a.seconds - b.seconds);

describe('빠진 자리 다시 듣기', () => {
    it('두 모델이 같은 말을 적으면 채운다 — 자리마다 그 둘레만 잘라 보내고, 소리 전체는 읽지 않는다', async () => {
        answer = () => SAID;
        const [r] = await run([GAP]);
        expect([text(r), r.left, r.failed]).toEqual(['Sibu rolan feku mida.', false, false]);
        expect(Math.abs(r.fill.s - 112)).toBeLessThan(1); // 가짜가 초 단위로만 안다
        expect(sent.sort((a, b) => a.from - b.from)).toEqual([{ asWords: true, from: 92 }, { asWords: false, from: 96 }]);
        expect(read).toBe(0);
    });
    it('Transcribe 1만 적었으면 한 번 더 듣고, 그래도 둘이 다르면 채우지 않고 알린다', async () => {
        const place = patchPlaces(words, [L(100, 'Zoka mivu sibu rolan feku mida talen ropi.'), SCRIPT[1], SCRIPT[2]])[0];
        answer = (asWords) => (asWords ? [L(100, 'Zoka mivu sibu rolan feku mida talen ropi.'), SCRIPT[1]] : SCRIPT);
        const [r] = await run([place]);
        expect([text(r), needsNote(place, r)]).toEqual([null, true]);
        expect(sent.map(s => s.asWords).sort()).toEqual([false, true]);
        sent = [];
        answer = (asWords) => (asWords ? SCRIPT : [L(100, 'Zoka mivu sibu rolan feku mida talen ropi.'), SCRIPT[1]]);
        expect(text((await run([place]))[0])).toBe(null);
        expect(sent.filter(s => s.asWords)).toHaveLength(2); // 둘째 모델만 적으면 Transcribe 1에게 한 번 더
    });
    it('둘째 모델이 같은 말을 되풀이한 답은 버린다', async () => {
        answer = (asWords) => (asWords ? SAID : [...[106, 108, 110, 112, 114].map(t => L(t, NEW.text)), SCRIPT[1]]);
        const [r] = await run([GAP]);
        expect([text(r), r.left]).toEqual([null, true]);
    });
    it('요청이 다 실패하면 failed. 빈 곳은 Transcribe 1이 못 들었으면 둘째 모델이 답했어도 failed', async () => {
        answer = () => new Response('{"error":{"message":"no"}}', { status: 400 });
        expect((await run([GAP]))[0]).toMatchObject({ fill: null, failed: true });
        answer = (asWords) => (asWords ? new Response('{"error":{"message":"no"}}', { status: 400 }) : SCRIPT);
        expect((await run([GAP]))[0]).toMatchObject({ fill: null, failed: true });
        answer = (asWords) => (asWords ? SCRIPT : new Response('{"error":{"message":"no"}}', { status: 400 }));
        expect((await run([GAP]))[0]).toMatchObject({ fill: null, failed: false });
    });
    it('여러 곳은 네 곳씩 함께 듣고 차례대로 돌려준다. 멈추면 더 보내지 않는다', async () => {
        answer = () => SAID;
        const places = Array.from({ length: 6 }, (_, i) => ({ ...GAP, n: i }));
        expect((await run(places)).map(r => r.place.n)).toEqual([0, 1, 2, 3, 4, 5]);
        expect(read).toBe(0);
        sent = [];
        const ctrl = new AbortController(); ctrl.abort();
        await expect(run(places, [], { signal: ctrl.signal })).rejects.toThrow();
        expect(sent).toHaveLength(0);
        expect(await run([])).toEqual([]);
    });
});

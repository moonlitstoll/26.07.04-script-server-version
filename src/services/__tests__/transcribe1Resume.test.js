// Transcribe 1 '끝까지 받았는지' 검사 + 이어받기 (2026-12-30).
// 예전엔 앞부분만 온 답(MAX_TOKENS·OTHER·일찍 STOP)과 같은 문장 200번 되풀이가 아무 표시 없이 그대로 저장됐다.
// gemini.js의 '실제' 이어받기 루프(transcribeWithResume)와 '실제' transcribeWords를 가짜 fetch로 돌린다(사본 금지).
// 돈이 드는 요청은 없다. 시각은 2026-12-30 진짜 답(2분 43초 예고편, 마지막 문장 2:41)에서 옮겼고, 글은 뜻 없는 낱말로 바꿨다.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { transcribeWithResume } from '../gemini';
import { transcribeWords, wordsReceiver, wordsToLines, wordsFromResponse, loopStart, restartIndex } from '../transcribe1';
import { RESUME_PAD_SEC, incompleteNotice } from '../stage1Resume';

const END = 162.63;
// [시작 초, 문장] — 실제 답의 흐름(말 사이 음악으로 빈 곳 있음)
const SAY = [
    [3.1, 'Ir wadazut cezi az heji iv jivanev.'], [21.4, 'Fa mij a zunohe yd fop dezof.'], [43.2, 'Ir qufu sew fop fapada.'],
    [57.0, 'Xigeje, wadazut.'], [71.5, 'Syz wifa az wyge za.'], [96.3, 'Wyzifi zovu iv a fudega.'],
    [107.2, 'Yw Y fumu jed.'], [131.0, 'Jiso yx ir fydejy.'], [161.0, 'Lezuxuj az fop wodef.'],
];
// 문장들 → 진짜 답과 같은 모양(단어마다 0.2초). at = 이 답이 들은 소리의 시작(절대 초)
const reply = (say, finishReason = 'STOP', at = 0) => ({
    candidates: [{
        ...(finishReason ? { finishReason } : {}),
        content: { parts: say.map(([t, text]) => ({ text, audioTranscription: { words: text.split(' ').map((word, i) => ({
            word, startOffset: `${(t - at + i * 0.2).toFixed(3)}s`, endOffset: `${(t - at + i * 0.2 + 0.18).toFixed(3)}s` })) } })) },
    }],
    modelVersion: 'gemini-transcribe-1',
});
const ok = (json) => ({ ok: true, status: 200, json: async () => json, text: async () => JSON.stringify(json) });
const bad = (status, message = 'x') => ({ ok: false, status, text: async () => JSON.stringify({ error: { message } }) });

/** answers(요청 순번, 그 요청이 들은 소리의 시작 초, signal) → 응답. 실제 루프·실제 요청 함수를 돌린다. */
async function run(answers, opts = {}) {
    const starts = [];
    const cuts = [];
    let nextStart = 0;
    const fetchImpl = vi.fn(async (_url, init) => {
        const n = starts.length;
        starts.push(nextStart);
        return answers(n, nextStart, init.signal);
    });
    const onIncomplete = vi.fn();
    const send = (part, key, o) => transcribeWords(part, key, { ...o, fetchImpl, retryDelaysMs: [1] });
    let lines = null, error = null;
    try {
        lines = await transcribeWithResume(null, [{ fileData: { fileUri: 'full' } }], {
            segStart: 0, segEnd: END, hardLimit: END, onIncomplete,
            receive: wordsReceiver('KEY', { send }), reuploadMinSec: 0,
            cutAudio: async (s, d) => { cuts.push([s, d]); nextStart = s; return { size: d }; },
            makePart: async () => ({ inlineData: {} }), backoffMs: () => 0, waitOnline: async () => {},
            ...opts,
        });
    } catch (e) { error = e; }
    return { lines, error, starts, cuts, requests: fetchImpl.mock.calls.length, onIncomplete, texts: (lines || []).map(l => l.text) };
}
const from = (at) => SAY.filter(([t]) => t >= at - 0.01);
const ALL = SAY.map(x => x[1]);

describe('끝까지 온 답은 예전과 똑같다', () => {
    it('요청 한 번, 줄도 wordsToLines 그대로, 표시 없음', async () => {
        const r = await run(() => ok(reply(SAY)));
        expect(r.requests).toBe(1);
        expect(r.lines).toEqual(wordsToLines(wordsFromResponse(reply(SAY)), { hardLimit: END }));
        expect(r.onIncomplete).not.toHaveBeenCalled();
    });
});

describe('답이 덜 온 경우 — 남은 소리를 다시 받는다', () => {
    for (const fin of ['MAX_TOKENS', 'OTHER', 'SAFETY', 'RECITATION', null]) {
        it(`앞 네 문장만 오고 끝 사유 ${fin || '없음'} → 마지막 문장부터 이어받아 다 채운다`, async () => {
            const r = await run((n, at) => ok(n === 0 ? reply(SAY.slice(0, 4), fin) : reply(from(at), 'STOP', at)));
            expect(r.requests).toBe(2);
            expect(r.cuts[0][0]).toBeCloseTo(57.0 - RESUME_PAD_SEC, 5);
            expect(r.cuts[0][0] + r.cuts[0][1]).toBeCloseTo(END, 5); // 영상 끝까지
            expect(r.texts).toEqual(ALL);
            expect(r.onIncomplete).not.toHaveBeenCalled();
        });
    }
    it('STOP인데 영상 끝보다 1분 넘게 앞에서 끝남 → 이어받는다', async () => {
        const r = await run((n, at) => ok(n === 0 ? reply(SAY.slice(0, 5)) : reply(from(at), 'STOP', at)));
        expect(r.requests).toBe(2);
        expect(r.texts).toEqual(ALL);
        expect(r.lines.map(l => l.seconds)).toEqual([...r.lines.map(l => l.seconds)].sort((a, b) => a - b));
    });
    it('맨 앞 1분 안에서 끊겨도 같은 소리를 다시 보내지 않고 남은 소리만 보낸다(같은 답이 오는 모델)', async () => {
        const r = await run((n, at) => ok(n === 0 ? reply(SAY.slice(0, 2), 'MAX_TOKENS') : reply(from(at), 'STOP', at)));
        expect(r.starts[1]).toBeCloseTo(21.4 - RESUME_PAD_SEC, 5);
        expect(r.texts).toEqual(ALL);
    });
    it('이어받은 소리 머리에 앞 문장 꼬리가 딸려 와도 버린다', async () => {
        const r = await run((n, at) => ok(n === 0 ? reply(SAY.slice(0, 4), 'MAX_TOKENS') : reply([[at + 0.02, 'stands.'], ...from(at)], 'STOP', at)));
        expect(r.texts).toEqual(ALL);
    });
    it('이어받기도 계속 덜 오면 받은 데까지 두고 표시를 띄운다', async () => {
        const r = await run((n, at) => ok(reply(n === 0 ? SAY.slice(0, 4) : from(at).slice(0, 1), 'MAX_TOKENS', at)));
        expect(r.texts).toEqual(ALL.slice(0, 4));
        expect(r.onIncomplete).toHaveBeenCalledWith({ at: 57.0, reason: 'MAX_TOKENS' });
        expect(r.requests).toBe(3); // 나아가지 못하면 같은 소리는 두 번까지만
    });
    it('이어받던 중 서버 오류·시간 초과가 이어지면 앞부분을 잃지 않고 표시한다', async () => {
        const r = await run((n) => (n === 0 ? ok(reply(SAY.slice(0, 5), 'MAX_TOKENS')) : bad(503, 'overloaded')));
        expect(r.error).toBe(null);
        expect(r.texts).toEqual(ALL.slice(0, 5));
        expect(r.onIncomplete).toHaveBeenCalledWith({ at: 71.5, reason: 'server' });
        expect(r.requests).toBe(1 + 4);
        const t = await run((n) => { if (n === 0) return ok(reply(SAY.slice(0, 5), 'MAX_TOKENS')); throw new DOMException('timeout', 'AbortError'); });
        expect(t.texts).toEqual(ALL.slice(0, 5));
        expect(t.onIncomplete).toHaveBeenCalledWith({ at: 71.5, reason: 'network' });
    });
    it('영상 길이를 모를 때 끊긴 답은 표시로 알린다', async () => {
        const r = await run(() => ok(reply(SAY.slice(0, 4), 'OTHER')), { segEnd: 0, hardLimit: 0 });
        expect(r.texts).toEqual(ALL.slice(0, 4));
        expect(r.onIncomplete).toHaveBeenCalledTimes(1);
    });
});

describe('끝이 음악인 영상', () => {
    it('한 번 더 들려 주고 새 말이 없으면 거기서 끝낸다(표시 없음)', async () => {
        const r = await run((n, at) => ok(reply(n === 0 ? SAY.slice(0, 4) : [[57.0, SAY[3][1]]], 'STOP', at)));
        expect(r.requests).toBe(2);
        expect(r.texts).toEqual(ALL.slice(0, 4));
        expect(r.onIncomplete).not.toHaveBeenCalled();
    });
    it('다시 들려 준 답이 아예 비어도 앞 문장을 지킨다', async () => {
        const r = await run((n) => ok(reply(n === 0 ? SAY.slice(0, 4) : [], 'STOP')));
        expect(r.texts).toEqual(ALL.slice(0, 4));
        expect(r.onIncomplete).not.toHaveBeenCalled();
    });
    it('끝 30초가 음악인 정도로는 다시 묻지 않는다', async () => {
        const r = await run(() => ok(reply(SAY.slice(0, 8)))); // 마지막 131.0초, 영상 끝까지 31.6초
        expect(r.requests).toBe(1);
    });
});

describe('빈 답', () => {
    it('STOP + 빈 답은 빈 결과(말소리 없음 안내는 extractTranscript가 낸다), 다시 보내지 않는다', async () => {
        const r = await run(() => ok(reply([], 'STOP')));
        expect(r.requests).toBe(1);
        expect(r.lines).toEqual([]);
    });
    it('막혀서 빈 답이면 한 번만 더 보내고 오류로 알린다(빈 대본을 저장하지 않는다)', async () => {
        const r = await run(() => ok(reply([], 'SAFETY')));
        expect(r.requests).toBe(2);
        expect(r.error?.name).toBe('StreamIncompleteError');
        expect(r.error?.reason).toBe('SAFETY');
    });
    it('요청 자체가 막힌 답(promptFeedback)도 알아챈다', async () => {
        const r = await run(() => ok({ promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } }));
        expect(r.error?.reason).toBe('PROHIBITED_CONTENT');
    });
    it('첫 요청의 서버 오류는 예전처럼 4번 보내고 그 오류를 던진다', async () => {
        const r = await run(() => bad(500, 'x'));
        expect(r.requests).toBe(4);
        expect(r.error?.message).toMatch(/\[500\]/);
    });
});

describe('같은 말 되풀이', () => {
    const SPAM = (n, t0 = 60) => Array.from({ length: n }, (_, i) => [t0 + i * 0.5, i % 2 ? 'Y vufe za.' : 'Ir qufu sew za.']);
    it('두 문장이 번갈아 200번 → 첫 묶음만 남기고 그 자리부터 이어받는다', async () => {
        const r = await run((n, at) => ok(n === 0 ? reply([...SAY.slice(0, 4), ...SPAM(200)]) : reply(from(at), 'STOP', at)));
        expect(r.requests).toBe(2);
        expect(r.lines.length).toBeLessThan(15);
        expect(r.texts).toEqual(expect.arrayContaining(ALL));
    });
    it('이어받아도 또 되풀이하면 표시를 띄운다', async () => {
        const r = await run((n, at) => ok(reply(n === 0 ? [...SAY.slice(0, 4), ...SPAM(200)] : SPAM(200, at + 0.3), 'STOP', at)));
        expect(r.lines.length).toBeLessThan(20);
        expect(r.onIncomplete.mock.calls[0][0].reason).toBe('loop');
        expect(incompleteNotice(r.onIncomplete.mock.calls[0][0])).toMatch(/같은 말을 되풀이/);
    });
    it('실제 대화의 짧은 되풀이는 건드리지 않는다(실측: 여행 영상 "Bye bye" 7번, 대화 되풀이 32곳)', () => {
        const lines = Array.from({ length: 49 }, (_, i) => ({ seconds: i, text: 'Bye bye.' }));
        expect(loopStart(lines)).toBe(-1);
        expect(loopStart([...lines, { seconds: 49, text: 'Bye bye.' }, { seconds: 50, text: 'bye bye' }])).toBe(1);
    });
    it('부호 없이 끝없이 길어진 한 줄도 되풀이로 본다', () => {
        const lines = [{ seconds: 1, text: 'Xin chào.' }, { seconds: 2, text: 'a ha '.repeat(500) }];
        expect(loopStart(lines)).toBe(1);
    });
    it('앞에서 한 긴 말 세 문장을 5분 뒤에 그대로 다시 적으면 그 앞까지만 쓴다', async () => {
        const LONG = [[10, 'Hôw jes pốjy zồ âd xyzũ cèj gơf zỗk jẽs fyb.'], [14, 'Mâz fổs wàs pofẽ ŭq jâwi fahọ pốjy zềc rũj.'], [18, 'Dộj jóg pốjy âd ỵb wâh wịf jẽs fux syj.']];
        const again = LONG.map(([t, x]) => [t + 400, x]);
        const r = await run((n, at) => ok(n === 0 ? reply([...LONG, [300, 'Wồk fŷx zãh.'], ...again]) : reply([[300, 'Wồk fŷx zãh.'], [590, 'Nừw zốl fỹl mâz fổs.']], 'STOP', at)), { segEnd: 600, hardLimit: 600 });
        expect(r.texts).toEqual([...LONG.map(x => x[1]), 'Wồk fŷx zãh.', 'Nừw zốl fỹl mâz fổs.']);
    });
});

describe('처음으로 되돌아가 다시 씀', () => {
    it('시각이 30초 넘게 거꾸로 가면 그 앞까지만 쓰고 이어받는다', async () => {
        const back = [...SAY.slice(0, 6), ...SAY.slice(0, 3)];
        expect(restartIndex([{ s: 96 }, { s: 97 }, { s: 3.1 }])).toBe(2);
        expect(restartIndex([{ s: 40 }, { s: 12 }])).toBe(-1); // 28초는 순서가 조금 섞인 것 — 정렬로 충분
        const r = await run((n, at) => ok(n === 0 ? reply(back) : reply(from(at), 'STOP', at)));
        expect(r.requests).toBe(2);
        expect(r.texts).toEqual(ALL);
    });
});

describe('받는 도중 멈추기', () => {
    it('첫 요청 중·이어받는 중 모두 AbortError로 바로 멈추고 더 보내지 않는다', async () => {
        for (const stopAt of [0, 1]) {
            const ctrl = new AbortController();
            const r = await run((n, at, signal) => {
                if (n < stopAt) return ok(reply(SAY.slice(0, 4), 'MAX_TOKENS'));
                return new Promise((_, rej) => {
                    signal.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError')));
                    setTimeout(() => ctrl.abort(), 1);
                });
            }, { signal: ctrl.signal });
            expect(r.error?.name).toBe('AbortError');
            expect(r.requests).toBe(stopAt + 1);
            expect(r.onIncomplete).not.toHaveBeenCalled();
        }
    });
});

describe('배선 (extractTranscript → 이어받기 루프)', () => {
    const src = readFileSync(new URL('../gemini.js', import.meta.url), 'utf8');
    const fn = src.slice(src.indexOf('async function extractTranscriptWords'), src.indexOf('export async function extractTranscript('));
    it('받아쓰기 전용 모델도 이어받기 루프를 지나고, 못 받은 자리를 호출부에 알린다', () => {
        expect(fn).toMatch(/transcribeWithResume\(null, \[part\]/);
        expect(fn).toMatch(/receive: wordsReceiver\(/);
        expect(fn).toMatch(/segEnd: totalDuration/);
        expect(fn).toMatch(/cutAudio:/);
        expect(src).toMatch(/return extractTranscriptWords\([^;]*onIncomplete, onGaps \}\);/);
    });
});

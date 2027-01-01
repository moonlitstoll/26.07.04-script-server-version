// 빈 곳 다시 듣기(2027-01-01). 시각은 2026-12-30 시험의 진짜 답에서 옮겼고 글은 같은 낱말끼리 같은 뜻 없는 낱말로 바꿨다(fixtures/gapAnswers.json) — 그때 그대로 끼우면
// ①앞 문장보다 이른 시각 ②끝 문장 겹침 ③18초 이른 시각이 생겼다. 상수 대신 실측 숫자로 단정한다.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import A from './fixtures/gapAnswers.json';
import B from './fixtures/gapAnswersLite.json';
import { findGaps, planGaps, gapLines, insertLines, relistenGaps, visibleGapNotes, gapNotesByIndex, gapToast, gapRangeText, settleIncomplete } from '../gapRelisten';
import { wordsToLines } from '../transcribe1';

const W = (rows) => rows.map(([w, s, e]) => ({ w, s, e }));
const line = (seconds, text, solidEnd = seconds + 2) => ({ seconds, text, solidEnd });
const texts = (ls) => ls.map(l => l.text);
const sorted = (ls) => ls.every((l, i) => i === 0 || l.seconds >= ls[i - 1].seconds);
// 영상 전체인 척: 빈 곳 밖은 문장으로 채운다
const only = (first) => findGaps(first, 1e6).filter(g => g.start > 1 && g.end < 1e6);

describe('지난 시험의 세 문제 — 진짜 답으로', () => {
    it('여행 영상 91초: 늘어난 문장에 속지 않고 빈 곳을 찾아, 이미 있던 문장은 그대로 두고 빠진 말을 끼운다', () => {
        const first = wordsToLines(W(A.travel.first));
        const gaps = only(first);
        expect(gaps).toHaveLength(1);
        expect(gaps[0].start).toBeLessThan(2190); // "Îx jypă…"(2222~2310초로 늘어 찍힘)을 경계로 쓰지 않는다
        expect(gaps[0].end).toBeCloseTo(2312.92, 1);
        const out = insertLines(first, gapLines(W(A.travel.again), gaps[0], first));
        expect(sorted(out)).toBe(true);
        for (const l of first) expect(out).toContain(l); // 같은 객체
        expect(texts(out).filter(t => t === 'Wow.')).toHaveLength(1); // 끝 문장 겹침
        expect(texts(out)).toContain('Jễk jẽs îx ĭl ỵv ỵv ỵv jễk ẹb?'); // 앞 문장 시각보다 이른 진짜 빠진 말
        expect(out.length - first.length).toBe(23);
    });
    it('여행 영상: 늘어난 그 문장까지 다시 들었으면 또 넣지 않고, 새 문장은 제 시각(2218.94초)을 그대로 쓴다', () => {
        const first = wordsToLines(W(A.travel.first));
        const said = ['Îx', 'jypă', 'wuvỹ', 'ứz', 'zộci', 'wŭg.'].map((w, i) => ({ w, s: 2215 + i * 0.2, e: 2215.2 + i * 0.2 }));
        const out = insertLines(first, gapLines([...said, ...W(A.travel.again)], only(first)[0], first));
        expect(texts(out).filter(x => x === 'Îx jypă wuvỹ ứz zộci wŭg.')).toHaveLength(1);
        expect(out.find(l => l.text === 'Jễk jẽs îx ĭl ỵv ỵv ỵv jễk ẹb?').seconds).toBeCloseTo(2218.94, 2);
        expect(sorted(out)).toBe(true);
    });
    it('앞 문장이 잘려 조금 다르게 또 적힌 꼬리는 넣지 않는다(영화 2045초 "zụru zụru fyb." → "Zụru zụru fỳb.")', () => {
        const ws = W([['Zụru', 2045.7, 2045.8], ['zụru', 2045.8, 2046.0], ['fỳb.', 2046.0, 2046.3]]);
        expect(gapLines(ws, { start: 2046.2, end: 2155.1 }, [line(2044.5, 'Mắf jy dớw kyw zãh fỳb, zụru zụru fyb.', 2046.2)])).toEqual([]);
        const slow = W([['Zụru', 2045.7, 2080.6], ['zụru', 2080.6, 2115.4], ['fỳb.', 2115.4, 2141.6]]); // 실제로 온 모양
        expect(gapLines(slow, { start: 2046.2, end: 2155.1 }, [line(2044.5, 'Mắf jy dớw kyw zãh fỳb, zụru zụru fyb.', 2046.2)])).toEqual([]);
    });
    it('빈 곳 끝에서 잘린 머리 조각은 넣지 않는다(여행 영상 4458초 "Qoxaza èk" + 이미 있는 다음 문장)', () => {
        const ws = W([['Wow.', 4440, 4440.4], ['Qoxaza', 4457.2, 4457.6], ['èk', 4457.6, 4457.9], ['Ứr', 4458.1, 4458.3], ['Xafaw.', 4458.3, 4458.6]]);
        expect(texts(gapLines(ws, { start: 4390, end: 4458 }, [line(4380, 'Âd zụru.'), line(4458, 'Ứr Xafaw.')]))).toEqual(['Wow.']);
    });
    it('뒤 이웃 문장이 조금 이른 시각에 또 적히면 넣지 않는다', () => {
        const ws = W([['Syw', 4450, 4450.3], ['jŷzi.', 4450.3, 4450.6], ['Ứr', 4456.9, 4457.1], ['Xafaw.', 4457.1, 4457.4]]);
        expect(texts(gapLines(ws, { start: 4390, end: 4458 }, [line(4380, 'Âd zụru.'), line(4458, 'Ứr Xafaw.')]))).toEqual(['Syw jŷzi.']);
    });
    it('첫 단어만 10초로 늘어난 문장은 그 단어가 끝나는 때로(걷는 영상 "Ŏ" 30.7~41.46초)', () => {
        const ws = W([['Ŏ', 30.7, 41.46], ['vyzal', 41.5, 41.7], ['zujỷ', 41.7, 41.9], ['ỉw.', 41.9, 42.2]]);
        const [l] = gapLines(ws, { start: 10, end: 90 }, [line(5, 'Hello sir.')]);
        expect(l.seconds).toBeCloseTo(41.16, 2);
        expect(l.timestamp).toBe('00:41.16'); // 저장할 때는 문자열이 우선이라 같이 바뀌어야 한다
    });
    it('음악만 있는 곳의 늘어난 헛말("Nein." 97초, "4" 24초)은 빼고, 길게 끈 진짜 말("Wow." 3.9초)은 둔다', () => {
        const ws = W([['Nein.', 200.2, 297.2], ['4', 297.2, 321.4], ['Wow.', 330, 333.9]]);
        expect(texts(gapLines(ws, { start: 199, end: 340 }, [line(0, 'Hello sir.')]))).toEqual(['Wow.']);
    });
    it('영화 273초: 18초 이르게 찍히던 문장이 제때(14:34)에 들어가고, 헛것 "1"과 "Wỵ jừ."는 안 들어간다', () => {
        const first = wordsToLines(W(A.film.first));
        const add = gapLines(W(A.film.again), only(first)[0], first);
        expect(add[0].text).toBe('Jû syw zõja vyzạl wễqa tỳzun zềc mâz as.');
        expect(add[0].seconds).toBeGreaterThan(873.5);
        expect(add[0].seconds).toBeLessThan(874.5);
        expect(add[1].text).toBe('Jû zẹw ĭl Zề.');
    });
    it('영화 첫머리 음악: 대본에 없는 글자(일본어·중국어) 헛말은 넣지 않는다', () => {
        const first = wordsToLines(W(A.film.first));
        expect(gapLines(W(A.intro.again), { start: 0, end: 88, from: 0 }, first)).toEqual([]);
    });
});

describe('기본 모델(3.1 Flash Lite)의 어긋난 시각 — 저장된 진짜 답의 시각으로', () => {
    // 단어 시각이 없는 모델이라 solidEnd가 없다
    const lite = (rows) => rows.map(([seconds, text]) => ({ seconds, text }));
    const fill = (v) => {
        const first = lite(v.lines);
        const seen = { moved: [], odd: [] };
        let out = first;
        const added = [];
        for (const a of v.answers) { const f = gapLines(W(a.words), { start: a.start, end: a.end }, out, a.until, seen); out = insertLines(out, f); added.push(...f); }
        expect(out.filter(l => !added.includes(l))).toEqual(first); // 있던 문장은 하나도 안 바뀐다
        expect(sorted(out)).toBe(true);
        return { added, seen, out };
    };
    const times = (out, part) => out.filter(l => l.text.toLowerCase().includes(part.toLowerCase())).length;

    it('먹방: 첫 대본이 5~11분 일찍 찍혀 있어, 다시 들은 말은 거의 다 이미 있는 말이다', () => {
        const { added, seen, out } = fill(B.meal);
        expect(texts(added)).toEqual(['Zytu jék.']); // 고치기 전에는 205문장이 또 들어갔다
        expect(seen.moved.length).toBeGreaterThan(200);
        expect(times(out, 'Dộj jóg pốjy gof wupù ịl ộd fûj ĭl cyju')).toBe(1); // 2:07에 있음, 실제는 7:41
        expect(times(out, 'Jék wewơ zộci')).toBe(1);                            // 5:58에 있음, 실제는 17:21
    });
    it('여행: 2분·23분 일찍 찍힌 말은 또 넣지 않고, 정말 빠진 끝부분 11문장은 넣는다', () => {
        const { added, out } = fill(B.trip);
        expect(times(out, 'zâj wovỏ fọpu ẹb')).toBe(1);                 // 76:47에 있음, 실제는 78:47
        expect(times(out, 'luwộf nyjựse wehù Zikứ Fẩmopy')).toBe(1);    // 69:50에 있음, 실제는 92:50
        expect(added).toHaveLength(11);                                 // 고치기 전 29
        expect(added[2].text).toMatch(/^Wûg ĭl ziwớ wók pyzí zyzô rẹwil wu zốl jaqu/);
        expect(added[10].text).toMatch(/^Pốjy cèj ziwè zừ rỉz wậw vỏf qojụ bów xưz fặd/);
    });
    it('영화: 80초 일찍 들린 짧은 말도 앞뒤가 이어지면 이미 있는 말, 정말 없던 세 마디는 넣는다', () => {
        const { added, out } = fill(B.film);
        expect(times(out, 'Sẵzyh ựv jơb')).toBe(1);
        expect(times(out, 'Syw jŷzi mẩfa wừf ỏg')).toBe(1); // 46:11 문장의 앞머리
        expect(texts(added)).toEqual(expect.arrayContaining(['Alo.', 'Jy wûg fỉ.']));
    });
    it('홀로 떨어진 긴 문장: 80초 어긋난 것은 같은 말, 4분 떨어진 비슷한 말은 다른 말(먹방 6:26과 10:19)', () => {
        const ws = W([['Zãh,', 619.3, 619.5], ['jék', 619.5, 619.7], ['jír', 619.7, 619.9], ['zŷg', 619.9, 620.1], ['zộci', 620.1, 620.3], ['ùk', 620.3, 620.5], ['fỵb', 620.5, 620.7], ['ẻf.', 620.7, 620.9]]);
        const at = (s) => gapLines(ws, { start: 460, end: 1056 }, lite([[s, 'Jír zŷg jék ùk fỵb ẻf.'], [1060, 'Wỵ.']]));
        expect(at(386)).toHaveLength(1);
        expect(at(540)).toHaveLength(0);
        expect(at(699)).toHaveLength(0);
    });
    it('단어 시각이 있는 모델(Transcribe 1)의 대본이면 2분 떨어진 후렴은 진짜 되풀이로 보고 넣는다', () => {
        const song = ['As ẻf jừ jix gerẩz.', 'Fĩx zứzi wỵv wotỳ jûz.', 'Qaw zứzi wỵv jợf jose wẵrub.'];
        const first = [...song.map((t, i) => line(100 + i * 5, t)), line(300, 'Zứq ặk jẹb fŏbyp.')];
        const ws = song.flatMap((t, i) => t.split(' ').map((w, j) => ({ w, s: 220 + i * 5 + j * 0.4, e: 220.3 + i * 5 + j * 0.4 })));
        expect(texts(gapLines(ws, { start: 113, end: 300 }, first))).toEqual(song);
    });
});

describe('빈 곳 찾기', () => {
    it('맨 앞·가운데·맨 끝, 60초까지는 아니고 넘으면 빈 곳', () => {
        expect(findGaps([line(61, 'a'), line(123, 'b'), line(186, 'c')], 300)).toEqual([
            { start: 0, end: 61, from: 0 }, { start: 125, end: 186, from: 124.5 }, { start: 188, end: 300, from: 187.5 }]);
        expect(findGaps([line(60, 'a'), line(122, 'b')], 184)).toEqual([]);
    });
    it('끝 시각을 모르는 문장(지시문 모델)은 단어 수로 어림하고, 그 문장부터 다시 듣는다', () => {
        const ten = { seconds: 10, text: 'một hai ba bốn năm sáu bảy tám chín mười' };
        expect(findGaps([ten, { seconds: 100, text: 'x' }], 101)).toEqual([{ start: 13, end: 100, from: 9.5 }]);
    });
});

describe('한도 — 한 영상에 10분', () => {
    const g = (start, len) => ({ start, end: start + len, from: start });
    it('앞에서부터 듣고, 남은 한도에 안 들어가면 그곳은 빼고 뒤의 짧은 곳을 듣는다', () => {
        const { listen, over } = planGaps([g(0, 400), g(1000, 300), g(2000, 150)], 5000);
        expect(listen.map(l => l.from)).toEqual([0, 2000]);
        expect(over).toEqual([{ start: 1000, end: 1300 }]);
    });
    it('한 곳이 10분보다 길면 앞 10분만 듣는다', () => {
        const { listen, over } = planGaps([g(100, 900)], 5000);
        expect(listen).toEqual([{ gap: g(100, 900), from: 100, to: 700, cut: true }]);
        expect(over).toEqual([]);
    });
    it('어떤 경우에도 합이 600초를 넘지 않는다', () => {
        const { listen } = planGaps(Array.from({ length: 30 }, (_, i) => g(i * 200, 61 + i * 7)), 7000);
        expect(listen.reduce((n, l) => n + l.to - l.from, 0)).toBeLessThanOrEqual(600);
    });
});

// 100~300초가 빈 영상(길이 310초). say(from,to) = 그 소리에 대한 답
const LINES = [line(0, 'Câu đầu tiên.', 50), line(50, 'Câu thứ hai.', 100), line(300, 'Câu cuối cùng.', 302)];
const say = (rows, extra = {}) => ({ words: rows.flatMap(([t, s]) => s.split(' ').map((w, i) => ({ w, s: t + i * 0.2, e: t + i * 0.2 + 0.18 }))), finishReason: 'STOP', restarted: false, ...extra });
async function run(answer, opts = {}) {
    const send = vi.fn(async (part, offset) => answer(part, offset));
    const r = await relistenGaps(opts.lines || LINES, { duration: 310, cut: async (from, sec) => ({ from, sec }), send, ...opts });
    return { ...r, requests: send.mock.calls.map(c => c[0]) };
}

describe('다시 듣고 끼우기', () => {
    it('빈 곳이 없으면 요청 0번, 대본은 같은 배열', async () => {
        const full = [0, 50, 100, 150, 200, 250].map(t => line(t, `Câu số ${t}.`));
        const r = await run(() => say([]), { lines: full });
        expect(r.requests).toEqual([]);
        expect(r.lines).toBe(full);
        expect(r.notes).toEqual([]);
    });
    it('빠진 말을 끼우고, 아직 1분 넘게 빈 곳은 "글 없음"으로 알린다', async () => {
        const r = await run(() => say([[110, 'Mình đi chợ đây.'], [120, 'Mua một ít cá tươi.']]));
        expect(r.requests).toEqual([{ from: 99.5, sec: 201 }]);
        expect(texts(r.lines)).toEqual(['Câu đầu tiên.', 'Câu thứ hai.', 'Mình đi chợ đây.', 'Mua một ít cá tươi.', 'Câu cuối cùng.']);
        expect(r.notes).toHaveLength(1);
        expect(r.notes[0]).toMatchObject({ why: 'none', end: 300 });
        expect(r.listenedSec).toBeCloseTo(201, 5);
    });
    it('들었는데 말이 없으면 아무것도 지어내지 않는다', async () => {
        const r = await run(() => say([]));
        expect(r.lines).toBe(LINES);
        expect(r.notes).toEqual([{ start: 100, end: 300, why: 'none', had: 0 }]);
    });
    for (const fin of ['MAX_TOKENS', 'OTHER', 'RECITATION', null]) {
        it(`답이 덜 옴(${fin}) → 받은 데까지만 넣고 나머지는 '확인 못 함'`, async () => {
            const r = await run(() => say([[110, 'Mình đi chợ đây.'], [200, 'Mua một ít']], { finishReason: fin }));
            expect(texts(r.lines)).toContain('Mình đi chợ đây.');
            expect(texts(r.lines)).not.toContain('Mua một ít');
            const miss = r.notes.filter(n => n.why === 'fail');
            expect(miss).toHaveLength(1);
            expect(miss[0].start).toBeCloseTo(200, 0);
            expect(miss[0].end).toBe(300);
        });
    }
    it('답이 한 글자도 없이 막히면 그 빈 곳 전체가 확인 못 함', async () => {
        const r = await run(() => say([], { finishReason: 'RECITATION' }));
        expect(r.notes).toEqual([{ start: 100, end: 300, why: 'fail', had: 0 }]);
    });
    it('다시 들은 답도 단어마다 9~18초씩 늘어나 있으면(소리를 놓친 모양) "글 없음"이 아니라 확인 못 함', async () => {
        const r = await run(() => ({ words: W([['Îx', 110, 125], ['jypă', 125, 150], ['wuvỹ', 150, 190], ['ứz.', 190, 240]]), finishReason: 'STOP' }));
        expect(r.notes.map(n => n.why)).toContain('fail');
        expect(r.notes.find(n => n.why === 'fail')).toMatchObject({ start: 110, end: 240 });
    });
    it('같은 말 되풀이는 첫 자리 앞까지만', async () => {
        const r = await run(() => say([[105, 'Mình đi chợ đây.'], ...Array.from({ length: 30 }, (_, i) => [110 + i * 3, 'Đi thôi nào em.'])]));
        expect(texts(r.lines).filter(t => t === 'Đi thôi nào em.').length).toBeLessThan(3);
        expect(r.notes.some(n => n.why === 'fail')).toBe(true);
    });
    it('오류가 나도 대본은 그대로, 두 번 이어지면 남은 곳에는 요청하지 않는다', async () => {
        const lines = [line(0, 'a b'), line(100, 'c d'), line(200, 'e f'), line(300, 'g h')];
        const r = await run(() => { throw new Error('402'); }, { lines });
        expect(r.requests).toHaveLength(2);
        expect(r.lines).toBe(lines);
        expect(r.notes.map(n => n.why)).toEqual(['fail', 'fail', 'fail']);
    });
    it('말이 나오다가 끝보다 1분 넘게 앞에서 멈췄으면 STOP이어도 끝까지 들었다고 하지 않는다', async () => {
        const first = [{ seconds: 1, text: 'Xin chào.' }];
        const say = W([['Một', 20, 20.3], ['hai', 20.3, 20.6], ['ba', 20.6, 20.9], ['bốn.', 20.9, 21.2]]);
        const go = (words) => relistenGaps(first, { duration: 560, cut: async () => ({}), send: async () => ({ words, finishReason: 'STOP', restarted: false }) });
        const r = await go(say);
        expect(r.tailOk).toBe(false);
        expect(r.notes.map(n => [Math.round(n.start), n.end, n.why])).toEqual([[21, 560, 'fail']]);
        const inc = { at: 2, reason: 'MAX_TOKENS' };
        expect(settleIncomplete(inc, r, 560)).toEqual({ at: r.notes[0].start, reason: 'MAX_TOKENS' }); // 띠는 남고 시각만 뒤로
        // 끝 가까이까지 말이 이어졌거나 한마디도 없으면(음악) 끝까지 들은 것
        const end = await go([...say, ...W([['Tạm', 530, 530.3], ['biệt', 530.3, 530.6], ['nhé.', 530.6, 531]])]);
        expect(end.tailOk).toBe(true);
        expect(settleIncomplete(inc, end, 560)).toBe(null);
        expect((await go([])).tailOk).toBe(true);
    });
    it('베트남어 대본의 빈 곳에서 한국어만 또박또박 들리면 "글 없음"이 아니라 확인 못 함', async () => {
        const first = [line(1, 'Xin chào.'), line(200, 'Cảm ơn.')];
        const ko = W([['안녕하세요', 60, 60.6], ['어서', 60.6, 60.9], ['오세요.', 60.9, 61.4], ['만', 70, 70.2], ['원이에요.', 70.2, 70.8]]);
        const r = await relistenGaps(first, { duration: 202, cut: async () => ({}), send: async () => ({ words: ko, finishReason: 'STOP', restarted: false }) });
        expect(r.lines).toBe(first);
        expect(r.notes.map(n => n.why)).toEqual(['fail']);
    });
    it('말이 다른 시각에 이미 적혀 있던 곳은 "글 없음"이 아니라 그렇게 알린다', async () => {
        const first = B.meal.lines.map(([seconds, text]) => ({ seconds, text }));
        const r = await relistenGaps(first, { duration: B.meal.duration, cut: async () => ({}), send: async () => ({ words: W(B.meal.answers[0].words), finishReason: 'STOP', restarted: false }) });
        expect(r.notes.map(n => [gapRangeText(n), n.why])).toEqual([['7:40~17:21', 'moved'], ['17:36~18:04', 'over']]);
    });
    it('듣는 도중에도 지금 멈추면 남길 대본을 알려 준다 — 아직 안 들은 곳은 못 들은 곳(over)', async () => {
        const first = [line(1, 'Xin chào.'), line(200, 'Cảm ơn.'), line(400, 'Tạm biệt.')];
        const steps = [];
        await relistenGaps(first, { duration: 402, cut: async () => ({}), onStep: s => steps.push(s), send: async (_, from) => ({ words: from < 100 ? W([['Một', 100, 100.3], ['hai.', 100.3, 100.6]]) : [], finishReason: 'STOP', restarted: false }) });
        expect(steps.map(s => [s.lines.length, s.notes.map(n => n.why)])).toEqual([[3, ['over', 'over']], [4, ['over']]]);
        expect(steps[0].lines).toBe(first);
    });
    it('중단하면 그대로 중단된다', async () => {
        const ctrl = new AbortController(); ctrl.abort();
        await expect(run(() => say([]), { signal: ctrl.signal })).rejects.toMatchObject({ name: 'AbortError' });
        await expect(run(() => { throw new DOMException('x', 'AbortError'); })).rejects.toMatchObject({ name: 'AbortError' });
    });
    it('한도를 넘은 곳은 듣지 않고 확인 못 함으로 알린다', async () => {
        const r = await run(() => say([]), { lines: [line(0, 'a b'), line(400, 'c d'), line(700, 'e f')], duration: 702 });
        expect(r.requests).toHaveLength(1);
        expect(r.notes).toMatchObject([{ start: 2, end: 400, why: 'none' }, { start: 402, end: 700, why: 'over' }]);
    });
    it('끝이 음악이라 이미 다시 들은 곳(tailHeard)은 또 보내지 않는다 / 아니면 들어 보고 tailOk', async () => {
        const lines = [line(0, 'a b', 50), line(50, 'c d', 100)];
        const heard = await run(() => say([]), { lines, tailHeard: true });
        expect(heard.requests).toEqual([]);
        expect(heard.notes).toMatchObject([{ why: 'none', start: 100, end: 310 }]);
        expect((await run(() => say([]), { lines })).tailOk).toBe(true);
        expect((await run(() => say([], { finishReason: 'OTHER' }), { lines })).tailOk).toBe(false);
    });
    it('첫 받아쓰기의 시각이 40초 밀려 있어도 같은 긴 문장을 두 번 넣지 않는다', async () => {
        const lines = [line(0, 'a b', 100), line(200, 'Hôm nay trời đẹp nên mình đi chơi.'), line(205, 'x y', 310)];
        const r = await run(() => say([[160, 'Hôm nay trời đẹp, nên mình đi chơi.']]), { lines });
        expect(r.added).toBe(0);
    });
});

describe('화면 표시', () => {
    const data = [line(0, 'a'), line(50, 'b'), line(300, 'c')];
    const note = { start: 52, end: 300, why: 'over', had: 0 };
    it('빈 곳 다음 문장 앞에, 끝이면 맨 뒤에 놓는다', () => {
        expect([...gapNotesByIndex([note, { start: 302, end: 400, why: 'none', had: 0 }], data).keys()]).toEqual([2, 3]);
    });
    it('그 자리에 문장이 채워지면 사라진다', () => {
        const long = { start: 1200, end: 2400, why: 'over', had: 0 };
        const at = (...secs) => secs.map(s => ({ seconds: s, text: 'một câu' }));
        // 20분 가운데 한 문장만 생김 → 남은 데는 계속 알린다(닫기는 저장된 원래 표시로)
        expect(visibleGapNotes([long], at(1230)).map(n => [n.start, Math.round(n.end), n.why, n.from])).toEqual([[1230.6, 2400, 'over', long]]);
        expect(visibleGapNotes([long], at(1800)).map(n => [Math.round(n.start), n.end])).toEqual([[1200, 1800], [1801, 2400]]);
        // 1분 넘게 빈 데가 없을 만큼 채워지면 사라진다
        expect(visibleGapNotes([long], at(...Array.from({ length: 21 }, (_, i) => 1205 + i * 58)))).toEqual([]);
        expect(visibleGapNotes([note], data)).toEqual([{ ...note, from: note }]);
        expect(visibleGapNotes(null, data)).toEqual([]);
    });
    it('시각 글자와 안내 글', () => {
        expect(gapRangeText({ start: 562.4, end: 658 })).toBe('9:22~10:58');
        expect(gapRangeText({ start: 3665, end: 3725 })).toBe('61:05~62:05');
        expect(gapToast([{ ...note, why: 'none' }])).toBe(null);
        expect(gapToast([note])).toContain('0:52~5:00');
    });
});

describe('배선 (소스 단정)', () => {
    const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
    it('첫 받아쓰기만 빈 곳을 다시 듣고, 두 번 듣기는 부르지 않는다', () => {
        const hook = read('../../hooks/useMediaAnalysis.js');
        const check = hook.slice(hook.indexOf('const runSuspectCheck'), hook.indexOf('const runStage1 ='));
        expect(check).not.toMatch(/onGaps/);
        const first = hook.slice(hook.indexOf('const runStage1Inner'), hook.indexOf('const runFullAnalysis ='));
        expect(first).toMatch(/await extractTranscript\(/);
        expect(first).toMatch(/\n\s*onGaps,\r?\n/);
        expect(read('../gemini.js').match(/return await fillGaps\(/g)).toHaveLength(3);
    });
    it('다시 듣는 중에 중단하면 받은 대본을 저장하고, 번역은 저절로 시작하지 않는다', () => {
        const hook = readFileSync('src/hooks/useMediaAnalysis.js', 'utf8').replace(/\r\n/g, '\n');
        const cancel = hook.slice(hook.indexOf('const cancelStage1 = '), hook.indexOf('const onDragOver = '));
        expect(cancel).toContain("persistCache(file, data, stage1StatusOf(data), { incomplete, gapNotes, gapRest: null })");
        expect(cancel).toContain("markPaused(fileId, true, 'user')");
        expect(cancel).not.toMatch(/runStage2\(|resumeAnalysis\(/);
        expect(hook).toContain("filter(([, why]) => why === 'net')");
    });
    it('설정에서 끄면 검사 요청을 만들지 않는다', () => {
        const hook = read('../../hooks/useMediaAnalysis.js');
        expect(hook).toMatch(/const ask = !on\.ask \? Promise\.resolve\(\)/);
        expect(hook).toMatch(/const listens = on\.listen && listensTwice\(stage1Model\) && /);
        expect(hook).toMatch(/const listen = !listens \? Promise\.resolve\(\)/);
    });
});

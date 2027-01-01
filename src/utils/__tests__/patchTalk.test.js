// 통째로 빠지는 말 찾아 채우기(2027-01-01). 낱말은 모두 지어낸 것이다.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { wordList, patchPlaces, quietPlaces, extrasIn, settlePlace, agreedRun, needsNote, applyFills, heardNear, dropForeign, savedWords, placeOf, retimeWords, lineOfFill } from '../patchTalk';
import { wordsToLines } from '../../services/transcribe1';

const L = (seconds, text) => ({ seconds, text });
const A = [L(0, 'Âd zụru jix gerẩz wotỳ.'), L(10, 'Fĩx zứzi wỵv jợf jose.'), L(20, 'Qaw wẵrub dộj pốjy.'), L(30, 'Wûg ĭl ziwớ xafaw kĩm.')];
const LOST = 'bặq rũn tởv sẳm lốx quĩp hẹz đãk mỗf yựt nèg'; // 11단어
const W = (lines) => wordList(lines);
const heard = (t, s = 12) => t.split(' ').map((raw, i) => ({ raw, s: s + i * 0.3 }));
const lis = (model, extras, fresh = true) => ({ model, extras, fresh });

describe('빠진 자리 찾기', () => {
    it('문장째 빠진 말: 시각이 몇 분 어긋나 있어도 글의 앞뒤로 자리를 찾는다', () => {
        const B = [A[0], A[1], L(300, `${LOST}.`), A[2], A[3]].map((l, i) => L(l.seconds + i * 60, l.text));
        const [p, ...rest] = patchPlaces(W(A), B);
        expect(rest).toEqual([]);
        expect(p).toMatchObject({ words: 11, known: false });
        expect(p.start).toBeGreaterThan(10); expect(p.start).toBeLessThan(14);
        expect(p.end).toBeGreaterThan(20); expect(p.end).toBeLessThan(21);
    });
    it('문장 가운데 세 단어도 찾고, 두 단어는 안 찾는다', () => {
        const mid = (x) => [A[0], L(10, `Fĩx zứzi ${x} wỵv jợf jose.`), A[2], A[3]];
        expect(patchPlaces(W(A), mid('bặq rũn tởv'))).toHaveLength(1);
        expect(patchPlaces(W(A), mid('bặq rũn'))).toEqual([]);
    });
    it('빠진 말 속의 한 단어가 우연히 대본과 같아도 한 자리로 본다', () => {
        const B = [A[0], L(10, 'Fĩx zứzi bặq rũn wỵv tởv sẳm jợf jose.'), A[2], A[3]];
        expect(patchPlaces(W(A), B)).toMatchObject([{ words: 4 }]);
    });
    it('맨 앞·맨 끝에 덧붙은 말, 되풀이 헛말, 숫자를 글자로 푼 것은 자리가 아니다', () => {
        expect(patchPlaces(W(A), [L(0, LOST), ...A])).toEqual([]);
        expect(patchPlaces(W(A), [...A, L(40, LOST)])).toEqual([]);
        expect(patchPlaces(W(A), [A[0], A[1], ...Array.from({ length: 6 }, (_, i) => L(12 + i, 'rũn tởv sẳm lốx.')), A[2], A[3]])).toEqual([]);
        expect(patchPlaces(W([L(0, 'Zorp wug 112 blick dax fep.')]), [L(0, 'Zorp wug one hundred and twelve blick dax fep.')])).toEqual([]);
        expect(patchPlaces(W(A), [])).toEqual([]);
        expect(patchPlaces(W(A), A)).toEqual([]);
    });
    it('못 채운 자리는 짧아도 알린다. 대본 다른 곳에 이미 있는 말(known)만 빼고', () => {
        const far = [...A, L(400, 'Bặq rũn tởv sẳm.'), L(410, 'Syw jŷzi kẻb.')];
        const [found] = patchPlaces(W(far), [A[0], A[1], L(15, 'Bặq rũn tởv sẳm.'), A[2], A[3], L(410, 'Syw jŷzi kẻb.')]);
        const p = { ...found };
        expect(p.known).toBe(true);
        expect(needsNote(p, { fill: null, left: false })).toBe(false);
        expect(needsNote({ ...p, known: false }, { fill: null, left: false })).toBe(true);
    });
});

describe('두 듣기가 같은 말이라고 할 때만 채운다', () => {
    const words = W(A);
    const place = patchPlaces(words, [A[0], A[1], L(15, LOST), A[2], A[3]])[0];
    const ex = (mid) => extrasIn(words, place, heard(`wỵv jợf jose. ${mid} Qaw wẵrub dộj`));
    it('다시 들은 글에서 대본보다 더 있는 말만 뽑는다', () => {
        expect(ex('Bặq rũn tởv.')).toMatchObject([{ lost: 0, words: [{ raw: 'Bặq' }, { raw: 'rũn' }, { raw: 'tởv.' }] }]);
        expect(words[ex('Bặq rũn tởv.')[0].at].raw).toBe('jose.');
        expect(ex('')).toEqual([]);
        expect(extrasIn(words, place, heard('Bặq rũn tởv sẳm.'))).toEqual([]); // 앞뒤가 안 맞물리면 어디 말인지 모른다
    });
    it('서로 다른 모델이 같이 적은 만큼만 채운다. 같은 모델 둘, 한쪽만 적은 말은 안 채우고 알린다', () => {
        const same = settlePlace([lis('words', ex('Bặq rũn tởv sẳm lốx.')), lis('text', ex('Kẻo mừng nụv tởv sẳm lốx.'))]);
        expect(same.fill.words.map(w => w.raw)).toEqual(['tởv', 'sẳm', 'lốx.']);
        expect(settlePlace([lis('words', ex('Bặq rũn tởv sẳm.')), lis('words', ex('Bặq rũn tởv sẳm.'))])).toMatchObject({ fill: null, left: true });
        expect(settlePlace([lis('words', ex('Bặq rũn tởv sẳm.')), lis('text', [])])).toMatchObject({ fill: null, left: true });
        expect(settlePlace([lis('words', ex('Bặq rũn tởv sẳm.')), lis('text', ex('Kẻo mừng nụv hẹz.'))])).toMatchObject({ fill: null, left: true });
    });
    it('긴 둘째 글만 적고 다시 들은 쪽에는 없으면 left가 아니다(지어낸 말)', () => {
        expect(settlePlace([lis('words', []), lis('text', ex('Bặq rũn tởv sẳm.'), false)])).toEqual({ fill: null, left: false });
    });
    it('한 단어까지는 달라도 이어 보고, 둘이 다르면 끊는다', () => {
        const x = { words: 'a b c d x e f g h'.split(' ').map(w => ({ w })) };
        expect(agreedRun(x, { words: 'a b c d y e f g h'.split(' ').map(w => ({ w })) })).toMatchObject({ from: 0, to: 9, same: 8 });
        expect(agreedRun(x, { words: 'a b c d y z q e f g'.split(' ').map(w => ({ w })) })).toMatchObject({ from: 0, to: 4, same: 4 });
        // 두 단어마다 하나씩 다르면(넷에 셋만 같음) 같은 말이 아니다
        expect(agreedRun({ words: 'a b X c d Y e f'.split(' ').map(w => ({ w })) }, { words: 'a b P c d Q e f'.split(' ').map(w => ({ w })) })).toBe(null);
        expect(agreedRun(x, { words: 'a b y z q'.split(' ').map(w => ({ w })) })).toBe(null);
    });
});

describe('두 모델이 함께 놓친 말 — 대본이 잠깐 빈 곳', () => {
    const two = [L(0, 'Âd zụru jix gerẩz wotỳ'), L(30, 'Qaw wẵrub dộj pốjy.')];
    const span = (t0, n) => Array.from({ length: n }, (_, i) => [t0 + i * 0.4, t0 + i * 0.4 + 0.4]);
    const words = wordList(two, [[...span(0, 4), [1.6, 9]], span(30, 4)]); // 마지막 단어가 9초까지 늘어나 있다
    const [q] = quietPlaces(words);
    const timed = (t, s) => Object.assign(heard(t, s), { timed: true });
    it('8초 넘고 1분 안 되게 빈 곳. 늘어난 단어는 1.5초까지만 말로 본다', () => {
        expect(quietPlaces(words)).toHaveLength(1);
        expect(q).toMatchObject({ at: 4, end: 30, quiet: true });
        expect(q.start).toBeCloseTo(3.1);
        expect(quietPlaces(wordList(two, [span(0, 5), span(9, 4)]))).toEqual([]);
        expect(quietPlaces(wordList(two, [span(0, 5), span(70, 4)]))).toEqual([]);
    });
    it('둘레의 말이 하나도 안 들려도 시각으로 자리를 알고, 둘레의 말은 새 말로 치지 않는다', () => {
        expect(extrasIn(words, q, timed('Bặq rũn tởv sẳm.', 15))[0]).toMatchObject({ at: 4, words: [{ raw: 'Bặq' }, { raw: 'rũn' }, { raw: 'tởv' }, { raw: 'sẳm.' }] });
        expect(extrasIn(words, q, heard('zụru jix gerẩz wotỳ Bặq rũn tởv sẳm. Qaw wẵrub dộj'))[0].words.map(w => w.raw)).toEqual(['Bặq', 'rũn', 'tởv', 'sẳm.']);
        expect(extrasIn(words, q, timed('Kẻo mừng nụv hẹz', 30.5))).toEqual([]); // 빈 곳 밖의 말을 다르게 들은 것
    });
    it('빈 곳 앞뒤에 같은 말이 되풀이돼도 시각으로 자리를 안다', () => {
        const rep = [L(0, 'Âd zụru jix Kẻo mừng.'), L(20, 'Kẻo mừng dộj pốjy.')];
        const ws = wordList(rep, [span(0, 5), span(20, 4)]), [g] = quietPlaces(ws);
        const t = Object.assign([...timed('Âd zụru jix Bặq rũn tởv sẳm.', 0).map((h, i) => (i < 3 ? h : { ...h, s: 9 + i })), ...heard('Kẻo mừng dộj pốjy.', 20)], { timed: true });
        expect(extrasIn(ws, g, t)[0].words.map(w => w.raw)).toEqual(['Bặq', 'rũn', 'tởv', 'sẳm.']);
    });
    it('둘이 같으면 새 문장으로 넣고, Transcribe 1만 들었으면 알리고, 둘째 모델만 적었으면 넘긴다', () => {
        const a = extrasIn(words, q, timed('Bặq rũn tởv sẳm.', 15)), b = extrasIn(words, q, heard('Bặq rũn tởv sẳm.'));
        const r = settlePlace([lis('words', a), lis('text', b)], q);
        const { data } = applyFills(two, two, words, [{ ...r.fill, place: q }]);
        expect(data.map(d => [d.seconds, d.text])).toEqual([[0, two[0].text], [15, 'Bặq rũn tởv sẳm.'], [30, two[1].text]]);
        expect(needsNote(q, r)).toBe(false);
        expect(needsNote(q, settlePlace([lis('words', a), lis('text', [])], q))).toBe(true);
        expect(needsNote(q, settlePlace([lis('words', []), lis('text', b)], q))).toBe(false);
        expect(needsNote(q, settlePlace([lis('words', []), lis('text', [])], q))).toBe(false);
    });
});

describe('대본에 넣기 — 있던 단어는 그대로', () => {
    const fill = (words, at, text, s) => ({ at, words: text.split(' ').map(raw => ({ raw })), s, place: { start: 0, end: 1 } });
    const all = (d) => d.map(x => x.text).join(' ').split(' ');
    it('문장 사이면 새 문장, 문장 가운데면 끼워 넣고 번역을 비운다', () => {
        const live = A.map(l => ({ ...l, translation: '번역', analysis: 'x', isAnalyzed: true, speechEnd: 9 }));
        const words = W(A);
        const r = applyFills(live, A, words, [fill(words, 9, 'Bặq rũn tởv.', 14), fill(words, 11, 'sẳm lốx quĩp')]);
        expect(r.added).toBe(2);
        expect(r.data.map(d => d.text)).toEqual([A[0].text, A[1].text, 'Bặq rũn tởv.', 'Qaw wẵrub sẳm lốx quĩp dộj pốjy.', A[3].text]);
        expect(r.data[2]).toMatchObject({ seconds: 14, s: '00:14.00', o: 'Bặq rũn tởv.', isAnalyzed: false, suspectMark: { by: ['rescue'] } });
        expect(r.data[3]).toMatchObject({ seconds: 20, o: r.data[3].text, isAnalyzed: false, translation: '', analysis: '' });
        expect(r.data[3]).not.toHaveProperty('speechEnd');
        expect(r.data[0]).toBe(live[0]);
        for (const w of all(A)) expect(all(r.data)).toContain(w);
    });
    it('두 사람 말이 한 문장으로 붙어 있었으면 거기서 나눈다', () => {
        const one = [L(5, 'Kẻo mừng nụv Qaw wẵrub dộj pốjy.')];
        const words = wordList(one, [[[5, 5.3], [5.3, 5.6], [5.6, 9], [9, 9.3], [9.3, 9.6], [9.6, 9.9], [9.9, 10.2]]]);
        const r = applyFills(one, one, words, [fill(words, 2, 'bặq rũn tởv sẳm.')]);
        expect(r.data.map(d => [d.seconds, d.text])).toEqual([[5, 'Kẻo mừng nụv bặq rũn tởv sẳm.'], [9, 'Qaw wẵrub dộj pốjy.']]);
    });
    it('그사이 고치거나 지운 문장에는 넣지 않고 missed로 돌려준다', () => {
        const words = W(A), f = fill(words, 11, 'sẳm lốx quĩp');
        const live = A.map((l, i) => (i === 2 ? { ...l, text: 'Qaw pốjy.' } : l));
        expect(applyFills(live, A, words, [f])).toMatchObject({ added: 0, missed: [f], data: live });
    });
    it('가까이 이미 적힌 말은 또 넣지 않고 missed로 돌려준다 — 한 문장이 몇십 초로 늘어나 찍힌 자리', () => {
        // 10초에 한 말이 20초부터 단어마다 9초씩 찍혀 있다. 10초를 다시 들으면 두 모델이 다 '새 말'이라고 한다
        const say = (t, text) => text.split(' ').map((raw, i) => ({ raw, s: t + i * 0.3 }));
        const lines = wordsToLines([
            ...say(0, 'Zoka mivu talen ropi.').map(w => ({ w: w.raw, s: w.s, e: w.s + 0.25 })),
            ...'Bexa luno fidar wopel girat.'.split(' ').map((w, i) => ({ w, s: 20 + i * 9, e: 29 + i * 9 })),
            ...say(70, 'Hanu keto velim dosa.').map(w => ({ w: w.raw, s: w.s, e: w.s + 0.25 })),
        ]);
        const words = wordList(lines, lines.map(l => l.spans), 75), [q] = quietPlaces(words);
        const h = say(10, 'Bexa luno fidar wopel girat.');
        const r = settlePlace([lis('words', extrasIn(words, q, Object.assign(h, { timed: true }), 9)), lis('text', extrasIn(words, q, h.map(x => ({ raw: x.raw })), 5))], q);
        expect(r.fill).not.toBe(null);
        const put = applyFills(lines, lines, words, [{ ...r.fill, place: q }]);
        expect(put.data.map(d => d.text).join(' ').match(/wopel/g)).toHaveLength(1);
        expect([put.added, put.missed.length]).toEqual([0, 1]); // 넣지는 않아도 알림은 남는다
        expect(applyFills(lines, lines, words, [fill(words, 3, 'Bexa luno rolan feku.', 10)]).added).toBe(1); // 두 낱말만 겹치는 새 말
    });
    it('시각이 멀쩡한 가까운 문장과 같은 말은 넣는다 — 정말로 또 한 말이다(옛 영화에서 17초 뒤에 또 나왔다)', () => {
        const near = [L(0, 'Zoka mivu talen ropi.'), L(17, 'Hanu keto velim dosa.'), L(30, 'Bexa luno fidar.')], words = W(near);
        expect(applyFills(near, near, words, [fill(words, 7, 'Zoka mivu talen ropi.', 20)]).added).toBe(1);
    });
});

describe('대본이 잘못 적은 단어 옆에 바른 단어를 나란히 넣지 않는다', () => {
    const settle = (said, lines) => {
        const words = W(lines), second = [L(0, said), lines[1]], [p] = patchPlaces(words, second);
        const h = said.split(' ').map((raw, i) => ({ raw, s: i * 0.3 }));
        return [p, settlePlace([lis('words', extrasIn(words, p, Object.assign(h, { timed: true }), 9)), lis('text', extrasIn(words, p, h.map(x => ({ raw: x.raw })), 5))], p)];
    };
    const EN = [L(0, 'That was a wander to all of us here.'), L(10, 'Next we go back home now.')];
    it('다르게 적힌 단어와 닮은 말이 앞이나 뒤에 있으면 채우지 않고 알린다', () => {
        for (const said of ['That was a wonder how could it be done to all of us here.', 'That was a how could it be done wonder to all of us here.']) {
            const [p, r] = settle(said, EN);
            expect(r.fill).toBe(null);
            expect(needsNote(p, r)).toBe(true);
        }
        const [, vi] = settle('Âd zụru jix gerãz bặq rũn tởv wotỳ xafaw kĩm.', [L(0, 'Âd zụru jix gerẩz wotỳ xafaw kĩm.'), L(20, 'Qaw wẵrub dộj pốjy.')]); // 성조만 다름
        expect(vi.fill).toBe(null);
    });
    it('닮지 않은 단어면 지금처럼 채운다', () => {
        const [, r] = settle('That was a zoka mivu talen ropi to all of us here.', [L(0, 'That was a gubb to all of us here.'), EN[1]]);
        expect(r.fill.words.map(w => w.raw).join(' ')).toBe('zoka mivu talen ropi');
    });
});

it('단어 시각은 글의 단어와 수가 맞는다(부호만 따로 온 단어는 앞 단어에 붙는다)', () => {
    const [l] = wordsToLines([{ w: 'Kẻo', s: 1, e: 1.2 }, { w: ',', s: 1.2, e: 1.3 }, { w: 'nụv.', s: 1.3, e: 1.9 }]);
    expect(l.text).toBe('Kẻo, nụv.');
    expect(l.spans).toEqual([[1, 1.3], [1.3, 1.9]]);
    expect(wordList([l], [l.spans])[1]).toMatchObject({ raw: 'nụv.', s: 1.3, e: 1.9 });
});

it('둘레의 둘째 글만 고른다', () => {
    expect(heardNear([L(5, 'a b'), L(200, 'c d'), L(400, 'e')], { start: 200, end: 210 }).map(h => h.raw)).toEqual(['c', 'd']);
});

it('둘째 모델이 다른 나라 글자로만 적은 구간은 빼고 견줄 수 없는 곳으로 돌려준다', () => {
    const r = dropForeign(A, [A[0], L(10, '這是一隻貓'), L(15, '謝謝你'), A[2], L(30, '再見')]);
    expect(r.kept).toEqual([A[0], A[2]]);
    expect(r.holes).toEqual([{ start: 10, end: 20 }, { start: 30, end: Infinity }]);
    expect(dropForeign(A, A)).toEqual({ kept: A, holes: [] });
});

it('배선: Transcribe 1일 때만, 다른 모델에게 물은 뒤에 채운다', () => {
    const src = readFileSync(new URL('../../hooks/useMediaAnalysis.js', import.meta.url), 'utf8');
    expect(src).toMatch(/if \(isWordsModel\(stage1Model\)\) \{\s+const fresh = await askPlaces\(againLines\);[\s\S]{0,90}rescued \+= await patchMissing\(firstLines, againLines, fresh\);/);
    expect(src).toMatch(/dropForeign\(lines, sanitizeData\(second/);
});

describe("'복구'를 누른 자리: 저장본에는 단어 시각이 없다", () => {
    const S = (seconds, text) => ({ seconds, text });
    const at = (text, from, step = 0.4) => text.split(' ').map((raw, i) => ({ raw, s: from + i * step }));
    it('뒤가 오래 비면 끝 단어를 늘어난 것으로 친다. 바로 이어지면 그대로', () => {
        const w = savedWords([S(10, 'Zoka mivu.'), S(12, 'Hanu keto.'), S(30, 'Pari.')]);
        expect(w.map(x => Math.round(x.e * 10) / 10)).toEqual([10.6, 11.2, 12.6, 30, 30.4]);
    });
    it('거의 빈 자리는 빈 곳으로, 말 사이의 짧은 자리는 그대로 본다', () => {
        const w = savedWords([S(10, 'Zoka mivu talen ropi.'), S(40, 'Hanu keto velim dosa.')]);
        expect(placeOf(w, { start: 13, end: 40 })).toMatchObject({ start: 13, end: 40, quiet: true, at: 3 });
        expect(placeOf(w, { start: 10.6, end: 12 }).quiet).toBeUndefined();
    });
    it('같은 말의 시각을 옮기고, 사이에 낀 단어는 고르게 나눈다', () => {
        const w = savedWords([S(10, 'Zoka mivu talen ropi gabu nolde.'), S(20, 'Hanu keto.')]);
        const r = retimeWords(w, { start: 10, end: 14 }, [...at('Zoka mivu', 10.2), ...at('sibu', 12), ...at('gabu nolde.', 16)]);
        expect(r.slice(0, 6).map(x => Math.round(x.s * 10) / 10)).toEqual([10.2, 10.6, 12.4, 14.2, 16, 16.4]);
        expect(r[7].s).toBe(w[7].s); // 짝이 없으면 어림 그대로
    });
    it('앞에서도 한 같은 말에는 시각을 빌려 주지 않는다(문장의 시작 시각은 믿는다)', () => {
        const w = savedWords([S(35, 'Hanu keto.'), S(36, 'Sibu rolan feku.'), S(50, 'Zoka mivu.'), S(54, 'Hanu keto.'), S(55, 'Pari luno bexa.')]);
        const heard = [...at('Zoka mivu.', 50), ...at('Hanu keto. Sibu rolan feku.', 51.5), ...at('Hanu keto. Pari luno bexa.', 54)];
        const r = retimeWords(w, { start: 50, end: 54.5 }, heard);
        expect(r.slice(0, 5).map(x => x.s)).toEqual(w.slice(0, 5).map(x => x.s));
        expect(extrasIn(r, { start: 50, end: 54.5 }, heard).map(x => x.words.map(y => y.raw).join(' '))).toEqual(['Hanu keto. Sibu rolan feku.']); // 시각을 잘못 빌리면 빈 배열
    });
    it('새 문장 하나로 만들고, 앞 문장이 그사이 바뀌었으면 만들지 않는다', () => {
        const lines = [{ ...S(10, 'Zoka mivu talen ropi.'), translation: '번역', isAnalyzed: true }, S(13, 'Hanu keto.')];
        const w = savedWords(lines), f = { at: 3, s: 20, words: [{ raw: 'Sibu' }, { raw: 'rolan' }, { raw: 'feku.' }] };
        expect(lineOfFill(lines, lines, w, f)).toMatchObject({ seconds: 12.9, text: 'Sibu rolan feku.', o: 'Sibu rolan feku.', isAnalyzed: false, translation: '', suspectMark: { by: ['rescue'] } });
        expect(lineOfFill([{ ...lines[0], text: 'Zoka.' }, lines[1]], lines, w, f)).toBe(null);
    });
    it('뒤가 오래 빈 문장과 같은 말이면 만들지 않는다(늘어나 찍힌 그 문장을 또 들은 것일 수 있다)', () => {
        const lines = [S(10, 'Zoka mivu talen ropi.'), S(40, 'Hanu keto.')], w = savedWords(lines);
        const f = (text) => ({ at: 3, s: 25, words: text.split(' ').map(raw => ({ raw })) });
        expect(lineOfFill(lines, lines, w, f('Zoka mivu talen ropi.'))).toBe(null);
        expect(lineOfFill(lines, lines, w, f('Sibu rolan feku mida.'))?.text).toBe('Sibu rolan feku mida.');
    });
});

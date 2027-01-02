import { describe, it, expect } from 'vitest';
import { wordList } from '../patchTalk';
import { alignSecond, disputes, silences, clipsOf, seat, settleClip, applyEdits, fixLeads, fixLates, CLIP_MAX_SEC } from '../settleTalk';

// 대본(첫 글) 줄 → 단어 목록. 문장마다 4초, 문장은 뜻 없는 낱말로 지었다
const L = (...texts) => texts.map((text, i) => ({ seconds: i * 4, text, o: text, analysis: '옛 분석', speechEnd: i * 4 + 3 }));
const run = (first, second, third) => {
    const lines = L(...first), words = wordList(lines, null, lines.length * 4);
    const al = alignSecond(words, L(...second));
    const spots = disputes(words, al), clips = clipsOf(words, spots);
    const edits = [], alone = []; let open = 0;
    clips.forEach((c) => { const r = settleClip(words, c, al, typeof third === 'string' ? { best: third } : third); edits.push(...r.edits); alone.push(...r.alone); open += r.open; });
    return { ...applyEdits(lines, lines, words, edits), lines, words, spots, clips, edits, alone, open };
};
const A = ['The red lamp sits near my old window.', 'We carry seven plates into the garden.'];

describe('갈린 말 가리기', () => {
    it('둘째와 셋째가 같은 다른 말을 들었으면 그 말로 바꾸고 분석을 비운다', () => {
        const r = run(A, ['The red lamb sits near my old window.', A[1]], 'The red lamb sits near my old window. We carry seven');
        expect(r.data.map(d => d.text)).toEqual(['The red lamb sits near my old window.', A[1]]);
        expect(r.data[0]).toMatchObject({ o: 'The red lamb sits near my old window.', seconds: 0 });
        expect(r.data[0].analysis).toBeFalsy();
        expect(r.data[0].suspectMark).toBeUndefined();
        expect(r.data[1]).toBe(r.lines[1]);
    });
    it('셋째가 대본 편이면 그대로 둔다', () => {
        const r = run(A, ['The red lamb sits near my old window.', A[1]], A[0]);
        expect(r.edits).toEqual([]);
        expect(r.open).toBe(0);
        expect(r.data).toEqual(r.lines);
    });
    it('셋이 다 다르면 셋째 말로 바꾸되 표시를 남긴다', () => {
        const r = run(A, ['The red lamb sits near my old window.', A[1]], 'The red ramp sits near my old window.');
        expect(r.data[0].text).toBe('The red ramp sits near my old window.');
        expect(r.data[0].suspectMark).toMatchObject({ t: r.data[0].text, by: ['rescue'] });
    });
    it('둘째만 대본과 같고 셋째가 다르면 대본을 지킨다', () => {
        const r = run(A, ['The red lamb sits near my old window.', A[1]], 'The red lamb fits near my old window.');
        expect(r.data[0].text).toBe('The red lamb sits near my old window.');
    });
    it('문장 가운데서 빠진 말을 끼운다', () => {
        const r = run(['The red lamp sits my old window.', A[1]], A, `${A[0]} ${A[1]}`);
        expect(r.data[0].text).toBe(A[0]);
    });
    it('두 모델이 못 들은 지어낸 말은 지우고, 문장이 통째로 없어지면 줄도 없앤다', () => {
        const r = run([A[0], 'Blue blue.', A[1]], A, A.join(' '));
        expect(r.data.map(d => d.text)).toEqual(A);
    });
    it('줄임말을 푼 것뿐이면 갈린 자리가 아니다', () => {
        const r = run(['We do not carry it now.', A[1]], ["We don't carry it now.", A[1]], '');
        expect(r.spots).toEqual([]);
    });
    it('맨 앞에서 둘째만 적은 말은 보지 않는다(지어낸 첫머리 안내 말)', () => {
        const r = run(A, ['Welcome back to this quiet morning walk.', ...A], '');
        expect(r.spots).toEqual([]);
    });
    it('답이 비었으면 아무것도 바꾸지 않는다', () => {
        const r = run(A, ['The red lamb sits near my old window.', A[1]], '');
        expect(r.data).toEqual(r.lines);
    });
    it('그사이 사용자가 고친 문장은 건드리지 않고 missed로 알린다', () => {
        const lines = L(...A), words = wordList(lines, null, 8);
        const live = [{ ...lines[0], text: '내가 고친 문장', o: '내가 고친 문장' }, lines[1]];
        const r = applyEdits(live, lines, words, [{ from: 2, to: 3, raws: ['lamb'], sure: true }]);
        expect(r.data).toEqual(live);
        expect(r.missed).toHaveLength(1);
    });
    it('문장 끝 낱말을 바꿔도 마침표가 남는다', () => {
        const r = run(A, ['The red lamp sits near my old widow.', A[1]], 'The red lamp sits near my old widow we carry seven plates');
        expect(r.data[0].text).toBe('The red lamp sits near my old widow.');
    });
    it('두 문장에 걸친 자리는 문장마다 나눠 넣는다', () => {
        const r = run(A, ['The red lamp sits near my cold widow.', 'You carry seven plates into the garden.'], 'The red lamp sits near my cold widow. You carry seven plates into the garden.');
        expect(r.data.map(d => d.text)).toEqual(['The red lamp sits near my cold widow.', 'You carry seven plates into the garden.']);
    });
});

describe('값싼 모델이 먼저 듣고, 편이 안 모이면 더 잘 듣는 모델', () => {
    const second = ['The red lamb sits near my old window.', A[1]];
    it('값싼 모델이 한쪽 편을 들면 더 물을 것이 없다', () => {
        const r = run(A, second, { quick: 'The red lamb sits near my old window.' });
        expect(r.open).toBe(0);
        expect(r.data[0].text).toBe('The red lamb sits near my old window.');
    });
    it('셋이 다 다르면 더 물어야 하고, 안 물었으면 대본을 그대로 둔다', () => {
        const r = run(A, second, { quick: 'The red ramp sits near my old window.' });
        expect(r.open).toBe(1);
        expect(r.data[0].text).toBe(A[0]);
        expect(r.alone.map(i => r.words[i].raw)).toEqual(['lamp']);
    });
    it('둘이 같으면 가장 잘 듣는 모델이 달라도 둘을 따른다', () => {
        const r = run(A, second, { quick: 'The red lamb sits near my old window.', best: 'The red ramp sits near my old window.' });
        expect(r.data[0].text).toBe('The red lamb sits near my old window.');
    });
    it('둘이 같아 대본을 지켜도 가장 잘 듣는 모델이 다르게 들었으면 표시는 남긴다', () => {
        const heard = { quick: A[0], best: 'The red ramp sits near my old window.' };
        const r = run(A, second, heard);
        expect(r.data[0].text).toBe(A[0]);
        expect(r.alone.map(i => r.words[i].raw)).toEqual(['lamp']);
        expect(run(A, second, { quick: A[0], best: A[0] }).alone).toEqual([]);
    });
    it('둘째만 들은 말이 두 낱말 넘으면, 대본과 값싼 모델이 함께 안 적었어도 더 묻는다', () => {
        const r = run(A, ['The red lamp sits near by the door my old window.', A[1]], { quick: A[0] });
        expect(r.open).toBe(3); // 들은 낱말 수만큼 급하다
        expect(r.data.map(d => d.text)).toEqual(A);
        expect(r.alone.map(i => r.words[i].line)).toEqual([0]); // 못 물었으면 표시로 남긴다
        expect(run(A, ['The red lamp sits near by the door my old window.', A[1]], { quick: A[0], best: A[0] }).alone).toEqual([]);
    });
    it('다섯 단어 넘게 이어진 말을 한 모델만 들어 안 넣으면, 가장 잘 듣는 모델까지 들었어도 그 앞 문장에 표시한다', () => {
        const extra = (n) => [A[0], 'Green birds sing above the tower.'.split(' ').slice(0, n).join(' '), A[1]];
        const heard = { quick: A.join(' '), best: A.join(' ') };
        const r = run(A, extra(6), heard);
        expect(r.data.map(d => d.text)).toEqual(A);
        expect(r.alone.map(i => r.words[i].line)).toEqual([0]);
        expect(run(A, extra(4), heard).alone).toEqual([]); // 짧은 맞장구까지 다 표시하지는 않는다
    });
    it('글자가 바뀐 문장에도 한 모델만 말한 낱말의 표시가 남는다', () => {
        const words = wordList([{ seconds: 0, text: A[0] }], null, 9), lines = [{ seconds: 0, text: A[0] }];
        const edits = [{ from: 2, to: 3, raws: ['lamb'], sure: true }];
        expect(applyEdits(lines, lines, words, edits, [5]).data[0].suspectMark).toMatchObject({ by: ['listen'], t: A[0].replace('lamp', 'lamb') });
        expect(applyEdits(lines, lines, words, edits, []).data[0].suspectMark).toBeUndefined();
    });
    it('대본의 말을 둘 넘게 지우기 전에도 더 묻는다', () => {
        const r = run(['The red lamp sits near by the door my old window.', A[1]], A, { quick: A[0] });
        expect(r.open).toBeGreaterThan(0);
    });
    it('길게 어긋난 덩이는 섞지 않고 가장 잘 듣는 모델의 글을 통째로 쓰고 표시한다', () => {
        const r = run(['The red lamp wit tree go blue my old window.', A[1]], ['The red lamp his three coats below my old window.', A[1]],
            { quick: 'The red lamp is free boats blew my old window.', best: 'The red lamp sits three boats below us in my old window.' });
        expect(r.data[0].text).toBe('The red lamp sits three boats below us in my old window.');
        expect(r.data[0].suspectMark).toBeTruthy();
    });
    it('대본에 통째로 빠진 말은 가장 잘 듣는 모델의 글로 끼운다', () => {
        const r = run(A, ['The red lamp sits near by the tall door my old window.', A[1]], { quick: A[0], best: 'The red lamp sits near to a small door and my old window.' });
        expect(r.data[0].text).toBe('The red lamp sits near to a small door and my old window.');
    });
    it('베트남어도 낱말마다 고르고 대본의 숫자 병기는 지킨다', () => {
        const r = run(['Hôm nay mười(10) bạn mua táo.', 'Chúng tôi đi về nhà.'], ['Hôm nay mười bạn mua tảo.', 'Chúng tôi đi về nhà.'], { quick: 'Hôm nay mười bạn mua tảo. Chúng tôi đi' });
        expect(r.data[0].text).toBe('Hôm nay mười(10) bạn mua tảo.');
    });
});

describe('한 모델만 들은 말로 대본을 늘리지 않는다', () => {
    const marked = (r) => [...new Set(r.alone.map(i => r.words[i].line))];
    it('바로 옆 낱말을 안 들은 모델의 말은 그 낱말을 다르게 들은 것이다 — 나란히 넣지 않고 표시한다', () => {
        // 가장 잘 듣는 모델은 'my old'를 못 듣고 그 자리에서 다른 세 낱말을 들었다. my old는 둘이 같이 들었다
        const r = run(A, ['The red lamp sits near my bold window.', A[1]], { quick: A[0], best: 'The red lamp sits near tall dark green window. We carry seven' });
        expect(r.data[0].text).toBe(A[0]);
        expect(marked(r)).toEqual([0]);
    });
    it('가장 잘 듣는 모델이 낱말을 다 들었고 그 사이에 말이 더 있으면 넣는다', () => {
        const r = run(A, A, 'x');
        expect(r.edits).toEqual([]);
        const more = run(A, ['The red lamp sits near by tall door my old window.', A[1]], { quick: A[0], best: 'The red lamp sits near some small green door my old window. We carry seven' });
        expect(more.data[0].text).toBe('The red lamp sits near some small green door my old window.');
        expect(more.data[0].suspectMark).toBeTruthy();
    });
    it('가장 잘 듣는 모델이 아니면 다른 글도 들은 낱말만 넣는다', () => {
        const r = run(A, ['The red lamp sits near by the tall green door my old window.', A[1]], { quick: 'The red lamp sits near small green door my old window. We carry seven' });
        expect(r.data[0].text).toBe('The red lamp sits near green door my old window.');
        expect(r.data[0].suspectMark).toBeTruthy();
    });
    it('문장 사이에서 둘이 서로 다른 말을 들었으면 넣지 않고 앞 문장에 표시한다', () => {
        const r = run(A, [A[0], 'Green birds sing.', A[1]], { quick: `${A[0]} Blue dogs run. ${A[1]}` });
        expect(r.data.map(d => d.text)).toEqual(A);
        expect(marked(r)).toContain(0);
    });
    it('대본을 지키더라도, 그 자리에서 한 모델이 훨씬 긴 말을 들었으면 표시한다', () => {
        // 가장 잘 듣는 모델은 대본과 같다. 값싼 모델만 'We carry' 자리에서 여덟 낱말을 들었다
        const long = (quick) => run(A, [A[0], 'Birds they seven plates into the garden.'], { quick: `${A[0]} ${quick} seven plates into the garden.`, best: A.join(' ') });
        const r = long('tall dogs run past nine green doors above');
        expect(r.data.map(d => d.text)).toEqual(A);
        expect(marked(r)).toEqual([1]);
        expect(marked(long('tall dogs'))).toEqual([]);
    });
    it('길게 빈 자리 뒤에서 들은 말을 안 넣었으면 그 빈 시간을 가진 앞 문장에도 표시한다', () => {
        const mk = (gap) => {
            const first = [{ seconds: 0, text: A[0] }, { seconds: 2.4 + gap, text: 'Brilliant.' }, { seconds: 3.2 + gap, text: A[1] }];
            const words = wordList(first, first.map(l => l.text.split(' ').map((_, i) => [l.seconds + i * 0.3, l.seconds + i * 0.3 + 0.25])), 20);
            const al = alignSecond(words, L(A[0], 'Brilliant.', 'Green birds sing above.', A[1])), all = [A[0], 'Brilliant.', A[1]].join(' ');
            const r = clipsOf(words, [...disputes(words, al), ...silences(words, disputes(words, al))].sort((x, y) => x.from - y.from)).map(c => settleClip(words, c, al, { quick: all, best: all }));
            return [...new Set(r.flatMap(x => x.alone).map(i => words[i].line))];
        };
        expect(mk(6)).toContain(0);
        expect(mk(2)).not.toContain(0);
    });
});

describe('대본에 없는 글자(다른 나라 말)는 넣지 않는다', () => {
    const VI = ['Quán này bán cà phê ngon.', 'Mời bạn quay lại nhé.'], KO = '안녕하세요 커피 주세요';
    const CAFE = ['This café sells good coffee.', ...A, 'Please come back soon.'];
    // 빈 곳까지 듣는 앱의 차례 그대로. 문장 사이 8초
    const go = (first, second, heard) => {
        const at = (list) => list.map((text, i) => ({ seconds: i * 8, text, o: text }));
        const lines = at(first), words = wordList(lines, lines.map(l => l.text.split(' ').map((_, i) => [l.seconds + i * 0.3, l.seconds + i * 0.3 + 0.25])), lines.length * 8);
        const al = alignSecond(words, at(second)), d = disputes(words, al);
        const r = clipsOf(words, [...d, ...silences(words, d)].sort((x, y) => x.from - y.from)).map(c => settleClip(words, c, al, heard));
        const alone = r.flatMap(x => x.alone), { data } = applyEdits(lines, lines, words, r.flatMap(x => x.edits), alone);
        return { text: data.map(l => l.text), marked: [...new Set(alone.map(i => words[i].line))], open: r.reduce((n, x) => n + x.open, 0) };
    };
    it('베트남어 대본: 가장 잘 듣는 모델만 들은 한국어', () => {
        const r = go(VI, VI, { quick: VI.join(' '), best: `${VI[0]} ${KO} ${VI[1]}` });
        expect(r.text).toEqual(VI);
        expect(r.marked).toEqual([0]);
    });
    it('베트남어 대본: 셋이 똑같이 들은 한국어도', () => {
        const all = [VI[0], KO, VI[1]];
        const r = go(VI, all, { quick: all.join(' '), best: all.join(' ') });
        expect(r.text).toEqual(VI);
        expect(r.marked).toEqual([0]);
    });
    it('영어 대본에 café가 있어도', () => {
        const all = [...CAFE.slice(0, 3), KO, CAFE[3]];
        const r = go(CAFE, all, { quick: all.join(' '), best: all.join(' ') });
        expect(r.text).toEqual(CAFE);
        expect(r.marked).toContain(2);
    });
    it('목록에 없는 나라 글자와, 한 낱말 안에 섞인 글자도', () => {
        for (const odd of ['ဒီလိုပဲ ကပ်ထားလိုက်။', 'kimchi김치 soup수프']) {
            const all = [A[0], odd, A[1]];
            const r = go(A, all, { quick: all.join(' '), best: all.join(' ') });
            expect(r.text).toEqual(A);
            expect(r.marked).toContain(0);
        }
    });
    it('대본의 말 자리에서 다른 나라 말을 들었으면 그 말을 지우지도 바꾸지도 않고 표시한다', () => {
        for (const odd of ['커피', '커피 주세요', '커피 한 잔 좀 주세요']) {
            const said = VI[0].replace('cà phê ngon.', odd);
            const r = go(VI, [said, VI[1]], { quick: `${said} ${VI[1]}`, best: `${said} ${VI[1]}` });
            expect(r.text).toEqual(VI);
            expect(r.marked).toContain(0);
        }
    });
    it('토막의 맨 앞 낱말을 다른 나라 말로 들었어도 표시한다', () => {
        const r = go(VI, [VI[0].replace('Quán', '커피'), VI[1]], { quick: VI.join(' ') });
        expect(r.text).toEqual(VI);
        expect(r.marked).toEqual([0]);
    });
    it('다른 나라 말 옆에서 둘이 같이 들은 말은 넣는다', () => {
        const all = [VI[0], `${KO} Trà đá rất mát.`, VI[1]];
        const r = go(VI, all, { quick: all.join(' ') });
        expect(r.text.join(' ')).toBe(`${VI[0]} Trà đá rất mát. ${VI[1]}`);
    });
    it('다른 나라 말뿐인 자리는 비싼 모델에게 더 묻지 않는다', () => {
        expect(go(VI, VI, { quick: `${VI[0]} ${KO} ${VI[1]}` })).toMatchObject({ text: VI, marked: [0], open: 0 });
        const said = (w) => [VI[0].replace('cà phê', w), VI[1]];
        expect(go(VI, said('커피'), { quick: said('주세요').join(' ') })).toMatchObject({ text: VI, marked: [0], open: 0 });
    });
    it('여러 낱말로 풀리는 숫자 한가운데서 다른 나라 말을 들어도 터지지 않고 숫자를 지킨다', () => {
        const first = ['Giá 112 nghìn nhé các bạn.', VI[1]];
        for (const num of ['một trăm 안녕 mười hai', 'một 안녕 mười hai']) {
            const said = `Giá ${num} nghìn nhé các bạn.`;
            const r = go(first, [said, VI[1]], { quick: `${said} ${VI[1]}`, best: `${said} ${VI[1]}` });
            expect(r.text).toEqual(first);
            expect(r.marked).toContain(0);
        }
    });
    it('대본에도 있는 글자면 전처럼 넣는다', () => {
        const mix = [VI[0], 'Cô ấy nói 안녕.', VI[1]], all = [VI[0], KO, ...mix.slice(1)];
        expect(go(mix, all, { quick: all.join(' ') }).text.join(' ')).toContain(KO);
    });
    it('풀어 쓴(NFD) 베트남어는 다른 나라 글자가 아니다', () => {
        const all = [VI[0], 'Trà đá rất mát.'.normalize('NFD'), VI[1]];
        expect(go(VI, all, { quick: all.join(' ') }).text).toHaveLength(3);
    });
    it('café 한 낱말로 영어 대본을 베트남어로 보지 않는다(줄임말을 푼 것뿐인 차이는 갈린 자리가 아니다)', () => {
        const words = wordList(L('This café is good.', 'We do not carry it now.', ...A), null, 16);
        expect(disputes(words, alignSecond(words, L('This café is good.', "We don't carry it now.", ...A)))).toEqual([]);
    });
});

describe('들을 토막 묶기', () => {
    const lines = L(...Array.from({ length: 30 }, (_, i) => `a${i} b${i} c${i} d${i}`)), words = wordList(lines, null, 120);
    it('가까운 자리는 한 토막, 먼 자리는 따로', () => {
        const c = clipsOf(words, [{ from: 5, to: 6 }, { from: 9, to: 10 }, { from: 60, to: 61 }]);
        expect(c).toHaveLength(2);
        expect(c[0]).toMatchObject({ from: 5, to: 10 });
    });
    it('둘째가 길게 안 적은 곳은 견줄 글이 없는 것이라 듣지 않는다', () => {
        const all = lines.map(l => l.text), al = alignSecond(words, L(...all.slice(0, 5), ...all.slice(20)));
        const spots = disputes(words, al);
        expect(spots).toEqual([expect.objectContaining({ from: 20, to: 80, hole: true })]);
        expect(clipsOf(words, spots)).toEqual([]);
    });
    it('길게 갈린 한 자리는 나눠 듣고, 빠지는 낱말이 없다', () => {
        const c = clipsOf(words, [{ from: 8, to: 110, size: 102 }]);
        expect(c.length).toBeGreaterThan(2);
        for (const x of c) expect(x.end - x.start).toBeLessThanOrEqual(CLIP_MAX_SEC);
        expect(c[0].from).toBe(8); expect(c.at(-1).to).toBe(110);
        for (let i = 1; i < c.length; i++) expect(c[i].from).toBe(c[i - 1].to);
    });
    it('한 토막은 정한 길이를 넘지 않는다', () => {
        const c = clipsOf(words, Array.from({ length: 28 }, (_, i) => ({ from: i * 4 + 1, to: i * 4 + 2 })));
        expect(c.length).toBeGreaterThan(2);
        for (const x of c) expect(x.end - x.start).toBeLessThanOrEqual(CLIP_MAX_SEC);
    });
});

describe('칸 맞추기', () => {
    it('길게 빠진 말이 있어도 그 뒤 낱말이 제 칸에 온다', () => {
        const a = 'red lamp sits near my old window'.split(' '), long = 'so we all went down to the shop and then bought nine small round green plates'.split(' ');
        const b = ['red', 'lamb', ...long, 'sits', 'near', 'my', 'old', 'window'];
        const s = seat(a, b);
        expect(s.at.map(j => b[j])).toEqual(['red', 'lamb', 'sits', 'near', 'my', 'old', 'window']);
        expect(s.gap[2].map(j => b[j])).toEqual(long);
    });
    it('듣기 전과 끝난 뒤의 칸은 편을 들지 않는다', () => {
        const s = seat('a b c d e f'.split(' '), 'x c d y'.split(' '));
        expect(s.at.map(j => j === undefined)).toEqual([true, true, false, false, true, true]);
    });
});

describe('둘 다 조용한 빈 곳', () => {
    const at = (...xs) => xs.map(([seconds, text]) => ({ seconds, text, o: text }));
    const spansOf = (lines) => lines.map(l => l.text.split(' ').map((_, i) => [l.seconds + i * 0.3, l.seconds + i * 0.3 + 0.25]));
    const lines = at([0, A[0]], [8, A[1]]), words = wordList(lines, spansOf(lines), 12);
    it('2초 넘게 비면 들어 볼 자리로 잡고, 짧거나 이미 갈린 자리면 안 잡는다', () => {
        expect(silences(words, [])).toEqual([{ from: 8, to: 8, size: 1, quiet: true }]);
        expect(silences(words, [{ from: 7, to: 9, size: 2 }])).toEqual([]);
        const near = at([0, A[0]], [4, A[1]]);
        expect(silences(wordList(near, spansOf(near), 8), [])).toEqual([]);
    });
    it('마지막 낱말이 늘어나 빈 곳을 가려도 잡는다', () => {
        const long = spansOf(lines); long[0][7][1] = 7.9;
        expect(silences(wordList(lines, long, 12), [])).toHaveLength(1);
    });
    it('두 모델이 그 사이에서 같은 말을 들으면 채운다 — 하나만 들었으면 더 묻고, 못 물으면 표시만', () => {
        const al = alignSecond(words, lines), [c] = clipsOf(words, silences(words, [])), said = `${A[0]} Green birds sing above the tower. ${A[1]}`;
        const both = settleClip(words, c, al, { quick: said, best: said });
        expect(applyEdits(lines, lines, words, both.edits).data.map(d => d.text).join(' ')).toBe(said);
        const one = settleClip(words, c, al, { quick: said });
        expect([one.edits, one.open, one.alone]).toEqual([[], 6, [7]]); // 7 = 앞 문장의 끝 단어. 빠진 말은 앞 문장의 시간에 있어 거기를 다시 들어야 한다
        expect(settleClip(words, c, al, { quick: A.join(' ') })).toMatchObject({ edits: [], open: 0, alone: [] });
    });
});

describe('늘어난 첫 단어의 시작 시각', () => {
    // 첫 단어가 6.8초부터 29.9초까지 늘어난 노래 첫 줄
    const line = { seconds: 6.8, startSeconds: 6.8, s: '00:06.80', timestamp: '00:06.80', text: 'Zok red lamp sits near', o: 'Zok red lamp sits near' };
    const words = wordList([line], [[[6.8, 29.9], [29.9, 30.2], [30.2, 30.5], [30.5, 30.8], [30.8, 31.1]]], 40);
    const at = (seconds, text) => [{ seconds, text }];
    it('둘째 글이 단어 끝에서 시작하면 그때로 옮기고, 시각 칸을 모두 맞춘다', () => {
        const { data, moved } = fixLeads([line], [line], words, at(30, 'Red lamp sits near.'));
        expect(moved).toBe(1);
        expect(data[0]).toMatchObject({ seconds: 29.6, startSeconds: 29.6, text: line.text });
        expect(data[0].s).toBe(data[0].timestamp);
        expect(data[0].s).not.toBe(line.s);
    });
    it('둘째 글도 처음 시각에 말이 있거나, 끝 시각에 그 문장이 없으면 그대로', () => {
        for (const second of [[...at(7, 'Zok.'), ...at(30, 'Red lamp sits near.')], at(30, 'Seven plates.'), at(20, 'Red lamp sits near.'), []]) {
            expect(fixLeads([line], [line], words, second)).toEqual({ data: [line], moved: 0 });
        }
    });
    it('그사이 앞에 말이 더 들어간 문장은 옮기지 않는다', () => {
        const live = [{ ...line, text: 'Zok blue birds sing above red lamp sits near' }];
        expect(fixLeads(live, [line], words, at(30, 'Red lamp sits near.')).moved).toBe(0);
    });
});

describe('채운 말의 줄 나누기와 시각', () => {
    const line = (seconds, text) => ({ seconds, startSeconds: seconds, s: 'x', timestamp: 'x', text, o: text });
    const lines = [line(0, A[0]), line(20, A[1])];
    const words = wordList(lines, lines.map(l => l.text.split(' ').map((_, i) => [l.seconds + i * 0.3, l.seconds + i * 0.3 + 0.25])), 23);
    const put = (from, text) => applyEdits(lines, lines, words, [{ from, to: from, raws: text.split(' '), sure: true }]).data;
    it('빈 곳에 채운 문장은 저마다 제 줄이 되고, 시각이 빈 곳 안에서 차례로 간다', () => {
        const data = put(8, 'Green birds sing above the tower. Seven lamps fell.');
        expect(data.map(d => d.text)).toEqual([A[0], 'Green birds sing above the tower.', 'Seven lamps fell.', A[1]]);
        const t = data.map(d => d.seconds);
        expect(t[1]).toBeGreaterThan(2.2); expect(t[1]).toBeLessThan(3);
        expect(t[2]).toBeGreaterThan(t[1] + 2); expect(t[2]).toBeLessThan(20);
        expect(t[3]).toBe(20);
        expect(data[1].s).not.toBe('x');
        expect(data[3]).toMatchObject({ s: 'x', seconds: 20 }); // 원래 문장의 시각은 그대로
    });
    it('뒤 문장과 이어지는 말은 그 바로 앞 시각에 붙인다', () => {
        const [, d] = put(8, 'Maybe tomorrow');
        expect(d.text).toBe(`Maybe tomorrow ${A[1]}`);
        expect(d.seconds).toBeCloseTo(19.2, 1);
    });
    it('겹쳐 말해 시간이 없는 말은 제 줄을 만들지 않는다', () => {
        const data = put(4, 'there. Blue blue blue. Green');
        expect(data.map(d => d.text)).toEqual(['The red lamp sits there. Blue blue blue.', 'Green near my old window.', A[1]]);
        expect(data[0].seconds).toBe(0);
    });
});

describe('늦게 찍힌 문장 당기기', () => {
    // 앞 문장은 2.35초에 끝나는데 다음 문장이 9초에 찍혔고, 단어 시각은 글자 수대로 나눈 어림(0.02초 눈금 밖)
    const lines = [{ seconds: 0, text: A[0] }, { seconds: 9, text: A[1] }, { seconds: 14, text: 'Green birds sing above the tower.' }];
    const grid = (l) => l.text.split(' ').map((_, i) => [l.seconds + i * 0.3, l.seconds + i * 0.3 + 0.25]);
    const guess = (l) => l.text.split(' ').map((_, i) => [l.seconds + i * 0.0773, l.seconds + (i + 1) * 0.0773]);
    const spans = [grid(lines[0]), guess(lines[1]), grid(lines[2])];
    const second = (t, a = 0) => [{ seconds: a, text: A[0] }, { seconds: t, text: A[1] }, { seconds: 14, text: lines[2].text }];
    const go = (sp, sec, live = lines) => fixLates(live, lines, sp, wordList(lines, sp, 20), sec);
    it('둘째 글에서 앞 문장 끝에 바로 붙어 있으면 그 시각으로 당긴다', () => {
        const { data, moved } = go(spans, second(2.5));
        expect(moved).toBe(1);
        expect(data.map(d => d.seconds)).toEqual([0, 2.5, 14]);
        expect(data[1].s).toBe(data[1].timestamp);
    });
    it('단어 시각이 제대로 찍힌 문장은 둘째 글이 달라도 그대로(둘째가 조용한 7초를 건너뛴 실측 사례)', () => {
        expect(go(spans.map((_, i) => grid(lines[i])), second(2.5)).moved).toBe(0);
    });
    it('단어 시각이 없거나, 앞 문장의 시각이 두 글에서 다르거나, 앞 문장 끝에 안 붙었으면 그대로', () => {
        expect(go([spans[0], null, spans[2]], second(2.5)).moved).toBe(0);
        expect(go(spans, second(2.5, 1.4)).moved).toBe(0);
        expect(go(spans, second(5)).moved).toBe(0);
    });
    it('이어진 문장도 같은 만큼 늦었으면 함께 당긴다', () => {
        const sp = [spans[0], spans[1], guess(lines[2])], sec = second(2.5); sec[2].seconds = 7.5;
        expect(go(sp, sec).data.map(d => d.seconds)).toEqual([0, 2.5, 7.5]);
    });
    it('그사이 빈 곳에 말이 채워졌으면 그 앞으로 넘기지 않는다', () => {
        const live = [lines[0], { seconds: 4, text: 'Wood.' }, lines[1], lines[2]];
        expect(go(spans, second(2.5), live)).toEqual({ data: live, moved: 0 });
    });
});

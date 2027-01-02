// 노란 줄 [복구] → [바꾸기]: 다시 들은 글에 안 나온 멀쩡한 문장은 그대로 남는다(2027-01-02 휴대폰에서 앞 문장이 사라짐).
// 휴대폰 = 그때 저장된 글과 시각 그대로. PC = 같은 영상을 다시 물어 받은 진짜 답. eblack = 모아 둔 진짜 답. 나머지는 지어낸 것이다.
import { describe, it, expect } from 'vitest';
import { gapPlan } from '../retranscribeChoice';
import { replaceRange } from '../sentenceEdit';
import { replaceLines } from '../liveMerge';
import { wordsToLines } from '../../services/transcribe1';
import { selectWindowSentences } from '../../services/gemini';

const L = (seconds, text) => ({ seconds, text, translation: `번역 ${seconds}` });
const H = (seconds, text) => ({ seconds, text });
const HW = (seconds, text) => ({ seconds, text, spans: text.split(' ').map((_, n) => [seconds + n * 0.25, seconds + n * 0.25 + 0.2]) }); // 낱말 시각까지(진짜 답처럼)
const parse = (s) => wordsToLines(s.trim().split(/\s+/).map(x => { const m = /^(.+)@([\d.]+)~([\d.]+)$/.exec(x); return { w: m[1], s: +m[2], e: +m[3] }; }), { fixLead: true });
/** 바꾼 뒤의 대본. 창에 보이는 두 글과 실제로 빠지고 들어가는 글이 같은지도 늘 본다 */
const swap = (data, heard, note, range = null) => {
    const { choice, stuck } = gapPlan(data, heard, note, range);
    if (!choice) return { stuck, data, texts: data.map(d => d.text), old: null };
    const after = replaceRange(data, choice.from, choice.to, choice.fresh).data;
    const at = choice.old.length ? data.indexOf(choice.old[0]) : data.filter(d => d.seconds < choice.to).length;
    expect(after).toEqual([...data.slice(0, at), ...choice.fresh, ...data.slice(at + choice.old.length)]);
    expect(after.every((d, i) => !i || after[i - 1].seconds <= d.seconds)).toBe(true);
    const shown = (ls) => ls.flatMap(l => l.words.map(w => w.text)).join(' ');
    expect(shown(choice.oldLines)).toBe(choice.old.map(l => l.text).join(' '));
    expect(shown(choice.newLines)).toBe(choice.fresh.map(l => l.text).join(' '));
    return { stuck, data: after, texts: after.map(d => d.text), old: choice.old.map(d => d.text), fresh: choice.fresh.map(d => d.text) };
};
/** 그 문장들이 글·번역·시각 그대로(같은 객체로) 남았나 */
const kept = (r, ...lines) => lines.forEach(l => expect(r.data).toContain(l));

const REAPER = [
    L(0.28, 'And what sort of a machine would you think that made the biggest impression?'),
    L(4.44, 'Well, when the reaper and binder, the great one, but by god, the one for cutting up the ground and throwing the crop is a powerful one to them.'),
    L(19.8, "It did, because I didn't wonder how could it be done at all."),
];
const REAPER_NOTE = { start: 12.85, end: 19.8 }, REAPER_RANGE = { start: 3.85, end: 24.5 };
const SAID = 'Well,@13.57~13.73 you@13.73~13.85 were@13.85~14.17 you@14.17~14.33 were@14.33~14.45 saying@14.45~14.73 you@14.73~15.09 at@15.09~15.29 at@15.29~15.45 the@15.45~15.61 time@15.61~15.81 you@15.81~15.97 saw@15.97~16.21 the@16.21~16.37 mowing@16.37~16.65 machine@16.65~17.33 first,@17.33~17.89 it@17.89~18.13 it@18.13~18.37 made@18.37~18.53 a@18.53~18.65 tremendous@18.65~19.09 impression@19.09~19.45 on@19.45~19.57 you.@19.57~19.61 It@19.85~19.97 did,@19.97~20.57 because@20.57~20.85 it@20.85~21.01 is@21.01~21.09 known@21.09~22.09 how@22.09~22.25 could@22.25~22.41 it@22.41~22.53 be@22.53~22.69 done@22.69~22.89 at@22.89~23.05 all.@23.05~23.13';
const MISSING = 'Well, you were you were saying you at at the time you saw the mowing machine first, it it made a tremendous impression on you.';
const WHOLE = [REAPER[0].text, REAPER[1].text, MISSING, REAPER[2].text];

describe('진짜 답', () => {
    it('휴대폰: 다시 들은 글에 앞 문장이 없고 "impression." 조각만 있다 → 앞 문장은 남고 빠진 말만 들어간다', () => {
        const heard = parse(`impression.@11.33~11.98 ${SAID}`);
        for (const range of [REAPER_RANGE, null]) {
            const r = swap(REAPER, heard, REAPER_NOTE, range);
            expect(r.texts).toEqual(WHOLE);
            expect(r.old).toEqual([]);
            kept(r, ...REAPER);
        }
    });
    it('휴대폰 답에서 조각이 노란 줄 안(13.0초)에 찍혀도 새 줄로 끼어들지 않는다', () => {
        for (const bit of ['impression.', 'pression.']) {
            const r = swap(REAPER, parse(`${bit}@13.0~13.4 ${SAID}`), REAPER_NOTE, REAPER_RANGE);
            expect(r.texts).toEqual(WHOLE);
        }
    });
    it('PC: 앞 문장 끝과 새 말이 마침표 없이 한 줄로 붙어 들려도("…one to Well, you were") 앞 문장은 그대로 둔다', () => {
        const r = swap(REAPER, parse(`impression.@3.89~4.45 Well,@4.45~5.33 when@5.33~5.61 the@5.61~5.73 reaper@5.73~6.09 and@6.09~6.29 binder,@6.29~6.61 the@6.61~6.77 great@6.77~7.05 one,@7.05~7.41 but@7.41~7.77 by@7.77~7.97 god,@7.97~8.45 the@8.45~8.61 one@8.61~8.85 put@8.85~9.05 crushing@9.05~9.69 up@9.69~9.81 the@9.81~9.93 ground@9.93~10.29 and@10.29~10.57 throwing@10.57~10.89 the@10.89~11.01 crop@11.01~11.61 is@11.61~11.77 a@11.77~11.89 powerful@11.89~12.25 one@12.25~12.45 to@12.45~13.57 ${SAID}`), REAPER_NOTE, REAPER_RANGE);
        expect(r.texts).toEqual(WHOLE);
        kept(r, ...REAPER);
    });
    it('PC: 앞 문장이 조금 다르게 들렸지만 따로 나왔으면 앞 문장은 안 건드린다', () => {
        const r = swap(REAPER, parse(`impression.@3.89~4.45 Well,@4.45~5.41 well@5.41~5.61 the@5.61~5.73 reaper@5.73~6.09 and@6.09~6.29 binder@6.29~6.57 is@6.57~6.65 a@6.65~6.77 great@6.77~7.05 one,@7.05~7.41 but@7.41~7.77 by@7.77~7.97 god,@7.97~8.45 the@8.45~8.61 one@8.61~8.85 for@8.85~9.37 cutting@9.37~9.73 up@9.73~9.81 the@9.81~9.93 ground@9.93~10.29 and@10.29~10.57 throwing@10.57~10.89 the@10.89~11.01 crop@11.01~11.61 is@11.61~11.77 a@11.77~11.89 powerful@11.89~12.25 one@12.25~12.45 too.@12.45~13.57 ${SAID}`), REAPER_NOTE, REAPER_RANGE);
        expect(r.texts).toEqual(WHOLE);
        kept(r, ...REAPER);
    });
    it('eblack 1001.1: 끝 세 문장이 다시 들은 글에 없어도 남는다', () => {
        const data = [L(1001.1, 'Yeah.'), L(1003.8, 'Be careful.'), L(1004.3, 'Okay.'), L(1008.7, 'Yeah.'), L(1010.9, 'Rambo?'), L(1011.6, 'No, no that.'), L(1012.5, 'Was that Crocodile Dundee.'), L(1014.2, 'Crocodile.')];
        const r = swap(data, [H(1001.1, 'Yeah.'), H(1003.8, 'Be careful.'), H(1004.4, 'Okay.'), H(1007.2, 'Okay.'), H(1008.6, 'Yeah.'), H(1011, 'Rambo.')], { start: 1001.1, end: 1012.64 }, { start: 992.1, end: 1021.6 });
        kept(r, ...data.slice(5));
        expect(r.texts.filter(t => t === 'Okay.')).toHaveLength(2);
    });
    it('eblack 372.04: 안 나온 문장과 새 말이 같은 때에 겹치면 잘못 들은 것일 수 있어 바꾸지 않는다', () => {
        const data = [L(371.8, 'Oh, hundreds of.'), L(372.7, 'Can I get a uh counsel juice?'), L(374.8, 'Aye.'), L(375.2, 'Wow.'), L(376.7, 'Yeah, I can understand you not.')];
        expect(swap(data, [H(371.8, 'Oh, hundreds of.'), H(373.6, 'Aye.'), H(375.1, "She she's like that."), H(376.7, 'Yeah, I can understand you no.')], { start: 372.04, end: 376.8 }, { start: 363, end: 385.8 })).toMatchObject({ old: null, stuck: true });
    });
});

// 영어·베트남어에서 같은 자리를 본다. 차례: 앞 문장 A(100) · 빠진 말 N(105) · 뒤 문장 C(110) · 더 뒤 D(114)
const SETS = {
    영어: { z: 'We used to live up there.', A: 'My father bought the first tractor.', N: 'Nobody believed him at all.', C: 'Then the winter came early.', D: 'So we sold it.', A2: 'My father brought the first tractor.', C2: 'Then the winter come early.' },
    베트남어: { z: 'Hôm qua trời mưa to lắm.', A: 'Mẹ em nấu cơm xong rồi.', N: 'Không ai chịu ăn hết.', C: 'Bố vừa đi làm về.', D: 'Thế là cả nhà ngủ.', A2: 'Mẹ em nấu cơm song rồi.', C2: 'Bố vừa đi làm vê.' },
};
for (const [lang, t] of Object.entries(SETS)) describe(`옆 문장이 다시 들은 글에 없을 때 — ${lang}`, () => {
    const z = L(94, t.z), A = L(100, t.A), C = L(110, t.C), D = L(114, t.D), data = [z, A, C, D];
    const note = { start: 102.5, end: 110 }, range = { start: 93.5, end: 119 };
    const N = H(105, t.N), all = [t.z, t.A, t.N, t.C, t.D];
    const hz = H(94, t.z), hA = H(100, t.A), hC = H(110, t.C), hD = H(114, t.D);
    it('앞 문장이 빠짐', () => { const r = swap(data, [hz, N, hC, hD], note, range); expect(r.texts).toEqual(all); kept(r, ...data); });
    it('뒤 문장이 빠짐(노란 줄이 뒤 문장을 조금 덮어도)', () => {
        for (const end of [110, 110.4]) { const r = swap(data, [hz, hA, N, hD], { ...note, end }, range); expect(r.texts).toEqual(all); kept(r, ...data); }
    });
    it('양쪽 다 빠짐, 들은 글이 빠진 말 하나뿐', () => {
        for (const heard of [[hz, N, hD], [N]]) { const r = swap(data, heard, { ...note, end: 110.4 }, range); expect(r.texts).toEqual(all); kept(r, ...data); }
    });
    it('옆 문장이 조금 다르게 들림: 사라지지도 두 번 나오지도 않는다', () => {
        const r = swap(data, [hz, H(100, t.A2), N, H(110.2, t.C2), hD], { start: 100.2, end: 110.4 }, range);
        expect(r.texts).toHaveLength(5);
        expect(r.texts[2]).toBe(t.N);
        expect([t.A, t.A2]).toContain(r.texts[1]);
        expect([t.C, t.C2]).toContain(r.texts[3]);
    });
    it('대본 맨 앞: 첫 문장이 빠짐 / 첫 문장 앞에 빠진 말', () => {
        const a = L(1, t.A), c = L(11, t.C);
        const r = swap([a, c], [H(6, t.N), H(11, t.C)], { start: 3.5, end: 11 }, { start: 0, end: 20 });
        expect(r.texts).toEqual([t.A, t.N, t.C]); kept(r, a, c);
        const q = swap([c], [H(6, t.N)], { start: 5, end: 11.4 }, { start: 0, end: 20 });
        expect(q.texts).toEqual([t.N, t.C]); kept(q, c);
    });
    it('대본 맨 끝: 끝 문장이 빠짐 / 끝 문장 뒤에 빠진 말', () => {
        const r = swap([z, A, C], [hz, hA, N], { start: 102.5, end: 110.4 }, { start: 93.5, end: 112 });
        expect(r.texts).toEqual([t.z, t.A, t.N, t.C]); kept(r, z, A, C);
        const q = swap([z, A], [hz, N], { start: 102.5, end: 108 }, { start: 93.5, end: 109 });
        expect(q.texts).toEqual([t.z, t.A, t.N]); kept(q, z, A);
    });
    it('노란 줄 안의 문장이 빠지고 그 앞뒤로 새 말이 들림: 그 문장을 가운데 둔 채 둘 다 넣는다', () => {
        const B = L(105, t.A), r = swap([z, B, D], [hz, H(100, t.N), H(109, t.C), hD], { start: 98, end: 113.5 }, { start: 89, end: 122 });
        expect(r.texts).toEqual([t.z, t.N, t.A, t.C, t.D]); kept(r, z, B, D);
    });
    it('안 나온 문장 바로 그때 딴말이 들리면 바꾸지 않는다', () => {
        expect(swap(data, [hz, H(100.2, t.N), hC, hD], { start: 100, end: 110 }, range)).toMatchObject({ old: null, stuck: true });
    });
    it('빠진 말이 정말 없으면 안 나온 문장이 있어도 창을 안 띄운다', () => {
        expect(swap(data, [hz, hD], note, range)).toMatchObject({ old: null, stuck: false });
    });
});

describe('진짜 대본에서 옆 문장을 빼 본 예(무작위 점검에서 걸렸던 것)', () => {
    const keepAll = (data, heard, note) => { const r = swap(data, heard, note, { start: note.start - 9, end: note.end + 9 }); expect(r.stuck).toBe(false); kept(r, ...data); expect(r.texts).toHaveLength(data.length + 1); };
    it('새 말에 낱말 한둘이 비슷하거나 같다고 안 나온 문장을 나온 것으로 치지 않는다', () => {
        keepAll([L(753.4, 'Yeah, so many calories.'), L(763.8, 'What?'), L(764.5, 'So you typically probably get it after a night out.')], [HW(753.3, 'Yeah, so many calories.'), HW(756.8, 'Oh god, look at that.'), HW(764.3, 'So you typically probably get it after a night out.')], { start: 757, end: 758.1 });
        keepAll([L(407.8, "Except it's red."), L(410, 'Yeah.'), L(411.1, "She said, that's a red squirrel.")], [HW(407.7, "Except it's red."), HW(409, 'Can you eat them?'), HW(411, "She said, that's a red squirrel.")], { start: 409.1, end: 410 });
        keepAll([L(2843.2, 'Our orders are very clear, sir.'), L(2850.4, 'Get the fuck out.'), L(2852.3, "Let's go.")], [HW(2843, 'Our orders are very clear, sir.'), HW(2845.1, 'Neutralize the target, recover the camera.'), HW(2852.1, "Let's go.")], { start: 2845.3, end: 2847.2 });
    });
    it('같은 말이 바꿀 구간 밖에서만 들렸으면 나온 것이 아니다', () => {
        keepAll([L(439.8, 'How far did you go in school?'), L(443.6, 'And where and went to work after that?'), L(445.8, 'Huh?'), L(447.3, 'Yeah.'), L(448.9, 'I went to North Carolina.')], [HW(439.2, 'Huh?'), HW(439.7, 'How far did you go in school?'), HW(443.5, 'And where and went to work after that?'), HW(446.3, 'You worked down there then?'), HW(447.2, 'Yeah.'), HW(448.8, 'I went to North Carolina.')], { start: 446.4, end: 447.3 });
    });
    it('시각만 10초 어긋났고 글은 그대로 다시 들린 문장은 나온 것이다 — 창을 괜히 띄우지 않는다', () => {
        const long = 'So you actually have an incredible video, you talk about this a lot from different angles.';
        expect(swap([L(9356.2, "So that means there's 36 Shermans to every single Tiger."), L(9369.7, long), L(9370.2, 'I think was it the Tiger that made both?')], [HW(9356.2, "So that means there's 36 Shermans to every single Tiger."), HW(9359.7, long), HW(9370.3, 'I think was it the Tiger that made both?')], { start: 9358.5, end: 9369.76 }, { start: 9349.5, end: 9378.8 })).toMatchObject({ old: null, stuck: false });
    });
});

describe("흐린 점 [다시 전사] → [새 글로 바꾸기]는 고른 문장만 바꾼다(까닭이 달라 이 고장이 없다)", () => {
    it('앞뒤 문장이 다시 들은 글에 없거나 조각으로 섞여 들려도 그대로 남는다', () => {
        for (const t of Object.values(SETS)) {
            const data = [L(94, t.z), L(100, t.A), L(105, 'Zoka mivu talen ropi.'), L(110, t.C), L(114, t.D)];
            const w = { prevText: t.A, nextText: t.C, selfText: data[2].text, selfEnd: null };
            const at = { blockStart: 105, blockEnd: 110, winStart: 103, winEnd: 113 };
            const tail = H(103, t.A.split(' ').slice(-2).join(' '));
            for (const heard of [[H(105, 'Zoka mivu talen wemik.')], [tail, H(105, 'Zoka mivu talen wemik.'), H(110, t.C)]]) {
                const { clean } = selectWindowSentences(heard, w, at);
                const out = replaceLines(data, [{ old: [data[2]], fresh: clean }]).data;
                expect(out.map(d => d.text)).toEqual([t.z, t.A, 'Zoka mivu talen wemik.', t.C, t.D]);
                kept({ data: out }, data[0], data[1], data[3], data[4]);
            }
        }
    });
});

describe('빈 곳 바로 뒤의 옛 문장은 글·번역·시각이 그대로다(2027-01-02 사용자 결정 "뒤 문장도 지켜")', () => {
    /** 뒤 문장이 그대로 남고, 창에는 빠진 말만 나온다 */
    const only = (data, heard, note, range, want) => {
        const r = swap(data, heard, note, range);
        expect(r.stuck).toBe(false);
        expect([r.old, r.fresh]).toEqual([[], want]);
        kept(r, ...data);
        return r;
    };
    it('휴대폰: 뒤 문장이 "Indeed, because I didn\'t wonder…" → "It did, because it is known…"으로 다르게 들려도 빠진 문장만 들어간다', () => {
        const data = [REAPER[0], L(4.44, "Well, well the reaper and binder, binder's a great one, but by god, the one for cutting up the ground and throwing the crop is a powerful one to them."), L(19.8, "Indeed, because I didn't wonder how could it be done at all.")];
        for (const range of [REAPER_RANGE, null]) {
            const r = only(data, parse(`impression.@11.33~11.98 ${SAID}`), REAPER_NOTE, range, [MISSING]);
            expect(r.data.map(d => d.seconds)).toEqual([0.28, 4.44, 13.57, 19.8]);
        }
    });
    it('글이 똑같이 들려도 창에 다시 안 나온다 / 시각이 1초 밀려도 옛 시각 그대로', () => {
        for (const t of Object.values(SETS)) {
            const data = [L(94, t.z), L(100, t.A), L(110, t.C), L(114, t.D)], said = [H(94, t.z), H(100, t.A), H(105, t.N), H(110.9, t.C), H(114, t.D)];
            for (const end of [110, 110.4, 112]) only(data, said, { start: 102.5, end }, { start: 93.5, end: 121 }, [t.N]);
        }
    });
    it('새 말이 뒤 문장과 마침표 없이 한 줄로 붙어 들림: 뒤 문장의 첫 낱말 앞에서 갈라 같은 말이 두 번 나오지 않는다', () => {
        for (const t of Object.values(SETS)) {
            const data = [L(94, t.z), L(100, t.A), L(110, t.C), L(114, t.D)], n = t.N.replace('.', '');
            for (const [glue, c] of [[',', t.C], ['', t.C], ['', t.C.toLowerCase()]]) only(data, [H(94, t.z), H(100, t.A), HW(108, `${n}${glue} ${c}`), H(114, t.D)], { start: 102.5, end: 110 }, { start: 93.5, end: 121 }, [n + glue]);
        }
    });
    it('붙어 들렸는데 뒤 문장의 앞부분까지 다르게 들려 어디서 갈리는지 모르면 바꾸지 않고 안내한다', () => {
        const t = SETS.영어, data = [L(94, t.z), L(100, t.A), L(110, 'Then the winter came early that year.'), L(114, t.D)];
        expect(swap(data, [H(94, t.z), H(100, t.A), HW(108, 'Nobody believed him at all when a winter came early that year.'), H(114, t.D)], { start: 102.5, end: 110 }, { start: 93.5, end: 121 })).toMatchObject({ old: null, stuck: true });
    });
    it('뒤 문장의 앞이 잘려 있고 빠진 말이 그 안에 있으면 그 문장을 통째로 바꾼다(창에 둘 다 보인다)', () => {
        for (const [cut, whole] of [['winter came early that year.', 'Nobody believed him when winter came early that year.'], ['đi làm về rất muộn.', 'Hôm nay bố lại đi làm về rất muộn.']]) {
            const data = [L(100, 'My father bought it.'), L(110, cut), L(114, 'So we sold it.')];
            const r = swap(data, [H(100, 'My father bought it.'), HW(108.5, whole), H(114, 'So we sold it.')], { start: 102.5, end: 110 }, { start: 93.5, end: 121 });
            expect([r.old, r.fresh]).toEqual([[cut], [whole]]);
            kept(r, data[0], data[2]);
        }
    });
    it('뒤 문장이 여러 줄이고 모두 다르게 들려도 하나도 안 바뀐다', () => {
        for (const t of Object.values(SETS)) {
            const data = [L(100, t.A), L(110, t.C), L(112.5, t.z), L(115, t.D)], odd = (s) => s.replace(/\S+/, 'Zoka');
            only(data, [H(100, t.A), H(105, t.N), H(110.2, odd(t.C)), H(112.6, odd(t.z)), H(115.1, odd(t.D))], { start: 102.5, end: 110.4 }, { start: 93.5, end: 121 }, [t.N]);
        }
    });
    it('빈 곳이 대본 맨 끝: 뒤 문장이 없어도 빠진 말만 들어가고, 끝 문장이 다르게 들려도 그대로다', () => {
        for (const t of Object.values(SETS)) {
            only([L(94, t.z), L(100, t.A)], [H(94, t.z), H(100, t.A2), H(105, t.N)], { start: 102.5, end: 108 }, { start: 93.5, end: 109 }, [t.N]);
            only([L(100, t.A), L(110, t.C)], [H(100, t.A), H(105, t.N), H(110.3, t.C2)], { start: 102.5, end: 110 }, { start: 93.5, end: 112 }, [t.N]);
        }
    });
    it('짧고 비슷한 딴말이 다른 때에 들렸으면 뒤 문장으로 치지 않는다(vnar 1396.8 "Cũng không phải." ↔ 2.4초 앞의 "Không phải.")', () => {
        const data = [L(1391.9, 'Nếu là nó đến bệnh viện có khi nào.'), L(1396.8, 'Cũng không phải.'), L(1399.4, 'Là cả hai họ.')];
        const r = swap(data, [H(1391.9, data[0].text), H(1394.4, 'Không phải.'), H(1395, 'Là Vãn Tình.'), H(1399.5, 'Là cả hai họ.')], { start: 1394.4, end: 1396.8 }, { start: 1385.4, end: 1405.8 });
        kept(r, ...data);
    });
    it('앞부분이 같은 짧은 새 말이 뒤 문장과 헷갈려도 새 말만 들어간다(eblack 320.2 "A piece of what?"이 두 번 적히던 예)', () => {
        const data = [L(318.2, 'A wee piece?'), L(319.6, 'A wee piece.'), L(320.6, 'A piece of what?'), L(321.4, 'Piece of piece and cheese.')];
        const said = [H(318.5, 'A wee piece?'), H(319.9, 'Talen23 wee piece.'), H(320.5, 'A piece.'), H(321, 'A piece of what?'), H(321.8, 'Piece of piece and cheese.')];
        only(data, said, { start: 320.2, end: 320.6 }, { start: 311.2, end: 329.6 }, ['A piece.']);
    });
    it('옛 문장으로 친 말이 많이 다르면 "새로 찾은 말이 없다"고 하지 않고 안내한다(vhue 563.4 "Mần răng là làm thế nào?")', () => {
        const data = [L(557.2, 'Bài này mần răng.'), L(558.9, 'Bài này mần răng à?'), L(560.7, 'Mình không biết.'), L(561.9, 'Mần răng nghĩa là gì nhỉ?'), L(566.6, 'À mần răng có nghĩa là thế nào?'), L(568.9, 'Tức'), L(569.9, 'tức là Mần răng là làm, mần là làm.')];
        const said = [H(556.8, data[0].text), H(558.6, data[1].text), H(563.2, 'Mần răng là làm thế nào?'), H(566.3, data[4].text), H(568.6, 'Tức'), H(569.6, data[6].text)];
        expect(swap(data, said, { start: 563.4, end: 565.7 }, { start: 554.4, end: 574.7 })).toMatchObject({ old: null, stuck: true });
    });
    it('새 말의 끝 낱말이 뒤 문장의 낱말과 우연히 이어져도 새 말을 놓치지 않는다(vparty 2341.2 "…over to you." + "What are you…")', () => {
        const data = [L(2337.9, 'So awesome.'), L(2342.2, 'What are you what are you looking forward to?'), L(2343.7, "Going after that, that's a those are big shoes to fill.")];
        only(data, [H(2337.8, 'So awesome.'), H(2341, 'Manisha, over to you.'), H(2342.1, 'What are yxu what axe you looking forward to?'), H(2343.6, data[2].text)], { start: 2341.2, end: 2342.2 }, { start: 2332.2, end: 2351.2 }, ['Manisha, over to you.']);
    });
    it('뒤 문장이 안 들리고 새 말이 그 문장과 닮았으면, 들은 뒤 문장이 새 말로 한 번 더 적히지 않는다(efilm 3181 "We need you.")', () => {
        const data = [L(3177, "I'm making more money this week."), L(3181, 'We need you.'), L(3183.2, "Now you're not home because of this company.")];
        const r = swap(data, [H(3179.6, "We don't need the money."), H(3181.2, 'We neex you.'), H(3183.4, data[2].text)], { start: 3179.1, end: 3181 }, { start: 3170.1, end: 3190 });
        kept(r, ...data);
        expect(r.texts.filter(t => /^We nee. you/.test(t))).toHaveLength(1);
    });
});

describe('들린 대로 다 넣거나, 못 넣으면 알린다(2027-01-02 검토에서 나온 두 가지)', () => {
    /** 낱말마다 d초씩 말한 줄 */
    const HD = (seconds, text, d = 0.2) => { const w = text.split(' '); return { seconds, text, spans: w.map((_, n) => [seconds + n * d, seconds + n * d + d * 0.9]), wordEnd: seconds + w.length * d }; };
    it('바로 뒤에서 끝말을 되풀이하면 그 말만 들어가고 옛 문장이 두 번 적히지 않는다(vnar 3500 "Đây là ai? / Là ai?")', () => {
        const data = [L(3499.26, 'Anh dẫn em đi gặp chị ấy.'), L(3509.74, 'Đây là ai?'), L(3511.84, 'Anh hai.'), L(3513.8, 'Chẳng phải anh nói dẫn em đến gặp Tri Dao sao?')];
        const said = [HD(3496.74, 'Trễ không sao, em đừng kích động, anh dẫn em đi gặp chị ấy.'), HD(3509.74, 'Đây là ai?'), HD(3510.34, 'Là ai?'), HD(3511.7, 'Anh hai.'), HD(3512.82, 'Hai anh em, anh không phải nói dẫn em đi')];
        for (const end of [3509.74, 3510.4, 3510.9]) {
            const r = swap(data, said, { start: 3500.06, end }, { start: 3491.06, end: end + 9 });
            kept(r, ...data);
            expect(r.texts.filter(t => t === 'Đây là ai?')).toHaveLength(1);
            expect([r.old, r.fresh]).toEqual([[], ['Là ai?']]);
        }
        const en = [L(12, 'We went home early.'), L(20, 'Who is this guy?'), L(25, 'Come with me now.')];
        const r = swap(en, [HD(12, en[0].text), HD(20, 'Who is this guy?'), HD(20.9, 'This guy?'), HD(25, en[2].text)], { start: 15, end: 20 }, { start: 6, end: 29 });
        kept(r, ...en);
        expect([r.old, r.fresh]).toEqual([[], ['This guy?']]);
    });
    it('앞 문장의 끝이 덜 들려도 바로 뒤의 짧은 빠진 문장이 앞 문장에 딸려 없어지지 않는다(esub 300 "The other impact is noise.")', () => {
        const data = [L(92, 'As we add reverberation in a room, that word becomes harder to understand.'), L(97.6, 'Please allow all passengers out of the train.'), L(107.2, 'Please allow all passengers out of the train.')];
        const r = swap(data, [HD(92, data[0].text, 0.25), HD(97.6, 'Please allow all passengers', 0.25), HD(100.1, 'The other impact is noise.', 0.25), HD(101.9, 'A little bit of noise is okay, but the more noise you have, the more difficult that becomes.'), HD(107.2, data[2].text, 0.25)], { start: 100.1, end: 106.9 }, { start: 91.1, end: 115.9 });
        kept(r, ...data);
        expect(r.fresh).toEqual(['The other impact is noise.', 'A little bit of noise is okay, but the more noise you have, the more difficult that becomes.']);
    });
    it('노란 줄보다 0.4초 일찍 들린 짧은 말도 창에 나온다(vnar 7078 "Không hoàn toàn.")', () => {
        const data = [L(69.9, 'Trở về Hổ Cứu tiếp tục làm việc.'), L(76.5, 'Vậy cô coi chương trình này là quảng cáo của Hổ Cứu?'), L(81.7, 'Nhưng suy cho cùng, thứ Hổ Cứu muốn là niềm tin, không phải lưu lượng.')];
        const r = swap(data, [HD(69.9, data[0].text), HD(76.1, data[1].text, 0.15), HD(78.1, 'Không hoàn toàn.', 0.13), HD(78.8, 'Nó giúp nhiều người nhìn thấy tôi, cũng nhìn thấy Hổ Cứu.'), HD(81.4, 'Deli36 deli39 cho cùng, thứ Hổ Cứu muốn là niềm tin, không phải lưu lượng.')], { start: 78.5, end: 81.7 }, { start: 69.5, end: 90.7 });
        kept(r, ...data);
        expect(r.fresh).toEqual(['Không hoàn toàn.', 'Nó giúp nhiều người nhìn thấy tôi, cũng nhìn thấy Hổ Cứu.']);
    });
    it('들린 말을 넣지 못하면 나머지만 넣지 않고 안내한다 — 노란 줄이 남는다(efilm 2262 "Taxi!", vnar 2233 "Sao vậy?")', () => {
        for (const [data, said, note] of [
            [[L(2260.7, "That's it."), L(2261, 'Get taxi.'), L(2266.5, 'Now give me the keys.')], [HD(2260.7, "That's it."), HD(2261.4, 'Get taxx.'), HD(2263, 'Taxi!'), HD(2264.9, "That's cell phone."), HD(2266.5, 'Now give me the keys.')], { start: 2262.8, end: 2266.5 }],
            [[L(2227.9, 'Đời thế này tôi không muốn ở thêm một giây.'), L(2230.9, 'Nơi này sao vậy?'), L(2237.3, 'Họ đang mắng chị là hổ.')], [HD(2227.9, 'Đời thế này tôi không muốn ở thêm một giây.'), HD(2230.9, 'Nơi này sxo vậy?'), HD(2233.9, 'Sao vậy?'), HD(2234.3, 'Chị không nhận ra sao?'), HD(2237.3, 'Họ đang mắng chị là hổ.')], { start: 2233.9, end: 2237.3 }],
        ]) {
            const r = swap(data, said, note, { start: note.start - 9, end: note.end + 9 });
            kept(r, ...data);
            expect(r.stuck || r.fresh?.some(t => t === said[2].text)).toBe(true);
        }
    });
    it('소리 첫머리에 걸린 앞 문장 꼬리는 못 보인 말로 치지 않는다(efilm 1048 "babe?")', () => {
        const data = [L(1036, 'Who is it now, babe?'), L(1046.2, "I'm not even sure if I have the right address."), L(1050.6, 'We spent a semester abroad together at Oxford.')];
        const r = swap(data, [HD(1048.1, 'babe?'), HD(1048.2, "I'm looking for an old friend, Lynn Bisset."), HD(1050.7, data[2].text)], { start: 1048.2, end: 1050.6 }, { start: 1039.2, end: 1059.6 });
        kept(r, ...data);
        expect(r.fresh).toEqual(["I'm looking for an old friend, Lynn Bisset."]);
    });
    it('안 나온 옛 문장이 곁에 있어도 일찍 들린 짧은 말이 말없이 빠지지 않는다', () => {
        const data = [L(93, 'Uncle Joe drove the truck.'), L(97, 'It was raining hard.'), L(106, 'So we sold it.')];
        const r = swap(data, [HD(93, data[0].text), HD(100.1, 'Same here.', 0.15), HD(101, 'Nobody believed him at all.'), HD(106, data[2].text)], { start: 100.5, end: 105.5 }, { start: 91.5, end: 114.5 });
        kept(r, ...data);
        expect(r.fresh).toEqual(['Same here.', 'Nobody believed him at all.']);
    });
});

describe('문장의 일부만 다시 들렸을 때', () => {
    it('긴 문장의 앞 절반이 안 들리고 뒤만 들리면, 옛 문장을 남기고 들린 뒷부분은 넣지 않는다', () => {
        const data = [L(579.2, "See above the urinals, while you're doing your business, you read this and tell me you'll never need anything like it."), L(600.9, "You're back.")];
        const r = swap(data, [H(583.2, "You read this and tell me you'll never read anything like it."), H(589.7, 'Scots and Irish and English.'), H(600.8, "You're back.")], { start: 586.7, end: 601 }, { start: 577.7, end: 610 });
        expect(r.texts).toEqual([data[0].text, 'Scots and Irish and English.', "You're back."]);
        kept(r, data[0]);
    });
    it('같은 시각으로 묶인 문장 가운데 하나만 안 나오면 시각으로 가를 수 없어 지우지 않는다', () => {
        const data = [L(90, 'Zoka mivu talen ropi.'), L(100, 'Hanu keto velim dosa.'), L(100, 'Gabu nolde tirsa wemik.'), L(110, 'Pari luno bexa wopel.')];
        const r = swap(data, [H(90, 'Zoka mivu talen ropi.'), H(100, 'Hanu keto velim dosa sibu rolan.'), H(110, 'Pari luno bexa wopel.')], { start: 101, end: 109 }, { start: 92, end: 118 });
        expect(r.texts).toContain('Gabu nolde tirsa wemik.');
    });
});

describe('새로 들린 문장은 남겨 둔 옛 문장을 앞지르지 않는다(낱말 하나가 다른 문장과 우연히 같아도)', () => {
    /** 새 문장이 kept 뒤에 오고, 들은 시각에서 1초 넘게 밀리지 않는다 */
    const inOrder = (data, heard, note, old, said) => {
        const r = swap(data, heard, note, { start: note.start - 9, end: note.end + 9 });
        kept(r, old);
        const line = r.data.find(d => d.text === said.text);
        expect(line).toBeTruthy();
        expect(r.data.indexOf(line)).toBeGreaterThan(r.data.indexOf(old));
        expect(Math.abs(line.seconds - said.seconds)).toBeLessThan(1);
    };
    it('베트남어 vnar 6588.9: "xem" 하나가 같은 앞 문장 곁으로 당겨지지 않는다', () => {
        const act = 'Nếu tôi diễn kịch sẽ để nó lật bụng cho các vị xem.', old = L(6587.2, 'Trên bụng có vết thương không?'), said = H(6588.9, 'Mọi người tự xem.');
        inOrder([L(6582, 'Cô Lâm có phải cô đang diễn kịch không?'), L(6583.6, 'Diễn kịch.'), L(6584.9, act), old, L(6589.9, 'Thật sự không có vết thương.')],
            [H(6582.3, 'Cô Lâm có phải cô đang diễn kịch không?'), H(6585.1, act), said, H(6590.2, 'Thật sự không có vết thương.')], { start: 6588.5, end: 6589.9 }, old, said);
    });
    it('영어 espeak 1600.5: "Step number one…"을 "step number two…"로 바꾸지 않고, 그 사이 문장 앞으로 넣지도 않는다', () => {
        const fix = 'So uh how can we fix this?', end = "When I reduced the the words to these, then everything I read a previous time, I'm not licensed to say because it's not on the slide.";
        const old = L(1597.86, "That's always distraction."), said = H(1600.52, 'Uh step number two is to get rid of the words.');
        // 들은 낱말의 8할이 같아도 5초 넘게 떨어졌고 안 나온 문장이 사이에 있어 첫째 말인지 둘째 말인지 모른다 — 바꾸지 않고 안내한다
        expect(swap([L(1591.06, fix), L(1593.38, 'Step number one is to get rid of the background junk.'), old, L(1603.5, end)],
            [H(1591.6, 'uh how can we fix this?'), said, H(1603.8, end)], { start: 1600.2, end: 1603.3 }, { start: 1591.2, end: 1612.3 })).toMatchObject({ old: null, stuck: true });
    });
    it('베트남어 vhue 566.6: 낱말이 거의 같아도 4초 넘게 떨어졌고 그 사이에 안 나온 문장이 있으면 바꾸지 않는다', () => {
        const data = [L(558.92, 'Bài này mần răng à?'), L(560.72, 'Mình không biết.'), L(561.88, 'Mần răng nghĩa là gì nhỉ?'), L(563.56, 'Mần răng là làm thế nào?'), L(568.92, 'Tức')];
        expect(swap(data, [H(558.86, 'Bài này mần răng à?'), H(560.66, 'Mình không biết.'), H(566.58, 'À mần răng có nghĩa là thế nào?'), H(568.86, 'Tức')], { start: 566.8, end: 568.9 }, { start: 557.8, end: 577.9 })).toMatchObject({ old: null, stuck: true });
    });
});

describe('노란 줄 바로 곁의 한 낱말 문장이 다른 글로 들렸을 때(2027-01-02 "Yeah." → "Yes.")', () => {
    const note = { start: 10, end: 12 }, range = { start: 1, end: 21 };
    const sets = { 영어: ['Yeah.', 'Yes.', 'Can you eat them?', 'We grow them out back.', 'They taste like onions.'], 베트남어: ['Dạ.', 'Vâng.', 'Ăn được không em?', 'Nhà mình trồng ở sau vườn.', 'Vị nó giống hành lắm.'] };
    for (const [lang, [old, said, N, A, Z]] of Object.entries(sets)) {
        it(`${lang}: 빠진 문장만 들어가고 짧은 옛 문장은 그대로다(뒤·앞 어느 쪽이든)`, () => {
            let data = [L(6, A), L(12, old), L(14, Z)];
            let r = swap(data, [HW(6, A), HW(10.2, N), HW(12.3, said), HW(14, Z)], note, range);
            expect(r.texts).toEqual([A, N, old, Z]);
            kept(r, ...data);
            data = [L(6, A), L(9.6, old), L(14, Z)];
            r = swap(data, [HW(6, A), HW(9.7, said), HW(10.4, N), HW(14, Z)], note, range);
            expect(r.texts).toEqual([A, old, N, Z]);
            kept(r, ...data);
        });
        it(`${lang}: 옛 짧은 문장이 제대로 들렸거나 때가 멀면, 다르게 들린 짧은 말은 새 말이다 — 말없이 빠지지 않는다`, () => {
            const data = [L(6, A), L(12, old), L(14, Z)];
            expect(swap(data, [HW(6, A), HW(11.6, said), HW(12, old), HW(14, Z)], note, range).texts).toEqual([A, said, old, Z]);
            const far = swap(data, [HW(6, A), HW(10.5, said), HW(14, Z)], note, range);
            expect(far.stuck || far.texts.includes(said)).toBe(true);
            kept(far, ...data);
        });
    }
});

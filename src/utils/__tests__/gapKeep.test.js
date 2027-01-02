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
    it('영어 espeak 1600.5: "Step number one…"이 "step number two…"로 바뀌면서 그 사이 문장 앞으로 가지 않는다', () => {
        const fix = 'So uh how can we fix this?', end = "When I reduced the the words to these, then everything I read a previous time, I'm not licensed to say because it's not on the slide.";
        const old = L(1597.86, "That's always distraction."), said = H(1600.52, 'Uh step number two is to get rid of the words.');
        inOrder([L(1591.06, fix), L(1593.38, 'Step number one is to get rid of the background junk.'), old, L(1603.5, end)],
            [H(1591.6, 'uh how can we fix this?'), said, H(1603.8, end)], { start: 1600.2, end: 1603.3 }, old, said);
    });
    it('베트남어 vhue 566.6: 낱말이 거의 같아도 4초 넘게 떨어졌고 그 사이에 안 나온 문장이 있으면 바꾸지 않는다', () => {
        const data = [L(558.92, 'Bài này mần răng à?'), L(560.72, 'Mình không biết.'), L(561.88, 'Mần răng nghĩa là gì nhỉ?'), L(563.56, 'Mần răng là làm thế nào?'), L(568.92, 'Tức')];
        expect(swap(data, [H(558.86, 'Bài này mần răng à?'), H(560.66, 'Mình không biết.'), H(566.58, 'À mần răng có nghĩa là thế nào?'), H(568.86, 'Tức')], { start: 566.8, end: 568.9 }, { start: 557.8, end: 577.9 })).toMatchObject({ old: null, stuck: true });
    });
});

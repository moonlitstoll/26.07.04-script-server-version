// 노란 줄 [복구]에서 어디까지 바꿀지(retranscribeChoice.js#gapPlan). 2027-01-01 검토에서 문장이 사라지거나 두 번 적힌 진짜 답을 그대로 박아 둔다.
import { describe, it, expect } from 'vitest';
import { gapPlan } from '../retranscribeChoice';
import { replaceRange } from '../sentenceEdit';
import { wordsToLines } from '../../services/transcribe1';
import { REAL } from './gapRealCases';

const L = (seconds, text) => ({ seconds, text });
const texts = (ls) => ls.map(l => l.text);
const real = (name) => {
    const c = REAL[name];
    const words = c.heard.split(' ').map(x => { const m = /^(.+)@([\d.]+)~([\d.]+)$/.exec(x); return { w: m[1], s: +m[2], e: +m[3] }; });
    return run(c.data.map(([s, t]) => L(s, t)), wordsToLines(words, { fixLead: true }), c.note);
};
const run = (data, heard, note) => {
    const { choice, stuck } = gapPlan(data, heard, note);
    if (!choice) return { stuck, old: null, after: texts(data) };
    const after = replaceRange(data, choice.from, choice.to, choice.fresh).data;
    // 창에 보이는 두 글 = 실제로 빠지고 들어가는 글, 나머지 문장은 그대로 제자리
    const at = choice.old.length ? data.indexOf(choice.old[0]) : data.filter(d => d.seconds < choice.to).length;
    expect(after).toEqual([...data.slice(0, at), ...choice.fresh, ...data.slice(at + choice.old.length)]);
    const shown = (ls) => ls.flatMap(l => l.words.map(w => w.text)).join(' ');
    expect(shown(choice.oldLines)).toBe(texts(choice.old).join(' '));
    expect(shown(choice.newLines)).toBe(texts(choice.fresh).join(' '));
    return { stuck, old: texts(choice.old), fresh: texts(choice.fresh), after: texts(after), hear: choice.hear };
};

describe('진짜 답: 바꿔도 구간 끝 문장이 사라지거나 두 번 적히지 않는다', () => {
    it('efilm 4363.84: 끝 문장이 구간 밖(4381.3초)에 다시 들려도 남는다', () => {
        const r = real('efilm');
        expect(r.old).toEqual(['Another.']); // 끝 문장은 창에도 안 나온다
        expect(r.after).toEqual(['There.', 'In the right place.', 'At the right time.', 'Brother.', "Strike team's moving out.", 'Copy that.', 'I want a status report on the target right now.']);
    });
    it('elong 6231.58: 걸친 문장을 통째로 바꿔 "bottom line…"이 한 번만 적힌다', () => {
        const r = real('elong6231');
        expect(r.old).toHaveLength(1);
        expect(r.fresh).toEqual(['Well, they appeased Hitler because they took so much.', "They did, but there's a now there's a bottom line, you know, which is which is Poland."]);
        expect(r.after.filter(t => t.includes('which is which is Poland'))).toHaveLength(1);
        expect(r.after).toHaveLength(9);
    });
    it('elong 9965.9: 빠진 말이 문장 가운데여도 창에 보인다', () => {
        const r = real('elong9965');
        expect(r.old).toHaveLength(1);
        expect(r.fresh[0]).toContain('great encirclements, like the encirclement of Kiev');
        expect(r.hear.start).toBe(9965.1); // [소리 듣기]는 창에 보이는 문장 처음부터
        expect(r.hear.end).toBeGreaterThan(9974);
    });
    it('eblack 690.08: 들은 소리가 문장 가운데서 끊겼으면 그 문장은 옛 글을 남긴다', () => {
        const r = real('cut');
        expect(r.fresh.at(-1)).toMatch(/straining to understand$/);
        expect(r.after).toContain('And the intonation is genuinely different.');
        expect(r.after.join(' ').match(/the intonation is/g)).toHaveLength(1);
    });
    it('vnar 6395.24·7992.78(베트남어), eblack 944.28·503.3: 이웃 문장과 붙거나 조금 다르게 들렸을 뿐이면 창을 띄우지 않는다', () => {
        for (const k of ['vnar6395', 'vnar7992', 'banging', 'married']) expect([k, real(k).old, real(k).stuck]).toEqual([k, null, false]);
    });
    it('eirish 61.2: 새 말은 들렸는데 안전하게 자를 자리가 없으면 바꾸지 않고 알린다', () => {
        expect(real('stuck')).toMatchObject({ old: null, stuck: true });
    });
});

describe('지어낸 예', () => {
    it('베트남어: 끝 문장이 0.3초 늦고 성조 하나가 달라도 옛 글 그대로 남는다', () => {
        const r = run([L(100, 'Anh đi đâu đấy?'), L(106, 'Em đi chợ ma.'), L(110, 'Rồi em về nhà.')], [L(100, 'Anh đi đâu đấy?'), L(103, 'Đi làm về à?'), L(106.3, 'Em đi chợ má.'), L(110, 'Rồi em về nhà.')], { start: 100.6, end: 106.2 });
        expect(r.after).toEqual(['Anh đi đâu đấy?', 'Đi làm về à?', 'Em đi chợ ma.', 'Rồi em về nhà.']);
    });
    it('베트남어: 새 말이 다음 문장과 쉼표로 붙어 들리면 새 말만 떼어 넣는다 — 다음 문장은 그대로고 두 번 적히지 않는다', () => {
        const r = run([L(100, 'Tao không vào.'), L(108.8, 'Hai ngày rồi.'), L(109.8, 'Chữa đi, tôi muốn xem.'), L(113, 'Được thôi.')], [L(100, 'Tao không vào.'), L(107, 'Mày biết không, hai ngày rồi, chữa đi, tôi muốn xem.'), L(113, 'Được thôi.')], { start: 100.6, end: 109.3 });
        expect(r.old).toEqual([]);
        expect(r.after).toEqual(['Tao không vào.', 'Mày biết không,', 'Hai ngày rồi.', 'Chữa đi, tôi muốn xem.', 'Được thôi.']);
    });
    it('베트남어: 문장 가운데 빠진 말', () => {
        const r = run([L(98, 'Hôm qua em đi chợ với mẹ.'), L(108, 'Rồi em về nhà.')], [L(98, 'Hôm qua em đi chợ với mẹ mua cá và rau.'), L(108, 'Rồi em về nhà.')], { start: 100.5, end: 108.3 });
        expect(r.after).toEqual(['Hôm qua em đi chợ với mẹ mua cá và rau.', 'Rồi em về nhà.']);
    });
    it('표시 바로 곁(0.5초 안): 말이 늘었으면 보여 주고, 이름이 다르게 들린 것뿐이면 띄우지 않는다', () => {
        const data = [L(10, 'Zoka mivu talen ropi.'), L(14, 'Hanu keto velim dosa.')], note = { start: 12.4, end: 14.3 };
        const said = (text) => [L(10, text), L(14, 'Hanu keto velim dosa.')];
        expect(run(data, said('Zoka mivu talen sibu feku.'), note)).toMatchObject({ old: null, stuck: false }); // ropi → sibu feku
        expect(run(data, said('Zoka mivu talen ropi sibu feku.'), note).fresh).toEqual(['Zoka mivu talen ropi sibu feku.']);
    });
    it("붙임표만 다른 말('24-hour' = '24 hour')은 새로 찾은 말이 아니다", () => {
        expect(run([L(10, 'Landed in 24-hour period, mivu.'), L(20, 'It is phenomenal.')], [L(10, 'Landed in 24 hour period.'), L(20, 'It is phenomenal.')], { start: 10, end: 20.4 })).toMatchObject({ old: null, stuck: false });
    });
    it('앞 문장이 늦게 찍혀 새 말과 한 문장으로 들리면 앞 문장까지 함께 바꾼다(들은 글만 통째로 넣으면 두 번 적힌다)', () => {
        const r = run([L(90, 'Zoka mivu talen.'), L(100, 'Hanu keto velim dosa.')], [L(93, 'Zoka mivu talen sibu rolan.'), L(100, 'Hanu keto velim dosa.')], { start: 94, end: 100.3 });
        expect(r.after).toEqual(['Zoka mivu talen sibu rolan.', 'Hanu keto velim dosa.']);
    });
    it('앞뒤가 안 맞고 말이 쉬지 않고 이어지면 바꾸지 않는다', () => {
        const data = [L(90, 'Zoka mivu talen ropi.'), L(92, 'Hanu keto velim dosa.'), L(94, 'Gabu nolde tirsa wemik.'), L(96, 'Pari luno bexa wopel girat.')];
        expect(run(data, [L(91, 'Sibu rolan feku mida.'), L(93, 'Ruta osan deli pelo.'), L(95, 'Nemi kadu.')], { start: 92.5, end: 94.6 })).toMatchObject({ old: null, stuck: true });
    });
    it('긴 침묵 앞의 끝 문장: 끝 낱말이 다르게 들리거나 말이 잘렸어도 옛 글을 남기고 빠진 말만 넣는다', () => {
        const data = [L(100, 'Zoka mivu talen ropi.'), L(104, 'Gabu nolde tirsa wemik.'), L(200, 'Bexa.')], note = { start: 101.5, end: 104.4 };
        const said = (tail) => [L(100, 'Zoka mivu talen ropi.'), L(102.5, 'Sibu rolan.'), L(104, tail)];
        const out = (tail, range) => { const p = gapPlan(data, said(tail), note, range); return p.choice ? texts(p.choice.fresh) : p.stuck; };
        expect(out('Gabu nolde tirsa wemika.', { start: 92.5, end: 113.4 })).toEqual(['Sibu rolan.']);
        expect(out('Gabu nolde tirsa wemika.')).toEqual(['Sibu rolan.']);
        expect(out('Gabu nolde', { start: 92.5, end: 113.4 })).toEqual(['Sibu rolan.']);
    });
});

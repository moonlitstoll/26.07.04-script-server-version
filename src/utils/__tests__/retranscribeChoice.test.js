// 다시 전사 뒤 옛 글·새 글 보고 고르기 (2026-12-13 사용자 결정). 예문은 시험(report-2.md)의 실제 좋아진 예·나빠진 예다.
// 지키는 것: ①다른 곳(노란 글자)을 단어째 짚는다 ②처음엔 지금 글이 골라져 있고, 고르지 않은 묶음은 넣지 않는다
// ③글자가 사실상 같으면 묻지 않는다 ④훅이 바로 바꾸지 않고 창의 답을 기다린다 ⑤창은 그냥 닫으면 지금 글.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { wordDiff, sameWords, choiceItems, pickedBlocks, gapChoice } from '../retranscribeChoice';
import { RetranscribeChoiceDialog, GapChoiceDialog } from '../../components/SentenceEditDialogs';

const marked = (ws) => ws.filter(w => w.diff).map(w => w.text);
const line = (seconds, text, extra = {}) => ({ seconds, endSeconds: seconds + 2, text, ...extra });

describe('다른 곳 짚기', () => {
    it('좋아진 예: Con bé đang khanh này → Cũng biết đan khăn này', () => {
        const d = wordDiff('Con bé đang khanh này.', 'Cũng biết đan khăn này.');
        expect(marked(d.old)).toEqual(['Con', 'bé', 'đang', 'khanh']);
        expect(marked(d.new)).toEqual(['Cũng', 'biết', 'đan', 'khăn']);
    });
    it('나빠진 예: 문장부호·대소문자만 다른 단어는 같은 말', () => {
        const d = wordDiff('Mày giở người à?', 'Úi giời, người à?');
        expect(marked(d.old)).toEqual(['Mày', 'giở']);
        expect(marked(d.new)).toEqual(['Úi', 'giời,']);
    });
    it('부호만 다르면 같은 글', () => {
        expect(sameWords('Dạ, vâng.', 'dạ vâng')).toBe(true);
        expect(sameWords('Dạ vâng.', 'Dạ vâng ạ.')).toBe(false);
    });
});

describe('창에 줄 항목과 고른 결과', () => {
    const blocks = [
        { old: [line(359.08, 'Con bé đang khanh này.', { translation: '저 아이가 지금 칭얼거리네.' })], fresh: [line(359.1, 'Cũng biết đan khăn này.')], start: 359.08, end: 361.5 },
        { old: [line(113.58, 'Dạ vâng.')], fresh: [line(113.55, 'Dạ, vâng!')], start: 113.58, end: 115 },
        { old: [line(120, 'Mày giở người à?')], fresh: [line(120.1, 'Úi giời,'), line(121, 'người à?')], start: 120, end: 122.5 },
    ];
    it('글자가 사실상 같은 묶음은 묻지 않고, 나머지는 옛·새 글과 시각·옛 번역·듣기 구간을 준다', () => {
        const items = choiceItems(blocks, 600);
        expect(items.map(i => i.block)).toEqual([0, 2]);
        expect(items[0]).toMatchObject({ oldText: 'Con bé đang khanh này.', newText: 'Cũng biết đan khăn này.', oldStart: 359.08, newStart: 359.1, oldTranslation: '저 아이가 지금 칭얼거리네.', start: 359.08, end: 361.5 });
        expect(items[1].newText).toBe('Úi giời, người à?'); // 새 글이 두 줄이면 이어서 보여 준다
        expect(items[1].end).toBe(123);
    });
    it('고르지 않은 묶음(기본 = 지금 글)은 넣지 않는다', () => {
        expect(pickedBlocks(blocks, {})).toEqual([]);
        expect(pickedBlocks(blocks, { 0: 'old', 2: 'new' })).toEqual([blocks[2]]);
        expect(pickedBlocks(blocks, null)).toEqual([]);
    });
});

describe('고르기 창 (서버 그리기로 첫 모습 확인)', () => {
    const items = choiceItems([{ old: [line(359.08, 'Con bé đang khanh này.')], fresh: [line(359.1, 'Cũng biết đan khăn này.')], start: 359.08, end: 361.5 }]);
    const html = renderToStaticMarkup(createElement(RetranscribeChoiceDialog, { items, mediaUrl: 'blob:x', playbackRate: 1, onPausePlayer: () => {}, onDone: () => {} }));
    it('처음엔 지금 글이 골라져 있고 버튼은 "지금 글 그대로 두기"', () => {
        expect(html).toContain('어느 글로 할까요?');
        expect(html).toContain('노란 글자가 서로 다른 곳이에요');
        const radios = [...html.matchAll(/role="radio" aria-checked="(true|false)"[^>]*>[\s\S]*?font-bold text-sm[^>]*>([^<]+)</g)].map(m => [m[2], m[1]]);
        expect(radios).toEqual([['지금 글', 'true'], ['새로 들은 글', 'false']]);
        expect(html).toContain('지금 글 그대로 두기');
        expect(html).not.toContain('새 글로 바꾸기');
    });
    it('다른 곳은 노란 표시(mark), 이 부분 듣기 버튼이 있다', () => {
        expect(html).toContain('<mark');
        expect(html).toMatch(/<mark[^>]*>khanh<\/mark>/);
        expect(html).toContain('이 부분 듣기');
    });
});

describe('배선 (소스 단정 — 훅·App은 브라우저 의존)', () => {
    const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
    const hook = read('../../hooks/useMediaAnalysis.js');
    const app = read('../../App.jsx');
    const dialogs = read('../../components/SentenceEditDialogs.jsx');
    it('문장 다시 전사는 창의 답을 기다린 뒤 고른 묶음만 넣는다', () => {
        const body = hook.slice(hook.indexOf('const retranscribeSentences'), hook.indexOf('const reanalyzeSentences'));
        expect(body).toMatch(/await chooseRetranscribe\(\{ fileId, items \}\)/);
        expect(body).toMatch(/chosen = pickedBlocks\(mergeBlocks, picks\)/);
        expect(body).toMatch(/replaceLines\(before, chosen\)/);
        expect(body).not.toMatch(/replaceLines\(before, mergeBlocks\)/);
        expect(body.indexOf('await chooseRetranscribe')).toBeLessThan(body.indexOf('replaceLines(before, chosen)'));
    });
    it('App이 창을 훅에 넘기고, 확인창 문구가 "전과 후를 보여 드려요"', () => {
        expect(app).toMatch(/chooseRetranscribe,\r?\n\s*\}\);/);
        expect(app).toContain("message: '이 문장만 다시 들을까요? 다 들으면 전과 후를 보여 드려요.'");
        expect(app).toMatch(/<RetranscribeChoiceDialog[\s\S]*?onDone=\{\(picks\) => \{ retxChoice\.resolve\(picks\); setRetxChoice\(null\); \}\}/);
    });
    it('창을 그냥 닫으면(바깥·Esc) 전부 지금 글', () => {
        const body = dialogs.slice(dialogs.indexOf('export function RetranscribeChoiceDialog'));
        expect(body).toMatch(/const keepAll = \(\) => finish\(\{\}\);/);
        expect(body).toMatch(/onClose=\{keepAll\}/);
        expect(body).toMatch(/items\.map\(it => \[it\.block, 'old'\]\)/);
    });
});

// 노란 줄 [복구]의 견줄 구간(2027-01-01). 훅까지 이은 시험은 services/__tests__/gapRestore.test.jsx. 낱말은 지어낸 것이다
describe('gapChoice — 노란 줄 구간의 지금 대본 ↔ 다시 들은 글', () => {
    const L = (seconds, text, translation = '') => ({ seconds, text, translation });
    const data = [L(10, 'Zoka mivu talen ropi.', '가'), L(20, 'Hanu keto.', '나'), L(26, 'Gabu nolde tirsa.', '다'), L(30, 'Pari luno bexa wopel.', '라')];
    const note = { start: 20.4, end: 28 };
    const show = (c) => c && { old: c.old.map(l => l.text), fresh: c.fresh.map(l => [l.seconds, l.text]) };
    it('앞 문장에 쉼표로 붙어 들린 새 말만 떼어 보여 준다(옛 문장은 창에도 안 나온다)', () => {
        const c = gapChoice(data, [L(10, 'Zoka sibu.'), L(20, 'Hanu keto, sibu rolan.'), L(26.1, 'Gabu nolde tirsa.'), L(30, 'Pari feku.')], note);
        expect(show(c)).toEqual({ old: [], fresh: [[21, 'sibu rolan.']] });
        expect(marked(c.newLines[0].words)).toEqual(['sibu', 'rolan.']);
    });
    it('문장 안에 빠진 말이 있으면 그 문장만 견준다(옛 번역도 보인다)', () => {
        const c = gapChoice(data, [L(20, 'Hanu sibu rolan feku keto.'), L(26.1, 'Gabu nolde tirsa.')], note);
        expect(show(c)).toEqual({ old: ['Hanu keto.'], fresh: [[20, 'Hanu sibu rolan feku keto.']] });
        expect(c.oldLines.map(l => l.sub)).toEqual(['나']);
        expect(marked(c.newLines[0].words)).toEqual(['sibu', 'rolan', 'feku']);
    });
    it('새로 나온 말이 없으면 null: 같은 글, 말이 줄기만 한 글, 구간 밖만 다른 글', () => {
        expect(gapChoice(data, [L(20, 'hanu keto'), L(26, 'Gabu nolde tirsa!')], note)).toBeNull();
        expect(gapChoice(data, [L(26, 'Gabu nolde —')], note)).toBeNull();
        expect(gapChoice(data, [L(12, 'Sibu rolan.'), L(20, 'Hanu keto.'), L(26, 'Gabu nolde tirsa.'), L(29, 'Feku mida.')], note)).toBeNull();
        expect(gapChoice(data, [], note)).toBeNull();
    });
    it('시각만 밀려 들어온 이웃 문장은 뺀다(두 번 적히지 않게). 같은 말을 정말 또 한 것은 둔다', () => {
        const late = [L(9, 'x'), L(19, 'Nolde wemik dosa velim.'), ...data.slice(1).map(d => ({ ...d, seconds: d.seconds + 1.5 }))];
        const c = gapChoice(late, [L(20.2, 'Dosa velim.'), L(21.5, 'Hanu keto sibu.'), L(27.4, 'Gabu nolde tirsa.'), L(27.9, 'Pari luno.')], { start: 20.4, end: 28.4 });
        expect(show(c)).toEqual({ old: [], fresh: [[27.9, 'Pari luno.']] }); // 다음 문장(31.5초)보다 한참 앞 = 또 한 말
        expect(show(gapChoice(data, [L(20, 'Hanu keto.'), L(23, 'Zoka mivu talen.'), L(26, 'Gabu nolde tirsa.')], note))).toEqual({ old: [], fresh: [[23, 'Zoka mivu talen.']] });
        expect(show(gapChoice(data, [L(20, 'Hanu keto.'), L(26, 'Gabu nolde tirsa.'), L(27.9, 'Gabu nolde.')], note))).toEqual({ old: [], fresh: [[27.9, 'Gabu nolde.']] });
        expect(gapChoice([...data.slice(0, 3), L(28.6, 'Pari luno bexa.')], [L(20, 'Hanu keto.'), L(26, 'Gabu nolde tirsa.'), L(27.8, 'Pari luno bexa.')], note)).toBeNull();
    });
    it('구간 끝 문장이 밖에 찍혔어도(2초 넘게도) 옛 문장은 그대로고 새 말만 그 앞에 들어간다', () => {
        const c = gapChoice(data, [L(19.6, 'Hanu keto.'), L(23, 'Sibu rolan feku.'), L(28.3, 'Gabu nolde tirsa.')], { start: 20.4, end: 28 });
        expect(show(c)).toEqual({ old: [], fresh: [[23, 'Sibu rolan feku.']] });
        const d = gapChoice(data, [L(19.6, 'Hanu keto.'), L(23, 'Sibu rolan feku.'), L(27, 'Gabu nolde tirsa.')], { start: 20.4, end: 26.5 });
        expect(show(d)).toEqual({ old: [], fresh: [[23, 'Sibu rolan feku.']] });
        // 새 말이 남는 다음 문장보다 늦게 찍혔으면 그 앞으로 당긴다 — 안 그러면 순서가 바뀐다
        const e = gapChoice(data, [L(20, 'Hanu keto.'), L(26.5, 'Sibu rolan feku.'), L(27.2, 'Gabu nolde tirsa.'), L(30.9, 'Pari luno bexa wopel.')], note);
        expect(show(e)).toEqual({ old: [], fresh: [[25.95, 'Sibu rolan feku.']] });
        expect(e.fresh[0].timestamp).toBe('00:25.95');
    });
    it('창: 지금 대본이 위, 다시 들은 글이 아래, 단추 둘과 소리 듣기', () => {
        const c = gapChoice(data, [L(20, 'Hanu keto sibu.'), L(26, 'Gabu nolde tirsa.')], note);
        const html = renderToStaticMarkup(createElement(GapChoiceDialog, { ...c, preview: { available: true, playing: null }, sound: { name: 1, start: 18, end: 30 }, onDone: () => {} }));
        for (const t of ['어느 글로 할까요?', '노란 글자가 서로 다른 곳이에요', '소리 듣기', '그대로 두기', '다시 들은 글로<br/>바꾸기', '번역은 이 글로 바꾸면 새로 만들어요']) expect(html).toContain(t);
        expect(html.indexOf('지금 대본')).toBeLessThan(html.indexOf('다시 들은 글'));
        expect([...html.matchAll(/<mark[^>]*>([^<]+)</g)].map(m => m[1])).toEqual(['sibu.']);
    });
});

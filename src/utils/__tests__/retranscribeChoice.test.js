// 다시 전사 뒤 옛 글·새 글 보고 고르기 (2026-12-13 사용자 결정). 예문은 시험(report-2.md)의 실제 좋아진 예·나빠진 예다.
// 지키는 것: ①다른 곳(노란 글자)을 단어째 짚는다 ②처음엔 지금 글이 골라져 있고, 고르지 않은 묶음은 넣지 않는다
// ③글자가 사실상 같으면 묻지 않는다 ④훅이 바로 바꾸지 않고 창의 답을 기다린다 ⑤창은 그냥 닫으면 지금 글.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { wordDiff, sameWords, choiceItems, pickedBlocks } from '../retranscribeChoice';
import { RetranscribeChoiceDialog } from '../../components/SentenceEditDialogs';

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

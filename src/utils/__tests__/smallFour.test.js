// 휴대폰 확인(2026-12-13) 뒤 고친 작은 것 4개. 예문은 그 확인에서 실제로 본 문장이다.
// ①잡음 경고(utils/noiseWarning.js) ②⚡ 칸 뜻 가리기(suspectGloss#maskSuspectFlash)
// ③숫자 병기·띄어쓰기만 다르면 고르기 창 안 띄움(retranscribeChoice#sameWords) ④고르기 창 맨 위 테두리 잘림.
import { describe, it, expect, beforeEach } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { noiseWarningOf, hasListenMark } from '../noiseWarning';
import { maskSuspectFlash, SUSPECT_NOTE } from '../suspectGloss';
import { sameWords, wordDiff, choiceItems } from '../retranscribeChoice';
import { RetranscribeChoiceDialog } from '../../components/SentenceEditDialogs';
import { FlashTail } from '../../components/GlossText';

const store = new Map();
globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
};
const { saveCacheEntry, readCacheMeta, dismissCacheNoise } = await import('../cacheUtils');

const listened = (text) => ({ seconds: 1, text, suspectMark: { t: text, w: [], by: ['listen'] } });
const asked = (text) => ({ seconds: 1, text, suspectMark: { t: text, w: ['x'], by: ['ask'] } });
const plain = (text) => ({ seconds: 1, text });

describe('① 말소리가 거의 없는 영상 경고', () => {
    it('잡음 파일: 31문장 전부 두 번 듣기 딱지 → 경고', () => {
        const data = Array.from({ length: 31 }, (_, i) => listened(`Câu ${i}.`));
        expect(noiseWarningOf(data)).toEqual({ marked: 31, total: 31, show: true });
    });
    it('절반 넘게(16/31)면 경고, 딱 절반(2/4)이면 안 띄움', () => {
        const mix = (n, m) => [...Array.from({ length: m }, (_, i) => listened(`a${i}`)), ...Array.from({ length: n - m }, (_, i) => plain(`b${i}`))];
        expect(noiseWarningOf(mix(31, 16)).show).toBe(true);
        expect(noiseWarningOf(mix(31, 15)).show).toBe(false);
        expect(noiseWarningOf(mix(4, 2)).show).toBe(false);
        expect(noiseWarningOf(mix(4, 3)).show).toBe(true);
    });
    it('따로 묻기 딱지만 있거나, 글자를 고쳐 딱지가 풀린 문장은 세지 않는다', () => {
        expect(noiseWarningOf([asked('a'), asked('b'), plain('c')]).show).toBe(false);
        const edited = { ...listened('Cũ.'), text: 'Mới.' };
        expect(hasListenMark(edited)).toBe(false);
        expect(noiseWarningOf([edited, edited, plain('c')]).show).toBe(false);
    });
    it('빈 대본·글자 없는 줄은 세지 않는다', () => {
        expect(noiseWarningOf([]).show).toBe(false);
        expect(noiseWarningOf(null).show).toBe(false);
        expect(noiseWarningOf([listened('a'), plain(''), plain('  ')])).toEqual({ marked: 1, total: 1, show: true });
    });
    describe('[닫기] 저장', () => {
        beforeEach(() => store.clear());
        const FILE = { name: 'spc_mid6.mp3', size: 11, type: 'audio/mpeg' };
        const KEY = 'gemini_analysis_spc_mid6.mp3_11';
        it('닫으면 저장본에 적히고, 대본을 다시 저장해도 남는다(대본 내용은 그대로)', () => {
            const data = [listened('a'), listened('b')];
            saveCacheEntry(FILE, data, 'completed');
            expect(dismissCacheNoise(FILE)).toBe(true);
            expect(readCacheMeta(KEY).noiseDismissed).toBe(true);
            saveCacheEntry(FILE, data, 'completed');
            expect(readCacheMeta(KEY).noiseDismissed).toBe(true);
            expect(JSON.parse(store.get(KEY)).data).toEqual(data);
        });
        it('저장본이 없으면 아무것도 안 한다', () => {
            expect(dismissCacheNoise(FILE)).toBe(false);
            expect(store.size).toBe(0);
        });
    });
});

describe('② ⚡ 칸 뜻도 빨간색으로 (2026-12-16부터 가리지 않음)', () => {
    const tail = ' 〔⚡sờ vắng: 사라지다·행방불명〕';
    const text = (parts) => parts.map(p => p.text).join('');
    it('의심 단어 sờ·vắng이 ⚡ 표현에 나오면 표현과 뜻을 빨간 조각으로 — 글자는 그대로(04:51 "Đi sờ vắng rồi.")', () => {
        const out = maskSuspectFlash(tail, ['sờ', 'vắng']);
        expect(text(out)).toBe(tail);
        expect(out.filter(p => p.type !== 'text')).toEqual([
            { type: 'suspect-word', text: 'sờ vắng' },
            { type: 'suspect-note', text: '사라지다·행방불명' },
        ]);
    });
    it('의심 단어가 두 단어짜리여도, 대소문자가 달라도', () => {
        expect(text(maskSuspectFlash('〔⚡Sờ vắng: 사라지다〕', ['sờ vắng']))).toBe('〔⚡Sờ vắng: 사라지다〕');
    });
    it('⚡ 표현이 의심 단어와 겹치지 않으면, 의심 단어가 없으면, 옛 "⚡실제:"면 그대로(null)', () => {
        expect(maskSuspectFlash(' 〔⚡quẩy: 클럽 가서 놀다〕', ['khanh'])).toBeNull();
        expect(maskSuspectFlash(tail, [])).toBeNull();
        expect(maskSuspectFlash(tail, null)).toBeNull();
        expect(maskSuspectFlash(' 〔⚡실제: 이성에게 관심 표현하다〕', ['sờ'])).toBeNull();
        expect(maskSuspectFlash('', ['sờ'])).toBeNull();
    });
    it('화면: 뜻은 그대로 보이고 빨간색으로 칠한다(안내 문구로 가리지 않음)', () => {
        const html = renderToStaticMarkup(createElement(FlashTail, { text: tail, suspectWords: ['vắng'] }));
        expect(html).not.toContain(SUSPECT_NOTE);
        expect(html).toContain('행방불명');
        expect(html).toContain('text-rose-600');
        const plainHtml = renderToStaticMarkup(createElement(FlashTail, { text: tail, suspectWords: ['khanh'] }));
        expect(plainHtml).toContain('사라지다·행방불명');
    });
});

describe('③ 숫자 병기·띄어쓰기·문장부호만 다르면 같은 글', () => {
    it('"ba" ↔ "ba(3)"만 다르면 같은 글(휴대폰 01:10 "Chị bán cho ba cân cam.")', () => {
        expect(sameWords('Chị bán cho ba cân cam.', 'Chị bán cho ba(3) cân cam.')).toBe(true);
        expect(sameWords('một nghìn đồng', 'một nghìn(1.000) đồng!')).toBe(true);
        expect(sameWords('lúc bảy giờ rưỡi', 'lúc bảy giờ rưỡi (7:30)')).toBe(true);
    });
    it('띄어쓰기만 다르면 같은 글', () => {
        expect(sameWords('cái gì vậy', 'cáigì vậy')).toBe(true);
        expect(sameWords('Ừ ,được', 'Ừ, được.')).toBe(true);
    });
    it('글자가 다르면 다른 글. 글자 괄호 "mét(m)"은 덧말로 보지 않는다', () => {
        expect(sameWords('Chị bán cho ba cân cam.', 'Chị bán cho bốn cân cam.')).toBe(false);
        expect(sameWords('Chị bán cho ba(3) cân cam.', 'Chị bán cho ba(4) cân cam.')).toBe(true); // 숫자 괄호는 아예 보지 않음
        expect(sameWords('năm mét', 'năm mét(m)')).toBe(false);
    });
    it('고르기 창에 올리지 않는다(choiceItems가 뺀다)', () => {
        const blocks = [{ old: [{ seconds: 70.17, endSeconds: 72, text: 'Chị bán cho ba cân cam.' }], fresh: [{ seconds: 69.74, endSeconds: 72, text: 'Chị bán cho ba(3) cân cam.' }] }];
        expect(choiceItems(blocks)).toEqual([]);
    });
    it('다른 곳 때문에 창이 뜨면 숫자 병기 단어는 노란 표시를 안 한다', () => {
        const d = wordDiff('Chị bán cho ba cân cam.', 'Em bán cho ba(3) cân cam.');
        expect(d.new.filter(w => w.diff).map(w => w.text)).toEqual(['Em']);
    });
});

describe('④ 고르기 창 맨 위 테두리', () => {
    it('스크롤 칸 위에 여백(pt-1)을 둬서 고른 칸의 바깥 테두리가 안 잘린다', () => {
        const items = choiceItems([{ old: [{ seconds: 13.8, endSeconds: 16, text: 'Happy birthday, happy chimmot chimmot nha.' }], fresh: [{ seconds: 13.49, endSeconds: 16, text: 'Happy Christmas, happy Christmas nha.' }] }]);
        const html = renderToStaticMarkup(createElement(RetranscribeChoiceDialog, { items, mediaUrl: null, onDone: () => {} }));
        expect(html).toMatch(/class="px-4 pt-1 pb-3 overflow-y-auto/);
        expect(html).toContain('ring-1');
    });
});

// 문장 하나 다시 전사 결과가 두 줄일 때 늦게 찍힌 뒷줄 (2026-12-13 실측, Gara 1화 00:55.60 "Mua. Đứng lại.")
// 다시 받아쓰기(4 Hydrogen)가 "Ấy! Mua! Đứng lại!"(55.45) + "Phải!"(63.95)를 돌려줬다. 정답 대본의 phải는 57.05,
// 원래 문장의 대사 끝은 56.85, 다음 문장은 69.9. 고르기 창은 둘을 한 줄로 이어 보여 줬는데 고르니 "Phải!"가
// 01:03.95에 따로 한 줄로 들어갔다. 그때의 응답 원문은 남아 있지 않아, 두 줄의 절대 시각(55.45·63.95)과 조각 시작
// (다시 전사 창 = 문장 시작 − 2초 = 53.6)으로 같은 모양을 만들어 실제 전사 루프 → 고르기 → 창 → 대본 넣기까지 돌린다.
import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transcribeWithResume, selectWindowSentences } from '../gemini';
import { pullLateLines, selfSpanEnd } from '../../utils/retranscribeTime';
import { choiceItems } from '../../utils/retranscribeChoice';
import { replaceLines } from '../../utils/liveMerge';
import { RetranscribeChoiceDialog } from '../../components/SentenceEditDialogs';

const mmss = (s) => {
    const m = Math.floor(s / 60);
    return `${String(m).padStart(2, '0')}:${(s - m * 60).toFixed(2).padStart(5, '0')}`;
};
const L = (rel, text) => `[${mmss(rel)}] [Người nói] || ${text}\n`;
const fakeModel = (body) => ({
    async generateContentStream() {
        async function* gen() { yield { candidates: [{ finishReason: 'STOP' }], text: () => body }; }
        return { stream: gen(), response: Promise.resolve({}) };
    },
});
const rows = (out) => out.map(m => [Math.round(m.seconds * 100) / 100, m.text]);

// 저장본(after_first.json)의 앞뒤 문장 그대로
const line = (seconds, text, extra = {}) => ({ seconds, s: mmss(seconds), timestamp: mmss(seconds), text, o: text, endSeconds: seconds + 3, ...extra });
const PREV = line(53.8, 'Dạ, chị đợi em một tí.', { speechEnd: 55.15 });
const SELF = line(55.6, 'Mua. Đứng lại.', { speechEnd: 56.85, translation: '사요. 멈춰요.' });
const NEXT = line(69.9, 'Chú bán cho bác cân cam.', { speechEnd: 70.55 });
// useMediaAnalysis#retranscribeSentences가 만드는 창과 같은 값
const W = { selfText: SELF.text, selfEnd: SELF.speechEnd, prevText: PREV.text, nextText: NEXT.text };
const BOUNDS = { blockStart: 55.6, blockEnd: 69.9, winStart: 53.6, winEnd: 72.9, clipStart: 53.6 };

async function retranscribeReal(w = W) {
    const body = L(55.45 - 53.6, 'Ấy! Mua! Đứng lại!') + L(63.95 - 53.6, 'Phải!');
    const all = await transcribeWithResume(fakeModel(body), ['AUDIO', 'PROMPT'], {
        segStart: 53.6, segEnd: 69.85, hardLimit: 645, backoffMs: () => 0, timeouts: { firstChunkMs: 1000, idleMs: 1000 },
    });
    return { all, ...selectWindowSentences(all, w, BOUNDS) };
}

describe('다시 전사 두 줄 — 늦게 찍힌 둘째 줄 (실측 재현)', () => {
    it('시각을 더하는 기준은 맞다: 첫 줄은 55.45(정답 55.3), 모델이 둘째 줄을 63.95에 적었다', async () => {
        const { all } = await retranscribeReal();
        expect(rows(all)).toEqual([[55.45, 'Ấy! Mua! Đứng lại!'], [63.95, 'Phải!']]);
    });

    it('둘째 줄을 원래 문장 안(첫 줄 시작 ~ 대사 끝 56.85)으로 옮긴다 — 예전엔 63.95 그대로', async () => {
        const { clean } = await retranscribeReal();
        expect(clean.map(c => c.text)).toEqual(['Ấy! Mua! Đứng lại!', 'Phải!']);
        expect(clean[0].seconds).toBe(55.45);
        const t = clean[1].seconds;
        expect(t).toBeGreaterThan(55.45);
        expect(t).toBeLessThanOrEqual(56.85);
        expect(Math.abs(t - 57.05)).toBeLessThan(1); // 정답과 1초 안(예전 6.9초)
        // 저장 형식은 시각 문자열이 숫자보다 우선이라(sanitizeData) 짝을 같이 바꿔야 한다
        expect(clean[1].s).toBe(mmss(t));
        expect(clean[1].timestamp).toBe(mmss(t));
        expect(clean[1].startSeconds).toBe(t);
    });

    it('고르기 창은 한 줄로 잇지 않고 "2줄로 들어가요"와 줄마다 시각을 보여 준다', async () => {
        const { clean } = await retranscribeReal();
        const items = choiceItems([{ old: [SELF], fresh: clean, start: 55.6, end: 69.9 }], 645);
        expect(items[0].newLines.map(l => [l.seconds, l.words.map(w => w.text).join(' ')]))
            .toEqual([[55.45, 'Ấy! Mua! Đứng lại!'], [clean[1].seconds, 'Phải!']]);
        expect(items[0].oldLines).toHaveLength(1);
        const html = renderToStaticMarkup(createElement(RetranscribeChoiceDialog, { items, mediaUrl: 'blob:x', playbackRate: 1, onPausePlayer: () => {}, onDone: () => {} }));
        expect(html).toContain('2줄로 들어가요');
        expect(html).toContain('00:55.45');
        expect(html).toContain(mmss(clean[1].seconds));
        expect((html.match(/data-line="/g) || []).length).toBe(2);
        // 노란 글자(다른 곳)는 줄을 나눠도 그대로
        expect([...html.matchAll(/<mark[^>]*>([^<]+)<\/mark>/g)].map(m => m[1])).toEqual(['Ấy!', 'Phải!']);
    });

    it('새 글을 고르면 대본에 창에 보인 시각 그대로, 원래 문장과 다음 문장 사이에 들어간다', async () => {
        const { clean } = await retranscribeReal();
        const { data } = replaceLines([PREV, SELF, NEXT], [{ old: [SELF], fresh: clean, start: 55.6, end: 69.9 }]);
        expect(data.map(d => [d.seconds, d.text])).toEqual([
            [53.8, PREV.text], [55.45, 'Ấy! Mua! Đứng lại!'], [clean[1].seconds, 'Phải!'], [69.9, NEXT.text],
        ]);
        expect(clean[1].seconds).toBeLessThan(57.5);
    });

    it('대사 끝을 모르면 원래 문장 길이를 어림해서(시작 + 3초 이상) 같은 규칙을 쓴다', async () => {
        const { clean } = await retranscribeReal({ ...W, selfEnd: null });
        expect(selfSpanEnd({ blockStart: 55.6, selfEnd: null, selfText: SELF.text, lines: clean })).toBe(58.6);
        expect(clean[1].seconds).toBeGreaterThan(55.45);
        expect(clean[1].seconds).toBeLessThanOrEqual(58.6);
    });
});

describe('늦은 줄 옮기기 규칙(pullLateLines)', () => {
    const at = (seconds, text) => ({ seconds, text, o: text });
    it('대사 끝 + 1초 안의 둘째 줄은 그대로 둔다(옮길 것이 없으면 같은 배열)', () => {
        const lines = [at(55.45, 'Ấy! Mua! Đứng lại!'), at(57.8, 'Phải!')];
        expect(pullLateLines(lines, { blockStart: 55.6, selfEnd: 56.85 })).toBe(lines);
    });
    it('첫 줄은 늦어도 건드리지 않는다', () => {
        const lines = [at(64, 'Phải!')];
        expect(pullLateLines(lines, { blockStart: 55.6, selfEnd: 56.85 })).toBe(lines);
    });
    it('늦은 줄이 여럿이면 글자 수 비율로 차례대로 나누고 순서·간격을 지킨다', () => {
        const out = pullLateLines(
            [at(10, 'Một hai ba bốn.'), at(20, 'Năm sáu.'), at(25, 'Bảy tám chín mười.')],
            { blockStart: 10, selfEnd: 14 },
        );
        const ts = out.map(o => o.seconds);
        expect(ts[0]).toBe(10);
        expect(ts[1]).toBeGreaterThan(10);
        expect(ts[2]).toBeGreaterThan(ts[1]);
        expect(ts[2]).toBeLessThanOrEqual(14);
        // 글자 수 비율(공백 뺌): 앞 12자 / 전체 34자 → 10 + 4 × 12/34
        expect(ts[1]).toBeCloseTo(10 + 4 * 12 / 34, 2);
    });
    it('앞 줄이 이미 대사 끝에 닿아 있으면 0.1초씩 뒤에 둔다(같은 시각 묶음이 되지 않게)', () => {
        const out = pullLateLines([at(10, 'A b c.'), at(14.5, 'D e.'), at(30, 'F g.')], { blockStart: 10, selfEnd: 14 });
        expect(out.map(o => o.seconds)).toEqual([10, 14.5, 14.6]);
    });
    it('구간 재전사·복구(recover)에는 쓰지 않는다 — 구간 안 문장은 실측 시각 그대로', async () => {
        const lines = [at(55.45, 'Ấy! Mua! Đứng lại!'), at(63.95, 'Chạy đi đâu thế hả?')];
        const r = selectWindowSentences(lines, { ...W, recover: true, dropLeakedFrom: [PREV.text, NEXT.text] }, BOUNDS);
        expect(r.clean.map(c => c.seconds)).toEqual([55.45, 63.95]);
    });
});

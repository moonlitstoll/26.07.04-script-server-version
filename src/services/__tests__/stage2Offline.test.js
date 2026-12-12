// 분석(2단계) 도중 인터넷이 끊겼을 때 — 실제 analyzeBatchSentences에 fetch·navigator만 가짜로.
// 예전엔 끊긴 뒤에도 재시도를 다 쓰고 '실패'로 굳어, 인터넷이 돌아와도 이어지지 않았다(휴대폰 점검 2026-12-12).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { analyzeBatchSentences } from '../gemini';

const block = (i, tr, a) => `--- [INDEX: ${i}] START ---\n[번역] ${tr}\n[분석] ${a}\n--- [INDEX: ${i}] END ---`;
const ok = (text) => new Response(JSON.stringify({
    candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP', index: 0 }],
}), { status: 200, headers: { 'Content-Type': 'application/json' } });

const ITEMS = [{ index: 0, text: 'Xin chào.' }, { index: 1, text: 'Cảm ơn.' }];
const B0 = block(0, '안녕하세요.', '**Xin chào**: 안녕하세요 (Xin chào: 안녕하세요)');
const net = { onLine: true };

beforeEach(() => {
    vi.useFakeTimers();
    net.onLine = true;
    vi.stubGlobal('navigator', net);
    for (const k of ['warn', 'log', 'error']) vi.spyOn(console, k).mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const run = async () => {
    const p = analyzeBatchSentences(ITEMS, 'k', 'gemini-3.1-flash-lite', null);
    await vi.advanceTimersByTimeAsync(120000);
    return p;
};

describe('analyzeBatchSentences — 인터넷 끊김', () => {
    it('이미 끊겨 있으면 요청을 보내지 않고 offline으로 돌려준다', async () => {
        net.onLine = false;
        const f = vi.fn(async () => ok(B0));
        vi.stubGlobal('fetch', f);
        const res = await run();
        expect(f).toHaveBeenCalledTimes(0);
        expect(res).toEqual([{ index: 0, failed: true, offline: true }, { index: 1, failed: true, offline: true }]);
    });

    it('요청 도중 끊기면 재시도를 쓰지 않고 바로 offline으로 돌려준다', async () => {
        const f = vi.fn(async () => { net.onLine = false; throw new TypeError('Failed to fetch'); });
        vi.stubGlobal('fetch', f);
        let res = null;
        analyzeBatchSentences(ITEMS, 'k', 'gemini-3.1-flash-lite', null).then(r => { res = r; });
        await vi.advanceTimersByTimeAsync(100); // 재시도 대기(1.5초~)에 들어가면 아직 null
        expect(f).toHaveBeenCalledTimes(1);
        expect(res?.every(r => r.offline)).toBe(true);
    });

    it('끊김 알림이 한 박자 늦어도(재시도를 기다리는 사이) 다음 요청을 보내지 않는다', async () => {
        const f = vi.fn(async () => { setTimeout(() => { net.onLine = false; }, 300); throw new TypeError('Failed to fetch'); });
        vi.stubGlobal('fetch', f);
        const res = await run();
        expect(f).toHaveBeenCalledTimes(1);
        expect(res.every(r => r.offline)).toBe(true);
    });

    it('일부 문장만 받고 그 나머지를 다시 요청하기 전에 끊기면, 받은 문장은 살리고 나머지만 offline', async () => {
        const f = vi.fn(async () => { const r = ok(B0); net.onLine = false; return r; });
        vi.stubGlobal('fetch', f);
        const res = await run();
        expect(f).toHaveBeenCalledTimes(1);
        expect(res[0]).toMatchObject({ index: 0, translation: '안녕하세요.' });
        expect(res[0].offline).toBeUndefined();
        expect(res[1]).toEqual({ index: 1, failed: true, offline: true });
    });

    it('인터넷이 되는데 실패한 것은 offline이 아니다(실패 카드로 남는다)', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":{"code":400,"message":"bad"}}', { status: 400 })));
        const res = await run();
        expect(res.every(r => r.failed && !r.offline)).toBe(true);
    });
});

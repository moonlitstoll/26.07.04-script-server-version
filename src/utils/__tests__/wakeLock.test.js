import { describe, it, expect } from 'vitest';
import { createWakeLock } from '../wakeLock';

// 가짜 브라우저: 요청마다 잠금을 하나 만들고, 앱이 뒤로 가면 브라우저처럼 스스로 푼다.
function fakeBrowser({ manual = false, reject = false } = {}) {
    const locks = [];
    const waiting = [];
    const make = () => {
        const on = [];
        const l = {
            released: false,
            addEventListener: (_, fn) => on.push(fn),
            release: async () => { if (!l.released) { l.released = true; on.forEach(fn => fn()); } },
        };
        locks.push(l);
        return l;
    };
    const doc = { visibilityState: 'visible' };
    const nav = {
        wakeLock: {
            request: () => (reject ? Promise.reject(new Error('NotAllowedError'))
                : manual ? new Promise((ok, no) => waiting.push({ ok: () => ok(make()), no: () => no(new Error('hidden')) }))
                    : Promise.resolve(make())),
        },
    };
    const held = () => locks.filter(l => !l.released).length;
    return { nav, doc, locks, waiting, held, hide: () => { doc.visibilityState = 'hidden'; locks.forEach(l => l.release()); } };
}
const tick = () => new Promise(r => setTimeout(r, 0));

describe('화면 켜 두기', () => {
    it('켜면 하나 잡고, 끄면 푼다', async () => {
        const b = fakeBrowser(); const seen = [];
        const w = createWakeLock({ ...b, onChange: v => seen.push(v) });
        w.set(true); w.set(true); await tick();
        expect(b.locks.length).toBe(1);
        expect(b.held()).toBe(1);
        w.set(false); await tick();
        expect(b.held()).toBe(0);
        expect(seen).toEqual([true, false]);
    });

    it('앱이 뒤로 갔다 돌아오면 다시 잡는다', async () => {
        const b = fakeBrowser();
        const w = createWakeLock(b);
        w.set(true); await tick();
        b.hide(); w.onVisible(); await tick();
        expect(b.held()).toBe(0);
        b.doc.visibilityState = 'visible'; w.onVisible(); await tick();
        expect(b.held()).toBe(1);
    });

    it('작업이 끝난 뒤 돌아오면 잡지 않는다', async () => {
        const b = fakeBrowser();
        const w = createWakeLock(b);
        w.set(true); await tick(); w.set(false); await tick();
        w.onVisible(); await tick();
        expect(b.locks.length).toBe(1);
        expect(b.held()).toBe(0);
    });

    it('답을 기다리는 사이 작업이 끝나면 잡자마자 푼다', async () => {
        const b = fakeBrowser({ manual: true });
        const w = createWakeLock(b);
        w.set(true); w.set(false);
        b.waiting[0].ok(); await tick();
        expect(b.locks.length).toBe(1);
        expect(b.held()).toBe(0);
    });

    it('답을 기다리는 사이 뒤로 갔다 돌아와 거절되면 한 번 더 잡는다', async () => {
        const b = fakeBrowser({ manual: true });
        const w = createWakeLock(b);
        w.set(true); w.onVisible(); // 돌아왔는데 앞 요청이 아직 답이 없다
        b.waiting[0].no(); await tick();
        expect(b.waiting.length).toBe(2);
        b.waiting[1].ok(); await tick();
        expect(b.held()).toBe(1);
    });

    it('지원하지 않거나 거절해도 오류 없이 넘어간다', async () => {
        const w1 = createWakeLock({ nav: {}, doc: { visibilityState: 'visible' } });
        expect(() => { w1.set(true); w1.onVisible(); w1.set(false); }).not.toThrow();
        const seen = [];
        const w2 = createWakeLock({ ...fakeBrowser({ reject: true }), onChange: v => seen.push(v) });
        w2.set(true); await tick(); w2.set(false); await tick();
        expect(seen).toEqual([]);
    });
});

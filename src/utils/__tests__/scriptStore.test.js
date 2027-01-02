import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { IDBFactory } from 'fake-indexeddb';
import { createScriptStore, decideScript, fingerprint, metaOfRaw } from '../scriptStore';

// 대본 저장 칸(옛 칸 localStorage → 새 칸 IndexedDB). 여기서 틀리면 사용자의 대본이 사라진다.
// '앱을 다시 켬' = 같은 기기(idb + ls) 위에 저장소를 새로 만든다.

const K = (n) => `gemini_analysis_${n}.mp4_${n.length}`;
const NOTE = 'miniapp_script_wip_';
const raw = (text, savedAt) => JSON.stringify({ data: [{ s: '00:01.00', o: text, a: '**từ**: 뜻 ♪' }], metadata: { name: 'x', savedAt, status: 'completed' } });

const quotaError = () => Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' });
const makeLs = (limit = Infinity) => {
    const m = new Map();
    const api = {
        getItem: (k) => (m.has(k) ? m.get(k) : null),
        setItem: (k, v) => {
            let used = String(v).length;
            for (const [x, y] of m) if (x !== k) used += y.length;
            if (used > limit) throw quotaError();
            m.set(k, String(v));
        },
        removeItem: (k) => { m.delete(k); },
    };
    const ls = new Proxy(api, {
        ownKeys: () => [...m.keys()],
        getOwnPropertyDescriptor: (_, k) => (m.has(k) ? { enumerable: true, configurable: true, value: m.get(k) } : undefined),
    });
    return { ls, m, setLimit: (n) => { limit = n; } };
};

let idb, box, opened;
const boot = async (over = {}) => {
    const s = createScriptStore({ idb: () => idb, ls: () => box.ls, channel: () => null, openMs: 200, loadMs: 2000, writeMs: 300, ...over });
    opened.push(s);
    await s.init();
    return s;
};
const openRaw = () => new Promise((res, rej) => { const r = idb.open('MediaSmartScriptsDB', 1); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const inDb = async (key) => {
    const d = await openRaw();
    const v = await new Promise(res => { const r = d.transaction('scripts').objectStore('scripts').get(key); r.onsuccess = () => res(r.result); });
    d.close();
    return v;
};
const keptInDb = async () => {
    const d = await openRaw();
    const v = await new Promise(res => { const r = d.transaction('kept').objectStore('kept').getAll(); r.onsuccess = () => res(r.result); });
    d.close();
    return v;
};
// 새 칸 쓰기를 망가뜨린다: put이 부른 대로 실패
const breakPuts = (makeErr, only = () => true) => {
    const proto = Object.getPrototypeOf(idb);
    const open = proto.open;
    return vi.spyOn(idb, 'open').mockImplementation(function (...a) {
        const req = open.apply(idb, a);
        req.addEventListener('success', () => {
            const d = req.result, tx = d.transaction.bind(d);
            d.transaction = (names, tmode, o) => {
                const t = tx(names, tmode, o), os = t.objectStore.bind(t);
                t.objectStore = (n) => {
                    const st = os(n), put = st.put.bind(st);
                    st.put = (v) => { if (only(v)) throw makeErr(); return put(v); };
                    return st;
                };
                return t;
            };
        });
        return req;
    });
};

beforeEach(() => {
    idb = new IDBFactory();
    box = makeLs();
    opened = [];
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { opened.forEach(s => s.close()); vi.restoreAllMocks(); });

describe('옮기기', () => {
    it('모두 글자까지 같게 옮기고, 옛 칸은 그대로 둔다', async () => {
        for (const n of ['a', 'bb', 'ccc']) box.m.set(K(n), raw(`Câu ${n} 가나다 😀`, 100));
        box.m.set('miniapp_favorites', '["x"]');
        const before = new Map(box.m);
        const s = await boot();
        expect(s.report()).toMatchObject({ mode: 'idb', total: 3, copied: 3, matched: 3, failed: [] });
        expect(s.keys()).toEqual([K('a'), K('bb'), K('ccc')].sort());
        for (const [k, v] of before) expect(box.m.get(k)).toBe(v);
        for (const k of s.keys()) { expect(s.read(k)).toBe(before.get(k)); expect((await inDb(k)).raw).toBe(before.get(k)); }
    });

    it('두 번 켜도 다시 옮기지 않고, 옮긴 뒤 고친 대본을 옛 칸 것으로 덮지 않는다', async () => {
        box.m.set(K('a'), raw('옛 글', 100));
        const s1 = await boot();
        expect(await s1.write(K('a'), raw('고친 글', 200))).toEqual({ ok: true });
        const s2 = await boot();
        expect(s2.report().copied).toBe(0);
        expect(s2.read(K('a'))).toBe(raw('고친 글', 200));
        expect(box.m.get(K('a'))).toBe(raw('옛 글', 100));
        const s3 = await boot();
        expect(s3.read(K('a'))).toBe(raw('고친 글', 200));
    });

    it('저장 시각이 안 바뀌는 고침(노란 줄 닫기)도 옛 칸 것으로 되돌아가지 않는다', async () => {
        box.m.set(K('a'), raw('글', 100));
        const closed = JSON.stringify({ ...JSON.parse(raw('글', 100)), metadata: { name: 'x', savedAt: 100, staleDismissed: 6 } });
        await (await boot()).write(K('a'), closed);
        expect((await boot()).read(K('a'))).toBe(closed);
    });

    it('중간에 꺼져도(셋 중 둘만 옮김) 다시 켜면 나머지를 마저 옮긴다', async () => {
        for (const n of ['a', 'bb', 'ccc']) box.m.set(K(n), raw(n, 100));
        const spy = breakPuts(() => new Error('꺼짐'), (v) => v.key === K('ccc'));
        const s1 = await boot();
        expect(s1.report()).toMatchObject({ copied: 2, failed: [K('ccc')] });
        expect(s1.read(K('ccc'))).toBe(raw('ccc', 100)); // 못 옮긴 것은 옛 칸 것을 쓴다
        expect(await inDb(K('ccc'))).toBeUndefined();
        spy.mockRestore();
        const s2 = await boot();
        expect(s2.report()).toMatchObject({ copied: 1, matched: 3, failed: [] });
        expect((await inDb(K('ccc'))).raw).toBe(raw('ccc', 100));
    });

    it('새 칸에 다르게 적혔으면 맞다고 하지 않고 옛 칸 것을 쓴다', async () => {
        box.m.set(K('a'), raw('글', 100));
        const proto = Object.getPrototypeOf(idb);
        vi.spyOn(idb, 'open').mockImplementation((...a) => {
            const req = proto.open.apply(idb, a);
            req.addEventListener('success', () => {
                const d = req.result, tx = d.transaction.bind(d);
                d.transaction = (...x) => {
                    const t = tx(...x), os = t.objectStore.bind(t);
                    t.objectStore = (n) => { const st = os(n), put = st.put.bind(st); st.put = (v) => put({ ...v, raw: v.raw.slice(0, 10) }); return st; };
                    return t;
                };
            });
            return req;
        });
        const s = await boot();
        expect(s.report()).toMatchObject({ copied: 0, failed: [K('a')] });
        expect(s.read(K('a'))).toBe(raw('글', 100));
        vi.mocked(idb.open).mockRestore();
        const s2 = await boot(); // 다음에 켤 때 다시 옮긴다
        expect(s2.report()).toMatchObject({ copied: 1, matched: 1 });
        expect((await inDb(K('a'))).raw).toBe(raw('글', 100));
    });

    it('두 창이 함께 켜져도, 한쪽이 먼저 고친 대본을 다른 쪽의 옮기기가 덮지 않는다', async () => {
        box.m.set(K('a'), raw('옛 글', 100));
        const other = await boot();
        const d = await openRaw(); // 새 칸이 아직 빈 때로 되돌린다
        await new Promise(res => { const t = d.transaction('scripts', 'readwrite'); t.objectStore('scripts').delete(K('a')); t.oncomplete = res; });
        d.close();
        // 이 창이 새 칸을 다 읽고(비어 있음) 옛 칸을 읽는 바로 그때, 다른 창이 고쳐 저장한다
        let write = null;
        const ls = new Proxy(box.ls, { get: (t, k) => (k === 'getItem' ? (x) => { if (x === K('a')) write ??= other.write(x, raw('다른 창이 고침', 200)); return t.getItem(x); } : t[k]) });
        const s = await boot({ ls: () => ls });
        await write;
        expect(s.read(K('a'))).toBe(raw('다른 창이 고침', 200));
        const last = await boot();
        expect(last.read(K('a'))).toBe(raw('다른 창이 고침', 200));
    });
});

describe('지운 대본', () => {
    it('두 칸에서 모두 지우고, 옛 칸에 덜 지워져 있어도 되살아나지 않는다', async () => {
        box.m.set(K('a'), raw('글', 100));
        const s1 = await boot();
        expect(await s1.remove(K('a'))).toEqual({ ok: true });
        expect(box.m.has(K('a'))).toBe(false);
        expect(s1.keys()).toEqual([]);
        box.m.set(K('a'), raw('글', 100)); // 크롬은 localStorage를 몇 초 뒤에 디스크에 적는다 → 그사이 꺼지면 이렇게 된다
        const s2 = await boot();
        expect(s2.keys()).toEqual([]);
        expect(s2.read(K('a'))).toBe(null);
    });

    it('고친 뒤 지워도 되살아나지 않고, 같은 파일로 다시 만들면 보인다', async () => {
        box.m.set(K('a'), raw('글', 100));
        const s1 = await boot();
        await s1.write(K('a'), raw('고침', 200));
        await s1.remove(K('a'));
        box.m.set(K('a'), raw('글', 100));
        const s2 = await boot();
        expect(s2.keys()).toEqual([]);
        await s2.write(K('a'), raw('새로 만듦', 300));
        expect((await boot()).read(K('a'))).toBe(raw('새로 만듦', 300));
    });

    it('적히는 중에 지워도 지운 것이 이긴다', async () => {
        const s = await boot();
        const w = s.write(K('a'), raw('글', 100));
        const r = s.remove(K('a'));
        expect((await w).superseded).toBe(true);
        expect((await r).ok).toBe(true);
        expect((await boot()).keys()).toEqual([]);
    });

    it('새 칸을 못 여는 동안 지운 대본도 다음에 켤 때 되살아나지 않는다', async () => {
        box.m.set(K('a'), raw('글', 100));
        await (await boot()).write(K('a'), raw('고침', 200));
        await new Promise(r => setTimeout(r, 5)); // 다시 켜는 데는 늘 몇 ms가 넘게 걸린다(순서는 시각으로 정한다)
        const s = await boot({ idb: () => undefined });
        expect(s.report().mode).toBe('ls');
        await s.remove(K('a'));
        expect((await boot()).keys()).toEqual([]);
    });
});

describe('새 칸을 못 쓸 때', () => {
    it.each([
        ['없음', () => undefined],
        ['여는 순간 막힘', () => ({ open: () => { throw new DOMException('denied', 'SecurityError'); } })],
        ['답이 없음', () => ({ open: () => ({}) })],
    ])('%s → 예전처럼 옛 칸을 쓰고, 꽉 차면 그 자리에서 실패를 던진다', async (_, bad) => {
        box.m.set(K('a'), raw('글', 100));
        const s = await boot({ idb: bad, openMs: 30 });
        expect(s.report().mode).toBe('ls');
        expect(s.notice()).toBe(null); // 새 칸을 쓴 적 없는 기기 — 잃은 것이 없다
        expect(s.read(K('a'))).toBe(raw('글', 100));
        expect(s.write(K('a'), raw('고침', 200))).toBe(null);
        expect(box.m.get(K('a'))).toBe(raw('고침', 200));
        box.setLimit(10);
        expect(() => s.write(K('b'), raw('x', 1))).toThrow(/quota/);
    });

    it('새 칸을 쓰던 기기에서 못 열면 알리고, 그때 저장한 것은 다음에 켤 때 이어진다', async () => {
        box.m.set(K('a'), raw('글', 100));
        await boot();
        const s = await boot({ idb: () => undefined });
        expect(s.notice()).toMatch(/예전에 저장된 대본만/);
        s.write(K('a'), raw('막힌 동안 고침', 300));
        const s2 = await boot();
        expect(s2.notice()).toBe(null);
        expect(s2.read(K('a'))).toBe(raw('막힌 동안 고침', 300));
        expect((await inDb(K('a'))).raw).toBe(raw('막힌 동안 고침', 300));
    });

    it('새 칸이 꽉 차 저장을 못 하면 쪽지로 남기고, 쪽지 자리도 없으면 실패라고 말한다', async () => {
        box.m.set(K('a'), raw('글', 100));
        await boot();
        const spy = breakPuts(quotaError);
        const s = await boot();
        expect(await s.write(K('a'), raw('고침', 200))).toEqual({ ok: true, held: true });
        expect(box.m.get(K('a'))).toBe(raw('글', 100)); // 옛 칸의 대본은 그대로
        box.setLimit(0);
        expect(await s.write(K('b'), raw('새 대본', 300))).toMatchObject({ ok: false, reason: 'quota' });
        box.setLimit(Infinity);
        spy.mockRestore();
        const s2 = await boot();
        expect(s2.read(K('a'))).toBe(raw('고침', 200));
        expect((await inDb(K('a'))).raw).toBe(raw('고침', 200));
        expect([...box.m.keys()].filter(k => k.startsWith(NOTE))).toEqual([]);
    });

    it('새 칸이 답을 안 하면 기다리다 쪽지로 남긴다', async () => {
        const s = await boot({ writeMs: 40 });
        const proto = Object.getPrototypeOf((await openRaw()));
        vi.spyOn(proto, 'transaction').mockImplementation(() => ({ objectStore: () => ({ put: () => ({}) }) }));
        expect(await s.write(K('a'), raw('글', 100))).toEqual({ ok: true, held: true });
        vi.restoreAllMocks();
        expect((await boot()).read(K('a'))).toBe(raw('글', 100));
    });

    it('쓰는 도중 연결이 끊기면 다시 열어 저장한다', async () => {
        const s = await boot();
        s.close();
        expect(await s.write(K('a'), raw('글', 100))).toEqual({ ok: true });
        expect((await inDb(K('a'))).raw).toBe(raw('글', 100));
        expect(box.m.has(NOTE + K('a'))).toBe(false);
    });
});

describe('다 적히기 전에 앱이 닫힘', () => {
    const fakePage = () => {
        const on = {};
        vi.stubGlobal('window', { addEventListener: (n, f) => { on[n] = f; } });
        vi.stubGlobal('document', { hidden: true, addEventListener: (n, f) => { on[n] = f; } });
        return on;
    };
    afterEach(() => vi.unstubAllGlobals());

    it.each(['pagehide', 'visibilitychange'])('%s: 못 적힌 대본을 쪽지로 남기고, 다음에 켤 때 그 내용이 살아 있다', async (ev) => {
        const on = fakePage();
        box.m.set(K('a'), raw('글', 100));
        const s = await boot({ writeMs: 60000 });
        // 새 칸에 적는 일이 끝나지 않은 채 앱이 꺼진다
        const proto = Object.getPrototypeOf(await openRaw());
        vi.spyOn(proto, 'transaction').mockImplementation(() => ({ objectStore: () => ({ put: () => ({}) }) }));
        s.write(K('a'), raw('닫기 직전', 200));
        on[ev]();
        vi.restoreAllMocks();
        const s2 = await boot();
        expect(s2.read(K('a'))).toBe(raw('닫기 직전', 200));
        expect((await inDb(K('a'))).raw).toBe(raw('닫기 직전', 200));
        expect(box.m.has(NOTE + K('a'))).toBe(false);
        expect(box.m.get(K('a'))).toBe(raw('글', 100));
    });

    it('숨은 사이 마저 적히면 쪽지는 사라진다', async () => {
        const on = fakePage();
        const s = await boot();
        const w = s.write(K('a'), raw('글', 100));
        on.pagehide();
        expect(box.m.get(NOTE + K('a'))).toContain('글');
        await w;
        expect(box.m.has(NOTE + K('a'))).toBe(false);
    });

    it('새 칸보다 오래된 쪽지는 버린다', async () => {
        const s = await boot();
        box.m.set(NOTE + K('a'), `{"rev":5,"del":false}\n${raw('아주 옛것', 1)}`);
        await s.write(K('a'), raw('최근', 200));
        const s2 = await boot();
        expect(s2.read(K('a'))).toBe(raw('최근', 200));
        expect(box.m.has(NOTE + K('a'))).toBe(false);
    });

    it('잇달아 저장하면 마지막 것이 남는다', async () => {
        const s = await boot();
        const all = [1, 2, 3, 4, 5].map(i => s.write(K('a'), raw(`판 ${i}`, i)));
        await Promise.all(all);
        expect((await all[4]).superseded).toBeUndefined();
        expect((await boot()).read(K('a'))).toBe(raw('판 5', 5));
    });
});

// 기기(브라우저)가 새 칸을 통째로 비운다
const wipe = () => { opened.forEach(s => s.close()); idb = new IDBFactory(); };
const LIST = 'miniapp_script_list';
const oldSlots = () => new Map([...box.m].filter(([k]) => k.startsWith('gemini_analysis_')));
const tick = () => new Promise(r => setTimeout(r, 5)); // 다시 켜는 데는 늘 몇 ms가 넘게 걸린다(순서는 시각으로 정한다)

describe('새 칸이 비워졌을 때 알리기', () => {
    it('없어진 대본과 예전 글로 돌아간 대본을 이름으로 알리고, 닫을 때까지 다시 켜도 알린다', async () => {
        for (const n of ['same', 'edited']) box.m.set(K(n), raw(n, 100));
        const s1 = await boot();
        expect(s1.lost?.() ?? null).toBe(null);
        await s1.write(K('edited'), raw('고친 글', 200));
        await s1.write(K('fresh'), raw('새로 만든 대본', 300));
        const before = oldSlots();
        wipe();
        const s2 = await boot();
        expect(s2.read(K('edited'))).toBe(raw('edited', 100)); // 옛 칸의 글이 보인다
        expect(s2.lost?.()).toEqual({ gone: ['fresh.mp4'], back: ['edited.mp4'], left: 2 });
        const s3 = await boot();
        expect(s3.lost()).toEqual({ gone: ['fresh.mp4'], back: ['edited.mp4'], left: 2 });
        s3.closeLost();
        expect(s3.lost()).toBe(null);
        expect((await boot()).lost()).toBe(null);
        expect(oldSlots()).toEqual(before);
    });

    it('사용자가 지운 대본은 세지 않는다 — 그냥 켤 때도, 비워진 뒤에도', async () => {
        for (const n of ['a', 'bb', 'ccc']) box.m.set(K(n), raw(n, 100));
        const s1 = await boot();
        await s1.write(K('new'), raw('새로 만듦', 200));
        await Promise.all([s1.remove(K('a')), s1.remove(K('new'))]);
        expect((await boot()).lost()).toBe(null);
        wipe();
        expect((await boot()).lost()).toBe(null); // 남은 둘은 옛 칸에 그대로라 잃은 것이 없다
    });

    it('지우자마자 꺼져 목록에 이름이 남았어도(목록은 늦게 디스크에 적힌다) 없어졌다고 하지 않는다', async () => {
        const s1 = await boot();
        await s1.write(K('a'), raw('글', 100));
        const list = box.m.get(LIST);
        await s1.remove(K('a'));
        box.m.set(LIST, list);
        expect((await boot()).lost()).toBe(null);
    });

    it('없어진 것을 못 적었으면 목록을 그대로 두어 다음에 켤 때 다시 알아본다', async () => {
        await (await boot()).write(K('a'), raw('글', 100));
        wipe();
        const ls = new Proxy(box.ls, { get: (t, k) => (k === 'setItem' ? (x, v) => { if (x === 'miniapp_script_lost') throw quotaError(); t.setItem(x, v); } : t[k]) });
        expect((await boot({ ls: () => ls })).lost()).toMatchObject({ gone: ['a.mp4'] });
        expect((await boot()).lost()).toMatchObject({ gone: ['a.mp4'] });
    });

    it('새 칸을 못 연 날 지운 대본도 세지 않는다', async () => {
        box.m.set(K('a'), raw('글', 100));
        await (await boot()).write(K('a'), raw('고침', 200));
        await tick();
        await (await boot({ idb: () => undefined })).remove(K('a'));
        wipe();
        expect((await boot()).lost()).toBe(null);
    });

    it('처음 쓰는 기기, 이 기능이 없던 판에서 막 올라온 기기에서는 알리지 않는다', async () => {
        expect((await boot()).lost()).toBe(null);
        box.m.set(K('a'), raw('글', 100));
        await (await boot()).write(K('a'), raw('고침', 200));
        box.m.delete(LIST); // 앞 판은 목록을 적지 않았다
        const s = await boot();
        expect(s.lost()).toBe(null);
        expect(JSON.parse(box.m.get(LIST))).toEqual({ 'a.mp4_1': 200 }); // 이제부터 적는다
    });

    it('앞 판을 쓰는 사이 비워졌으면 이름은 몰라도 비워졌다고는 알린다', async () => {
        box.m.set(K('a'), raw('글', 100));
        await boot();
        box.m.delete(LIST);
        wipe();
        expect((await boot()).lost()).toEqual({ gone: [], back: [], left: 1 });
    });

    it('쓰는 도중에 꺼져 새 칸에 못 적힌 대본은 없어졌다고 하지 않는다', async () => {
        const s = await boot({ writeMs: 60000 });
        const proto = Object.getPrototypeOf(await openRaw());
        vi.spyOn(proto, 'transaction').mockImplementation(() => ({ objectStore: () => ({ put: () => ({}) }) }));
        s.write(K('a'), raw('적히기 전에 꺼짐', 100));
        vi.mocked(proto.transaction).mockRestore();
        expect(box.m.has(LIST) && box.m.get(LIST)).not.toContain('a.mp4');
        expect((await boot()).lost()).toBe(null);
    });

    it('탭 두 개: 켜는 사이 다른 탭이 만든 대본을 없어졌다고 하지 않는다', async () => {
        box.m.set(K('a'), raw('글', 100));
        const other = await boot();
        // 이 탭이 새 칸의 목록을 읽은 바로 뒤, 다른 탭이 새 대본을 다 적는다
        const proto = Object.getPrototypeOf((await openRaw()).transaction('scripts').objectStore('scripts'));
        const real = proto.getAllKeys;
        let wrote = null;
        vi.spyOn(proto, 'getAllKeys').mockImplementation(function (...a) {
            const req = real.apply(this, a);
            if (!wrote) req.addEventListener('success', () => { wrote ??= other.write(K('b'), raw('다른 탭', 200)); });
            return req;
        });
        // 쪽지를 보는 때까지(새 칸을 다 읽은 뒤) 다른 탭의 저장이 끝나 목록에 적혀 있다
        const s = await boot();
        await wrote;
        expect(s.lost()).toBe(null);
        vi.mocked(proto.getAllKeys).mockRestore();
        expect((await boot()).lost()).toBe(null);
        expect(JSON.parse(box.m.get(LIST))).toEqual({ 'a.mp4_1': 0, 'b.mp4_1': 200 }); // 다른 탭이 더한 것도 남는다
    });

    it('못 읽은 대본은 없어진 것이 아니다', async () => {
        const s1 = await boot();
        await s1.write(K('a'), raw('글', 100));
        const proto = Object.getPrototypeOf((await openRaw()).transaction('scripts').objectStore('scripts'));
        const real = proto.get;
        vi.spyOn(proto, 'get').mockImplementation(function (k) {
            const req = real.call(this, k);
            const fake = { error: new Error('깨짐') };
            req.addEventListener('success', () => fake.onerror({}));
            return fake;
        });
        const s = await boot();
        expect(s.report().unreadable).toEqual([K('a')]);
        expect(s.lost()).toBe(null);
    });

    it('못 연 날 옛 글을 고친 뒤 비워져도, 새 칸에서 고친 글이 없어진 것을 안다', async () => {
        for (const n of ['a', 'bb']) box.m.set(K(n), raw(n, 100));
        await (await boot()).write(K('a'), raw('새 칸에서 고침', 200));
        const s = await boot({ idb: () => undefined });
        for (const n of ['a', 'bb']) s.write(K(n), raw(`못 연 날 ${n}`, 300));
        wipe();
        expect((await boot()).lost()).toEqual({ gone: [], back: ['a.mp4'], left: 2 }); // bb는 새 칸에서 고친 적이 없다
    });

    it('없어진 대본을 다시 만들면 안내에서 빠지고, 자리가 없어 못 적어도 그 자리에서는 알린다', async () => {
        await (await boot()).write(K('a'), raw('글', 100));
        wipe();
        box.setLimit(0);
        const s = await boot();
        expect(s.lost()).toEqual({ gone: ['a.mp4'], back: [], left: 0 });
        box.setLimit(Infinity);
        const s2 = await boot();
        expect(s2.lost()).toMatchObject({ gone: ['a.mp4'] });
        await s2.write(K('a'), raw('다시 받아씀', 300));
        expect(s2.lost()).toBe(null);
    });
});

describe('두 곳에서 따로 고친 글은 묻는다', () => {
    it.each([
        ['옛 칸이 더 최근', 300],
        ['새 칸이 더 최근', 150],
    ])('%s이어도 새 칸 글을 보여 주고, 따로 고친 글은 남겨 두고 묻는다', async (_, at) => {
        box.m.set(K('a'), raw('글', 100));
        await (await boot()).write(K('a'), raw('새 칸에서 고침', 200));
        const s = await boot({ idb: () => undefined }); // 새 칸을 못 연 날
        s.write(K('a'), raw('못 연 날 고침', at));
        const before = oldSlots();
        const s2 = await boot();
        expect(s2.read(K('a'))).toBe(raw('새 칸에서 고침', 200));
        expect(s2.asides?.()).toMatchObject([{ key: K('a'), raw: raw('못 연 날 고침', at), done: false }]);
        expect(oldSlots()).toEqual(before);
    });

    // 새 칸 글 '새', 못 연 날 옛 칸에 쓴 글 '옛'
    const split = async () => {
        box.m.set(K('a'), raw('글', 100));
        await (await boot()).write(K('a'), raw('새', 200));
        (await boot({ idb: () => undefined })).write(K('a'), raw('옛', 300));
        return [await boot(), oldSlots()];
    };

    it('고르지 않고 꺼도 두 글이 모두 남고, 켤 때마다 한 번씩만 다시 묻는다', async () => {
        const [, before] = await split();
        for (let i = 0; i < 2; i++) {
            const s = await boot();
            expect(s.read(K('a'))).toBe(raw('새', 200));
            expect(s.asides().map(x => [x.raw, x.done])).toEqual([[raw('옛', 300), false]]);
        }
        expect(await keptInDb()).toHaveLength(1);
        expect(oldSlots()).toEqual(before);
    });

    it('먼저 켜 둔 탭이 저장해도, 이미 고른 글을 다시 묻거나 또 더하지 않는다', async () => {
        box.m.set(K('a'), raw('글', 100));
        const tab = await boot(); // 옛 칸이 바뀌기 전부터 켜져 있던 탭
        await tab.write(K('a'), raw('새', 200));
        (await boot({ idb: () => undefined })).write(K('a'), raw('옛', 300));
        const s = await boot();
        expect((await inDb(K('a'))).src).toBe(fingerprint(raw('옛', 300))); // 본 옛 글로 적어 둔다
        await s.pickAside(s.asides()[0].id, false);
        await tab.write(K('a'), raw('켜 둔 탭이 고침', 400));
        const s2 = await boot();
        expect(s2.read(K('a'))).toBe(raw('켜 둔 탭이 고침', 400));
        expect(s2.asides().filter(x => !x.done)).toEqual([]);
        expect(await keptInDb()).toHaveLength(1);
    });

    it('지금 글을 고르면 그대로 쓰고, 다시 묻지 않으며, 안 고른 글은 남는다', async () => {
        const [s, before] = await split();
        expect(await s.pickAside(s.asides()[0].id, false)).toEqual({ ok: true });
        const s2 = await boot();
        expect(s2.read(K('a'))).toBe(raw('새', 200));
        expect(s2.asides().map(x => [x.raw, x.done])).toEqual([[raw('옛', 300), true]]);
        expect(oldSlots()).toEqual(before);
    });

    it('따로 고친 글을 고르면 그 글로 바뀌고, 쓰던 글이 남아 다시 되돌릴 수 있다', async () => {
        const [s, before] = await split();
        expect(await s.pickAside(s.asides()[0].id, true)).toEqual({ ok: true });
        expect(s.read(K('a'))).toBe(raw('옛', 300));
        const s2 = await boot();
        expect(s2.read(K('a'))).toBe(raw('옛', 300));
        expect(s2.asides().map(x => [x.raw, x.done])).toEqual([[raw('새', 200), true]]);
        expect(await s2.pickAside(s2.asides()[0].id, true)).toEqual({ ok: true });
        const s3 = await boot();
        expect(s3.read(K('a'))).toBe(raw('새', 200));
        expect(s3.asides().map(x => [x.raw, x.done])).toEqual([[raw('옛', 300), true]]);
        expect(await keptInDb()).toHaveLength(2); // 오가도 늘지 않고, 줄지도 않는다
        expect(oldSlots()).toEqual(before);
    });

    it('고른 뒤 고쳐 저장해도 안 고른 글은 남고 다시 묻지 않는다', async () => {
        const [s] = await split();
        await s.pickAside(s.asides()[0].id, true);
        await s.write(K('a'), raw('이어서 고침', 400));
        const s2 = await boot();
        expect(s2.read(K('a'))).toBe(raw('이어서 고침', 400));
        expect(s2.asides().every(x => x.done)).toBe(true);
        expect((await keptInDb()).map(x => x.raw).sort()).toEqual([raw('새', 200), raw('옛', 300)].sort());
    });

    it('앞 판이 말없이 밀어 둔 글(KEPT)도 꺼내 묻는다', async () => {
        box.m.set(K('a'), raw('앞 판이 고른 글', 300));
        await boot();
        const d = await openRaw();
        await new Promise(res => { const t = d.transaction('kept', 'readwrite'); t.objectStore('kept').add({ key: K('a'), raw: raw('밀려난 글', 200), at: 1 }); t.oncomplete = res; });
        d.close();
        expect((await boot()).asides()).toMatchObject([{ key: K('a'), raw: raw('밀려난 글', 200), done: false }]);
    });

    it('고르는 일을 못 적으면 실패라고 말하고 두 글 모두 그대로다', async () => {
        await split();
        const spy = breakPuts(quotaError);
        const s = await boot();
        expect(await s.pickAside(s.asides()[0].id, true)).toEqual({ ok: false });
        expect(s.read(K('a'))).toBe(raw('새', 200));
        spy.mockRestore();
        expect((await boot()).asides()).toMatchObject([{ raw: raw('옛', 300), done: false }]);
    });

    it('보고 있던 글을 다른 탭이 바꿨으면 고른 것을 적지 않는다', async () => {
        const [s] = await split();
        const other = await boot();
        await other.write(K('a'), raw('다른 탭이 고침', 500));
        expect(await s.pickAside(s.asides()[0].id, true)).toEqual({ ok: false });
        expect((await boot()).read(K('a'))).toBe(raw('다른 탭이 고침', 500));
    });

    it('대본을 지우고 같은 파일로 다시 만들면 옛 글을 묻지 않는다(글은 남긴다)', async () => {
        const [s] = await split();
        await s.remove(K('a'));
        expect(s.asides()).toEqual([]);
        await s.write(K('a'), raw('새로 받아씀', 900));
        const s2 = await boot();
        expect(s2.asides().filter(x => !x.done)).toEqual([]);
        expect((await keptInDb()).map(x => x.raw)).toEqual([raw('옛', 300)]);
    });

    it('새 칸도 쪽지도 꽉 차 옛 칸 자리에 이어 적은 글은 묻지 않고 이어 쓴다', async () => {
        box.m.set(K('a'), raw('글', 100));
        await (await boot()).write(K('a'), raw('고침', 200));
        const spy = breakPuts(quotaError);
        const s = await boot();
        const next = raw('또 고침', 300);
        // 쪽지는 머리말이 붙어 안 들어가고, 옛 칸 자리에는 바꿔 적을 만큼만 남았다
        const room = [...box.m.values()].join('').length + next.length - raw('글', 100).length + 40;
        box.setLimit(room);
        expect(await s.write(K('a'), next)).toEqual({ ok: true, held: true });
        expect(box.m.get(K('a'))).toBe(next);
        box.setLimit(Infinity);
        spy.mockRestore();
        const s2 = await boot();
        expect(s2.read(K('a'))).toBe(next);
        expect(s2.asides()).toEqual([]);
    });

    // 새 칸은 꽉 찼고, 옛 칸에는 쪽지(머리말 + 글)는 안 들어가지만 그 대본 자리를 바꿔 적을 만큼은 남았다
    const tight = (next, key = K('a')) => box.setLimit([...box.m.values()].join('').length + next.length - (box.m.get(key)?.length ?? 0) + (box.m.has(key) ? 60 : 20));
    it.each([
        ['더 최근', 300],
        ['더 오래됨', 150],
    ])('꽉 차서 따로 고친 글(%s)을 아직 못 남겼으면, 저장할 때 옛 칸 자리를 덮지 않고 실패라고 말한다', async (_, at) => {
        box.m.set(K('a'), raw('글', 100));
        await (await boot()).write(K('a'), raw('새', 200));
        (await boot({ idb: () => undefined })).write(K('a'), raw('옛 칸에서 따로 고침', at));
        const mine = box.m.get(K('a'));
        const spy = breakPuts(quotaError);
        const s = await boot();
        expect(s.read(K('a'))).toBe(raw('새', 200));
        const next = raw('꽉 찬 날 고침', 400);
        tight(next);
        expect(await s.write(K('a'), next)).toMatchObject({ ok: false, reason: 'quota' });
        expect(box.m.get(K('a'))).toBe(mine);
        box.setLimit(Infinity);
        spy.mockRestore();
        const s2 = await boot(); // 자리가 생긴 뒤 켜면 묻는다
        expect(s2.read(K('a'))).toBe(raw('새', 200));
        expect(s2.asides()).toMatchObject([{ raw: mine, done: false }]);
    });

    it('꽉 찬 날 잇달아 저장해도, 옛 칸이 비었거나 우리가 이어 적은 글이면 지금처럼 그 자리에 적는다', async () => {
        box.m.set(K('a'), raw('글', 100));
        const spy = breakPuts(quotaError);
        const s = await boot();
        for (const key of [K('a'), K('b')]) for (const n of [1, 2, 3]) {
            const next = raw(`이어 고침 ${n}`, 200 + n);
            tight(next, key);
            if (n === 2) { // 지문을 적을 자리가 없어도 이 창은 자기가 적은 글을 안다
                box.m.delete('miniapp_script_carry_' + key);
                box.setLimit([...box.m.values()].join('').length);
            }
            expect(await s.write(key, next)).toEqual({ ok: true, held: true });
            expect(box.m.get(key)).toBe(next);
        }
        spy.mockRestore();
    });
});

describe('옛 판으로 되돌렸다가 다시 올 때', () => {
    it('옛 판은 옮길 때의 대본을 보고, 거기서 고친 것은 다시 올 때 따라온다', async () => {
        box.m.set(K('a'), raw('글', 100));
        const s = await boot();
        await s.write(K('b'), raw('새 판에서 만든 대본', 150));
        // 옛 판: localStorage만 본다
        expect(box.m.get(K('a'))).toBe(raw('글', 100));
        expect(box.m.has(K('b'))).toBe(false);
        box.m.set(K('a'), raw('옛 판에서 고침', 300));
        const s2 = await boot();
        expect(s2.read(K('a'))).toBe(raw('옛 판에서 고침', 300));
        expect(s2.read(K('b'))).toBe(raw('새 판에서 만든 대본', 150));
        expect(s2.notice()).toBe(null);
    });

});

describe('다른 창', () => {
    it('다른 창에서 저장·삭제하면 이 창도 바뀐 것을 본다', async () => {
        const ends = [];
        const channel = () => { const c = { onmessage: null, close() {}, postMessage: (data) => ends.filter(e => e !== c).forEach(e => e.onmessage?.({ data })) }; ends.push(c); return c; };
        const a = await boot({ channel }), b = await boot({ channel });
        const seen = vi.fn();
        b.onChange(seen);
        await a.write(K('a'), raw('글', 100));
        await vi.waitFor(() => expect(b.read(K('a'))).toBe(raw('글', 100)));
        await a.remove(K('a'));
        await vi.waitFor(() => expect(b.keys()).toEqual([]));
        expect(seen).toHaveBeenCalledTimes(2);
    });
});

describe('정하는 규칙', () => {
    const old = raw('글', 100);
    const rec = (o) => ({ key: 'k', raw: old, rev: 1, edited: false, src: fingerprint(old), del: false, at: 500, ...o });
    it.each([
        ['새 칸에 없음', old, undefined, 'copy'],
        ['그대로', old, rec(), 'keep'],
        ['새 칸에만 있음', null, rec({ edited: true, src: null }), 'keep'],
        ['고침 · 옛 칸 그대로', old, rec({ raw: raw('고침', 50), edited: true }), 'keep'],
        ['고침 · 옛 칸이 바뀌었지만 더 오래됨', raw('딴것', 90), rec({ raw: raw('고침', 200), edited: true }), 'ask'],
        ['고침 · 옛 칸이 더 최근', raw('딴것', 300), rec({ raw: raw('고침', 200), edited: true }), 'ask'],
        ['고침 · 옛 칸도 바뀌었지만 문장은 같음(안내 닫음 표시만 다름)', raw('고침', 300), rec({ raw: raw('고침', 200), edited: true }), 'keep'],
        ['고침 · 옛 칸이 깨짐', '{"data":[', rec({ raw: raw('고침', 200), edited: true }), 'keep'],
        ['새 칸에서 처음 만듦 · 옛 칸에도 같은 이름', raw('딴것', 300), rec({ raw: raw('고침', 200), edited: true, src: null }), 'ask'],
        ['안 고침 · 옛 칸이 바뀜', raw('딴것', 300), rec(), 'copy'],
        ['안 고침 · 옛 칸이 깨짐', '{"data":[', rec(), 'keep'],
        ['지움', old, rec({ del: true, raw: null }), 'gone'],
        ['지움 · 옛 칸 없음', null, rec({ del: true, raw: null }), 'gone'],
        ['지움 · 그 뒤 옛 판에서 새로 만듦', raw('새것', 900), rec({ del: true, raw: null }), 'copy'],
    ])('%s', (_, o, r, want) => { expect(decideScript(o, r)).toBe(want); });

    it('새 칸 글에서 이어 고쳐 옛 칸 자리에 적은 글은 묻지 않고 나중 것을 쓴다', () => {
        const r = rec({ raw: raw('고침', 200), edited: true });
        expect(decideScript(raw('이어 고침', 300), r, true)).toBe('copy');
        expect(decideScript(raw('이어 고침', 150), r, true)).toBe('keep');
    });

    it('지문은 한 글자만 달라도 다르고, 메타데이터는 끝에서 읽는다', () => {
        expect(fingerprint(raw('가', 1))).not.toBe(fingerprint(raw('각', 1)));
        expect(metaOfRaw(raw('"metadata": 라는 말', 7)).savedAt).toBe(7);
        expect(metaOfRaw('[]')).toEqual({});
        expect(metaOfRaw('깨짐')).toBe(null);
    });
});

describe('대본 저장 함수(saveCacheEntry)와 이어진 모습', () => {
    afterEach(() => vi.unstubAllGlobals());
    it('다 적힌 뒤의 결과를 done으로 알리고, 못 적었으면 done이 실패라고 말한다', async () => {
        vi.stubGlobal('indexedDB', idb);
        vi.stubGlobal('localStorage', box.ls);
        vi.stubGlobal('BroadcastChannel', undefined);
        vi.resetModules();
        const { initScriptStore } = await import('../scriptStore');
        const { saveCacheEntry, parseCacheEntry, readCacheMeta } = await import('../cacheUtils');
        const { getCacheStatus } = await import('../cacheStatus');
        const spy = breakPuts(quotaError, (v) => v.key?.includes('full'));
        await initScriptStore();
        const file = { name: 'n.mp4', size: 3 }, KEY = 'gemini_analysis_n.mp4_3';
        const res = saveCacheEntry(file, [{ text: 'a', isAnalyzed: true }, { text: 'b' }], 'analyzing', { incomplete: { at: 9 } });
        expect(parseCacheEntry(KEY).rawData).toHaveLength(2); // 적히기 전에도 바로 읽힌다
        expect(getCacheStatus(KEY).progressText).toBe('1/2 문장');
        expect(await res.done).toEqual({ ok: true });
        expect(box.m.has(KEY)).toBe(false);
        await saveCacheEntry(file, [{ text: 'a', isAnalyzed: true }], 'completed').done;
        expect(getCacheStatus(KEY).statusText).toBe('완료'); // 세어 둔 배지가 옛 값으로 남지 않는다
        expect(readCacheMeta(KEY).incomplete).toEqual({ at: 9 });
        box.setLimit(0);
        expect(await saveCacheEntry({ name: 'full.mp4', size: 1 }, [{ text: 'a' }], 'extracted').done).toMatchObject({ ok: false, reason: 'quota' });
        spy.mockRestore();
    });
});

describe('배선 (소스 단정)', () => {
    const files = readdirSync('src', { recursive: true }).map(f => f.replace(/\\/g, '/'))
        .filter(f => /\.(js|jsx)$/.test(f) && !f.includes('__tests__') && !f.endsWith('utils/scriptStore.js'));
    it('대본을 localStorage에서 바로 읽고 쓰는 곳이 남아 있지 않다', () => {
        expect(files.length).toBeGreaterThan(80);
        for (const f of files) {
            const src = readFileSync(`src/${f}`, 'utf8');
            expect(src, f).not.toMatch(/Object\.keys\(localStorage\)|localStorage\.\w+\([^;\n]*(gemini_analysis|CACHE_PREFIX|SCRIPT_PREFIX|cacheKey|localKey)/);
        }
    });
    it('저장 실패는 다 적힌 결과(done)를 보고 알리고, 감지 완료 안내도 그 뒤에 한다', () => {
        const hook = readFileSync('src/hooks/useMediaAnalysis.js', 'utf8');
        expect(hook).toMatch(/res\.done\.then\(r => \{ if \(!r\.superseded\) settleSave\(key, r, stashNow\); \}\)/);
        expect(hook).toMatch(/if \(saved\?\.done\) saved = await saved\.done;/);
    });
    it('화면은 대본을 다 올린 뒤에 그리고, 새로고침은 적히는 중인 대본을 기다린다', () => {
        expect(readFileSync('src/main.jsx', 'utf8')).toMatch(/allSettled\(\[initScriptStore\(\), initTrashStore\(\)\]\)\.then\(\(\) => \{\s*createRoot/);
        expect(readFileSync('src/App.jsx', 'utf8')).toMatch(/allSettled\(\[flushScripts\(\), flushTrash\(\)\]\)\.then\(\(\) => window\.location\.reload\(\)\)/);
    });
});

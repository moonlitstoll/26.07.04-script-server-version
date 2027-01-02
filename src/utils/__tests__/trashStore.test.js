import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { IDBFactory } from 'fake-indexeddb';

// 휴지통 저장 칸(옛 칸 localStorage → 새 칸 IndexedDB). 여기서 틀리면 지운 문장을 못 되살린다.
// '앱을 다시 켬' = 같은 기기(idb + ls) 위에서 모듈을 새로 불러온다. 문장은 모두 지어낸 것.

const F = ['a.mp4', 7];
const OLD = 'miniapp_trash_a.mp4_7';
const S = (seconds, text, extra = {}) => ({ seconds, text, o: text, translation: `번역 ${text}`, isAnalyzed: true, ...extra });
const old = (...items) => JSON.stringify(items); // 옛 칸의 휴지통
const at = (s, t) => ({ ...s, _trashedAt: t });
const A = S(1, 'Zoka mivu.'), B = S(5, 'Hanu keto.'), C = S(9, 'Gabu nolde.'), D = S(12, 'Pari luno.');
const texts = (list) => list.map(x => x.text);

const quotaError = () => Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' });
let idb, m, limit, bus, opened, clock;
const ls = new Proxy({
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => {
        let used = String(v).length;
        for (const [x, y] of m) if (x !== k) used += y.length;
        if (used > limit) throw quotaError();
        m.set(k, String(v));
    },
    removeItem: (k) => { m.delete(k); },
}, {
    ownKeys: () => [...m.keys()],
    getOwnPropertyDescriptor: (_, k) => (m.has(k) ? { enumerable: true, configurable: true, value: m.get(k) } : undefined),
});
class Channel {
    constructor(name) { this.name = name; bus.push(this); }
    postMessage(data) { for (const c of bus) if (c !== this && c.name === this.name) queueMicrotask(() => c.onmessage?.({ data })); }
    close() { bus = bus.filter(c => c !== this); }
}
const boot = async () => {
    vi.resetModules();
    const t = await import('../trashUtils');
    await t.initTrashStore?.();
    opened.push(t);
    return t;
};
// 새 칸 쓰기를 망가뜨린다
const breakPuts = (makeErr = quotaError) => {
    const open = Object.getPrototypeOf(idb).open;
    return vi.spyOn(idb, 'open').mockImplementation(function (...a) {
        const req = open.apply(idb, a);
        req.addEventListener('success', () => {
            const d = req.result, tx = d.transaction.bind(d);
            d.transaction = (...x) => {
                const t = tx(...x), os = t.objectStore.bind(t);
                t.objectStore = (n) => { const st = os(n); st.put = () => { throw makeErr(); }; return st; };
                return t;
            };
        });
        return req;
    });
};
const noIdb = () => vi.spyOn(idb, 'open').mockImplementation(() => { throw new Error('막음'); });

beforeEach(() => {
    idb = new IDBFactory(); m = new Map(); limit = Infinity; bus = []; opened = []; clock = 5000;
    vi.stubGlobal('indexedDB', idb);
    vi.stubGlobal('localStorage', ls);
    vi.stubGlobal('BroadcastChannel', Channel);
    vi.spyOn(Date, 'now').mockImplementation(() => ++clock);
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { opened.forEach(t => t.closeTrashStore?.()); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('새 칸에 남기기', () => {
    it('옛 칸이 꽉 차 있어도 지운 문장이 남고, 다시 켜도 그대로다(묶음 순서표까지)', async () => {
        m.set('gemini_analysis_big', 'x'.repeat(1000)); limit = 1000;
        const t = await boot();
        expect(await t.addToTrash(...F, t.withTieHints([S(5, 'x'), S(5, 'y')], [S(5, 'x')]))).toMatchObject({ ok: true });
        const [it0] = (await boot()).getTrash(...F);
        expect(it0).toMatchObject({ text: 'x', translation: '번역 x', _tie: ['x', 'y'] });
        expect(it0._trashedAt).toBeGreaterThan(0);
    });

    it('지우고 다시 켜서 되살리면 휴지통에서 빠지고, 또 켜도 안 나온다', async () => {
        await (await boot()).addToTrash(...F, [A, B]);
        const t = await boot();
        await t.removeFromTrash(...F, [t.getTrash(...F)[0]]);
        expect(texts((await boot()).getTrash(...F))).toEqual(['Hanu keto.']);
    });

    it('파일당 300개까지만, 나중에 지운 것이 남는다', async () => {
        const t = await boot();
        await t.addToTrash(...F, Array.from({ length: 299 }, (_, i) => S(i, `옛 ${i}`)));
        await t.addToTrash(...F, [S(900, '새 1'), S(901, '새 2'), S(902, '새 3')]);
        const list = (await boot()).getTrash(...F);
        expect(list).toHaveLength(300);
        expect(texts(list.slice(0, 3))).toEqual(['새 1', '새 2', '새 3']);
        expect(list.at(-1).text).toBe('옛 296');
    });

    it('적히기 전에 앱이 숨으면 쪽지로 남겨 다음에 켤 때 잇는다', async () => {
        const on = {};
        vi.stubGlobal('window', { addEventListener: (k, fn) => { on[k] = fn; } });
        vi.stubGlobal('document', { addEventListener: () => {}, hidden: true });
        const t = await boot();
        const spy = vi.spyOn(Object.getPrototypeOf(idb), 'open');
        const saving = t.addToTrash(...F, [A]);
        on.pagehide();
        expect([...m.keys()].some(k => k.includes('wip') && m.get(k).includes('Zoka'))).toBe(true);
        expect([...m.keys()].filter(k => k.startsWith('miniapp_trash_'))).toEqual([]); // 쪽지를 휴지통으로 세지 않게
        await saving;
        spy.mockRestore();
        expect(texts((await boot()).getTrash(...F))).toEqual(['Zoka mivu.']);
    });
});

describe('옛 칸에서 옮기기', () => {
    it('그대로 옮기고 옛 칸은 비우지 않는다. 두 번째부터는 다시 옮기지 않는다', async () => {
        const was = old(at(A, 100), at(B, 90));
        m.set(OLD, was); m.set('miniapp_trash_b.mp4_9', old(at(C, 80)));
        const t = await boot();
        expect(t.getTrash(...F)).toEqual(JSON.parse(was));
        expect(t.trashReport()).toMatchObject({ mode: 'idb', total: 2, copied: 2, matched: 2, failed: [] });
        expect(m.get(OLD)).toBe(was);
        expect((await boot()).trashReport()).toMatchObject({ copied: 0, matched: 2 });
    });

    it('옮기다 끊기면 옛 칸 것을 쓰고, 다음에 켤 때 마저 옮긴다', async () => {
        m.set(OLD, old(at(A, 100)));
        const spy = breakPuts(() => new Error('꺼짐'));
        const t = await boot();
        expect(texts(t.getTrash(...F))).toEqual(['Zoka mivu.']);
        expect(t.trashReport().failed).toHaveLength(1);
        spy.mockRestore();
        expect((await boot()).trashReport()).toMatchObject({ copied: 1, failed: [] });
    });

    it('옮긴 뒤 되살린 문장은 옛 칸에 남아 있어도 다시 안 나온다', async () => {
        m.set(OLD, old(at(A, 100), at(B, 90)));
        const t = await boot();
        await t.removeFromTrash(...F, [A]);
        expect(m.get(OLD)).toContain('Zoka');
        for (let i = 0; i < 2; i++) expect(texts((await boot()).getTrash(...F))).toEqual(['Hanu keto.']);
    });

    it('비운 휴지통은 두 칸에서 모두 지워지고, 옛 칸 것이 덜 지워졌어도 안 살아난다', async () => {
        const was = old(at(A, 100), at(B, 90));
        m.set(OLD, was);
        const t = await boot();
        expect(await t.clearTrash(...F)).toMatchObject({ ok: true });
        expect(m.has(OLD)).toBe(false);
        m.set(OLD, was); // 크롬이 localStorage를 디스크에 적기 전에 꺼짐
        expect((await boot()).getTrash(...F)).toEqual([]);
        // 비운 바로 뒤 다른 문장을 지우고 꺼져도
        m.delete(OLD);
        const t2 = await boot();
        await t2.clearTrash(...F);
        await t2.addToTrash(...F, [C]);
        m.set(OLD, was);
        expect(texts((await boot()).getTrash(...F))).toEqual(['Gabu nolde.']);
    });

    it('대본을 지울 때(이름_크기로)도 그 휴지통만 없어진다', async () => {
        m.set(OLD, old(at(A, 100))); m.set('miniapp_trash_b.mp4_9', old(at(C, 80)));
        const t = await boot();
        await t.clearTrashById('a.mp4_7');
        const t2 = await boot();
        expect(t2.getTrash(...F)).toEqual([]);
        expect(texts(t2.getTrash('b.mp4', 9))).toEqual(['Gabu nolde.']);
    });

    it('옛 칸 글자가 깨졌으면 빈 휴지통으로 보고, 새 칸의 멀쩡한 것을 덮지 않는다', async () => {
        m.set(OLD, old(at(A, 100)));
        await boot();
        m.set(OLD, '{깨짐');
        expect(texts((await boot()).getTrash(...F))).toEqual(['Zoka mivu.']);
    });
});

describe('두 칸에 따로 들어간 휴지통은 합친다', () => {
    it('먼저 켜 둔 옛 판 탭이 지운 문장도 잃지 않고, 이미 되살린 것은 안 살아난다', async () => {
        m.set(OLD, old(at(A, 100), at(B, 90)));
        const t = await boot();
        await t.removeFromTrash(...F, [A]);
        m.set(OLD, old(at(C, 6000), at(A, 100), at(B, 90))); // 옛 판 탭이 C를 지움
        clock = 7000;
        await t.addToTrash(...F, [D]);                         // 그 뒤 새 판 탭이 D를 지움
        const merged = ['Gabu nolde.', 'Pari luno.', 'Hanu keto.'];
        for (let i = 0; i < 2; i++) expect(texts((await boot()).getTrash(...F))).toEqual(merged);
        expect(texts((await boot()).getTrash(...F)).filter(x => x === 'Gabu nolde.')).toHaveLength(1);
    });

    it('합친 뒤 되살린 문장은 다시 안 나온다', async () => {
        await (await boot()).addToTrash(...F, [A]);
        m.set(OLD, old(at(C, 9000)));
        const t = await boot();
        expect(texts(t.getTrash(...F))).toEqual(['Gabu nolde.', 'Zoka mivu.']);
        await t.removeFromTrash(...F, [C]);
        expect(texts((await boot()).getTrash(...F))).toEqual(['Zoka mivu.']);
    });

    it('비운 뒤 옛 판 탭이 새로 지운 문장은 나온다(비운 것은 안 나온다)', async () => {
        m.set(OLD, old(at(A, 100)));
        await (await boot()).clearTrash(...F);
        m.set(OLD, old(at(C, 9000), at(A, 100)));
        expect(texts((await boot()).getTrash(...F))).toEqual(['Gabu nolde.']);
    });

    it('같은 문장을 두 판에서 모두 지웠으면 한 번만 들어간다', async () => {
        await (await boot()).addToTrash(...F, [A]);
        m.set(OLD, old(at(C, 9000), at(A, 8999)));
        expect(texts((await boot()).getTrash(...F))).toEqual(['Gabu nolde.', 'Zoka mivu.']);
    });

    it('합쳐도 300개를 넘지 않는다', async () => {
        const t = await boot();
        await t.addToTrash(...F, Array.from({ length: 300 }, (_, i) => S(i, `새 ${i}`)));
        m.set(OLD, old(at(C, 9000)));
        const list = (await boot()).getTrash(...F);
        expect(list).toHaveLength(300);
        expect(list[0].text).toBe('Gabu nolde.');
    });
});

describe('새 칸을 못 쓸 때', () => {
    it('지금처럼 옛 칸을 읽고 쓰며, 꽉 차면 실패라고 말한다', async () => {
        const spy = noIdb();
        const t = await boot();
        expect(await t.addToTrash(...F, [A])).toMatchObject({ ok: true });
        expect(texts(JSON.parse(m.get(OLD)))).toEqual(['Zoka mivu.']);
        expect(t.trashNotice()).toBe(null); // 써 본 적 없는 기기면 알릴 것도 없다
        limit = 0;
        expect(await t.addToTrash(...F, [B])).toMatchObject({ ok: false, reason: 'quota' });
        spy.mockRestore();
    });

    it('쓰던 기기에서 못 열면 알리고, 그날 지운 문장은 다음에 켤 때 합쳐진다', async () => {
        await (await boot()).addToTrash(...F, [A]);
        const spy = noIdb();
        const t = await boot();
        expect(t.trashNotice()).toMatch(/휴지통/);
        await t.addToTrash(...F, [B]);
        spy.mockRestore();
        const t2 = await boot();
        expect(texts(t2.getTrash(...F))).toEqual(['Hanu keto.', 'Zoka mivu.']);
        expect(t2.trashNotice()).toBe(null);
    });

    it('못 연 날 비운 뒤 또 지우면, 비운 것은 안 살아나고 새로 지운 것만 남는다', async () => {
        await (await boot()).addToTrash(...F, [A]);
        const spy = noIdb();
        const t = await boot();
        await t.clearTrash(...F);
        await t.addToTrash(...F, [B]);
        spy.mockRestore();
        expect(texts((await boot()).getTrash(...F))).toEqual(['Hanu keto.']);
    });

    it('새 칸이 꽉 차면 쪽지로 남기고, 쪽지 자리도 없으면 실패라고 말하며 옛 칸 휴지통은 안 건드린다', async () => {
        const was = old(at(A, 100));
        m.set(OLD, was);
        await boot();
        const spy = breakPuts();
        const t = await boot();
        expect(await t.addToTrash(...F, [B])).toMatchObject({ ok: true });
        limit = was.length;
        expect(await t.addToTrash(...F, [C])).toMatchObject({ ok: false, reason: 'quota' });
        expect(m.get(OLD)).toBe(was);
        spy.mockRestore();
    });

    it('쪽지 자리는 없는데 옛 칸 자리에는 들어갈 만큼만 남았어도, 옛 칸에 적고 됐다고 하지 않는다(다음에 켜면 이미 본 것으로 쳐 사라진다)', async () => {
        const spy = breakPuts();
        const t = await boot();
        limit = 1 + JSON.stringify([at(A, 5000)]).length; // 1 = 새 칸을 쓴 적 있다는 표시
        expect(await t.addToTrash(...F, [A])).toMatchObject({ ok: false, reason: 'quota' });
        expect(m.has(OLD)).toBe(false);
        spy.mockRestore();
    });
});

describe('두 탭', () => {
    it('한 탭에서 지운 문장이 다른 탭에도 보이고, 이어서 지워도 서로 안 덮는다', async () => {
        const t1 = await boot(), t2 = await boot();
        await t1.addToTrash(...F, [A]);
        await vi.waitFor(() => expect(texts(t2.getTrash(...F))).toEqual(['Zoka mivu.']));
        await t2.addToTrash(...F, [B]);
        await vi.waitFor(() => expect(texts(t1.getTrash(...F))).toEqual(['Hanu keto.', 'Zoka mivu.']));
        await t1.clearTrash(...F);
        await vi.waitFor(() => expect(t2.getTrash(...F)).toEqual([]));
        expect((await boot()).getTrash(...F)).toEqual([]);
    });

    it('함께 켜져 같은 옛 휴지통을 합쳐도 두 번 들어가지 않는다', async () => {
        await (await boot()).addToTrash(...F, [A]);
        m.set(OLD, old(at(C, 9000)));
        vi.resetModules(); const x = await import('../trashUtils');
        vi.resetModules(); const y = await import('../trashUtils');
        opened.push(x, y);
        await Promise.all([x.initTrashStore?.(), y.initTrashStore?.()]);
        for (const t of [x, y, await boot()]) expect(texts(t.getTrash(...F))).toEqual(['Gabu nolde.', 'Zoka mivu.']);
    });
});

describe('대본 저장 칸과 섞이지 않는다', () => {
    it('휴지통은 대본 DB에도 대본 목록에도 들어가지 않는다(옛 판으로 되돌려도 목록이 그대로)', async () => {
        m.set(OLD, old(at(C, 80)));
        m.set('gemini_analysis_a.mp4_7', JSON.stringify({ data: [A], metadata: { savedAt: 1 } }));
        vi.resetModules();
        const s = await import('../scriptStore'), t = await import('../trashUtils');
        opened.push(t);
        await Promise.all([s.initScriptStore(), t.initTrashStore?.()]);
        await t.addToTrash(...F, [B]);
        expect(s.scriptKeys()).toEqual(['gemini_analysis_a.mp4_7']);
        const names = (await idb.databases()).map(d => d.name);
        expect(names).toContain('MediaSmartTrashDB');
        const d = await new Promise(r => { const q = idb.open('MediaSmartScriptsDB'); q.onsuccess = () => r(q.result); });
        const keys = await new Promise(r => { const q = d.transaction('scripts').objectStore('scripts').getAllKeys(); q.onsuccess = () => r(q.result); });
        d.close();
        expect(keys).toEqual(['gemini_analysis_a.mp4_7']);
        expect(JSON.parse(m.get('miniapp_script_list'))).toEqual({ 'a.mp4_7': 0 });
    });
});

describe('배선 (소스 단정)', () => {
    const src = (f) => readFileSync(`src/${f}`, 'utf8');
    it('휴지통을 localStorage에서 바로 읽고 쓰는 곳이 없다', () => {
        const files = readdirSync('src', { recursive: true }).map(f => f.replace(/\\/g, '/')).filter(f => /\.(js|jsx)$/.test(f) && !f.includes('__tests__'));
        for (const f of files) expect(src(f), f).not.toMatch(/localStorage\.\w+\([^;\n]*(trash|TRASH)/);
        expect(src('utils/trashUtils.js')).not.toMatch(/localStorage\./);
    });
    it('화면은 휴지통도 다 올린 뒤에 그리고, 새로고침은 적히는 중인 휴지통도 기다린다', () => {
        expect(src('main.jsx')).toMatch(/Promise\.allSettled\(\[initScriptStore\(\), initTrashStore\(\)\]\)\.then\(\(\) => \{\s*createRoot/);
        expect(src('App.jsx')).toMatch(/Promise\.allSettled\(\[flushScripts\(\), flushTrash\(\)\]\)\.then\(\(\) => window\.location\.reload\(\)\)/);
    });
    it('훅은 휴지통에 남기는 일을 한 곳(toTrash)으로만 하고, 못 남기면 알린다', () => {
        const hook = src('hooks/useMediaAnalysis.js');
        expect(hook.match(/\baddToTrash\(/g)).toHaveLength(1);
        expect(hook.match(/\bremoveFromTrash\(/g)).toHaveLength(1);
    });
});

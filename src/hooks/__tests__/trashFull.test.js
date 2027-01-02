// 기기가 꽉 찬 날의 휴지통: 대본이 정말 저장되기 전에는 휴지통에서 빼지 않고, 자리가 나면 못 적은 휴지통도 같이 적는다.
// 실제 훅과 두 저장 칸(가짜 기기)을 돌린다. '다시 켬' = 같은 기기 위에서 모듈을 새로 불러온다. 문장은 모두 지어낸 것.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';

vi.mock('react', async (orig) => ({
    ...(await orig()),
    useState: (v) => [typeof v === 'function' ? v() : v, () => {}],
    useRef: (v) => ({ current: v }),
    useCallback: (fn) => fn,
    useEffect: () => {},
    useLayoutEffect: (fn) => { fn(); },
}));
vi.mock('../../utils/MediaStore', () => ({ mediaStore: { saveFile: async () => {}, getFileFlexible: async () => null } }));
vi.mock('../../services/cloudSync', () => ({ uploadMedia: async () => null, saveMeta: async () => {}, CLOUD_ENABLED: false }));

const F = ['v.mp4', 4], KEY = 'gemini_analysis_v.mp4_4';
const S = (seconds, text) => ({ seconds, text, o: text, translation: '번역', analysis: '**x**: y', isAnalyzed: true });
const A = S(1, 'Zoka mivu.'), B = S(5, 'Hanu keto.'), C = S(9, 'Gabu nolde.');
const quota = () => Object.assign(new Error('full'), { name: 'QuotaExceededError' });

let idb, m, full, opened; // full(DB 이름) = 그 칸이 꽉 찼나. 꽉 찬 칸이 있으면 localStorage에도 못 적는다
const anyFull = () => full('MediaSmartScriptsDB') || full('MediaSmartTrashDB');
const ls = new Proxy({
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => { if (anyFull()) throw quota(); m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
}, {
    ownKeys: () => [...m.keys()],
    getOwnPropertyDescriptor: (_, k) => (m.has(k) ? { enumerable: true, configurable: true, value: m.get(k) } : undefined),
});
const fakeIdb = { open: (name, v) => {
    const req = idb.open(name, v);
    req.addEventListener('success', () => {
        const d = req.result, tx = d.transaction.bind(d);
        d.transaction = (...x) => {
            const t = tx(...x), os = t.objectStore.bind(t);
            t.objectStore = (n) => { const st = os(n), put = st.put.bind(st); st.put = (...z) => { if (full(name)) throw quota(); return put(...z); }; return st; };
            return t;
        };
    });
    return req;
} };
const settle = () => new Promise(r => setTimeout(r, 60));
const boot = async () => {
    for (const x of opened.splice(0)) x.closeTrashStore();
    vi.resetModules();
    const [t, s, c, h] = await Promise.all([import('../../utils/trashUtils'), import('../../utils/scriptStore'), import('../../utils/cacheUtils'), import('../useMediaAnalysis')]);
    await Promise.all([s.initScriptStore(), t.initTrashStore()]);
    opened.push(t);
    const raw = s.readScript(KEY), toasts = [], quiet = () => {};
    let app = raw ? [{ id: 'f', file: { name: F[0], size: F[1] }, data: JSON.parse(raw).data }] : [];
    const filesRef = { current: app };
    const hook = h.useMediaAnalysis({
        setFiles: (fn) => { app = typeof fn === 'function' ? fn(app) : fn; filesRef.current = app; }, filesRef,
        setActiveFileId: quiet, setIsSwitchingFile: quiet, resetPlayerState: quiet, refreshCacheKeys: quiet,
        stage2AbortRef: { current: new Map() }, stage2ActiveRef: { current: new Map() }, showToast: (x) => toasts.push(x),
    });
    return { s, c, hook, toasts, bin: () => t.getTrash(...F), trash: () => t.getTrash(...F).map(x => x.text), script: () => JSON.parse(s.readScript(KEY)).data.map(x => x.text) };
};
const saved = async () => { const a = await boot(); await a.s.writeScript(KEY, JSON.stringify({ data: [A, B, C], metadata: { name: F[0], size: F[1], savedAt: 1 } })); return boot(); };

beforeEach(() => {
    idb = new IDBFactory(); m = new Map(); full = () => false; opened = [];
    vi.stubGlobal('indexedDB', fakeIdb); vi.stubGlobal('localStorage', ls); vi.stubGlobal('BroadcastChannel', undefined);
    for (const k of ['log', 'info', 'warn', 'error']) vi.spyOn(console, k).mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('꽉 찬 날', () => {
    it('휴지통 [복구]: 대본이 저장되지 않았으면 휴지통에 남고, 자리가 나서 저장되면 그때 빠진다', async () => {
        let a = await saved();
        await a.hook.deleteSentences('f', [1]); await settle();
        full = (name) => name === 'MediaSmartScriptsDB';
        await a.hook.restoreSentences('f', a.bin()); await settle();
        expect(a.trash()).toEqual([B.text]);
        full = () => false;
        const b = await boot(); // 저장되기 전에 꺼졌다
        expect([b.script(), b.trash()]).toEqual([[A.text, C.text], [B.text]]);

        full = (name) => name === 'MediaSmartScriptsDB';
        await b.hook.restoreSentences('f', b.bin()); await settle();
        full = () => false;
        await b.hook.retryUnsaved({ silent: true }); await settle();
        a = await boot();
        expect([a.script(), a.trash()]).toEqual([[A.text, B.text, C.text], []]);
    });
    it('[복구]가 저장되지 않은 채 그 문장을 다시 지우면, 나중에 대본이 저장돼도 휴지통에 남는다', async () => {
        let a = await saved();
        await a.hook.deleteSentences('f', [1]); await settle();
        full = (name) => name === 'MediaSmartScriptsDB';
        await a.hook.restoreSentences('f', a.bin()); await settle();
        await a.hook.deleteSentences('f', [1]); await settle();
        full = () => false;
        await a.hook.retryUnsaved({ silent: true }); await settle();
        a = await boot();
        expect([a.script(), a.trash()]).toEqual([[A.text, C.text], [B.text]]);
    });
    it('휴지통에 못 적은 문장은 자리가 나서 대본을 다시 저장할 때 같이 적힌다', async () => {
        let a = await saved();
        full = () => true;
        await a.hook.deleteSentences('f', [1]); await settle();
        full = () => false;
        await a.hook.retryUnsaved({ silent: true }); await settle();
        a = await boot();
        expect([a.script(), a.trash()]).toEqual([[A.text, C.text], [B.text]]);
    });
    it('대본은 저장됐고 휴지통만 못 적었어도 자리가 나면 적힌다', async () => {
        let a = await saved();
        full = (name) => name === 'MediaSmartTrashDB';
        await a.hook.deleteSentences('f', [1]); await settle();
        full = () => false;
        await a.hook.retryUnsaved({ silent: true }); await settle();
        a = await boot();
        expect([a.script(), a.trash()]).toEqual([[A.text, C.text], [B.text]]);
    });
});
it('보통 날: 대본 저장 바로 뒤에 표시만 또 저장돼도(노란 줄 되돌리기) 휴지통에서 빠진다', async () => {
    let a = await saved();
    await a.hook.deleteSentences('f', [1]); await settle();
    const done = a.hook.restoreSentences('f', a.bin());
    await done; a.c.setCacheGapNotes({ name: F[0], size: F[1] }, [{ start: 1, end: 2 }], null);
    await settle();
    expect(a.trash()).toEqual([]);
    a = await boot();
    expect([a.script(), a.trash()]).toEqual([[A.text, B.text, C.text], []]);
});

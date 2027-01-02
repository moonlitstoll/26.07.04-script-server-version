// 지운 문장을 휴지통에 못 남기면 말없이 넘어가지 않고, 실행취소 단추를 단 채로 알린다. 실제 훅을 돌린다(React만 가짜).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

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
const { useMediaAnalysis } = await import('../useMediaAnalysis');
const { getTrash } = await import('../../utils/trashUtils');

let app, hook, toasts, full, store;
beforeEach(() => {
    store = new Map(); toasts = []; full = false;
    vi.stubGlobal('localStorage', {
        getItem: (k) => store.get(k) ?? null,
        setItem: (k, v) => { if (full && k.startsWith('miniapp_trash_')) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); store.set(k, String(v)); },
        removeItem: (k) => { store.delete(k); },
    });
    for (const m of ['log', 'warn', 'error']) vi.spyOn(console, m).mockImplementation(() => {});
    const line = (seconds, text) => ({ seconds, text, o: text, translation: '번역', analysis: '**x**: y', isAnalyzed: true });
    app = [{ id: 'f', file: { name: 'v.mp4', size: 4 }, data: [line(1, 'Zoka mivu.'), line(5, 'Hanu keto.'), line(9, 'Gabu nolde.')] }];
    const filesRef = { current: app };
    const quiet = () => {};
    hook = useMediaAnalysis({
        setFiles: (fn) => { app = typeof fn === 'function' ? fn(app) : fn; filesRef.current = app; }, filesRef,
        setActiveFileId: quiet, setIsSwitchingFile: quiet, resetPlayerState: quiet, refreshCacheKeys: quiet,
        stage2AbortRef: { current: new Map() }, stage2ActiveRef: { current: new Map() }, showToast: (t) => toasts.push(t),
    });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const texts = () => app[0].data.map(d => d.text);
const tick = () => new Promise(r => setTimeout(r));

describe('휴지통에 못 남김', () => {
    it('실행취소 단추를 단 오류로 알리고, 누르면 문장이 돌아온다', async () => {
        full = true;
        await hook.deleteSentences('f', [1]);
        await tick();
        expect(texts()).toEqual(['Zoka mivu.', 'Gabu nolde.']);
        const last = toasts.at(-1); // 앞의 '삭제됨' 안내를 밀어내므로 이쪽에도 단추가 있어야 한다
        expect(last).toMatchObject({ type: 'error', action: { label: '실행취소' } });
        expect(last.message).toMatch(/휴지통에 남기지 못했어요/);
        last.action.onClick();
        expect(texts()).toEqual(['Zoka mivu.', 'Hanu keto.', 'Gabu nolde.']);
    });
    it('잘 남으면 오류 안내가 없고, 되살린 것을 휴지통에서 못 빼면 그것도 알린다', async () => {
        await hook.deleteSentences('f', [1]);
        await tick();
        expect(toasts.map(t => t.type)).toEqual(['success']);
        expect(getTrash('v.mp4', 4)).toHaveLength(1);
        full = true;
        await hook.restoreSentences('f', getTrash('v.mp4', 4));
        await tick();
        expect(texts()).toEqual(['Zoka mivu.', 'Hanu keto.', 'Gabu nolde.']);
        expect(toasts.at(-1).message).toMatch(/휴지통에서 빼지 못했어요/);
    });
});

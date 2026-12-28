import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';

// 저절로 넘어간 대본(전체·즐겨찾기 반복의 대본 끝, ⏮⏭·잠금 화면, 길게 누르기 = App goScript → loadCache seamless)은
// 재생만 한다. 예전엔 덜 끝난 대본으로 넘어가면 누르지도 않았는데 남은 번역(유료)이 시작됐다(2026-12-28 사용자 결정).
// 목록·홈에서 직접 연 대본은 예전처럼 남은 분석을 이어서 한다. 실제 훅(useMediaCache.loadCache)을 React 없이 돌린다.

vi.mock('react', () => ({
    useState: (v) => [typeof v === 'function' ? v() : v, () => {}],
    useRef: (v) => ({ current: v }),
    useCallback: (fn) => fn,
    useEffect: () => {},
    useLayoutEffect: () => {},
}));
vi.mock('../../utils/mediaUtils', async (orig) => ({ ...(await orig()), getMediaDuration: vi.fn(async () => 60) }));
vi.mock('../../utils/MediaStore', () => ({
    mediaStore: { getFileFlexible: vi.fn(async () => ({ type: 'video/mp4', size: 1000 })) },
}));
vi.mock('../../services/cloudSync', () => ({
    listItems: vi.fn(), fetchData: vi.fn(), deleteItem: vi.fn(), uploadMedia: vi.fn(), saveMeta: vi.fn(), CLOUD_ENABLED: false,
}));

const store = new Map();
globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
};
globalThis.URL.createObjectURL = () => 'blob:new';

const { useMediaCache } = await import('../useMediaCache');

const NAME = 'next.mp4';
const KEY = `gemini_analysis_${NAME}_1000`;
const SEAMLESS = { keepRecent: true, seamless: true }; // App goScript가 넘기는 것과 같다
const done = (ts, text) => ({ s: ts, o: text, t: '번역', a: `**${text}**: 뜻` });
const pending = (ts, text) => ({ s: ts, o: text });
const putScript = (rows) => store.set(KEY, JSON.stringify({ data: rows, metadata: { name: NAME, size: 1000, type: 'video/mp4', version: 6 } }));

// 화면 목록(files)을 실제처럼 들고 있는 껍데기 — 다시 열 때마다 훅을 새로 돌려 최신 목록을 넘긴다(렌더 한 번)
const setup = () => {
    const app = { files: [], filesRef: { current: [] }, active: null };
    const runStage2 = vi.fn();
    const autoSpeechEnds = vi.fn();
    const stage2ActiveRef = { current: new Map() };
    const open = (opts) => {
        // eslint-disable-next-line react-hooks/rules-of-hooks -- React 없이 훅을 직접 돌리는 시험
        const h = useMediaCache({
            files: app.files, filesRef: app.filesRef,
            setFiles: (fn) => { app.files = fn(app.files); app.filesRef.current = app.files; },
            setActiveFileId: (id) => { app.active = id; },
            setShowSettings: () => {}, setShowCacheHistory: () => {}, setIsSwitchingFile: () => {}, resetPlayerState: () => {},
            runStage2, autoSpeechEnds, apiKey: 'fake', stage2Model: 'm', stage2ActiveRef,
            showConfirm: () => {}, showToast: () => {},
        });
        return h.loadCache(KEY, opts);
    };
    return { app, open, runStage2, autoSpeechEnds, stage2ActiveRef };
};

beforeEach(() => { store.clear(); });

describe('분석이 덜 끝난 대본', () => {
    beforeEach(() => putScript([done('00:01.00', 'Câu một.'), pending('00:05.00', 'Câu hai.')]));

    it('저절로 넘어가면 열기만 하고 분석을 시작하지 않는다', async () => {
        const s = setup();
        await s.open(SEAMLESS);
        expect(s.app.files).toHaveLength(1);
        expect(s.app.active).toBe(s.app.files[0].id);
        expect(s.app.files[0].data).toHaveLength(2);
        expect(s.runStage2).not.toHaveBeenCalled();
        expect(s.autoSpeechEnds).not.toHaveBeenCalled();
    });

    it('목록에서 직접 열면 남은 분석을 이어서 한다', async () => {
        const s = setup();
        await s.open();
        expect(s.runStage2).toHaveBeenCalledTimes(1);
        expect(s.runStage2.mock.calls[0][2].map(d => !!d.isAnalyzed)).toEqual([true, false]);
    });

    it('저절로 넘어가 이미 열려 있는 대본을 직접 다시 누르면 그 항목에서 분석이 이어진다(막다른 길 없음)', async () => {
        const s = setup();
        await s.open(SEAMLESS);
        const id = s.app.active;
        await s.open();
        expect(s.app.files).toHaveLength(1);
        expect(s.runStage2).toHaveBeenCalledTimes(1);
        expect(s.runStage2.mock.calls[0][0]).toBe(id);
    });

    it('이미 분석이 도는 대본은 저절로 넘어가도 직접 눌러도 다시 시작하지 않고, 화면의 진행분도 그대로다', async () => {
        const s = setup();
        await s.open();
        const id = s.app.active;
        s.stage2ActiveRef.current.set(id, 1);
        const live = s.app.files[0].data.map(d => ({ ...d, isAnalyzed: true, translation: '방금 받은 번역' }));
        s.app.files = s.app.files.map(f => ({ ...f, data: live }));
        s.app.filesRef.current = s.app.files;
        await s.open(SEAMLESS);
        await s.open();
        expect(s.runStage2).toHaveBeenCalledTimes(1); // 처음 직접 연 한 번뿐
        expect(s.app.files[0].data).toBe(live);
    });
});

describe('분석이 다 끝난 대본 — 대사 끝 자동 찾기(이것도 소리를 보내는 유료 요청)', () => {
    beforeEach(() => putScript([done('00:01.00', 'Câu một.')]));

    it('저절로 넘어가면 걸지 않고, 직접 열면 예전처럼 건다', async () => {
        const s = setup();
        await s.open(SEAMLESS);
        expect(s.autoSpeechEnds).not.toHaveBeenCalled();
        await s.open();
        expect(s.autoSpeechEnds).toHaveBeenCalledTimes(1);
        expect(s.runStage2).not.toHaveBeenCalled();
    });
});

describe('App 배선', () => {
    const src = readFileSync(new URL('../../App.jsx', import.meta.url), 'utf8');
    it('목록에서 여는 길(openTranscript)은 seamless 없이 연다', () => {
        const body = src.slice(src.indexOf('const openTranscript ='), src.indexOf('// [위치 복원]'));
        expect(body).toContain('return loadCache(key);');
        expect(src.match(/seamless: true/g)).toHaveLength(1); // goScript 한 곳뿐(screenOffNext.test.js가 그 자리를 본다)
    });
});

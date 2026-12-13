import { describe, it, expect, vi, beforeEach } from 'vitest';

// 화면이 꺼진 채 다음 대본으로 넘어가기(2026-12-13 휴대폰: 전체 반복에서 대본 끝 654.2초에 멈추고 잠금 화면 ▶·⏭도 안 먹다가,
// 화면을 켜야 다음 대본이 재생됨). 넘어갈 때 ①지금 소리를 먼저 멈추고 ②새 파일 길이를 재느라(숨은 페이지에선 1.5초 타이머 +
// 파일 통째 디코딩) 소리가 끊긴 채 기다렸다 — 그사이 크롬이 숨은 페이지를 재우면 영영 안 넘어간다.
// 여기서는 실제 훅(useMediaCache.loadCache, useAudioPlayer)을 React 없이 돌려 그 두 가지가 없어졌는지 본다.

vi.mock('react', () => ({
    useState: (v) => [typeof v === 'function' ? v() : v, () => {}],
    useRef: (v) => ({ current: v }),
    useCallback: (fn) => fn,
    useEffect: () => {},
    useLayoutEffect: () => {},
}));

// 길이 재기: 숨은 페이지에서 끝나지 않는 상황을 흉내 낸다(시험마다 바꿈)
const duration = { impl: () => new Promise(() => {}) };
vi.mock('../../utils/mediaUtils', async (orig) => {
    const real = await orig();
    return { ...real, getMediaDuration: vi.fn((...a) => duration.impl(...a)) };
});
vi.mock('../../utils/MediaStore', () => ({
    mediaStore: { getFileFlexible: vi.fn(async () => ({ type: 'video/mp4', size: 54135360 })) },
}));
vi.mock('../../services/cloudSync', () => ({
    listItems: vi.fn(), fetchData: vi.fn(), deleteItem: vi.fn(), uploadMedia: vi.fn(), saveMeta: vi.fn(), CLOUD_ENABLED: false,
}));

const store = new Map();
const api = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
};
globalThis.localStorage = new Proxy(api, {
    ownKeys: () => [...store.keys()],
    getOwnPropertyDescriptor: (_, k) => (store.has(k) ? { enumerable: true, configurable: true, value: store.get(k) } : undefined),
});
globalThis.URL.createObjectURL = () => 'blob:new';

const { useMediaCache } = await import('../useMediaCache');
const { useAudioPlayer } = await import('../useAudioPlayer');
const { getMediaDuration, sanitizeData, durationMatters } = await import('../../utils/mediaUtils');

const NAME = '06 2026.10~2026.12.mp4';
const KEY = `gemini_analysis_${NAME}_54135360`;
const line = (ts, text) => ({ s: ts, o: text, t: '번역', a: `**${text}**: 뜻` });
const putScript = (rows) => store.set(KEY, JSON.stringify({ data: rows, metadata: { name: NAME, size: 54135360, type: 'video/mp4', version: 6 } }));

const setup = () => {
    const calls = { reset: [], active: [] };
    // eslint-disable-next-line react-hooks/rules-of-hooks -- React 없이 훅을 직접 돌리는 시험
    const h = useMediaCache({
        files: [], filesRef: { current: [] },
        setFiles: () => {}, setActiveFileId: (id) => calls.active.push(id),
        setShowSettings: () => {}, setShowCacheHistory: () => {}, setIsSwitchingFile: () => {},
        resetPlayerState: (...a) => calls.reset.push(a), runStage2: null, apiKey: '', stage2ActiveRef: { current: new Map() },
        showConfirm: () => {}, showToast: () => {},
    });
    return { h, calls };
};
// loadCache 안의 await(저장소 읽기)가 끝날 때까지
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

describe('다른 대본으로 넘어가며 바로 틀 때(seamless) — 소리를 끊고 기다리지 않는다', () => {
    beforeEach(() => { store.clear(); vi.mocked(getMediaDuration).mockClear(); duration.impl = () => new Promise(() => {}); });

    it('지금 소리를 멈추지 않고(keepSound), 길이 재기가 안 끝나도 새 대본을 연다', async () => {
        putScript([line('00:01.00', 'Câu một.'), line('13:50.00', 'Câu cuối.')]);
        const { h, calls } = setup();
        h.loadCache(KEY, { keepRecent: true, seamless: true });
        await settle();
        expect(calls.reset).toEqual([[{ keepSound: true }]]);
        expect(getMediaDuration).not.toHaveBeenCalled();
        expect(calls.active).toHaveLength(1);   // 열림(예전엔 길이 재기에서 멈춰 여기까지 오지 않았다)
    });

    it('시각이 HH:MM:SS라 길이에 따라 대본이 달라질 수 있으면 예전처럼 길이를 잰다(결과가 같게)', async () => {
        duration.impl = async () => 844;
        putScript([line('00:00:51.50', 'Câu một.'), line('00:01:04.47', 'Câu hai.')]);
        const { h, calls } = setup();
        await h.loadCache(KEY, { keepRecent: true, seamless: true });
        expect(getMediaDuration).toHaveBeenCalledTimes(1);
        expect(calls.active).toHaveLength(1);
    });

    it('목록에서 여는 것은 그대로 — 소리를 멈추고 길이를 잰다', async () => {
        duration.impl = async () => 844;
        putScript([line('00:01.00', 'Câu một.')]);
        const { h, calls } = setup();
        await h.loadCache(KEY);
        expect(calls.reset).toHaveLength(1);
        expect(calls.reset[0][0]?.keepSound).toBeFalsy();
        expect(getMediaDuration).toHaveBeenCalledTimes(1);
    });
});

describe('durationMatters — 길이를 몰라도 대본 정리 결과가 같은가', () => {
    const rows = [line('00:51.50', 'A.'), line('01:04.47', 'B.'), line('13:59.00', 'C.')];
    it('MM:SS뿐이면 길이와 상관없이 결과가 같다(그래서 건너뛴다)', () => {
        const quick = sanitizeData(rows, 0);
        expect(durationMatters(quick)).toBe(false);
        for (const d of [1, 30, 600, 5000]) expect(sanitizeData(rows, d)).toEqual(quick);
    });
    it('HH:MM:SS가 있고 길이보다 모두 뒤면 결과가 달라진다(그래서 잰다)', () => {
        const hms = [line('00:51:50.00', 'A.'), line('01:04:47.00', 'B.')];
        const quick = sanitizeData(hms, 0);
        expect(durationMatters(quick)).toBe(true);
        expect(sanitizeData(hms, 120)).not.toEqual(quick);
    });
});

describe('재생기 — 소리를 이어 둔 채 바꾸고, 화면이 꺼져 있으면 준비를 기다리지 않고 바로 튼다', () => {
    const fakeAudio = (readyState = 0) => ({
        readyState, currentTime: 654.2, paused: false, loop: false,
        pause: vi.fn(function () { this.paused = true; }),
        play: vi.fn(() => Promise.resolve()),
        addEventListener: vi.fn(), removeEventListener: vi.fn(),
    });
    // eslint-disable-next-line react-hooks/rules-of-hooks -- React 없이 훅을 직접 돌리는 시험
    const player = () => useAudioPlayer({ activeFile: null });

    it('keepSound면 멈추지도 0초로 돌리지도 않는다', () => {
        const p = player(); const v = fakeAudio(4); p.videoRef.current = v;
        p.resetPlayerState({ keepSound: true });
        expect(v.pause).not.toHaveBeenCalled();
        expect(v.currentTime).toBe(654.2);
    });
    it('그냥 부르면 예전처럼 멈추고 0초로', () => {
        const p = player(); const v = fakeAudio(4); p.videoRef.current = v;
        p.resetPlayerState();
        expect(v.pause).toHaveBeenCalledTimes(1);
        expect(v.currentTime).toBe(0);
    });
    it('화면 꺼짐 + 새 파일 준비 전: 자리를 적고 바로 재생을 요청한다', () => {
        globalThis.document = { hidden: true };
        const p = player(); const v = fakeAudio(0); p.videoRef.current = v;
        p.restoreTo(3, 5, { play: true });
        expect(v.play).toHaveBeenCalledTimes(1);
        expect(v.currentTime).toBeCloseTo(4.7);
        delete globalThis.document;
    });
    it('화면 켜짐이면 예전처럼 준비 이벤트를 기다렸다 튼다', () => {
        globalThis.document = { hidden: false };
        const p = player(); const v = fakeAudio(0); p.videoRef.current = v;
        p.restoreTo(3, 5, { play: true });
        expect(v.play).not.toHaveBeenCalled();
        expect(v.addEventListener).toHaveBeenCalled();
        delete globalThis.document;
    });
});

describe('App 배선 — 다른 대본으로 넘어가기(goScript)는 seamless로 연다', () => {
    it('goScript의 loadCache 호출에 seamless: true', async () => {
        const fs = await import('node:fs');
        const src = fs.readFileSync(new URL('../../App.jsx', import.meta.url), 'utf8');
        const body = src.slice(src.indexOf('const goScript = useCallback'), src.indexOf('const crossesScripts'));
        expect(body).toMatch(/loadCacheRef\.current\([^)]*seamless: true/);
    });
});

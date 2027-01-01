// 받아쓰기 뒤의 검사(두 번 듣기·빠진 말 찾기)를 실제 훅으로 돌린다: 못 했으면 한 줄 알리고, 견줄 수 없는 글자면 요청하지 않는다(2027-01-01).
// 구글로 가는 함수와 React만 가짜다. 낱말은 모두 지어낸 것이다.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('react', () => ({
    useState: (v) => [typeof v === 'function' ? v() : v, () => {}],
    useRef: (v) => ({ current: v }),
    useCallback: (fn) => fn,
    useEffect: () => {},
    useLayoutEffect: (fn) => { fn(); },
}));
const api = vi.hoisted(() => ({}));
vi.mock('../../services/gemini', async (orig) => ({
    ...(await orig()),
    extractTranscript: (...a) => api.first(...a), listenAgain: (...a) => api.again(...a), listenPlaces: (...a) => api.places(...a),
    askOtherModel: (...a) => api.other(...a), settleDisputes: (...a) => api.settle(...a), shareAudio: () => async () => 'audio',
    analyzeBatchSentences: async () => { throw new Error('번역은 안 본다'); },
}));
vi.mock('../../services/suspectCheck', async (orig) => ({ ...(await orig()), askSuspects: async () => ({ flags: new Map(), failed: 0, usage: { requests: 0, in: 0, out: 0 } }) }));
vi.mock('../../utils/mediaUtils', async (orig) => ({ ...(await orig()), getMediaDuration: async () => 300 }));
vi.mock('../../utils/MediaStore', () => ({ mediaStore: { saveFile: async () => {}, getFileFlexible: async () => null } }));
vi.mock('../../services/cloudSync', () => ({ uploadMedia: async () => null, saveMeta: async () => {}, CLOUD_ENABLED: false }));
const { useMediaAnalysis } = await import('../useMediaAnalysis');

const L = (seconds, text) => ({ seconds, text });
const SCRIPT = [L(0, 'Zoka mivu talen ropi.'), L(20, 'Hanu keto velim dosa.'), L(200, 'Pari luno bexa wopel girat.'), L(296, 'Feku rolan sibu mida.')];
const KOREAN = [L(0, '오늘은 시장에 가 볼게요.'), L(20, '여기 떡볶이가 맛있어요.'), L(296, '다음에 또 만나요.')];

let toasts;
const go = async ({ model = 'gemini-transcribe-1', listen = true } = {}) => {
    const store = new Map();
    vi.stubGlobal('localStorage', { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); }, key: (i) => [...store.keys()][i] ?? null, get length() { return store.size; } });
    const app = { files: [] }, filesRef = { current: [] };
    toasts = [];
    const quiet = () => {};
    // eslint-disable-next-line react-hooks/rules-of-hooks -- React 없이 훅을 직접 돌리는 시험
    const hook = useMediaAnalysis({
        setFiles: (fn) => { app.files = typeof fn === 'function' ? fn(app.files) : fn; filesRef.current = app.files; }, filesRef,
        setActiveFileId: quiet, setIsSwitchingFile: quiet, resetPlayerState: quiet, refreshCacheKeys: quiet,
        apiKey: 'fake', stage1Model: model, stage2Model: 'gemini-3.1-flash-lite', stage3Model: 'gemini-3.1-flash-lite',
        listenTwiceEnabled: listen, askSuspectsEnabled: false, speechAutoDetect: false,
        stage2AbortRef: { current: new Map() }, stage2ActiveRef: { current: new Map() },
        showToast: (t) => toasts.push(t),
    });
    await hook.processFiles([new File(['x'], 'v.mp4', { type: 'video/mp4' })]);
    await vi.waitFor(() => { expect(hook.stage1RunningId ? app.files[0]?.isAnalyzing : false).toBe(false); });
    await new Promise(r => setTimeout(r, 60));
    return app;
};
const told = () => toasts.map(t => t.message).filter(m => /두 번 듣기|빠진 말 찾기|다시 듣지 못/.test(m));

beforeEach(() => {
    api.first = vi.fn(async () => SCRIPT);
    api.again = vi.fn(async () => ({ lines: SCRIPT, holes: [] }));
    api.places = vi.fn(async (f, k, places) => places.map(place => ({ place, fill: null, left: false, failed: false })));
    api.other = vi.fn(async (f, k, places) => places.map(place => ({ place, lines: [] })));
    api.settle = vi.fn(async () => ({ clips: [], spots: [], edits: [], alone: [], heard: 0, asked: 0 })); // 갈린 곳이 없다
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }));
    for (const m of ['log', 'warn', 'error']) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('못 했으면 알린다', () => {
    it('다 됐으면 아무 말 없다', async () => {
        await go();
        expect(api.again).toHaveBeenCalledTimes(1);
        expect(told()).toEqual([]);
    });
    it('두 번 듣기가 통째로 실패하거나 빈 답이면 한 번 알린다. 대본은 그대로다', async () => {
        for (const again of [async () => { throw new Error('503'); }, async () => ({ lines: [], holes: [] })]) {
            api.again = vi.fn(again);
            const app = await go();
            expect(told()).toHaveLength(1);
            expect(told()[0]).toContain('두 번 듣기를 하지 못해서');
            expect(toasts.find(t => t.message === told()[0])).toMatchObject({ type: 'error', duration: 12000 });
            expect(app.files[0].data.map(d => d.text)).toEqual(SCRIPT.map(l => l.text));
        }
    });
    it('1단계가 3.1 Flash Lite여도 알린다', async () => {
        api.again = vi.fn(async () => { throw new Error('503'); });
        await go({ model: 'gemini-3.1-flash-lite' });
        expect(told()).toHaveLength(1);
        expect(told()[0]).not.toContain('빠진 말');
    });
    it('일부 구간만 못 들었으면 어디인지 알리고, 1분이 안 되면 넘어간다', async () => {
        api.again = vi.fn(async () => ({ lines: SCRIPT, holes: [{ start: 60, end: 180 }] }));
        await go();
        expect(told()).toHaveLength(1);
        expect(told()[0]).toMatch(/일부만.*1:00.*3:00/);
        api.again = vi.fn(async () => ({ lines: SCRIPT, holes: [{ start: 60, end: 100 }] }));
        await go();
        expect(told()).toEqual([]);
    });
    it('빠진 말 찾기가 중간에 실패하거나, 빈 곳을 못 들었으면 알린다', async () => {
        api.places = vi.fn(async () => { throw new Error('소리를 못 꺼냄'); });
        const second = [SCRIPT[0], L(20, 'Hanu keto velim gabu nolde tirsa wemik dosa.'), ...SCRIPT.slice(2)];
        api.again = vi.fn(async () => ({ lines: second, holes: [] }));
        await go();
        expect(api.places).toHaveBeenCalledTimes(1);
        expect(told()).toEqual(['빠진 말 찾기를 끝내지 못했어요. 대본은 그대로예요.']);
        api.places = vi.fn(async (f, k, places) => places.map(place => ({ place, fill: null, left: false, failed: true })));
        api.first = vi.fn(async () => [SCRIPT[0], L(20, SCRIPT[1].text), L(50, 'Gabu nolde tirsa wemik.'), ...SCRIPT.slice(2)]);
        api.again = vi.fn(async () => ({ lines: await api.first(), holes: [] }));
        await go();
        expect(told()).toHaveLength(1);
        expect(told()[0]).toMatch(/빈 곳 \d+곳을 다시 듣지 못했어요/);
    });
    it('글이 갈린 곳을 절반 넘게 못 들었으면 알리고 대본은 그대로 둔다. 절반은 들었으면 말하지 않는다', async () => {
        const clip = (start, from, heard) => ({ start, end: start + 2, from, to: from + 1, size: 1, heard });
        const settled = (...clips) => vi.fn(async () => ({ clips, spots: [], edits: [], alone: [], heard: clips.filter(c => c.heard).length, asked: 0 }));
        api.settle = settled(clip(0, 1, false), clip(20, 5, false), clip(200, 9, true));
        const app = await go();
        expect(api.settle).toHaveBeenCalledTimes(1);
        expect(told()).toEqual(['두 번 들은 글이 서로 다른 2곳을 다시 듣지 못했어요. 고치지 않고 표시만 남겼어요.']);
        expect(app.files[0].data.map(d => d.text)).toEqual(SCRIPT.map(l => l.text));
        api.settle = settled(clip(0, 1, false), clip(200, 9, true));
        await go();
        expect(told()).toEqual([]);
    });
    it('사용자가 꺼 두었거나 멈춘 것은 알리지 않는다', async () => {
        api.again = vi.fn(async () => { throw new Error('503'); });
        await go({ listen: false });
        expect(api.again).not.toHaveBeenCalled();
        expect(told()).toEqual([]);
    });
});

describe('견줄 수 없는 글자(한국어 등)의 대본에는 값만 드는 요청을 보내지 않는다', () => {
    it('3.1 Flash Lite: 두 번 듣기를 안 한다', async () => {
        api.first = vi.fn(async () => KOREAN);
        await go({ model: 'gemini-3.1-flash-lite' });
        expect(api.again).not.toHaveBeenCalled();
        expect(told()).toEqual([]);
    });
    it('Transcribe 1: 다른 모델에게 물을 빈 곳이 있을 때만 두 번 듣고, 짧게 다시 듣기는 안 한다', async () => {
        api.first = vi.fn(async () => Array.from({ length: 30 }, (_, i) => L(i * 10, KOREAN[i % 3].text)));
        await go();
        expect([api.again, api.places, api.other].map(f => f.mock.calls.length)).toEqual([0, 0, 0]);
        // 2분 안 되게 빈 곳(20~100초)에 둘째 글이 말을 적었다
        const gap = [KOREAN[0], KOREAN[1], ...Array.from({ length: 20 }, (_, i) => L(100 + i * 10, KOREAN[i % 3].text))];
        api.first = vi.fn(async () => gap);
        api.again = vi.fn(async () => ({ lines: [...gap, L(50, '저기 아저씨 이거 두 개 주세요.')], holes: [] }));
        await go();
        expect([api.again, api.places, api.other].map(f => f.mock.calls.length)).toEqual([1, 0, 1]);
    });
});

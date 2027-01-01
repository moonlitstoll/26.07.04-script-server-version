// '이 근처에 빠진 말이 있을 수 있어요' 줄: 누르면 소리만, [복구]를 눌러야 다시 듣는다(2027-01-01 사용자 결정).
// 실제 훅과 실제 listenPlaces를 돌린다. 구글(fetch)과 React만 가짜다. 낱말은 모두 지어낸 것이다.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { Buffer } from 'node:buffer';

vi.mock('react', async (orig) => ({
    ...(await orig()),
    useState: (v) => [typeof v === 'function' ? v() : v, () => {}],
    useRef: (v) => ({ current: v }),
    useCallback: (fn) => fn,
    useEffect: () => {},
    useLayoutEffect: (fn) => { fn(); },
}));
const RATE = 16000, SEC = 300;
const AUDIO = (() => { // 소리 값 = 몇 초째인지
    const buf = new ArrayBuffer(44 + SEC * RATE * 2), v = new DataView(buf);
    const ws = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    ws(0, 'RIFF'); v.setUint32(4, buf.byteLength - 8, true); ws(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
    v.setUint16(22, 1, true); v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    ws(36, 'data'); v.setUint32(40, SEC * RATE * 2, true);
    const pcm = new Int16Array(buf, 44);
    for (let s = 0; s < SEC; s++) pcm.fill(s, s * RATE, (s + 1) * RATE);
    return buf;
})();
vi.mock('../../utils/audioExtractor', async (orig) => ({ ...(await orig()), extractOriginalAudio: async () => new Blob([AUDIO], { type: 'audio/wav' }) }));
vi.mock('../../utils/mediaUtils', async (orig) => ({ ...(await orig()), getMediaDuration: async () => SEC }));
vi.mock('../../utils/MediaStore', () => ({ mediaStore: { saveFile: async () => {}, getFileFlexible: async () => null } }));
vi.mock('../cloudSync', () => ({ uploadMedia: async () => null, saveMeta: async () => {}, CLOUD_ENABLED: false }));
const { useMediaAnalysis } = await import('../../hooks/useMediaAnalysis');
const { sanitizeData } = await import('../../utils/mediaUtils');
const { readCacheMeta, parseCacheEntry, saveCacheEntry } = await import('../../utils/cacheUtils');
const { default: GapNote } = await import('../../components/GapNote');
const { gapNotesByIndex, restoreCost } = await import('../gapRelisten');

const L = (seconds, text) => ({ seconds, text });
const SCRIPT = [L(90, 'Zoka mivu talen ropi.'), L(94, 'Hanu keto velim dosa.'), L(104, 'Gabu nolde tirsa wemik.'), L(200, 'Pari luno bexa wopel girat.'), L(290, 'Bexa.')];
const NEW = L(99, 'Sibu rolan feku mida.');
const SAID = [...SCRIPT, NEW].sort((a, b) => a.seconds - b.seconds);
const MAYBE = { start: 95.2, end: 104.4, why: 'maybe', had: 0 };
const OTHER = { start: 200, end: 203, why: 'maybe', had: 0 };
const KEY = 'gemini_analysis_v.mp4_4';

let sent, answer, toasts, app, hook, gate;
const reply = (said, from, asWords) => {
    const inside = said.filter(l => l.seconds >= from && l.seconds < from + 40);
    if (!asWords) {
        const text = inside.map(l => `[00:${(l.seconds - from).toFixed(2).padStart(5, '0')}] || ${l.text}\n`).join('');
        return new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }], role: 'model' }, finishReason: 'STOP', index: 0 }] })}\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }
    const words = inside.flatMap(l => l.text.split(' ').map((word, i) => ({ word, startOffset: `${(l.seconds - from + i * 0.4).toFixed(3)}s`, endOffset: `${(l.seconds - from + i * 0.4 + 0.3).toFixed(3)}s` })));
    return Response.json({ candidates: [{ content: { parts: [{ text: 'x', audioTranscription: { text: 'x', words } }] }, finishReason: 'STOP' }] });
};
const BAD = () => new Response('{"error":{"message":"no"}}', { status: 400 });

beforeEach(() => {
    sent = []; toasts = []; gate = null;
    const store = new Map();
    vi.stubGlobal('localStorage', { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); }, key: (i) => [...store.keys()][i] ?? null, get length() { return store.size; } });
    vi.stubGlobal('FileReader', class {
        async readAsDataURL(blob) { const b = Buffer.from(await blob.arrayBuffer()); this.result = `data:audio/wav;base64,${b.toString('base64')}`; this.onload?.(); this.onloadend?.(); }
    });
    vi.stubGlobal('fetch', async (url, init) => {
        const asWords = String(url).includes('gemini-transcribe-1');
        const from = Buffer.from(/"data":"([^"]+)"/.exec(init.body)[1].slice(0, 64), 'base64').readInt16LE(44);
        sent.push({ asWords, from });
        if (gate) await gate;
        const said = answer(asWords);
        return said instanceof Response ? said : reply(said, from, asWords);
    });
    for (const m of ['log', 'warn', 'error']) vi.spyOn(console, m).mockImplementation(() => {});
    const file = new File(['abcd'], 'v.mp4', { type: 'video/mp4' });
    // 이미 번역까지 끝난 저장본(단어 시각이 없다)
    const data = sanitizeData(SCRIPT, SEC).map(d => ({ ...d, isAnalyzed: true, translation: '번역', analysis: '**x**: y' }));
    app = { files: [{ id: 'f', file, url: null, data, isAnalyzing: false, gapNotes: [MAYBE, OTHER] }] };
    saveCacheEntry(file, data, 'completed', { gapNotes: [MAYBE, OTHER] });
    const filesRef = { current: app.files };
    const quiet = () => {};
    hook = useMediaAnalysis({
        setFiles: (fn) => { app.files = typeof fn === 'function' ? fn(app.files) : fn; filesRef.current = app.files; }, filesRef,
        setActiveFileId: quiet, setIsSwitchingFile: quiet, resetPlayerState: quiet, refreshCacheKeys: quiet,
        apiKey: 'fake', stage1Model: 'gemini-3.1-flash-lite', stage2Model: 'gemini-3.1-flash-lite', stage3Model: 'gemini-3.1-flash-lite',
        listenTwiceEnabled: false, askSuspectsEnabled: false, speechAutoDetect: false,
        stage2AbortRef: { current: new Map() }, stage2ActiveRef: { current: new Map() },
        showToast: (t) => toasts.push(t),
    });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const shown = (note = MAYBE) => [...gapNotesByIndex(app.files[0].gapNotes, app.files[0].data).values()].flat().find(n => n.start === note.start);
const listens = () => sent.filter(s => s.from > 80 && s.from < 100); // 그 자리를 들은 요청(새 문장의 번역·대사 끝 요청은 빼고)
const press = async (n = shown()) => { await hook.listenGap('f', n); await vi.waitFor(() => expect(toasts.length).toBeGreaterThan(0), { timeout: 5000 }); };
const texts = () => app.files[0].data.map(d => d.text);

describe('복구', () => {
    it('두 모델이 같은 말을 적으면 새 문장으로 넣고, 그 줄만 없어진다. 있던 문장은 번역까지 그대로다', async () => {
        answer = () => SAID;
        const before = app.files[0].data;
        await press();
        expect(texts()).toEqual(SAID.map(l => l.text));
        const added = app.files[0].data[2];
        expect(Math.abs(added.seconds - 99)).toBeLessThan(1);
        expect(added.suspectMark.by).toEqual(['rescue']);
        expect(before.every(b => app.files[0].data.some(d => d.seconds === b.seconds && d.text === b.text && d.translation === '번역' && d.isAnalyzed))).toBe(true);
        expect(app.files[0].gapNotes).toEqual([OTHER]);
        expect(readCacheMeta(KEY).gapNotes).toEqual([OTHER]); // 다시 열어도 안 나온다
        expect(parseCacheEntry(KEY).rawData).toHaveLength(6);
        expect(toasts.map(t => t.message)).toEqual(['빠진 말 1문장을 넣었어요.']);
        expect(listens().map(s => s.asWords).sort()).toEqual([false, true]);
    });
    it('문장 가운데서 빠진 말도 새 문장으로 넣는다 — 있던 문장의 글은 안 바꾼다', async () => {
        const note = { start: 200.4, end: 204, why: 'maybe', had: 0 };
        app.files[0].gapNotes = [note];
        answer = () => [L(200, 'Pari luno sibu rolan feku mida bexa wopel girat.')];
        await hook.listenGap('f', shown(note));
        await vi.waitFor(() => expect(toasts).toHaveLength(1));
        expect(texts()).toEqual([...SCRIPT.slice(0, 4).map(l => l.text), 'sibu rolan feku mida', 'Bexa.']);
        expect(app.files[0].data[4].seconds).toBeGreaterThan(200);
    });
    it('새 말이 없으면 줄을 남기고 알린다', async () => {
        answer = () => SCRIPT;
        await press();
        expect(texts()).toEqual(SCRIPT.map(l => l.text));
        expect(app.files[0].gapNotes).toEqual([MAYBE, OTHER]);
        expect(toasts.map(t => t.message)).toEqual(['새로 찾은 말이 없어요.']);
    });
    it('두 모델이 서로 다르게 적었으면 넣지 않고 줄을 남긴다', async () => {
        answer = (asWords) => (asWords ? SAID : [...SCRIPT, L(99, 'Wopi dralen uske tonvi.')].sort((a, b) => a.seconds - b.seconds));
        await press();
        expect(texts()).toEqual(SCRIPT.map(l => l.text));
        expect(app.files[0].gapNotes).toEqual([MAYBE, OTHER]);
        expect(toasts[0].message).toContain('새로 찾은 말이 없어요');
        expect(toasts[0].message).toContain('서로 달라');
    });
    it('미심쩍은 답은 넣지 않고 줄을 남긴다: 늘어나 찍힌 문장을 또 들은 답, 틀린 단어를 바르게 적은 답', async () => {
        const at = (sec, ...more) => [...SCRIPT, ...more].filter(l => l.seconds !== sec).sort((a, b) => a.seconds - b.seconds);
        for (const said of [
            [...SCRIPT, L(99, 'Hanu keto velim dosa.')].sort((a, b) => a.seconds - b.seconds), // 94초 문장 뒤가 비어 있다 = 어디까지가 그 말인지 모른다
            at(94, L(94, 'Hanu keto velin sibu rolan feku mida dosa.')),
        ]) {
            toasts.length = 0;
            answer = () => said;
            await press();
            expect(texts()).toEqual(SCRIPT.map(l => l.text));
            expect(app.files[0].gapNotes).toEqual([MAYBE, OTHER]);
            expect(toasts[0].message).toContain('새로 찾은 말이 없어요');
        }
    });
    it('요청이 실패하면(한쪽만 실패해도) 줄을 남기고 실패했다고 알린다', async () => {
        for (const a of [() => BAD(), (asWords) => (asWords ? BAD() : SAID), (asWords) => (asWords ? SAID : BAD())]) {
            toasts.length = 0;
            answer = a;
            await press();
            expect(texts()).toEqual(SCRIPT.map(l => l.text));
            expect(app.files[0].gapNotes).toEqual([MAYBE, OTHER]);
            expect(toasts).toHaveLength(1);
            expect(toasts[0]).toMatchObject({ type: 'error' });
            expect(toasts[0].message).toMatch(/못 들었어요/);
        }
    });
    it('둘째 모델이 같은 줄을 되풀이한 답은 못 들은 것으로 친다', async () => {
        answer = (asWords) => (asWords ? SAID : [L(94, SCRIPT[1].text), ...[97, 98, 99, 100, 101].map(t => L(t, NEW.text)), SCRIPT[2]]);
        await press();
        expect(texts()).toEqual(SCRIPT.map(l => l.text));
        expect(app.files[0].gapNotes).toEqual([MAYBE, OTHER]);
    });
    it('Transcribe 1의 첫 답이 비면 좁게 들은 답의 시각으로 견준다', async () => {
        let n = 0;
        answer = (asWords) => (asWords && n++ === 0 ? [] : SAID);
        await press();
        expect(texts()).toEqual(SAID.map(l => l.text));
        expect(listens()).toHaveLength(3);
    });
    it('도는 중에 또 눌러도 한 번만 듣는다', async () => {
        answer = () => SAID;
        let open; gate = new Promise(r => { open = r; });
        const n = shown();
        const first = hook.listenGap('f', n);
        hook.listenGap('f', n);
        await vi.waitFor(() => expect(sent.length).toBe(2));
        hook.listenGap('f', n);
        open(); await first;
        await vi.waitFor(() => expect(toasts.length).toBeGreaterThan(0));
        await new Promise(r => setTimeout(r, 50));
        expect(listens()).toHaveLength(2); // 모델 둘이 한 번씩
        expect(texts()).toHaveLength(6);
    });
    it('인터넷이 없으면 보내지 않고 줄을 남긴다', async () => {
        vi.stubGlobal('navigator', { onLine: false });
        await press();
        expect(sent).toHaveLength(0);
        expect(app.files[0].gapNotes).toEqual([MAYBE, OTHER]);
    });
    it('닫기는 그 줄만 지우고 아무것도 안 보낸다', () => {
        hook.dismissGapNote('f', shown().from);
        expect(app.files[0].gapNotes).toEqual([OTHER]);
        expect(sent).toHaveLength(0);
    });
});

// 그려진 줄에서 누를 수 있는 것들
const buttons = (el, out = []) => {
    if (Array.isArray(el)) el.forEach(e => buttons(e, out));
    else if (el?.props) { if (el.type === 'button') out.push(el.props); buttons(el.props.children, out); }
    return out;
};
const text = (el) => (Array.isArray(el) ? el.map(text).join('') : el?.props ? text(el.props.children) : (typeof el === 'string' || typeof el === 'number') ? String(el) : '');
const draw = (why, props = {}) => {
    const calls = [];
    const el = GapNote({ note: { start: 78, end: 81, why, had: 0 }, onListen: () => calls.push('듣기'), onPlay: () => calls.push('소리'), onClose: () => calls.push('닫기'), ...props });
    return { el, calls, all: buttons(el), text: text(el) };
};
describe('표시 줄', () => {
    it("'maybe': 글을 누르면 소리, [복구]를 누르면 다시 듣기, ×는 닫기. 줄 바탕은 눌러도 아무 일 없다", () => {
        const { el, calls, all, text } = draw('maybe');
        expect(el.props.onClick).toBeUndefined();
        expect(all).toHaveLength(3);
        for (const b of all) b.onClick();
        expect(calls).toEqual(['소리', '듣기', '닫기']);
        expect(text).toContain('이 근처에 빠진 말이 있을 수 있어요');
        expect(text).toContain(`복구 약 ${restoreCost({ start: 78, end: 81 })}원`);
    });
    it('듣는 중에는 단추가 글로 바뀐다. 소리는 들을 수 있다', () => {
        const { all, calls, text } = draw('maybe', { busy: true });
        expect(text).toContain('듣는 중…');
        expect(text).not.toContain('복구');
        for (const b of all) if (!b.disabled) b.onClick();
        expect(calls).toEqual(['소리']);
    });
    it('다른 줄은 전과 같다: 글은 눌리지 않고, 마저 듣기는 over에만', () => {
        for (const [why, want] of [['over', ['듣기', '닫기']], ['fail', ['닫기']], ['moved', ['닫기']], ['none', ['닫기']]]) {
            const { all, calls, text } = draw(why);
            for (const b of all) b.onClick();
            expect([why, calls]).toEqual([why, want]);
            expect(text).not.toContain('복구');
            expect(text.includes('마저 듣기 1분·약 5원')).toBe(why === 'over');
        }
    });
    it('어림값은 들려 주는 소리 길이(앞뒤 여유 포함)에 맞춘다', () => {
        expect(restoreCost({ start: 78, end: 81 })).toBe(4);
        expect(restoreCost({ start: 0, end: 20 })).toBe(9);
    });
    it('소리는 미리 듣기 재생기로 낸다: 본 플레이어의 반복을 건드리지 않고 요청도 없다', () => {
        const a = readFileSync('src/App.jsx', 'utf8').replace(/\r\n/g, '\n');
        expect(a).toMatch(/const gapPreview = usePreviewPlayer\(mediaUrl, \{ onStart: pauseMainPlayer/);
        const play = a.slice(a.indexOf('const playGap ='), a.indexOf('const gapNoteLine ='));
        expect(play).toContain('gapPreview.play(');
        expect(play).not.toMatch(/listenGap|recoverGap|retranscribe/);
    });
});

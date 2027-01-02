// '이 근처에 빠진 말이 있을 수 있어요' 줄: 누르면 소리만, [복구]를 눌러야 다시 듣고, 사용자가 고르기 전에는 대본을 바꾸지 않는다(2027-01-01 사용자 결정).
// 실제 훅과 실제 듣기 함수를 돌린다. 구글(fetch)과 React만 가짜다. 낱말은 모두 지어낸 것이다.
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
const { getTrash } = await import('../../utils/trashUtils');
const { default: GapNote } = await import('../../components/GapNote');
const { gapNotesByIndex, restoreCost } = await import('../gapRelisten');

const L = (seconds, text) => ({ seconds, text });
const SCRIPT = [L(90, 'Zoka mivu talen ropi.'), L(94, 'Hanu keto velim dosa.'), L(104, 'Gabu nolde tirsa wemik.'), L(200, 'Pari luno bexa wopel girat.'), L(290, 'Bexa.')];
const NEW = L(99, 'Sibu rolan feku mida.');
const SAID = [...SCRIPT, NEW].sort((a, b) => a.seconds - b.seconds);
const MAYBE = { start: 95.2, end: 104.4, why: 'maybe', had: 0 };
const WIDE = { ...MAYBE, end: 106, had: 1 }; // 뒤 문장 안까지 덮은 표시
const OTHER = { start: 200, end: 203, why: 'maybe', had: 0 };
const KEY = 'gemini_analysis_v.mp4_4';

let sent, asked, answer, toasts, app, hook, gate, pick, shownChoices;
const words = (said, from) => said.filter(l => l.seconds >= from && l.seconds < from + 40)
    .flatMap(l => l.text.split(' ').map((word, i) => ({ word, startOffset: `${(l.seconds - from + i * 0.4).toFixed(3)}s`, endOffset: `${(l.seconds - from + i * 0.4 + 0.3).toFixed(3)}s` })));
const reply = (said, from, finishReason = 'STOP') => Response.json({ candidates: [{ content: { parts: [{ text: 'x', audioTranscription: { text: 'x', words: words(said, from) } }] }, finishReason }] });
const BAD = () => new Response('{"error":{"message":"no"}}', { status: 400 });

beforeEach(() => {
    sent = []; asked = []; toasts = []; gate = null; shownChoices = []; pick = () => null;
    const store = new Map();
    vi.stubGlobal('localStorage', { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); }, key: (i) => [...store.keys()][i] ?? null, get length() { return store.size; } });
    vi.stubGlobal('FileReader', class {
        async readAsDataURL(blob) { const b = Buffer.from(await blob.arrayBuffer()); this.result = `data:audio/wav;base64,${b.toString('base64')}`; this.onload?.(); this.onloadend?.(); }
    });
    vi.stubGlobal('fetch', async (url, init) => {
        const audio = /"data":"([^"]+)"/.exec(init.body);
        if (!audio) { asked.push(String(init.body)); return BAD(); } // 번역 요청
        const from = Buffer.from(audio[1].slice(0, 64), 'base64').readInt16LE(44);
        sent.push({ url: String(url), from });
        if (gate) await gate;
        const said = answer();
        return said instanceof Response ? said : reply(said, from);
    });
    for (const m of ['log', 'warn', 'error']) vi.spyOn(console, m).mockImplementation(() => {});
    const file = new File(['abcd'], 'v.mp4', { type: 'video/mp4' });
    // 이미 번역까지 끝난 저장본(단어 시각이 없다)
    const data = sanitizeData(SCRIPT, SEC).map(d => ({ ...d, isAnalyzed: true, translation: `번역 ${d.seconds}`, analysis: '**x**: y' }));
    app = { files: [{ id: 'f', file, url: null, data, isAnalyzing: false, gapNotes: [MAYBE, OTHER] }] };
    saveCacheEntry(file, data, 'completed', { gapNotes: [MAYBE, OTHER] });
    const filesRef = { current: app.files };
    app.set = (files) => { app.files = files; filesRef.current = files; };
    const quiet = () => {};
    hook = useMediaAnalysis({
        setFiles: (fn) => { app.set(typeof fn === 'function' ? fn(app.files) : fn); }, filesRef,
        setActiveFileId: quiet, setIsSwitchingFile: quiet, resetPlayerState: quiet, refreshCacheKeys: quiet,
        apiKey: 'fake', stage1Model: 'gemini-3.1-flash-lite', stage2Model: 'gemini-3.1-flash-lite', stage3Model: 'gemini-3.1-flash-lite',
        listenTwiceEnabled: false, askSuspectsEnabled: false, speechAutoDetect: false,
        stage2AbortRef: { current: new Map() }, stage2ActiveRef: { current: new Map() },
        showToast: (t) => toasts.push(t),
        chooseGap: async (c) => { shownChoices.push(c); return pick(c); },
    });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const shown = (note = MAYBE) => [...gapNotesByIndex(app.files[0].gapNotes, app.files[0].data).values()].flat().find(n => n.start === note.start);
const press = (note = MAYBE) => hook.listenGap('f', shown(note));
const texts = () => app.files[0].data.map(d => d.text);
const notes = () => [app.files[0].gapNotes, readCacheMeta(KEY).gapNotes];
const line = (ws) => ws.map(w => (w.diff ? `[${w.text}]` : w.text)).join(' ');
const untouched = (before) => {
    expect(app.files[0].data).toEqual(before);
    expect(parseCacheEntry(KEY).rawData.map(d => d.text)).toEqual(before.map(d => d.text));
};
const byTime = (...ls) => [...ls].sort((a, b) => a.seconds - b.seconds);

describe('복구', () => {
    it('다시 들은 글을 지금 대본과 나란히 보여 주고, 고르기 전에는 대본도 표시도 안 바꾼다. 요청은 Transcribe 1에 한 번', async () => {
        answer = () => SAID;
        const before = app.files[0].data;
        let choose; pick = () => new Promise(r => { choose = r; });
        const done = press();
        await vi.waitFor(() => expect(shownChoices).toHaveLength(1));
        untouched(before);
        expect(notes()).toEqual([[MAYBE, OTHER], [MAYBE, OTHER]]);
        expect(sent).toHaveLength(1);
        expect(sent[0].url).toContain('gemini-transcribe-1');
        expect(asked).toHaveLength(0);
        const c = shownChoices[0];
        expect(c.fileId).toBe('f');
        expect(c.oldLines).toEqual([]); // 그대로 두는 옆 문장은 창에 안 나온다
        expect(c.newLines.map(l => line(l.words))).toEqual(['[Sibu] [rolan] [feku] [mida.]']);
        expect(toasts).toHaveLength(0);
        choose(null); await done;
    });
    it('바꾸면 그 구간만 바뀌고 표시가 없어지고 새 문장의 번역이 이어진다. 글이 같은 문장은 번역을 그대로 쓴다', async () => {
        answer = () => SAID;
        pick = () => 'new';
        const before = app.files[0].data;
        await press();
        expect(texts()).toEqual(SAID.map(l => l.text));
        expect(before.every(b => app.files[0].data.some(d => d.seconds === b.seconds && d.text === b.text && d.translation === b.translation && d.isAnalyzed))).toBe(true);
        expect(app.files[0].data[2]).toMatchObject({ isAnalyzed: false });
        expect(app.files[0].data[2].suspectMark).toBeUndefined();
        expect(notes()).toEqual([[OTHER], [OTHER]]); // 다시 열어도 안 나온다
        expect(parseCacheEntry(KEY).rawData).toHaveLength(6);
        expect(toasts[0]).toMatchObject({ type: 'success', action: { label: '실행취소' } });
        expect(toasts[0].message).toContain('다시 들은 글로 바꿨어요');
        await vi.waitFor(() => expect(asked.join()).toContain('Sibu rolan feku mida.'));
    });
    it('뒤 문장이 조금 다르게 들려도 빠진 말만 들어가고 뒤 문장은 글·번역·시각이 그대로다(저장본·휴지통도)', async () => {
        answer = () => byTime(...SCRIPT.filter(l => l.seconds !== 104), NEW, L(104, 'Gabu dralen tirsa wemik.'));
        pick = () => 'new';
        const before = app.files[0].data;
        await press();
        expect(texts()).toEqual(SAID.map(l => l.text));
        expect(parseCacheEntry(KEY).rawData.map(d => d.text)).toEqual(SAID.map(l => l.text));
        expect(before.every(b => app.files[0].data.some(d => d.seconds === b.seconds && d.text === b.text && d.translation === b.translation && d.isAnalyzed))).toBe(true);
        expect(getTrash('v.mp4', 4)).toEqual([]);
        expect(shownChoices[0].oldLines).toEqual([]);
        expect(shownChoices[0].newLines.map(l => line(l.words))).toEqual(['[Sibu] [rolan] [feku] [mida.]']);
    });
    it('빠진 말이 문장 안에 있으면 그 문장이 다시 들은 글로 바뀌고, 옛 문장은 휴지통에 남는다. 실행취소하면 글·번역·표시가 모두 돌아온다', async () => {
        app.set([{ ...app.files[0], gapNotes: [WIDE, OTHER] }]);
        answer = () => byTime(...SCRIPT.filter(l => l.seconds !== 104), NEW, L(104, 'Gabu nolde osan deli ruta tirsa wemik.'));
        pick = () => 'new';
        const before = app.files[0].data;
        await press(WIDE);
        expect(texts()).toEqual(['Zoka mivu talen ropi.', 'Hanu keto velim dosa.', 'Sibu rolan feku mida.', 'Gabu nolde osan deli ruta tirsa wemik.', 'Pari luno bexa wopel girat.', 'Bexa.']);
        expect(getTrash('v.mp4', 4).map(t => t.text)).toEqual(['Gabu nolde tirsa wemik.']);
        toasts[0].action.onClick();
        expect(app.files[0].data.map(d => [d.seconds, d.text, d.translation, d.isAnalyzed])).toEqual(before.map(d => [d.seconds, d.text, d.translation, d.isAnalyzed]));
        expect(parseCacheEntry(KEY).rawData.map(d => d.text)).toEqual(SCRIPT.map(l => l.text));
        expect(notes()[0]).toEqual([WIDE, OTHER]);
        await new Promise(r => setTimeout(r)); // 대본이 저장된 뒤에 빠진다
        expect(getTrash('v.mp4', 4)).toEqual([]);
    });
    it('새 말이 시각이 밀린 문장 뒤에 들렸으면 옛 문장의 시각은 그대로 두고 새 말을 바로 뒤에 넣는다 — 창에서 본 순서대로', async () => {
        answer = () => byTime(...SCRIPT.filter(l => l.seconds !== 104), L(102.4, 'Gabu nolde tirsa wemik.'), L(103.6, 'Sibu gabu rolan.'));
        pick = () => 'new';
        const before = app.files[0].data;
        await press();
        const got = app.files[0].data.slice(2, 4);
        expect(got.map(d => d.text)).toEqual(['Gabu nolde tirsa wemik.', 'Sibu gabu rolan.']);
        expect(got[0].translation).toBe('번역 104');
        expect(got[0].seconds).toBe(104);
        expect(got[1].seconds).toBeCloseTo(104.05, 2);
        expect(getTrash('v.mp4', 4)).toEqual([]);
        toasts[0].action.onClick();
        expect(app.files[0].data.map(d => [d.seconds, d.text, d.translation])).toEqual(before.map(d => [d.seconds, d.text, d.translation]));
    });
    it('끝 문장이 표시 밖에 다르게 들려도 옛 글 그대로 남고, 창에 보인 글 그대로 들어간다', async () => {
        // 표시 끝(104.4) 뒤인 105초에 'wemik'이 'wemika'로 들렸다
        answer = () => byTime(...SCRIPT.filter(l => l.seconds !== 104), NEW, L(105, 'Gabu nolde tirsa wemika.'));
        pick = () => 'new';
        await press();
        const want = SAID.map(l => l.text);
        expect(texts()).toEqual(want);
        expect(parseCacheEntry(KEY).rawData.map(d => d.text)).toEqual(want);
        const seen = shownChoices[0].newLines.map(l => l.words.map(w => w.text).join(' '));
        expect(seen).toEqual(['Sibu rolan feku mida.']);
        expect(shownChoices[0].hear.end).toBeGreaterThan(100.4); // [소리 듣기]가 창에 보이는 글을 다 들려준다
    });
    it('다시 들은 글에 옆 문장이 없어도 [바꾸기] 뒤에 글·번역·시각이 그대로 남고(저장본도), 휴지통에도 안 간다. 실행취소하면 처음으로 돌아온다', async () => {
        pick = () => 'new';
        const before = app.files[0].data;
        for (const gone of [[94], [104], [94, 104]]) { // 앞 문장, 뒤 문장, 둘 다
            answer = () => SAID.filter(l => !gone.includes(l.seconds));
            shownChoices.length = 0; toasts.length = 0;
            await press();
            expect(texts()).toEqual(SAID.map(l => l.text));
            expect(parseCacheEntry(KEY).rawData.map(d => d.text)).toEqual(SAID.map(l => l.text));
            expect(before.every(b => app.files[0].data.some(d => d.seconds === b.seconds && d.text === b.text && d.translation === b.translation && d.isAnalyzed))).toBe(true);
            expect(getTrash('v.mp4', 4)).toEqual([]);
            expect(shownChoices[0].newLines.map(l => line(l.words)).join()).toContain('[Sibu] [rolan] [feku] [mida.]');
            toasts[0].action.onClick();
            expect(app.files[0].data.map(d => [d.seconds, d.text, d.translation, d.isAnalyzed])).toEqual(before.map(d => [d.seconds, d.text, d.translation, d.isAnalyzed]));
            expect(notes()[0]).toEqual([MAYBE, OTHER]);
        }
    });
    it('안 나온 문장의 앞뒤로 새 말이 들리면 그 문장을 번역까지 그대로 가운데 두고, 창에도 그 차례로 보인다', async () => {
        const note = { ...MAYBE, start: 91, end: 103.5, had: 1 };
        app.set([{ ...app.files[0], gapNotes: [note, OTHER] }]);
        answer = () => byTime(SCRIPT[0], L(92, 'Osan deli.'), NEW, SCRIPT[2]); // 94초 문장만 안 들렸다
        pick = () => 'new';
        await press(note);
        const want = ['Osan deli.', 'Hanu keto velim dosa.', 'Sibu rolan feku mida.'];
        expect(shownChoices[0].newLines.map(l => l.words.map(w => w.text).join(' '))).toEqual(want);
        expect(texts().slice(1, 4)).toEqual(want);
        expect(app.files[0].data[2]).toMatchObject({ seconds: 94, translation: '번역 94', isAnalyzed: true });
        expect(getTrash('v.mp4', 4)).toEqual([]);
    });
    it('새 말은 들렸는데 넣을 자리가 분명하지 않으면 창 없이 알리고 대본과 줄을 그대로 둔다', async () => {
        // 들은 소리(86.2초부터)의 앞 끝에 긴 문장이 걸쳐 있고, 맞는 말이 하나도 없다
        const long = { ...app.files[0].data[0], seconds: 80, s: '01:20.00', timestamp: '01:20.00', text: Array(18).fill('Nemi').join(' '), o: undefined };
        app.set([{ ...app.files[0], data: [long, ...app.files[0].data] }]);
        saveCacheEntry(app.files[0].file, app.files[0].data, 'completed', { gapNotes: [MAYBE, OTHER] });
        answer = () => [L(87, 'Feku dila.'), L(97, 'Osan deli ruta pelo.'), L(106, 'Mida.')];
        const before = app.files[0].data;
        await press();
        expect(shownChoices).toEqual([]);
        expect(toasts.map(t => t.message)).toEqual(['새로 들린 말이 있는데 넣을 자리가 분명하지 않아 바꾸지 않았어요.']);
        untouched(before);
        expect(notes()).toEqual([[MAYBE, OTHER], [MAYBE, OTHER]]);
    });
    it('그대로 두면 대본은 같고 그 표시만 없어진다(저장본도). 실행취소하면 표시가 돌아온다', async () => {
        answer = () => SAID;
        pick = () => 'old';
        const before = app.files[0].data;
        await press();
        untouched(before);
        expect(notes()).toEqual([[OTHER], [OTHER]]);
        expect(toasts.map(t => t.message)).toEqual(['지금 대본을 그대로 뒀어요.']);
        toasts[0].action.onClick();
        untouched(before);
        expect(notes()).toEqual([[MAYBE, OTHER], [MAYBE, OTHER]]);
    });
    it('고르지 않고 닫으면 아무것도 안 바뀌고, 다시 눌러도 요청을 또 보내지 않는다', async () => {
        answer = () => SAID;
        const before = app.files[0].data;
        await press();
        untouched(before);
        expect(notes()[0]).toEqual([MAYBE, OTHER]);
        expect(toasts).toHaveLength(0);
        await press();
        expect(shownChoices).toHaveLength(2);
        expect(shownChoices[1].newLines).toEqual(shownChoices[0].newLines);
        expect(sent).toHaveLength(1);
    });
    it('새로 찾은 말이 없으면 창 없이 알리고 표시를 남긴다: 같은 글, 부호만 다른 글, 있던 말의 일부, 빈 답', async () => {
        for (const said of [SCRIPT, [...SCRIPT.slice(0, 2), L(104, 'gabu, nolde tirsa wemik?')], [...SCRIPT.slice(0, 2), L(104, 'Gabu nolde wemik.')], []]) {
            toasts.length = 0;
            answer = () => said;
            const before = app.files[0].data;
            await press();
            untouched(before);
            expect(shownChoices).toHaveLength(0);
            expect(notes()[0]).toEqual([MAYBE, OTHER]);
            expect(toasts).toEqual([{ message: '새로 찾은 말이 없어요.', type: 'success', answer: true }]); // answer: 앞 줄의 '실행취소' 안내에 가려지지 않는다
        }
        expect(sent).toHaveLength(4); // 새 말이 없던 답은 기억하지 않는다 — 누르면 다시 듣는다
    });
    it('못 들었으면 그렇다고 알리고 표시를 남긴다: 요청 실패, 덜 온 답', async () => {
        for (const bad of [BAD, () => reply(SAID, 86, 'MAX_TOKENS'), () => reply(SAID, 86, null)]) {
            toasts.length = 0;
            answer = bad;
            const before = app.files[0].data;
            await press();
            untouched(before);
            expect(shownChoices).toHaveLength(0);
            expect(notes()[0]).toEqual([MAYBE, OTHER]);
            expect(toasts).toMatchObject([{ message: '못 들었어요. 잠시 뒤 다시 눌러 주세요.', type: 'error' }]);
        }
    });
    it('듣는 중에도, 창이 떠 있는 동안에도 또 누르면 아무 일 없다(요청 한 번)', async () => {
        answer = () => SAID;
        let open; gate = new Promise(r => { open = r; });
        let choose; pick = () => new Promise(r => { choose = r; });
        const first = press();
        press();
        await vi.waitFor(() => expect(sent).toHaveLength(1));
        press();
        open();
        await vi.waitFor(() => expect(shownChoices).toHaveLength(1));
        press();
        choose('new'); await first;
        await new Promise(r => setTimeout(r, 50));
        expect(sent.filter(s => s.from > 80 && s.from < 100)).toHaveLength(1);
        expect(shownChoices).toHaveLength(1);
        expect(texts()).toHaveLength(6);
    });
    it('듣는 사이 다른 대본을 열었으면 어느 대본도 안 바꾸고, 돌아와 누르면 요청 없이 창이 뜬다', async () => {
        answer = () => SAID;
        pick = () => 'away';
        const mine = app.files[0].data;
        const other = { id: 'g', file: new File(['zz'], 'w.mp4'), url: null, data: sanitizeData([L(104, 'Dalo.')], SEC), isAnalyzing: false };
        app.set([...app.files, other]);
        await press();
        expect(app.files[0].data).toEqual(mine);
        expect(app.files[1].data).toEqual(other.data);
        expect(notes()[0]).toEqual([MAYBE, OTHER]);
        expect(toasts[0].message).toContain('다른 대본');
        pick = () => null;
        await press();
        expect(shownChoices).toHaveLength(2);
        expect(sent).toHaveLength(1);
    });
    it('듣는 사이 대본을 닫았으면 창을 안 띄우고 저장본을 그대로 둔다', async () => {
        answer = () => SAID;
        let open; gate = new Promise(r => { open = r; });
        const done = press();
        await vi.waitFor(() => expect(sent).toHaveLength(1));
        app.set([]);
        open(); await done;
        expect(shownChoices).toHaveLength(0);
        expect(parseCacheEntry(KEY).rawData.map(d => d.text)).toEqual(SCRIPT.map(l => l.text));
        expect(readCacheMeta(KEY).gapNotes).toEqual([MAYBE, OTHER]);
    });
    it('고르는 사이 그 구간이 바뀌었거나 대본이 닫혔으면 넣지 않는다', async () => {
        app.set([{ ...app.files[0], gapNotes: [WIDE, OTHER] }]);
        answer = () => byTime(...SCRIPT.filter(l => l.seconds !== 104), NEW, L(104, 'Gabu nolde osan deli ruta tirsa wemik.'));
        pick = () => { app.set(app.files.map(f => ({ ...f, data: f.data.filter(d => d.seconds !== 104) }))); return 'new'; };
        await press(WIDE);
        expect(texts()).toEqual(SCRIPT.filter(l => l.seconds !== 104).map(l => l.text));
        expect(toasts.map(t => t.type)).toEqual(['error']);
        pick = () => { app.set([]); return 'new'; };
        await press(WIDE);
        expect(app.files).toEqual([]);
        expect(parseCacheEntry(KEY).rawData.map(d => d.text)).toEqual(SCRIPT.map(l => l.text));
    });
    it('글이 없던 자리면 들은 글만 보여 주고, 바꾸면 그 자리에 넣는다', async () => {
        const note = { start: 97, end: 103, why: 'maybe', had: 0 };
        app.set([{ ...app.files[0], gapNotes: [note] }]);
        answer = () => SAID;
        pick = () => 'new';
        await press(note);
        expect(shownChoices[0].oldLines).toEqual([]);
        expect(texts()).toEqual(SAID.map(l => l.text));
        expect(app.files[0].gapNotes).toBeNull();
    });
    it('인터넷이 없으면 보내지 않고 표시를 남긴다', async () => {
        vi.stubGlobal('navigator', { onLine: false });
        press();
        await vi.waitFor(() => expect(toasts).toHaveLength(1));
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
        expect(restoreCost({ start: 78, end: 81 })).toBe(3);
        expect(restoreCost({ start: 0, end: 20 })).toBe(4);
    });
    it('소리는 미리 듣기 재생기로 낸다: 본 플레이어의 반복을 건드리지 않고 요청도 없다', () => {
        const a = readFileSync('src/App.jsx', 'utf8').replace(/\r\n/g, '\n');
        expect(a).toMatch(/const gapPreview = usePreviewPlayer\(mediaUrl, \{ onStart: pauseMainPlayer/);
        const play = a.slice(a.indexOf('const playGap ='), a.indexOf('const gapNoteLine ='));
        expect(play).toContain('gapPreview.play(');
        expect(play).not.toMatch(/listenGap|recoverGap|retranscribe/);
    });
    it('App 배선: 그 대본을 보고 있을 때만 창을 띄우고, 떠 있는 사이 대본이 바뀌면 고르지 않은 것으로 닫는다. 본 영상이 멈추는 것으로는 줄의 소리를 끄지 않는다', () => {
        const a = readFileSync('src/App.jsx', 'utf8').replace(/\r\n/g, '\n');
        expect(a).toMatch(/activeFileRef\.current\?\.id === payload\.fileId\s*\? new Promise\(resolve => setGapPick\(\{ \.\.\.payload, resolve \}\)\) : Promise\.resolve\('away'\)/);
        expect(a).toMatch(/gapPick\.fileId === activeFileId\) return;\n\s*gapPick\.resolve\(null\)/);
        expect(a).toMatch(/\{gapPick && activeFile\?\.id === gapPick\.fileId && \(\s*<GapChoiceDialog/);
        expect(a).toMatch(/setToastState\(prev => nextToast\(prev, next\)\)/);
        expect(a).toContain('{toastState && !gapPick && '); // 안내가 창의 글을 가리지 않는다
        expect(a).toMatch(/if \(isPlaying\) stopGapPreview\(\);/);
        expect(a).not.toMatch(/stopGapPreview\(\); \}, \[isPlaying, activeFileId/);
    });
});

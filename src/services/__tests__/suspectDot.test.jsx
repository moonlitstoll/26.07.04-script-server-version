// 두 번 듣기에서만 글이 달랐던 문장은 흐린 점, 뜻까지 이상한 문장은 '다시 전사' 단추 (2027-01-01 사용자 결정).
// 실제 카드를 그려 눌러 보고, 실제 훅으로 다시 전사까지 돌린다. 구글(fetch)과 React만 가짜다. 낱말은 모두 지어낸 것이다.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { Buffer } from 'node:buffer';

vi.mock('react', async (orig) => ({
    ...(await orig()),
    useState: (v) => [typeof v === 'function' ? v() : v, () => {}],
    useRef: (v) => ({ current: v }),
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
    useEffect: () => {},
    useLayoutEffect: (fn) => { fn(); },
}));
const RATE = 16000, SEC = 60;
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
const { hasSuspectBadge, onlyHeardDifferently, applySuspectMarks } = await import('../suspectCheck');
const { default: TranscriptItem } = await import('../../components/TranscriptItem');

const line = (by, extra = {}) => ({ seconds: 20, timestamp: '00:20.00', text: 'Hanu keto velim dosa.', ...(by ? { suspectMark: { t: 'Hanu keto velim dosa.', w: [], by } } : {}), ...extra });
const nodes = (el) => (Array.isArray(el) ? el.flatMap(nodes) : el?.props ? [el, ...nodes(el.props.children)] : []);
const textOf = (el) => (Array.isArray(el) ? el.map(textOf).join('') : el?.props ? textOf(el.props.children) : typeof el === 'string' ? el : '');
const draw = (item, props = {}) => nodes(TranscriptItem.type({ item, idx: 7, seekTo: () => {}, jumpToSentence: () => {}, ...props }));
const dot = (els) => els.find(e => e.props['data-suspect-dot']);
const button = (els) => els.find(e => e.type === 'button' && textOf(e).trim() === '다시 전사');
const look = (item, props) => { const els = draw(item, props); return [dot(els) && '점', button(els) && '단추'].filter(Boolean).join('+') || '없음'; };

describe('점과 단추로 나누기', () => {
    it('까닭마다: 두 번 듣기뿐이면 점, 뜻이 이상하다는 까닭이 하나라도 있으면 단추', () => {
        expect(look(line(null))).toBe('없음');
        expect(look(line(['listen']))).toBe('점');
        expect(look(line(['ask']))).toBe('단추');
        expect(look(line(['ask', 'listen']))).toBe('단추');
        expect(look(line(['listen', 'ask']))).toBe('단추');
        expect(look(line(null, { transcriptSuspect: '문맥상 이상' }))).toBe('단추');
        expect(look(line(['listen'], { transcriptSuspect: '문맥상 이상' }))).toBe('단추');
    });
    it('둘 다 아닌 까닭은 지금처럼 단추: 다른 모델이 들어 넣은 문장, 까닭이 안 적힌 옛 표시', () => {
        expect(look(line(['rescue']))).toBe('단추');
        expect(look(line(['listen', 'rescue']))).toBe('단추');
        expect(look(line([]))).toBe('단추');
    });
    it('저장했다 다시 열어도 같다. 글자를 고치면 둘 다 사라진다', () => {
        for (const [by, kind] of [[['listen'], '점'], [['ask', 'listen'], '단추'], [undefined, '단추']]) {
            const [back] = sanitizeData([line(by || [], by ? {} : { suspectMark: { t: 'Hanu keto velim dosa.' } })], SEC);
            expect(look(back)).toBe(kind);
            expect(look({ ...back, text: 'Hanu keto.' })).toBe('없음');
        }
        expect(onlyHeardDifferently(null)).toBe(false);
    });
    it('두 번 듣기 결과가 먼저 와 점이던 문장도 따로 묻기에 걸리면 단추가 된다', () => {
        const lines = [line(null)];
        const heard = applySuspectMarks(lines, lines, [{ at: 0, words: [], by: 'listen' }]);
        expect(look(heard[0])).toBe('점');
        expect(look(applySuspectMarks(heard, lines, [{ at: 0, words: ['keto'], by: 'ask' }])[0])).toBe('단추');
    });
    it('가리기 학습 중에는 둘 다 숨긴다', () => {
        expect(look(line(['listen']), { drillMode: true })).toBe('없음');
        expect(look(line(['ask']), { drillMode: true })).toBe('없음');
    });
    it('점에는 화면 읽기용 이름이 있고, 누르는 자리는 옆으로 44px·아래 문장 글자는 덮지 않는다', () => {
        const el = dot(draw(line(['listen'])));
        expect(el.type).toBe('button');
        expect(el.props['aria-label']).toMatch(/^다시 전사/);
        expect(el.props.className).toMatch(/(^| )w-11( |$)/);
        expect(el.props.className).toContain('before:inset-x-0');
        expect(el.props.className).toContain('before:-bottom-0.5'); // 카드 머리 줄 아래 빈칸(mb-0.5)까지만
    });
    it('표시 수는 그대로다: 점 + 단추 = 예전 단추', () => {
        const all = [null, ['listen'], ['ask'], ['ask', 'listen'], ['rescue'], []].map(by => line(by));
        const kinds = all.map(d => look(d));
        expect(kinds.filter(k => k !== '없음')).toHaveLength(all.filter(hasSuspectBadge).length);
    });
});

describe('누르면 둘 다 같은 다시 전사 길로 간다', () => {
    const SCRIPT = [line(null, { seconds: 10, timestamp: '00:10.00', text: 'Zoka mivu talen ropi.' }), line(['listen']), line(['ask'], { seconds: 30, timestamp: '00:30.00', text: 'Pari luno bexa wopel.', suspectMark: { t: 'Pari luno bexa wopel.', w: ['bexa'], by: ['ask'] } }), line(null, { seconds: 40, timestamp: '00:40.00', text: 'Feku rolan sibu mida.' })];
    let sent, app, hook, toasts, shown;
    beforeEach(() => {
        sent = []; toasts = []; shown = [];
        const store = new Map();
        vi.stubGlobal('localStorage', { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); }, key: (i) => [...store.keys()][i] ?? null, get length() { return store.size; } });
        vi.stubGlobal('FileReader', class {
            async readAsDataURL(blob) { const b = Buffer.from(await blob.arrayBuffer()); this.result = `data:audio/wav;base64,${b.toString('base64')}`; this.onload?.(); this.onloadend?.(); }
        });
        vi.stubGlobal('fetch', async (url, init) => {
            const audio = /"data":"([^"]+)"/.exec(init.body);
            if (!audio) return new Response('{"error":{"message":"no"}}', { status: 400 }); // 번역 요청
            const from = Buffer.from(audio[1].slice(0, 64), 'base64').readInt16LE(44); // 자른 소리의 첫 값 = 시작 초
            sent.push({ model: /models\/([^:]+)/.exec(String(url))[1], from });
            const said = { candidates: [{ content: { role: 'model', parts: [{ text: '[00:02.00] [Speaker A] || Gabu nolde tirsa.\n[END_OF_AUDIO]\n' }] }, finishReason: 'STOP' }] };
            return new Response(`data: ${JSON.stringify(said)}\r\n\r\n`, { headers: { 'Content-Type': 'text/event-stream' } });
        });
        for (const m of ['log', 'warn', 'error']) vi.spyOn(console, m).mockImplementation(() => {});
        const data = sanitizeData(SCRIPT, SEC).map(d => ({ ...d, isAnalyzed: true, translation: '번역', analysis: '**x**: y' }));
        app = { files: [{ id: 'f', file: new File(['abcd'], 'v.mp4', { type: 'video/mp4' }), url: null, data, isAnalyzing: false }] };
        const filesRef = { current: app.files };
        const quiet = () => {};
        hook = useMediaAnalysis({
            setFiles: (fn) => { app.files = typeof fn === 'function' ? fn(app.files) : fn; filesRef.current = app.files; }, filesRef,
            setActiveFileId: quiet, setIsSwitchingFile: quiet, resetPlayerState: quiet, refreshCacheKeys: quiet,
            apiKey: 'fake', stage1Model: 'gemini-transcribe-1', stage2Model: 'gemini-3.1-flash-lite', stage3Model: 'gemini-4-hydrogen',
            listenTwiceEnabled: false, askSuspectsEnabled: false, speechAutoDetect: false,
            stage2AbortRef: { current: new Map() }, stage2ActiveRef: { current: new Map() },
            showToast: (t) => toasts.push(t),
            chooseRetranscribe: async (c) => { shown.push(c); return {}; }, // 창을 그냥 닫음 = 지금 글
        });
    });
    afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

    it.each([['점', 1, dot, 18], ['단추', 2, button, 28]])('%s: 그 문장의 소리만 3단계 모델에 한 번 보내고, 지금 글과 새 글을 보여 준다. 닫으면 대본은 그대로', async (_, idx, find, from) => {
        const before = app.files[0].data;
        let run, stopped = 0;
        const el = find(draw(before[idx], { idx, onRetranscribe: (i) => { run = hook.retranscribeSentences('f', [i]); } }));
        el.props.onClick({ stopPropagation: () => { stopped++; } });
        await run;
        expect(stopped).toBe(1); // 카드 누르기(재생)로 넘어가지 않는다
        expect(sent).toEqual([{ model: 'gemini-4-hydrogen', from }]); // 문장 시작 2초 앞부터
        expect(shown).toHaveLength(1);
        expect(shown[0].items[0]).toMatchObject({ oldText: before[idx].text, newText: 'Gabu nolde tirsa.' });
        expect(app.files[0].data.map(d => [d.text, d.suspectMark])).toEqual(before.map(d => [d.text, d.suspectMark]));
    });
    it('App은 점과 단추에 같은 함수 하나를 준다(확인창 → 다시 전사)', () => {
        const src = readFileSync(new URL('../../App.jsx', import.meta.url), 'utf8');
        expect(src.match(/onRetranscribe=\{/g)).toHaveLength(1);
        expect(src).toContain('onRetranscribe={handleRetranscribeOne}');
        const calls = [];
        for (const [by, find] of [[['listen'], dot], [['ask'], button]]) find(draw(line(by), { onRetranscribe: (...a) => calls.push(a) })).props.onClick({ stopPropagation: () => {} });
        expect(calls).toEqual([[7], [7]]);
    });
});

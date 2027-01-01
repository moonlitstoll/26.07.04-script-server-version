// 딱지 늘리기 (services/suspectCheck.js, 2026-12-13 사용자 결정). 실제 함수에 fetch만 가짜로 넣어 돈 없이 본다.
// 지키는 것: ①시험(A-① c38)과 같은 요청(모델·지시문·묶음 25 + 앞뒤 5·온도 0.2·생각 low·JSON)
// ②묶음 밖 번호·못 읽는 답은 버리고, 한도·서버 오류만 다시 보낸다 ③딱지는 '그때 글자'에 붙어 글자가 바뀌면 사라진다
// ④훅이 받아쓰기 뒤에 검사를 걸고, 두 번 듣기는 1단계가 3.1 Flash Lite나 Transcribe 1일 때만 한다 ⑤번역을 다시 나눠도 딱지가 안 지워진다.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import {
    askBatches, buildAskPrompt, parseAskAnswer, askSuspects, applySuspectMarks, hasSuspectBadge, suspectWordsOf,
    ASK_MODEL, LISTEN_MODEL, listensTwice, ASK_PROMPT_HEAD,
} from '../suspectCheck';
import { sanitizeData } from '../../utils/mediaUtils';

afterEach(() => vi.unstubAllGlobals());

const texts = Array.from({ length: 60 }, (_, i) => `Câu số ${i}.`);
const okBody = (arr, u = { promptTokenCount: 800, candidatesTokenCount: 40, thoughtsTokenCount: 30 }) => ({
    candidates: [{ content: { parts: [{ text: JSON.stringify(arr) }] }, finishReason: 'STOP' }], usageMetadata: u,
});
const fakeFetch = (reply) => vi.fn(async (url, init) => {
    const r = await reply(url, JSON.parse(init.body));
    return { status: r.status ?? 200, json: async () => r.body };
});

describe('묶음과 지시문 — 시험과 같은 모양', () => {
    it('연속 25문장 + 앞뒤 5문장 참고', () => {
        const b = askBatches(60);
        expect(b.map(x => x.targets.length)).toEqual([25, 25, 10]);
        expect(b[1].targets[0]).toBe(25);
        expect(b[1].context).toEqual([20, 21, 22, 23, 24, 50, 51, 52, 53, 54]);
        expect(b[0].context).toEqual([25, 26, 27, 28, 29]);
        expect(b[2].context).toEqual([45, 46, 47, 48, 49]);
    });
    it('[확인]·[참고] 줄에 대본 번호를 그대로 쓴다', () => {
        const p = buildAskPrompt(texts, askBatches(60)[2]);
        expect(p.startsWith(ASK_PROMPT_HEAD)).toBe(true);
        expect(p).toContain('[참고] 49: Câu số 49.\n[확인] 50: Câu số 50.');
        expect(p.endsWith('[확인] 59: Câu số 59.')).toBe(true);
        expect(ASK_PROMPT_HEAD).toMatch(/JSON 배열만 출력: \[\{"i": 줄 번호, "w": "의심되는 원어"\}\] {2}의심이 없으면 \[\]\n\n$/);
    });
    it('답 읽기: 코드 울타리를 벗기고, 묶음 밖 번호·모양이 틀린 항목은 버린다. 못 읽으면 null', () => {
        expect(parseAskAnswer('```json\n[{"i":3,"w":"khanh"},{"i":99,"w":"x"},{"w":"y"}]\n```', [0, 1, 2, 3])).toEqual([{ i: 3, w: 'khanh' }]);
        expect(parseAskAnswer('[]', [0])).toEqual([]);
        expect(parseAskAnswer('잘 모르겠어요', [0])).toBeNull();
    });
});

describe('askSuspects — 실제 함수, 가짜 fetch', () => {
    it('3.8 Flash에 시험과 같은 설정으로 묻고 의심 단어를 문장별로 모은다', async () => {
        const f = fakeFetch((url, body) => {
            const first = Number(body.contents[0].parts[0].text.match(/\[확인\] (\d+):/)[1]);
            return { body: okBody(first === 0 ? [{ i: 2, w: 'Sơ vin' }, { i: 2, w: 'lăn' }, { i: 7, w: 'khanh' }] : first === 25 ? [{ i: 30, w: 'lữa' }] : []) };
        });
        vi.stubGlobal('fetch', f);
        const r = await askSuspects(texts, 'KEY');
        expect(f).toHaveBeenCalledTimes(3);
        const [url, init] = f.mock.calls[0];
        expect(url).toBe(`https://generativelanguage.googleapis.com/v1beta/models/${ASK_MODEL}:generateContent`);
        expect(ASK_MODEL).toBe('gemini-3.8-flash');
        expect(init.headers['x-goog-api-key']).toBe('KEY');
        const g = JSON.parse(init.body).generationConfig;
        expect(g).toEqual({ temperature: 0.2, maxOutputTokens: 2000, responseMimeType: 'application/json', thinkingConfig: { thinkingLevel: 'low' } });
        expect([...r.flags]).toEqual([[2, ['Sơ vin', 'lăn']], [7, ['khanh']], [30, ['lữa']]]);
        expect(r.usage).toEqual({ in: 2400, out: 210, requests: 3 });
        expect(r.failed).toBe(0);
    });
    it('503은 잠깐 뒤 다시 보내고, 400은 다시 보내지 않고 그 묶음만 건너뛴다', async () => {
        vi.useFakeTimers();
        let n = 0;
        const f = fakeFetch((url, body) => {
            const first = Number(body.contents[0].parts[0].text.match(/\[확인\] (\d+):/)[1]);
            if (first === 0 && n++ === 0) return { status: 503, body: { error: { message: 'overloaded' } } };
            if (first === 25) return { status: 400, body: { error: { message: 'bad' } } };
            return { body: okBody(first === 0 ? [{ i: 1, w: 'a' }] : []) };
        });
        vi.stubGlobal('fetch', f);
        const p = askSuspects(texts, 'KEY');
        await vi.runAllTimersAsync();
        const r = await p;
        vi.useRealTimers();
        expect(f).toHaveBeenCalledTimes(4); // 0묶음 2번 + 25묶음 1번 + 50묶음 1번
        expect([...r.flags]).toEqual([[1, ['a']]]);
        expect(r.failed).toBe(1);
    });
    it('중단하면 AbortError', async () => {
        const ctrl = new AbortController();
        ctrl.abort();
        vi.stubGlobal('fetch', fakeFetch(() => ({ body: okBody([]) })));
        await expect(askSuspects(texts, 'KEY', { signal: ctrl.signal })).rejects.toMatchObject({ name: 'AbortError' });
    });
});

describe('딱지 넣기·보이기', () => {
    const lines = [
        { seconds: 1, text: 'Dạ vâng.' },
        { seconds: 2, text: 'Sơ vin có phải lăn tăn.' },
        { seconds: 3, text: 'Con bé đang khanh này.' },
    ];
    it('시각과 글자가 같은 문장에 붙이고, 두 방법의 결과를 합친다', () => {
        let live = lines.map(d => ({ ...d }));
        live = applySuspectMarks(live, lines, [{ at: 2, words: ['khanh'], by: 'ask' }]);
        live = applySuspectMarks(live, lines, [{ at: 2, words: [], by: 'listen' }, { at: 1, words: [], by: 'listen' }]);
        expect(live[2].suspectMark).toEqual({ t: 'Con bé đang khanh này.', w: ['khanh'], by: ['ask', 'listen'] });
        expect(live[1].suspectMark).toEqual({ t: 'Sơ vin có phải lăn tăn.', w: [], by: ['listen'] });
        expect(live[0].suspectMark).toBeUndefined();
        expect(live.map(hasSuspectBadge)).toEqual([false, true, true]);
        expect(suspectWordsOf(live[2])).toEqual(['khanh']);
    });
    it('그사이 고치거나 지운 문장에는 붙이지 않는다. 바뀐 것이 없으면 같은 배열', () => {
        const live = [lines[0], { ...lines[1], text: 'Sư huynh không phải lăn tăn.' }];
        const out = applySuspectMarks(live, lines, [{ at: 1, words: [], by: 'listen' }, { at: 2, words: ['khanh'], by: 'ask' }]);
        expect(out).toBe(live);
    });
    it('글자가 바뀌면(다시 전사·고치기) 딱지와 가릴 단어가 저절로 사라진다. 규칙 15 딱지는 그대로 보인다', () => {
        const marked = { ...lines[2], suspectMark: { t: lines[2].text, w: ['khanh'], by: ['ask'] } };
        const edited = { ...marked, text: 'Cũng biết đan khăn này.' };
        expect(hasSuspectBadge(edited)).toBe(false);
        expect(suspectWordsOf(edited)).toEqual([]);
        expect(hasSuspectBadge({ text: 'x', transcriptSuspect: '문맥상 이상' })).toBe(true);
    });
    it('저장했다 다시 열어도(sanitizeData) 딱지가 남는다', () => {
        const saved = [{ timestamp: '00:03.00', seconds: 3, text: 'Con bé đang khanh này.', suspectMark: { t: 'Con bé đang khanh này.', w: ['khanh', 7], by: ['ask'] } }];
        const back = sanitizeData(saved, 60);
        expect(back[0].suspectMark).toEqual({ t: 'Con bé đang khanh này.', w: ['khanh'], by: ['ask'] });
        expect(hasSuspectBadge(back[0])).toBe(true);
    });
});

describe('훅 배선 (소스 단정 — 훅은 브라우저 의존이라 실행해 볼 수 없다)', () => {
    const hook = readFileSync(fileURLToPath(new URL('../../hooks/useMediaAnalysis.js', import.meta.url)), 'utf8');
    const item = readFileSync(fileURLToPath(new URL('../../components/TranscriptItem.jsx', import.meta.url)), 'utf8');
    it('받아쓰기가 끝나 번역을 걸 때 검사도 건다', () => {
        const body = hook.slice(hook.indexOf('const runFullAnalysisInner'), hook.indexOf('const processAnalysisQueue'));
        expect(body).toMatch(/runSuspectCheck\(fileId, sourceFile, fileForAnalysis, data, duration, filled, spansOf\)/);
    });
    it('두 번 듣기는 1단계가 3.1 Flash Lite나 Transcribe 1일 때만, 3.1 Flash Lite로, 나눠 받아쓰기 없이', () => {
        expect(LISTEN_MODEL).toBe('gemini-3.1-flash-lite');
        expect(['gemini-3.1-flash-lite', 'gemini-transcribe-1', 'gemini-4-hydrogen', 'gemini-3.8-flash'].map(listensTwice)).toEqual([true, true, false, false]);
        const body = hook.slice(hook.indexOf('const runSuspectCheck'), hook.indexOf('Stage 1 실행 공통 로직'));
        expect(body).toMatch(/const listens = on\.listen && listensTwice\(stage1Model\) && /);
        expect(body).toMatch(/const listen = !listens \? Promise\.resolve\(\)/);
        expect(body).toMatch(/listenAgain\(fileForAnalysis, apiKey, LISTEN_MODEL,/);
        expect(body).toMatch(/listenFlagsCovered\(firstLines, againLines/);
    });
    it('번역을 다시 나누거나 빠진 말을 다시 물어도 앞 답의 [전사의심] 딱지를 지우지 않는다', () => {
        const keep = hook.match(/transcriptSuspect: res\.transcriptSuspect \|\| prev\.transcriptSuspect \|\| ''/g) || [];
        expect(keep.length).toBe(2);
    });
    it('대본을 지우면 도는 검사를 멈춘다', () => {
        const body = hook.slice(hook.indexOf('const forgetTranscript'), hook.indexOf('const cancelStage1'));
        expect(body).toMatch(/suspectCtrlRef\.current\.get\(fileKey\)\?\.abort\(\)/);
    });
    it('카드의 다시 전사 배지는 두 딱지를 같이 본다', () => {
        expect(item).toMatch(/!drillMode && hasSuspectBadge\(item\) &&/);
    });
});

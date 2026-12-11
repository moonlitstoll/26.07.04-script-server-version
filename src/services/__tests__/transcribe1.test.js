// 받아쓰기 전용 모델(gemini-transcribe-1) 응답 → 문장 줄. 실제 소스를 import 한다(사본 금지).
// 단어 값은 2026-12-11 실제 응답(t1 틱톡 드라마 앞부분, 칸 A t1_auto1_resp.json)에서 그대로 옮겼다.
import { describe, it, expect, vi } from 'vitest';
import { wordsFromResponse, wordsToLines, wordsInRange, linesForWindow, transcribeWords, offsetSeconds } from '../transcribe1';

const W = (word, s, e) => ({ word, startOffset: `${s}s`, endOffset: `${e}s` });
// 실제 응답처럼 parts가 둘로 나뉘어 온다
const REAL = {
    candidates: [{
        finishReason: 'STOP',
        content: {
            parts: [
                { text: 'Thủ tục…', audioTranscription: { languageCode: 'vi', words: [
                    W('Thủ', '0.200', '0.320'), W('tục', '0.320', '0.480'), W('xử', '0.480', '0.600'), W('lý', '0.600', '0.760'),
                    W('bạn', '0.760', '0.960'), W('gái', '0.960', '1.120'), W('về', '1.120', '1.320'), W('muộn.', '1.320', '2.520'),
                    W('Xin', '2.520', '2.760'), W('chào', '2.760', '3.040'), W('tiểu', '3.040', '3.200'), W('thư.', '3.200', '4.240'),
                ] } },
                { text: 'Bây giờ', audioTranscription: { languageCode: 'vi', words: [
                    W('Bây', '4.240', '4.400'), W('giờ', '4.400', '4.600'),
                ] } },
            ],
        },
    }],
    modelVersion: 'gemini-transcribe-1',
};

describe('wordsFromResponse', () => {
    it('parts를 전부 이어 붙이고 "0.200s" 시각을 초로 읽는다', () => {
        const ws = wordsFromResponse(REAL);
        expect(ws).toHaveLength(14);
        expect(ws[0]).toEqual({ w: 'Thủ', s: 0.2, e: 0.32 });
        expect(ws[13]).toEqual({ w: 'giờ', s: 4.4, e: 4.6 }); // 둘째 part의 마지막 단어
    });
    it('클립 시작(offset)을 더해 절대 시각으로', () => {
        const ws = wordsFromResponse(REAL, 53.3);
        expect(ws[0].s).toBeCloseTo(53.5, 6);
        expect(ws[7].e).toBeCloseTo(55.82, 6);
    });
    it('빈 응답·이상한 값은 건너뛴다', () => {
        expect(wordsFromResponse({})).toEqual([]);
        expect(wordsFromResponse({ candidates: [{ content: { parts: [{ text: 'x' }] } }] })).toEqual([]);
        expect(offsetSeconds({ seconds: '2', nanos: 500000000 })).toBe(2.5);
        expect(offsetSeconds('abc')).toBe(null);
    });
});

describe('wordsToLines', () => {
    it('문장 끝 부호에서 끊고, 앱 1단계 줄과 같은 모양을 만든다', () => {
        const lines = wordsToLines(wordsFromResponse(REAL));
        expect(lines.map(l => l.text)).toEqual(['Thủ tục xử lý bạn gái về muộn.', 'Xin chào tiểu thư.', 'Bây giờ']);
        expect(lines[1]).toMatchObject({ seconds: 2.52, startSeconds: 2.52, s: '00:02.52', timestamp: '00:02.52', o: 'Xin chào tiểu thư.', isAnalyzed: false, translation: '', a: '' });
    });
    it('부호가 없어도 단어 사이가 0.7초 넘게 비면 끊는다(0.7초 이하는 이어 둔다)', () => {
        const ws = [{ w: 'Không', s: 10, e: 10.3 }, { w: 'được', s: 10.3, e: 10.6 }, { w: 'Ơ', s: 11.31, e: 11.5 }, { w: 'kìa', s: 12.2, e: 12.4 }];
        expect(wordsToLines(ws).map(l => l.text)).toEqual(['Không được', 'Ơ kìa']);
    });
    it('부호만 따로 온 단어는 앞 단어에 붙이고, 부호만인 줄은 만들지 않는다', () => {
        const ws = [{ w: 'Vâng', s: 1, e: 1.2 }, { w: '.', s: 1.2, e: 1.2 }, { w: '…', s: 1.3, e: 1.3 }];
        expect(wordsToLines(ws).map(l => l.text)).toEqual(['Vâng.']);
    });
    it('분 넘는 시각도 mm:ss.xx로', () => {
        const [l] = wordsToLines([{ w: 'Hả?', s: 331.35, e: 331.6 }]);
        expect(l.s).toBe('05:31.35');
    });
    it('영상 끝 + 5초를 넘는 단어는 버린다', () => {
        expect(wordsToLines([{ w: 'a.', s: 10, e: 10.2 }, { w: 'b.', s: 16, e: 16.2 }], { hardLimit: 10 }).map(l => l.text)).toEqual(['a.']);
    });
});

describe('wordsInRange (구간 다시 받아쓰기)', () => {
    // 실측 모양: 앞 문장 끝 단어 "đây."가 구간 시작 직전에 걸쳐 있다(53.5~54.38). 가운데 시각 53.94 < 54.0 → 뺀다.
    it('단어 가운데 시각이 [시작, 끝) 안인 것만', () => {
        const ws = [{ w: 'đây.', s: 53.5, e: 54.38 }, { w: 'Dạ,', s: 54.38, e: 54.66 }, { w: 'chị', s: 54.66, e: 54.86 }, { w: 'đợi', s: 59.9, e: 60.3 }];
        expect(wordsInRange(ws, 54.0, 60.0).map(w => w.w)).toEqual(['Dạ,', 'chị']);
        // 구간보다 0.1초 일찍 시작한 첫 단어(가운데는 구간 안)는 살린다 — '단어 시작' 기준이면 잘린다(시험 칸 B)
        expect(wordsInRange([{ w: 'Chú', s: 9.9, e: 10.3 }], 10.0, 12).map(w => w.w)).toEqual(['Chú']);
    });
});

describe('linesForWindow (다시 받아쓰기 종류별)', () => {
    // 2026-12-11 PC 실측(t1, 클립 시작 7.88초): 1단계가 다음 문장 "À được."을 10.44초로 일찍 찍어
    // 문장 하나 다시 받아쓰기 구간이 [9.88, 10.44)가 됐다. 클립 머리에 앞앞 문장 꼬리 "nhà."와 앞 문장이 딸려 온다.
    const at = (w, s, e) => ({ w, s: s + 7.88, e: e + 7.88 });
    const ws = [at('nhà.', 0.08, 0.8), at('Anh', 0.8, 1.08), at('chưa', 1.08, 1.24), at('ngủ', 1.24, 1.48), at('à?', 1.48, 1.72),
        at('Thế', 1.72, 2.04), at('chúng', 2.04, 2.24), at('mình', 2.24, 2.36), at('đi', 2.36, 2.52), at('ngủ.', 2.52, 3.28),
        at('Được,', 3.28, 3.88), at('sau', 3.88, 4.16), at('10', 4.16, 4.4), at('giờ.', 4.4, 4.72)];
    it('문장 하나(교체)는 끝 단어를 자르지 않고, 구간과 안 겹치는 앞뒤 문장은 뺀다', () => {
        expect(linesForWindow(ws, { selfText: 'Chúng mình đi ngủ thôi.' }, 9.88, 10.44).map(l => l.text)).toEqual(['Thế chúng mình đi ngủ.']);
    });
    it('겹치는 게 없으면 전부 넘긴다(고르기는 selectWindowSentences)', () => {
        expect(linesForWindow(ws, {}, 30, 31)).toHaveLength(4);
    });
    it('구간·복구(recover)는 단어 가운데 시각으로 자른다', () => {
        expect(linesForWindow(ws, { recover: true }, 9.88, 10.44).map(l => l.text)).toEqual(['chúng mình đi']);
    });
});

describe('transcribeWords (요청)', () => {
    const okRes = (json) => ({ ok: true, status: 200, json: async () => json, text: async () => JSON.stringify(json) });
    const errRes = (status, message) => ({ ok: false, status, text: async () => JSON.stringify({ error: { message } }) });

    it('지시문·생각 설정·언어 없이 audioTranscriptionConfig.wordTimestamp만 보낸다', async () => {
        const fetchImpl = vi.fn(async () => okRes(REAL));
        const part = { inlineData: { mimeType: 'audio/wav', data: 'AAAA' } };
        const r = await transcribeWords(part, 'KEY', { fetchImpl, offset: 1 });
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        const [url, init] = fetchImpl.mock.calls[0];
        expect(url).toContain('/v1beta/models/gemini-transcribe-1:generateContent');
        expect(init.headers['x-goog-api-key']).toBe('KEY');
        const body = JSON.parse(init.body);
        expect(body.contents).toEqual([{ role: 'user', parts: [part] }]); // 소리 파트 하나뿐(지시문 글 없음)
        expect(body.generationConfig).toEqual({ audioTranscriptionConfig: { wordTimestamp: true } });
        expect(JSON.stringify(body)).not.toMatch(/languageCodes|thinking|systemInstruction|responseMimeType/);
        expect(r.words[0].s).toBeCloseTo(1.2, 6);
        expect(r.finishReason).toBe('STOP');
    });

    it('503은 다시 보내고 성공하면 그 결과를 쓴다', async () => {
        const fetchImpl = vi.fn()
            .mockResolvedValueOnce(errRes(503, 'overloaded'))
            .mockResolvedValueOnce(okRes(REAL));
        const r = await transcribeWords({ inlineData: {} }, 'KEY', { fetchImpl, retryDelaysMs: [1] });
        expect(fetchImpl).toHaveBeenCalledTimes(2);
        expect(r.words).toHaveLength(14);
    });

    it('연결이 끊겨도 다시 보낸다', async () => {
        const fetchImpl = vi.fn()
            .mockRejectedValueOnce(new TypeError('Failed to fetch'))
            .mockResolvedValueOnce(okRes(REAL));
        const r = await transcribeWords({ inlineData: {} }, 'KEY', { fetchImpl, retryDelaysMs: [1] });
        expect(fetchImpl).toHaveBeenCalledTimes(2);
        expect(r.words).toHaveLength(14);
    });

    it('400(키 오류 등)은 다시 보내지 않고 상태·문구를 담아 던진다', async () => {
        const fetchImpl = vi.fn(async () => errRes(400, 'API key not valid. Please pass a valid API key.'));
        await expect(transcribeWords({ inlineData: {} }, 'KEY', { fetchImpl, retryDelaysMs: [1] }))
            .rejects.toThrow(/\[400\] API key not valid/);
        expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('계속 503이면 4번 보내고 마지막 오류를 던진다', async () => {
        const fetchImpl = vi.fn(async () => errRes(503, 'The model is overloaded.'));
        await expect(transcribeWords({ inlineData: {} }, 'KEY', { fetchImpl, retryDelaysMs: [1] })).rejects.toThrow(/\[503\]/);
        expect(fetchImpl).toHaveBeenCalledTimes(4);
    });

    it('중단 신호면 AbortError', async () => {
        const ctrl = new AbortController(); ctrl.abort();
        await expect(transcribeWords({ inlineData: {} }, 'KEY', { fetchImpl: vi.fn(), signal: ctrl.signal })).rejects.toMatchObject({ name: 'AbortError' });
    });
});

// 1단계를 Transcribe 1로 골라도 대사 끝 찾기는 지시문이 필요하다 → 실제 detectSpeechEnds가 기본 모델로 요청하는지.
// (gemini.js를 그대로 부르고 네트워크만 가짜 — stage2FormatRetry.test.js와 같은 방식)
describe('대사 끝 찾기는 받아쓰기 전용 모델을 쓰지 않는다', () => {
    it('stage1이 gemini-transcribe-1이어도 요청 주소는 기본 모델', async () => {
        const { detectSpeechEnds } = await import('../gemini');
        const urls = [];
        vi.stubGlobal('fetch', vi.fn(async (url) => {
            urls.push(String(url));
            return new Response(JSON.stringify({
                candidates: [{ content: { role: 'model', parts: [{ text: '[0] 00:02.10\n[DONE]' }] }, finishReason: 'STOP', index: 0 }],
            }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }));
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        try {
            await detectSpeechEnds(null, 'k', 'gemini-transcribe-1', [{ index: 0, seconds: 1, text: 'Xin chào.' }],
                { mediaPartOverride: { fileData: { fileUri: 'https://x/files/abc', mimeType: 'audio/wav' } } });
        } finally { vi.unstubAllGlobals(); log.mockRestore(); }
        expect(urls.length).toBeGreaterThan(0);
        expect(urls.every(u => u.includes('gemini-3.1-flash-lite') && !u.includes('transcribe'))).toBe(true);
    });
});

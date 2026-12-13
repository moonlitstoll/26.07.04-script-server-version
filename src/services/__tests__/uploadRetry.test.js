// 구글 파일 보관함 올리기 실패 때 다시 올리기 — 실제 blobToGeminiPart(gemini.js)에 fetch·FileReader만 가짜로 물린다.
// 예전엔 한 번 실패하면 바로 직접 붙이기(inline)로 보내, 소리가 약 8분(15MB)을 넘으면 구글이 413을 돌려주고
// 화면엔 근거 없는 "파일이 너무 커요 / 15분" 안내가 떴다(tasks/script-four/answer-size.md).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { blobToGeminiPart, UploadFailedError, INLINE_FALLBACK_MAX_MB } from '../gemini';
import { stage1FailureNotice } from '../../utils/failureNotice';

const MB = 1024 * 1024;
// 바이트는 읽지 않는다(fetch 가짜, FileReader 가짜) — 크기·종류만 있으면 된다
const fakeAudio = (mb) => ({ size: Math.round(mb * MB), type: 'audio/wav' });
const NO_WAIT = { retryDelaysMs: [0, 0] };

let starts, uploads, inlineReads;
// plan: 올리기 시도마다 'ok' | 'net'(연결 끊김) | 숫자(그 상태로 실패)
function stubNetwork(plan) {
    starts = 0; uploads = 0;
    vi.stubGlobal('fetch', vi.fn(async (url) => {
        if (String(url).includes('/upload/v1beta/files')) {
            const step = plan[Math.min(starts, plan.length - 1)];
            starts++;
            if (step === 'net') throw new TypeError('Failed to fetch');
            if (typeof step === 'number') {
                const msg = step === 400 ? 'API key not valid. Please pass a valid API key.' : 'Internal error';
                return new Response(JSON.stringify({ error: { code: step, message: msg } }), { status: step });
            }
            return new Response('{}', { status: 200, headers: { 'X-Goog-Upload-URL': 'https://upload.example/session' } });
        }
        if (String(url).startsWith('https://upload.example/')) {
            uploads++;
            return new Response(JSON.stringify({ file: { name: 'files/abc', uri: 'https://gen.example/files/abc', mimeType: 'audio/wav', state: 'ACTIVE' } }), { status: 200 });
        }
        throw new Error('예상 못 한 요청: ' + url);
    }));
}

beforeEach(() => {
    inlineReads = 0;
    vi.stubGlobal('FileReader', class {
        readAsDataURL(blob) { inlineReads++; this.result = `data:${blob.type};base64,QUJD`; queueMicrotask(() => this.onloadend()); }
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('blobToGeminiPart — 올리기 실패 때 다시 올리기', () => {
    it('8MB 이하는 올리지 않고 직접 붙인다(예전 그대로)', async () => {
        stubNetwork(['ok']);
        const part = await blobToGeminiPart(fakeAudio(5), 'k', NO_WAIT);
        expect(part.inlineData).toBeTruthy();
        expect(starts).toBe(0);
    });

    it('한 번 실패한 뒤 다시 올려 성공하면 파일 주소로 보낸다(직접 붙이기 안 함)', async () => {
        stubNetwork(['net', 'ok']);
        const part = await blobToGeminiPart(fakeAudio(30), 'k', NO_WAIT);
        expect(part.fileData).toEqual({ fileUri: 'https://gen.example/files/abc', mimeType: 'audio/wav' });
        expect(starts).toBe(2);
        expect(uploads).toBe(1);
        expect(inlineReads).toBe(0);
    });

    it('서버 오류(500)도 다시 올린다', async () => {
        stubNetwork([500, 503, 'ok']);
        const part = await blobToGeminiPart(fakeAudio(30), 'k', NO_WAIT);
        expect(part.fileData).toBeTruthy();
        expect(starts).toBe(3);
    });

    it('3번 다 실패 + 작은 소리(한도 안)면 지금처럼 직접 붙인다', async () => {
        stubNetwork(['net']);
        const part = await blobToGeminiPart(fakeAudio(10), 'k', NO_WAIT);
        expect(starts).toBe(3);
        expect(part.inlineData).toBeTruthy();
        expect(inlineReads).toBe(1);
    });

    it('3번 다 실패 + 큰 소리(한도 넘음)면 직접 붙이지 않고 올리기 실패로 끝낸다', async () => {
        stubNetwork(['net']);
        const err = await blobToGeminiPart(fakeAudio(20), 'k', NO_WAIT).catch(e => e);
        expect(err).toBeInstanceOf(UploadFailedError);
        expect(starts).toBe(3);
        expect(inlineReads).toBe(0);
        // 화면 문구: extractTranscript가 붙이는 머리말까지 붙여 실제 경로대로 본다
        const n = stage1FailureNotice(`Analysis failed: API Error (Stage 1): ${err.message}`);
        expect(n.title).toBe('소리 올리기 실패');
        expect(n.title).not.toBe('파일이 너무 커요');
        expect(n.action).toBe('retry');
    });

    it('한도 경계: 한도 바로 위는 실패, 바로 아래는 직접 붙이기', async () => {
        stubNetwork(['net']);
        await expect(blobToGeminiPart(fakeAudio(INLINE_FALLBACK_MAX_MB + 0.1), 'k', NO_WAIT)).rejects.toBeInstanceOf(UploadFailedError);
        stubNetwork(['net']);
        const part = await blobToGeminiPart(fakeAudio(INLINE_FALLBACK_MAX_MB - 0.1), 'k', NO_WAIT);
        expect(part.inlineData).toBeTruthy();
        expect(INLINE_FALLBACK_MAX_MB).toBeLessThan(15); // base64 4/3배 → 20MB 요청 한도 안
    });

    it('키 오류(400)는 다시 올리지 않고, 큰 소리면 원문을 올려 보내 키 안내가 뜬다', async () => {
        stubNetwork([400]);
        const err = await blobToGeminiPart(fakeAudio(20), 'k', NO_WAIT).catch(e => e);
        expect(starts).toBe(1);
        expect(err).not.toBeInstanceOf(UploadFailedError);
        expect(stage1FailureNotice(`API Error (Stage 1): ${err.message}`).title).toBe('API 키 문제예요');
    });

    it('기본값은 간격을 두고 다시 올린다(바로 연달아 보내지 않음)', async () => {
        vi.useFakeTimers();
        stubNetwork(['net', 'net', 'ok']);
        const p = blobToGeminiPart(fakeAudio(30), 'k');
        await vi.advanceTimersByTimeAsync(0);
        expect(starts).toBe(1);
        await vi.advanceTimersByTimeAsync(1900);
        expect(starts).toBe(1);          // 2초 전엔 다시 안 보냄
        await vi.advanceTimersByTimeAsync(200);
        expect(starts).toBe(2);
        await vi.advanceTimersByTimeAsync(4800);
        expect(starts).toBe(2);          // 두 번째 간격은 5초
        await vi.advanceTimersByTimeAsync(300);
        expect(starts).toBe(3);
        expect((await p).fileData).toBeTruthy();
    });
});

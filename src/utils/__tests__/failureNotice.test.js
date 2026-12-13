import { describe, it, expect } from 'vitest';
import { stage1FailureNotice } from '../failureNotice';

describe('stage1FailureNotice — 전사 실패 화면 문구', () => {
    it('키 오류(실측 SDK 원문)는 "API 키 문제" + 설정 열기 버튼', () => {
        const raw = 'Analysis failed: API Error (Stage 1): [GoogleGenerativeAI Error]: Error fetching from https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse: [400 Bad Request] API key not valid. Please pass a valid API key. [{"@type":"type.googleapis.com/google.rpc.ErrorInfo","reason":"API_KEY_INVALID"}]';
        const n = stage1FailureNotice(raw);
        expect(n.title).toBe('API 키 문제예요');
        expect(n.action).toBe('settings');
        expect(n.raw).toBe(raw);           // 원문은 '자세히'용으로 보존
        expect(n.title).not.toMatch(/400|Error/);
    });
    it('키가 아예 없을 때도 설정으로', () => {
        expect(stage1FailureNotice('Analysis failed: Please set Gemini API Key in Settings.').action).toBe('settings');
    });
    it('429는 한도 안내 + 다시 시도', () => {
        const n = stage1FailureNotice('Analysis failed: API Error (Stage 1): [429 Too Many Requests] Resource has been exhausted (e.g. check quota).');
        expect(n.title).toBe('요청 한도에 걸렸어요');
        expect(n.action).toBe('retry');
    });
    it('503·overloaded는 서버 혼잡', () => {
        expect(stage1FailureNotice('API Error (Stage 1): [503 Service Unavailable] The model is overloaded.').title).toBe('구글 서버가 붐벼요');
    });
    it('gemini.js가 만든 [오류: …] 머리말은 제목으로, 나머지는 설명으로', () => {
        const n = stage1FailureNotice("Analysis failed: [오류: 구글 서버 과부하] 구글 AI 서버가 지금 붐빕니다(자동으로 3번 다시 보내 봄). 잠시 후 '다시 시도' 버튼을 눌러주세요.");
        expect(n.title).toBe('구글 서버 과부하');
        expect(n.detail).toMatch(/^구글 AI 서버가/);
        expect(n.action).toBe('retry');
    });
    it('AI가 글을 보냈는데 한 줄도 못 읽음 — 말소리 없음이 아니라 읽지 못함', () => {
        const raw = 'Analysis failed: API Error (Stage 1): API Error (Stage 1): No valid data found. Video might just be music/noise. (받은 글 17824자, 시각 못 읽은 줄 412개, 끝 사유 STOP, 앞부분: "[ 00:00.00] [Người nói] || Thái độ")';
        const n = stage1FailureNotice(raw);
        expect(n.title).toBe('받은 대본을 읽지 못했어요');
        expect(n.raw).toContain('[ 00:00.00]');
        expect(n.action).toBe('retry');
    });
    it('받은 글이 아주 짧으면(빈 답에 가까움) 그대로 말소리 없음', () => {
        expect(stage1FailureNotice('API Error (Stage 1): No valid data found. Video might just be music/noise. (받은 글 15자, 시각 못 읽은 줄 1개, 끝 사유 STOP, 앞부분: "[END_OF_AUDIO]")').title).toBe('말소리를 찾지 못했어요');
    });
    it('꼬리 안의 숫자·낱말(540자, 401, 500 nghìn, offline)이 다른 오류 규칙에 걸리지 않는다', () => {
        const base = 'Analysis failed: API Error (Stage 1): API Error (Stage 1): No valid data found. Video might just be music/noise.';
        for (const [len, head] of [[540, '[ 00:00.00] Xin chào'], [401, '[ 00:00.00] Xin chào'], [429, 'x'], [413, 'x'], [17824, '… Giá 500 nghìn đồng'], [2000, '… I am offline today, quota exceeds']]) {
            const n = stage1FailureNotice(`${base} (받은 글 ${len}자, 시각 못 읽은 줄 3개, 끝 사유 STOP, 앞부분: "${head}")`);
            expect(n.title).toBe('받은 대본을 읽지 못했어요');
        }
    });
    it('읽었지만 걸러 낸 줄뿐이면(음악 표시 등, 시각 못 읽은 줄 0개) 말소리 없음', () => {
        const n = stage1FailureNotice('API Error (Stage 1): No valid data found. Video might just be music/noise. (받은 글 540자, 시각 못 읽은 줄 0개, 끝 사유 STOP, 앞부분: "[00:00.00] (nhạc)")');
        expect(n.title).toBe('말소리를 찾지 못했어요');
    });
    it('말소리 없음', () => {
        expect(stage1FailureNotice('API Error (Stage 1): No valid data found. Video might just be music/noise.').title).toBe('말소리를 찾지 못했어요');
    });
    it('우리가 쓴 짧은 한국어 안내(취소)는 그대로 제목', () => {
        const n = stage1FailureNotice('전사를 취소했습니다. 다시 시도할 수 있습니다.');
        expect(n.title).toBe('전사를 취소했습니다. 다시 시도할 수 있습니다.');
        expect(n.detail).toBe('');
    });
    it('모르는 오류는 일반 문구 + 원문 보존', () => {
        const n = stage1FailureNotice('Analysis failed: TypeError: x is not a function');
        expect(n.title).toBe('받아쓰기에 실패했어요');
        expect(n.raw).toContain('TypeError');
    });
});

describe('stage1FailureNotice — 크기 안내는 정말 크기 오류일 때만 (2026-12-13)', () => {
    it("'exceeds'가 들어간 다른 오류는 '파일이 너무 커요'가 아니다", () => {
        for (const raw of [
            'Analysis failed: API Error (Stage 1): Retry count exceeds the configured limit',
            'API Error (Stage 1): The thinking level exceeds what this model supports.',
            'API Error (Stage 1): [400 Bad Request] Value exceeds allowed range for topP',
        ]) {
            const n = stage1FailureNotice(raw);
            expect(n.title).not.toBe('파일이 너무 커요');
            expect(n.title).not.toBe('영상이 너무 길어요');
            expect(n.title).toBe('받아쓰기에 실패했어요');
        }
    });
    it('요청이 너무 큼(413·payload size exceeds)은 크기 안내 — "15분" 근거 없는 숫자는 없다', () => {
        for (const raw of [
            'API Error (Stage 1): [GoogleGenerativeAI Error]: [413 Request Entity Too Large]',
            'API Error (Stage 1): [400 Bad Request] Request payload size exceeds the limit: 20971520 bytes.',
        ]) {
            const n = stage1FailureNotice(raw);
            expect(n.title).toBe('파일이 너무 커요');
            expect(n.detail).not.toMatch(/15분/);
            expect(n.detail).toMatch(/20MB/);
        }
    });
    it('토큰 한도 초과는 "영상이 너무 길어요"', () => {
        const n = stage1FailureNotice('API Error (Stage 1): [400 Bad Request] The input token count (1534567) exceeds the maximum number of tokens allowed (1048576).');
        expect(n.title).toBe('영상이 너무 길어요');
    });
    it('gemini.js가 만든 [오류: 소리 올리기 실패]는 그 제목 그대로 + 다시 시도', () => {
        const n = stage1FailureNotice("Analysis failed: API Error (Stage 1): [오류: 소리 올리기 실패] 구글 파일 보관함에 소리를 올리지 못했어요(자동으로 3번 해 봄). 인터넷 연결을 확인하고 잠시 후 '다시 시도'를 눌러 주세요.");
        expect(n.title).toBe('소리 올리기 실패');
        expect(n.action).toBe('retry');
    });
    it("올리기 원문(Upload failed (500))은 서버 혼잡이 아니라 '올리지 못했어요'", () => {
        const n = stage1FailureNotice('API Error (Stage 1): Upload failed (500): {"error":{"code":500,"message":"Internal error"}}');
        expect(n.title).toBe('소리를 올리지 못했어요');
        expect(n.action).toBe('retry');
    });
    it('올리기 시작에서 키 오류면 키 안내가 먼저', () => {
        const n = stage1FailureNotice('API Error (Stage 1): Upload start failed (400): {"error":{"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT"}}');
        expect(n.title).toBe('API 키 문제예요');
    });
});

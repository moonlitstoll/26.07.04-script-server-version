// [받아쓰기 전용 모델] gemini-transcribe-1 (2026-12-11 시험 뒤 추가)
//
// 이 모델은 지시문·JSON 모드·생각 설정을 받지 않고(JSON 모드는 400), 대신 단어마다 시작·끝 시각을 준다.
// 그래서 앱의 받아쓰기 줄 형식([mm:ss.xx] 문장)을 쓰지 않고, 단어를 받아 여기서 문장 줄로 묶는다.
//
// 시험(claude study 폴더 _workspace/boss/2026-12-11/opt-a·opt-b):
//  - 1단계: 정답률 89.7%(3.1 Flash Lite 88.1%, 4 Hydrogen 91.6%), 문장 시작 0.3초 안 80%(가장 정확), 10분 약 73원(추정).
//  - 3단계: 빠뜨린 문장 18/123(4 Hydrogen과 같음), 문장 하나 다시 받아쓰기에서 0.3초 넘게 일찍 찍은 적 0/48(4 Hydrogen 15/48).
//  - **언어를 지정하면(languageCodes ['vi-VN']) 10분 드라마 끝 75초를 3번 모두 통째로 빠뜨렸다** → 언어는 보내지 않는다(자동).
//  - 같은 소리를 보내면 결과가 글자·시각까지 매번 똑같다(다시 보내도 사고가 고쳐지지 않는다).
//  - 응답 parts가 여러 개로 나뉘어 올 때가 있다 → 전부 이어 붙인다.
//  - 숫자는 아라비아 숫자로 쓴다("300 m"). 화자 표시는 없다.

export const TRANSCRIBE_SENTENCE_GAP_SEC = 0.7; // 단어 사이가 이보다 길게 비면 문장을 끊는다(시험의 words2sent 규칙)
const SENTENCE_END = /[.?!…。？！]["'”’)\]]*$/;
const PUNCT_ONLY = /^[^\p{L}\p{N}]+$/u;
const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);
const MAX_ATTEMPTS = 4;
const REQUEST_TIMEOUT_MS = 6 * 60 * 1000; // 10분 소리가 약 20~25초 — 아주 긴 소리와 붐빌 때를 넉넉히

// "1.230s" / 1.23 / { seconds, nanos } → 초
export function offsetSeconds(v) {
    if (v == null) return null;
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    if (typeof v === 'string') {
        const n = parseFloat(v.replace(/s$/, ''));
        return Number.isFinite(n) ? n : null;
    }
    if (typeof v === 'object') {
        const n = Number(v.seconds || 0) + Number(v.nanos || 0) / 1e9;
        return Number.isFinite(n) ? n : null;
    }
    return null;
}

/** 응답 JSON → 단어 목록 [{w, s, e}] (절대 시각 = 클립 시각 + offset). parts를 전부 이어 붙인다. */
export function wordsFromResponse(json, offset = 0) {
    const out = [];
    for (const c of json?.candidates || []) {
        for (const p of c?.content?.parts || []) {
            for (const w of p?.audioTranscription?.words || []) {
                const word = (w.word ?? w.text ?? '').trim();
                const s = offsetSeconds(w.startOffset);
                if (!word || s == null) continue;
                const e = offsetSeconds(w.endOffset);
                out.push({ w: word, s: s + offset, e: (e ?? s) + offset });
            }
        }
    }
    out.sort((a, b) => a.s - b.s);
    return out;
}

/** 단어 가운데 시각이 [start, end) 안인 단어만(구간 다시 받아쓰기에서 앞뒤 이웃 문장 단어를 뺀다 — 시험 칸 B와 같은 기준) */
export function wordsInRange(words, start, end) {
    return words.filter(w => {
        const mid = (w.s + w.e) / 2;
        return mid >= start && mid < end;
    });
}

/**
 * 다시 받아쓰기에서 쓸 문장 줄 만들기.
 *  - 구간 다시 받아쓰기·빠진 곳 복구(w.recover): 단어 가운데 시각이 [구간 시작, 구간 끝) 안인 단어만으로 문장을 묶는다
 *    (앞뒤 이웃 문장 단어 빼기 — 시험 칸 B와 같은 방식).
 *  - 문장 하나 다시 받아쓰기(교체): 단어를 자르지 않고 문장으로 먼저 묶은 뒤, [구간 시작, 구간 끝)과 겹치는 문장만 남긴다.
 *    구간 끝은 '다음 문장 시작'인데 그 시각이 틀린 일이 많아, 단어로 자르면 끝 단어가 잘렸다
 *    (2026-12-11 PC 실측: "…đi ngủ."의 ngủ). 겹치지 않는 앞뒤 문장 조각("nhà." 같은)은 여기서 빠지고,
 *    겹치는 것 중 어느 것이 그 문장인지는 selectWindowSentences가 원래 문장과 견줘 고른다.
 */
export function linesForWindow(words, w, blockStart, blockEnd, opts = {}) {
    if (w && w.recover) return wordsToLines(wordsInRange(words, blockStart, blockEnd), opts);
    const lines = wordsToLines(words, opts);
    const overlap = lines.filter(l => l.startSeconds < blockEnd && (l.wordEnd ?? l.startSeconds) > blockStart + 0.15);
    return overlap.length ? overlap : lines;
}

const stamp = (sec) => {
    const t = Math.max(0, sec);
    const mm = Math.floor(t / 60).toString().padStart(2, '0');
    const ss = (t - Math.floor(t / 60) * 60).toFixed(2).padStart(5, '0');
    return `${mm}:${ss}`;
};

/**
 * 단어 → 받아쓰기 줄(앱의 1단계 줄과 같은 모양).
 *  ① 단어가 문장 끝 부호로 끝나면 그 뒤에서 끊는다 ② 다음 단어가 0.7초 넘게 늦게 시작하면 끊는다.
 *  부호만 따로 온 단어는 앞 단어에 붙인다. 문장 시작 = 첫 단어 시작.
 */
export function wordsToLines(words, { gap = TRANSCRIBE_SENTENCE_GAP_SEC, hardLimit = 0 } = {}) {
    const ws = words.filter(w => w && w.w && Number.isFinite(w.s) && !(hardLimit > 0 && w.s > hardLimit + 5));
    const lines = [];
    let cur = [];
    const flush = () => {
        if (!cur.length) return;
        let text = '';
        for (const w of cur) {
            if (text && PUNCT_ONLY.test(w.w)) text += w.w;
            else text = text ? `${text} ${w.w}` : w.w;
        }
        text = text.trim();
        if (text && !PUNCT_ONLY.test(text)) {
            const sec = cur[0].s;
            const ts = stamp(sec);
            lines.push({
                s: ts, o: text, timestamp: ts, seconds: sec, startSeconds: sec,
                text, translation: '', a: '', isAnalyzed: false,
                wordEnd: cur[cur.length - 1].e, // 마지막 단어 끝(다시 받아쓰기의 겹침 판정용 — 저장 때 sanitizeData가 뗀다)
            });
        }
        cur = [];
    };
    for (let i = 0; i < ws.length; i++) {
        const w = ws[i];
        cur.push(w);
        const next = ws[i + 1];
        const end = Number.isFinite(w.e) ? w.e : w.s;
        if (SENTENCE_END.test(w.w) || (next && next.s - end > gap)) flush();
    }
    flush();
    return lines;
}

const sleep = (ms, signal) => new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    const t = setTimeout(() => { signal?.removeEventListener?.('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')); };
    signal?.addEventListener?.('abort', onAbort, { once: true });
});

/**
 * 소리 파트(inlineData 또는 fileData) 하나를 보내 단어 목록을 받는다.
 * 지시문·생각 설정·언어는 보내지 않는다(위 머리말). 429·5xx·연결 끊김은 몇 번 다시 보낸다.
 * @returns {Promise<{words: Array<{w,s,e}>, finishReason: string|null, modelVersion: string}>}
 */
export async function transcribeWords(part, apiKey, {
    modelId = 'gemini-transcribe-1', offset = 0, signal = null, fetchImpl = null, retryDelaysMs = [3000, 8000, 20000],
} = {}) {
    if (!apiKey) throw new Error('API Key is required');
    const doFetch = fetchImpl || ((...a) => fetch(...a));
    const body = JSON.stringify({
        contents: [{ role: 'user', parts: [part] }],
        generationConfig: { audioTranscriptionConfig: { wordTimestamp: true } },
    });
    let lastErr = null;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const ctrl = new AbortController();
        const onAbort = () => ctrl.abort();
        signal?.addEventListener?.('abort', onAbort, { once: true });
        const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
        let status = 0;
        try {
            const res = await doFetch(
                `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent`,
                { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey }, body, signal: ctrl.signal },
            );
            status = res.status;
            if (!res.ok) {
                const t = await res.text().catch(() => '');
                let msg = t;
                try { msg = JSON.parse(t)?.error?.message || t; } catch { /* 글자 그대로 */ }
                lastErr = new Error(`[${status}] ${String(msg).slice(0, 300)}`);
                lastErr.status = status;
                if (!RETRY_STATUSES.has(status)) throw lastErr;
            } else {
                const json = await res.json();
                const finishReason = json?.candidates?.[0]?.finishReason || null;
                const words = wordsFromResponse(json, offset);
                return { words, finishReason, modelVersion: json?.modelVersion || '' };
            }
        } catch (err) {
            if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
            if (err?.status && !RETRY_STATUSES.has(err.status)) throw err;
            if (!err?.status) lastErr = new Error(`연결 오류: ${err?.message || err}`); // 시간 초과·끊김
        } finally {
            clearTimeout(timer);
            signal?.removeEventListener?.('abort', onAbort);
        }
        if (attempt < MAX_ATTEMPTS - 1) {
            const wait = retryDelaysMs[Math.min(attempt, retryDelaysMs.length - 1)];
            console.warn(`[Transcribe] ${status || '연결'} 오류, ${wait / 1000}초 뒤 다시 (${attempt + 2}/${MAX_ATTEMPTS})`);
            await sleep(wait, signal);
        }
    }
    throw lastErr || new Error('받아쓰기 요청 실패');
}

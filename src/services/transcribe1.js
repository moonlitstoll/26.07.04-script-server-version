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
//
// [끝까지 받았는지 — 2026-12-30] 이 모델도 답이 중간에 끊길 수 있는데 예전엔 끝 사유를 기록만 해서, 앞부분만 온 답이
// 아무 표시 없이 짧은 대본으로 저장됐다(가짜 답으로 재현). 지금은 wordsReceiver가 답을 살펴 덜 왔으면 StreamIncompleteError를
// 던지고, 지시문 모델과 같은 이어받기 루프(gemini.js#transcribeWithResume)가 남은 소리를 다시 받는다.

import {
    StreamIncompleteError, createReplayGuard, isRunawayRepeat, isStreamComplete, isServerBusyError, hasLinesAfter,
    LOOP_DUP_LINES, TIMELINE_RESTART_BACK_SEC,
} from './stage1Resume';

export const TRANSCRIBE_SENTENCE_GAP_SEC = 0.7; // 단어 사이가 이보다 길게 비면 문장을 끊는다(시험의 words2sent 규칙)
export const STRETCHED_WORD_SEC = 3; // 한 단어가 이보다 길면 시각을 못 잡고 늘여 찍은 것(소리를 놓친 자리에서 단어마다 9초씩 찍힘)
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
    return rawWords(json, offset).sort((a, b) => a.s - b.s);
}
// 답에 온 순서 그대로(정렬 전)
function rawWords(json, offset) {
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
    return out;
}

/**
 * 시각이 크게(30초 넘게) 거꾸로 간 첫 자리의 단어 번호(답에 온 순서 기준, 없으면 -1).
 * 모델이 처음으로 돌아가 다시 쓴 것 — 시각순으로 섞으면 같은 말이 두 겹이 되므로 그 뒤는 버리고 이어받는다.
 */
export function restartIndex(words) {
    let max = -Infinity;
    for (let i = 0; i < words.length; i++) {
        if (words[i].s < max - TIMELINE_RESTART_BACK_SEC) return i;
        if (words[i].s > max) max = words[i].s;
    }
    return -1;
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

export const stamp = (sec) => {
    const t = Math.max(0, sec);
    const mm = Math.floor(t / 60).toString().padStart(2, '0');
    const ss = (t - Math.floor(t / 60) * 60).toFixed(2).padStart(5, '0');
    return `${mm}:${ss}`;
};

const GHOST_WORD_SEC = 5;
const LEAD_WORD_SEC = 0.3; // 늘어난 첫 단어의 진짜 길이 어림

/**
 * 말이 실제로 끝난 시각. 마지막 단어가 길게 늘어나 있으면 그 단어 시작 + 1초로 본다(뒤가 조용하거나 소리를 놓친 것).
 * 시각을 믿을 단어가 하나도 없으면(문장 전체가 늘어남) null — 빈 곳의 경계로 쓰지 않는다.
 */
function solidEndOf(ws) {
    let end = null;
    for (const w of ws) {
        const e = Number.isFinite(w.e) ? w.e : w.s;
        if (e - w.s <= STRETCHED_WORD_SEC) end = e;
        else if (end !== null || ws.length === 1) end = w.s + 1;
    }
    return end;
}

/**
 * 단어 → 받아쓰기 줄(앱의 1단계 줄과 같은 모양).
 *  ① 단어가 문장 끝 부호로 끝나면 그 뒤에서 끊는다 ② 다음 단어가 0.7초 넘게 늦게 시작하면 끊는다.
 *  부호만 따로 온 단어는 앞 단어에 붙인다. 문장 시작 = 첫 단어 시작.
 *  fixLead(빈 곳 다시 듣기만 켠다 — 첫 받아쓰기의 시각은 그대로): 첫 단어가 길게 늘어난 문장은 그 단어가 끝나는 때를 시작으로 보고,
 *    그 단어가 숫자뿐이면 헛것이라 뺀다(영화에서 "1"이 18초, 옛 영화 음악에서 "4"가 24초). 단어마다 5초를 넘는 두 단어 이하 문장도 뺀다
 *    (앞말의 잘린 꼬리 "Dạ có." 36초, 음악만 있는 곳의 "Nein." 97초).
 */
export function wordsToLines(words, { gap = TRANSCRIBE_SENTENCE_GAP_SEC, hardLimit = 0, fixLead = false } = {}) {
    const ws = words.filter(w => w && w.w && Number.isFinite(w.s) && !(hardLimit > 0 && w.s > hardLimit + 5));
    const lines = [];
    let cur = [];
    const long = (w) => w.e - w.s > STRETCHED_WORD_SEC;
    const flush = () => {
        if (fixLead && cur.length > 0 && cur.length <= 2 && cur.every(w => w.e - w.s > GHOST_WORD_SEC)) cur = [];
        if (fixLead && cur.length > 0 && long(cur[0]) && /^\p{N}+$/u.test(cur[0].w.trim())) cur = cur.slice(1);
        if (!cur.length) return;
        let text = '';
        const spans = []; // 글의 단어마다 [시작, 끝]
        for (const w of cur) {
            const e = Number.isFinite(w.e) ? w.e : w.s;
            if (text && PUNCT_ONLY.test(w.w)) { text += w.w; spans[spans.length - 1][1] = e; }
            else { text = text ? `${text} ${w.w}` : w.w; spans.push([w.s, e]); }
        }
        text = text.trim();
        if (text && !PUNCT_ONLY.test(text)) {
            const solidEnd = solidEndOf(cur);
            const sec = fixLead && cur.length > 1 && solidEnd !== null && long(cur[0]) ? cur[0].e - LEAD_WORD_SEC : cur[0].s;
            const ts = stamp(sec);
            lines.push({
                s: ts, o: text, timestamp: ts, seconds: sec, startSeconds: sec,
                text, translation: '', a: '', isAnalyzed: false,
                wordEnd: cur[cur.length - 1].e, // 마지막 단어 끝(다시 받아쓰기의 겹침 판정용 — 저장 때 sanitizeData가 뗀다)
                solidEnd, // 믿을 수 있는 말 끝(빈 곳 찾기용 — 저장 때 뗀다)
                spans, // 단어 시각(빠진 말 찾기용, utils/patchTalk — 저장 때 뗀다)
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
 * restarted: 답의 시각이 처음으로 되돌아가 그 뒤 단어를 버렸는지(restartIndex)
 * @returns {Promise<{words: Array<{w,s,e}>, finishReason: string|null, restarted: boolean, modelVersion: string}>}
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
                const finishReason = json?.candidates?.[0]?.finishReason || json?.promptFeedback?.blockReason || null;
                const raw = rawWords(json, offset);
                const cut = restartIndex(raw);
                const words = (cut >= 0 ? raw.slice(0, cut) : raw).sort((a, b) => a.s - b.s);
                return { words, finishReason, restarted: cut >= 0, modelVersion: json?.modelVersion || '' };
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

const lineKey = (l) => (l?.text || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/**
 * 같은 말 되풀이가 시작된 줄 번호(없으면 -1). 그 번호부터 버린다.
 *  - 1~4줄 묶음이 똑같이 이어져 LOOP_DUP_LINES(50)줄 넘게 되풀이되면 첫 묶음만 남긴다. 실제 대화의 "Bye bye" 몇 번이나
 *    노래 후렴은 50줄에 한참 못 미친다(2026-12-30까지 받은 진짜 답 전부에서 0번).
 *  - 끊는 부호 없이 길어진 한 줄이 같은 단어뿐이면(isRunawayRepeat) 그 줄부터.
 */
export function loopStart(lines, { minLines = LOOP_DUP_LINES, maxPeriod = 4 } = {}) {
    const keys = lines.map(lineKey);
    let first = -1;
    const mark = (i) => { if (first < 0 || i < first) first = i; };
    for (let p = 1; p <= maxPeriod; p++) {
        let run = 0;
        for (let i = p; i < keys.length; i++) {
            run = keys[i] === keys[i - p] ? run + 1 : 0;
            if (run >= minLines) { mark(i - run + 1); break; }
        }
    }
    const long = lines.findIndex(l => isRunawayRepeat(l.text));
    if (long >= 0) mark(long);
    return first;
}

/**
 * 받아쓰기 전용 모델용 '한 번 받기' — gemini.js#transcribeWithResume에 receive로 넘긴다.
 * 끝까지 온 답이면 줄을 돌려주고, 덜 왔으면(끝 사유가 STOP이 아님·되풀이·처음으로 되돌아감) 받은 데까지 담아
 * StreamIncompleteError를 던진다. '일찍 끝냄(STOP인데 영상 끝보다 1분 넘게 앞)'은 루프가 본다.
 *
 * 지시문 모델과 다른 점
 *  - 연결·서버 오류는 transcribeWords가 이미 4번 보낸 뒤다. 첫 요청이면 오류 그대로 던지고(예전과 같음),
 *    이어받던 중이면 noRetry로 넘겨 받은 데까지 저장하고 표시한다(앞부분까지 잃지 않게).
 *  - 같은 소리에는 같은 답이 온다 → 덜 온 답에 새 줄이 하나도 없으면 한 번만 더 보내 본다(같은 값을 여러 번 내지 않게).
 */
export function wordsReceiver(apiKey, { modelId = 'gemini-transcribe-1', send = transcribeWords } = {}) {
    let stuck = 0; // 덜 왔는데 앞으로 나아가지도 못한 답이 연달아 온 횟수
    return async (parts, { offset = 0, hardLimit = 0, signal = null, onPartial = null, priorLines = [], resumeAt = null } = {}) => {
        const resuming = resumeAt != null;
        let r;
        try {
            r = await send(parts[0], apiKey, { modelId, offset, signal });
        } catch (err) {
            if (err?.name === 'AbortError' || !resuming) throw err;
            throw Object.assign(new StreamIncompleteError(isServerBusyError(err) ? 'server' : 'network', [], err), { noRetry: true });
        }
        // 이어받은 소리의 앞 여유(RESUME_PAD_SEC)에 걸린 앞 문장 꼬리는 뺀다. 0.1초는 다시 들을 때 시각이 조금 당겨지는 몫
        const words = resuming ? wordsInRange(r.words, resumeAt - 0.1, Infinity) : r.words;
        let lines = wordsToLines(words, { hardLimit });
        console.log(`[Stage 1] 단어 ${words.length}개 → ${lines.length}문장 (끝 사유 ${r.finishReason || '없음'}, ${r.modelVersion || ''})`);

        let reason = null;
        if (!isStreamComplete({ finishReason: r.finishReason })) reason = r.finishReason || 'cut';
        else if (r.restarted) reason = 'restart';
        const loop = loopStart(lines);
        if (loop >= 0) { lines = lines.slice(0, loop); reason = 'loop'; }
        const guard = createReplayGuard(priorLines);
        for (const l of lines) {
            const from = guard.see(l);
            if (from !== null) { lines = lines.filter(x => x.seconds < from); reason = 'replay'; break; }
        }
        if (onPartial && lines.length > 0) onPartial([...lines]);
        if (reason) {
            stuck = (resuming ? hasLinesAfter(lines, resumeAt) : lines.length > 0) ? 0 : stuck + 1;
            throw Object.assign(new StreamIncompleteError(reason, lines), { noRetry: stuck >= 2 });
        }
        return lines;
    };
}

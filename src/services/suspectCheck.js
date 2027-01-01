// 잘못 받아쓴 문장에 '다시 전사' 딱지를 더 붙이기 (2026-12-13 사용자 결정 '딱지(배지) 늘리기: 만들기').
//
// 지금 딱지(2단계 번역이 적는 [전사의심], 규칙 15)는 크게 틀린 문장 62개 중 7개만 잡았다. 시험(2026-12-12, 정답 있는
// 527문장, tasks/script-test-plan/report-2.md)에서 두 방법을 합치니 49개를 잡고, 맞는 335문장 중 16~17개에 잘못 붙었다:
//  ① 따로 묻기 — 받아쓴 글만 3.8 Flash에 보내 "잘못 받아쓴 것 같은 말"을 JSON으로 받는다(30~32/62, 잘못 8).
//     어느 단어가 이상한지도 알려 줘서, 2번 기능(지어낸 뜻 가리기)이 그 단어의 풀이를 가린다.
//  ② 두 번 듣기 — 1단계와 같은 지시문으로 소리를 통째로 한 번 더 받아쓰고(3.1 Flash Lite), 두 단어 이상 다르게 적힌 문장
//     (utils/transcriptDiff.js). 단어는 알려 주지 않는다.
// 번역 지시문을 바꾸는 방법은 7개 그대로라 버렸다. 다시 제안하지 말 것.
// 값(11분 드라마 199문장): ①약 10원 + ②약 23원 = 영상 하나 98원 → 약 131원. 3.8 Flash 값이 2027년 1월부터 두 배.
// 결과는 문장의 suspectMark = { t: 그때 문장 글자, w: [의심 단어], by: ['ask'|'listen'] }에 담는다.
// 글자(t)를 같이 적어 두는 이유: 문장을 고치거나 다시 전사하면 글자가 바뀌어 딱지가 저절로 사라져야 한다.

import { isWordsModel } from '../constants/models';
import { gapRangeText, GAP_MIN_SEC } from './gapRelisten';

export const ASK_MODEL = 'gemini-3.8-flash';
// 두 번째로 듣는 모델. 2027-05-07에 없어지므로 그 전에 여기 한 줄만 바꾼다(새 모델로 표시 수를 다시 재고 바꿀 것)
export const LISTEN_MODEL = 'gemini-3.1-flash-lite';
/** 이 1단계 모델로 받아쓴 대본을 한 번 더 들어 볼지 — 표시의 맞음·헛표시를 재어 본 짝만 */
export const listensTwice = (stage1Model) => stage1Model === LISTEN_MODEL || isWordsModel(stage1Model);
export const ASK_BATCH = 25;      // 2단계 번역과 같은 묶음 크기
export const ASK_CONTEXT = 5;     // 앞뒤 참고 문장
const ASK_CONCURRENCY = 3;
const ASK_MAX_OUT = 2000;
const ASK_TIMEOUT_MS = 120000;
const ASK_RETRIES = 2;

// 시험 A-① c38과 같은 글(한 글자도 바꾸지 말 것 — 바꾸면 잡는 수가 달라진다)
export const ASK_PROMPT_HEAD = `아래는 영상의 말소리를 받아쓴 대본입니다. 비슷한 소리의 다른 말로 잘못 받아쓴 곳이 섞여 있습니다.
[확인] 줄마다, 잘못 받아쓴 것으로 의심되는 말이 있는지 보십시오. [참고] 줄은 앞뒤 흐름을 알기 위한 것입니다.
의심하는 경우: 그 언어에 없는 말, 이 자리에 쓰이지 않는 말, 그대로 읽으면 뜻이 통하지 않는 말, 앞뒤 대화와 이어지지 않는 말.
의심하지 않는 경우: 슬랭, 사투리, 감탄사, 이름, 섞어 쓴 외국어, 되풀이한 말, 뜻이 자연스럽게 통하는 문장.
JSON 배열만 출력: [{"i": 줄 번호, "w": "의심되는 원어"}]  의심이 없으면 []

`;

/** 연속 25문장씩 + 앞뒤 5문장 참고. 반환 [{ targets:[번호], context:[번호] }] */
export function askBatches(count, size = ASK_BATCH, ctx = ASK_CONTEXT) {
    const out = [];
    for (let s = 0; s < count; s += size) {
        const targets = [];
        for (let i = s; i < Math.min(count, s + size); i++) targets.push(i);
        const context = [];
        for (let i = Math.max(0, s - ctx); i < s; i++) context.push(i);
        for (let i = targets[targets.length - 1] + 1; i < Math.min(count, targets[targets.length - 1] + 1 + ctx); i++) context.push(i);
        out.push({ targets, context });
    }
    return out;
}

export function buildAskPrompt(texts, { targets, context }) {
    const t = new Set(targets);
    const lines = [...targets, ...context].sort((a, b) => a - b)
        .map(i => `${t.has(i) ? '[확인]' : '[참고]'} ${i}: ${String(texts[i] || '').replace(/\s*\n\s*/g, ' ')}`);
    return ASK_PROMPT_HEAD + lines.join('\n');
}

/** 답 글자 → [{ i, w }] (묶음 밖 번호·모양이 틀린 항목은 버린다). 못 읽으면 null */
export function parseAskAnswer(text, targets) {
    const t = new Set(targets);
    const s = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    let arr;
    try { arr = JSON.parse(s); } catch {
        const m = s.match(/\[[\s\S]*\]/);
        if (!m) return null;
        try { arr = JSON.parse(m[0]); } catch { return null; }
    }
    if (!Array.isArray(arr)) return null;
    return arr
        .map(x => ({ i: Number(x?.i), w: typeof x?.w === 'string' ? x.w.trim() : '' }))
        .filter(x => Number.isInteger(x.i) && t.has(x.i));
}

const sleep = (ms, signal) => new Promise((res, rej) => {
    if (signal?.aborted) { rej(new DOMException('Aborted', 'AbortError')); return; }
    const id = setTimeout(res, ms);
    signal?.addEventListener?.('abort', () => { clearTimeout(id); rej(new DOMException('Aborted', 'AbortError')); }, { once: true });
});

async function askOnce(prompt, apiKey, signal) {
    const ctrl = new AbortController();
    const stop = () => ctrl.abort();
    signal?.addEventListener?.('abort', stop, { once: true });
    const timer = setTimeout(stop, ASK_TIMEOUT_MS);
    try {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${ASK_MODEL}:generateContent`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
            signal: ctrl.signal,
            body: JSON.stringify({
                contents: [{ role: 'user', parts: [{ text: prompt }] }],
                generationConfig: { temperature: 0.2, maxOutputTokens: ASK_MAX_OUT, responseMimeType: 'application/json', thinkingConfig: { thinkingLevel: 'low' } },
            }),
        });
        const body = await res.json().catch(() => null);
        return { status: res.status, body };
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener?.('abort', stop);
    }
}

/**
 * ① 따로 묻기. 실패한 묶음은 건너뛴다(딱지만 덜 붙을 뿐 대본은 그대로).
 * @returns {{ flags: Map<number, string[]>, usage: { in: number, out: number, requests: number }, failed: number }}
 */
export async function askSuspects(texts, apiKey, { signal = null } = {}) {
    const flags = new Map();
    const usage = { in: 0, out: 0, requests: 0 };
    let failed = 0;
    const batches = askBatches(texts.length);
    let cursor = 0;
    const worker = async () => {
        while (cursor < batches.length) {
            if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
            const b = batches[cursor++];
            const prompt = buildAskPrompt(texts, b);
            let got = null;
            for (let attempt = 0; attempt <= ASK_RETRIES && !got; attempt++) {
                if (attempt > 0) await sleep(2000 * 2 ** (attempt - 1), signal);
                let r;
                try { r = await askOnce(prompt, apiKey, signal); } catch (e) {
                    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
                    console.warn('[딱지 묻기] 요청 실패:', e && e.message);
                    continue;
                }
                usage.requests++;
                const u = r.body?.usageMetadata;
                if (u) { usage.in += u.promptTokenCount || 0; usage.out += (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0); }
                if (r.status !== 200) {
                    console.warn(`[딱지 묻기] ${r.status}`, r.body?.error?.message || '');
                    if (r.status === 429 || r.status >= 500) continue; // 한도·서버 — 잠깐 뒤 다시
                    break;                                              // 키·요청 오류는 다시 해도 같다
                }
                const text = (r.body?.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
                got = parseAskAnswer(text, b.targets);
                if (!got) { console.warn('[딱지 묻기] 답을 읽지 못함:', text.slice(0, 120)); break; }
            }
            if (!got) { failed++; continue; }
            for (const { i, w } of got) {
                const words = flags.get(i) || [];
                if (w && !words.includes(w)) words.push(w);
                flags.set(i, words);
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(ASK_CONCURRENCY, batches.length) }, worker));
    return { flags, usage, failed };
}

/**
 * 두 번 듣기·빠진 말 찾기를 못 했을 때 한 번 띄우는 안내. 다 했으면 null.
 * @param {{ failed: 'listen'|'patch'|null, holes: {start,end}[], unheard: number, unsettled: number, words: boolean, duration: number }} r
 *   failed = 통째로 실패한 단계, holes = 둘째 글이 안 온 구간(1분 넘는 것만 알린다), unheard = 다시 듣지 못한 빈 곳 수, unsettled = 글이 갈렸는데 절반 넘게 못 들었을 때의 토막 수, words = 빠진 말까지 찾는 모델
 */
export function checkFailNotice({ failed = null, holes = [], unheard = 0, unsettled = 0, words = false, duration = 0 }) {
    const what = words ? '빠진 말이 있는지' : '잘못 받아쓴 문장이 있는지';
    if (failed === 'listen') return `두 번 듣기를 하지 못해서 ${what} 확인하지 못했어요. 대본은 그대로예요.`;
    if (failed === 'patch') return '빠진 말 찾기를 끝내지 못했어요. 대본은 그대로예요.';
    const miss = holes.map(h => ({ start: h.start, end: Math.min(h.end, duration || h.end) })).filter(h => h.end - h.start > GAP_MIN_SEC && Number.isFinite(h.end)).sort((a, b) => a.start - b.start);
    if (miss.length) return `두 번 듣기가 일부만 됐어요. ${miss.slice(0, 2).map(gapRangeText).join(', ')}${miss.length > 2 ? ' 등' : ''}은 ${what} 확인하지 못했어요.`;
    if (unsettled) return `두 번 들은 글이 서로 다른 ${unsettled}곳을 다시 듣지 못했어요. 고치지 않고 표시만 남겼어요.`;
    return unheard ? `글이 잠깐 빈 곳 ${unheard}곳을 다시 듣지 못했어요. 대본은 그대로예요.` : null;
}

const lineKeyOf = (d) => `${d?.seconds}|${d?.text ?? ''}`;

/**
 * 받은 딱지를 대본에 넣는다(순수). lines = 검사한 그때의 문장들, found = [{ at: 번호, words, by }]
 * 지금 대본(live)에서 '시각과 글자가 같은 문장'을 찾아 suspectMark를 붙인다 — 그사이 지우거나 고친 문장은 건너뛴다.
 * 같은 문장에 이미 같은 글자의 딱지가 있으면 단어·방법을 합친다. 바뀐 것이 없으면 live를 그대로 돌려준다.
 */
export function applySuspectMarks(live, lines, found) {
    if (!Array.isArray(live) || !found?.length) return live;
    const want = new Map();
    for (const f of found) {
        const d = lines[f.at];
        if (!d) continue;
        const k = lineKeyOf(d);
        const cur = want.get(k) || { w: [], by: [] };
        for (const w of f.words || []) if (w && !cur.w.includes(w)) cur.w.push(w);
        if (f.by && !cur.by.includes(f.by)) cur.by.push(f.by);
        want.set(k, cur);
    }
    let changed = false;
    const next = live.map(d => {
        const add = want.get(lineKeyOf(d));
        if (!add) return d;
        const old = d.suspectMark && d.suspectMark.t === d.text ? d.suspectMark : { t: d.text, w: [], by: [] };
        const w = [...old.w, ...add.w.filter(x => !old.w.includes(x))];
        const by = [...old.by, ...add.by.filter(x => !old.by.includes(x))];
        if (w.length === old.w.length && by.length === old.by.length && d.suspectMark === old) return d;
        changed = true;
        return { ...d, suspectMark: { t: d.text, w, by } };
    });
    return changed ? next : live;
}

/** 이 문장에 '다시 전사' 딱지를 보일지 — 규칙 15 신고 또는 지금 글자와 같은 글자에 붙은 검사 딱지 */
export function hasSuspectBadge(item) {
    if (!item) return false;
    if (item.transcriptSuspect) return true;
    return !!(item.suspectMark && item.suspectMark.t === item.text);
}

/**
 * 표시의 까닭이 '두 번 듣기에서 글이 달랐다' 하나뿐인가 — 그러면 단추 대신 흐린 점만 찍는다(2027-01-01 사용자 결정).
 * 1시간 영화 757문장 중 130문장에 단추가 붙었고 그중 96개가 이 까닭뿐이었다. 글의 뜻까지 이상한 문장(규칙 15·따로 묻기)과
 * 다른 모델이 들어 넣은 문장('rescue'), 까닭이 안 적힌 표시는 단추 그대로다.
 */
export function onlyHeardDifferently(item) {
    if (!hasSuspectBadge(item) || item.transcriptSuspect) return false;
    const by = item.suspectMark.by;
    return Array.isArray(by) && by.length > 0 && by.every(b => b === 'listen');
}

/** 2번 기능이 풀이를 가릴 단어(지금 글자와 같은 글자에 붙은 것만) */
export function suspectWordsOf(item) {
    const m = item?.suspectMark;
    return m && m.t === item.text && Array.isArray(m.w) ? m.w : [];
}

// [빈 곳 다시 듣기 — 2027-01-01 사용자 결정] 받아쓰기가 끝난 뒤 1분 넘게 글이 빈 곳만 잘라 Transcribe 1에 한 번 더 보내고,
// 나온 문장을 그 자리에 끼운다. 이미 있던 문장은 지우지도 바꾸지도 않는다.
//
// 왜: 받아쓰기 모델이 긴 영상 가운데 대사를 아무 표시 없이 빠뜨렸다(61분 영화 약 100초 50문장, 95분 여행 영상 91초 24문장,
// 2026-12-30 시험). '끝까지 받았는지' 검사(stage1Resume)는 끝만 봐서 이런 구멍을 못 잡는다. 같은 자리만 잘라 보내니 제대로 받았다.
//
// 끼울 때 맞추는 것(그때 그대로 끼우면 안 맞던 세 가지)
//  - 자리: 단어가 몇 초씩 늘어난 문장은 시각이 엉터리다(여행 영상 "Nó lạnh…"은 2208초 말이 2222~2310초에 걸쳐 찍힘).
//    그런 문장은 빈 곳의 경계로 쓰지 않는다. 새 문장은 다시 들은 제 시각을 그대로 쓰고 시각순으로 세운다 — 앞 문장보다 이른
//    시각은 생기지 않는다. (엉터리 시각에 맞춰 미루면 다섯 문장이 한 시각에 겹쳐 눌러도 제 말이 안 나온다. 있던 문장의 시각은 안 고친다)
//  - 겹침: 빈 곳 앞뒤 문장과 같은 말은 또 넣지 않는다(여행 영상 끝의 "Wow.").
//  - 시각: 문장 첫 단어가 길게 늘어나 있으면 첫 단어가 끝나는 때로 본다(영화 856초로 찍힌 문장이 실제로는 874초).
// 못 들은 곳(한도를 넘음 'over', 실패·답이 덜 옴 'fail'), 말이 다른 시각에 이미 적혀 있는 곳('moved'), 들었는데 말이 없는 곳('none')은
// notes로 돌려준다 — 말없이 넘기지 않는다.

import { wordsInRange, wordsToLines, loopStart, stamp } from './transcribe1';
import { isLeakedFrom } from '../utils/sentenceEdit';
import { sentenceSim, trimBoundaryOverlap } from '../utils/textOverlap';
import { shiftedLines } from '../utils/shiftedText';
import { tokens } from '../utils/transcriptDiff';
import { PATCH_PAD_SEC, PATCH_WIDE_SEC } from '../utils/patchTalk';

// ── 바꿀 수 있는 기준은 여기 두 줄뿐 ──
export const GAP_MIN_SEC = 60;      // 이보다 길게 글이 비면 다시 듣는다
export const GAP_BUDGET_SEC = 600;  // 영상 하나에 다시 듣는 소리의 합(초). 10분 = 약 45원

export const GAP_MODEL = 'gemini-transcribe-1';
const WON_PER_MIN = 4.5;     // GAP_MODEL로 1분 듣는 값(실측 2026-12-30: 말이 꽉 찬 구간 4.4원, 조용한 구간 2.7원)
const EDGE_PAD_SEC = 0.5;    // 자를 때 앞뒤 여유(첫·끝 단어 잘림 방지)
const EDGE_NEAR_SEC = 3;     // 경계에서 이 안의 줄만 '이웃 문장이 또 적힘'인지 본다
const DRIFT_SEC = 90;        // 새 문장 하나마다 이 안에 같은 긴 문장이 있으면 시각만 조금 밀린 같은 말로 본다. 더 크게 밀린 대목은 shiftedText가 찾는다
const SEC_PER_WORD = 0.3;    // 끝 시각을 모르는 문장(지시문 모델)의 길이 어림

const LOOP_LINES = 12;       // 빈 곳 하나 안에서 같은 말이 연달아 이만큼이면 헛말 되풀이(전체 받아쓰기의 기준 50보다 짧게 — 듣는 소리가 짧다)

const wordCount = (t) => (t || '').split(/\s+/).filter(Boolean).length;
const normText = (t) => (t || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const bare = (t) => (t || '').normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd'); // 성조·부호 뗀 글자(앞 문장 꼬리 견주기용)
const bySec = (a, b) => a.seconds - b.seconds;
const sameSay = (a, b) => {
    if (normText(a) === normText(b)) return true;
    return wordCount(a) >= 4 && wordCount(b) >= 4 && Math.min(sentenceSim(a, b), sentenceSim(b, a)) >= 0.75;
};

/**
 * 글이 minSec보다 길게 빈 곳(맨 앞·가운데·맨 끝). 시간순.
 * 문장 끝은 solidEnd(transcribe1#wordsToLines)를 쓰고, 없으면 단어 수로 어림한다. solidEnd가 null이면 시각을 믿을 수 없는 문장이라 건너뛴다.
 * @returns {Array<{start:number, end:number, from:number}>} from = 소리를 자를 시작(끝을 어림한 문장이면 그 문장부터 다시 듣는다)
 */
export function findGaps(lines, duration, minSec = GAP_MIN_SEC) {
    const gaps = [];
    let end = 0;      // 여기까지는 글이 있다
    let from = 0;
    let lastSec = null;
    for (const l of [...(lines || [])].sort(bySec)) {
        if (l.solidEnd === null) continue;
        if (l.seconds - end > minSec) gaps.push({ start: end, end: l.seconds, from });
        const known = Number.isFinite(l.solidEnd);
        // 같은 시각을 나눠 가진 문장들(뭉친 블록)은 길이를 이어 더한다
        const e = known ? l.solidEnd : (l.seconds === lastSec ? end : l.seconds) + wordCount(l.text) * SEC_PER_WORD;
        if (e >= end) { end = e; from = known ? Math.max(0, e - EDGE_PAD_SEC) : Math.max(0, l.seconds - EDGE_PAD_SEC); }
        lastSec = l.seconds;
    }
    if (duration - end > minSec) gaps.push({ start: end, end: duration, from });
    return gaps;
}

/**
 * 한도 안에서 들을 곳과 못 들을 곳을 앞에서부터 정한다. 남은 한도에 안 들어가는 곳은 통째로 건너뛰고 뒤의 짧은 곳을 본다.
 * 한 곳이 한도 전체보다 길면(무엇을 해도 안 들어감) 남은 한도만큼 앞부분만 듣는다.
 * @returns {{ listen: Array<{gap, from:number, to:number, cut:boolean}>, over: Array<{start,end}> }}
 */
export function planGaps(gaps, duration, budget = GAP_BUDGET_SEC, minSec = GAP_MIN_SEC) {
    const listen = [];
    const over = [];
    let left = budget;
    for (const gap of gaps) {
        const to = duration > 0 ? Math.min(duration, gap.end + EDGE_PAD_SEC) : gap.end;
        const len = to - gap.from;
        if (len <= left) { listen.push({ gap, from: gap.from, to, cut: false }); left -= len; }
        else if (len > budget && left > minSec) { listen.push({ gap, from: gap.from, to: gap.from + left, cut: true }); left = 0; }
        else over.push({ start: gap.start, end: gap.end });
    }
    return { listen, over };
}

// 글자 종류(라틴·한글·한자·가나·그 밖). 음악만 있는 곳에서 모델이 엉뚱한 언어의 헛말을 적는다
// (베트남어 영화 첫머리 음악에서 "レ…が。", "謝…個。" — 2026-12-30 실측) → 대본에 한 번도 없는 글자 종류만으로 된 문장은 넣지 않는다.
const SCRIPTS = [/\p{Script=Latin}/u, /\p{Script=Hangul}/u, /\p{Script=Han}/u, /[\p{Script=Hiragana}\p{Script=Katakana}]/u, /\p{Script=Thai}/u, /\p{Script=Cyrillic}/u, /\p{Script=Arabic}/u, /\p{Script=Devanagari}/u];
const scriptsOf = (t) => SCRIPTS.map((re, i) => (re.test(t || '') ? i : -1)).filter(i => i >= 0);

/**
 * 다시 들은 단어 → 끼울 문장. existing = 지금 대본(시간순). until = 여기까지만 믿는다(중간에 끊긴 답·앞부분만 들은 곳).
 * 말은 들렸지만 넣지 않은 문장은 seen에 담는다(moved = 다른 시각에 이미 있음, odd = 대본에 없는 글자) — 그 자리를 '글 없음'이라 하지 않으려고.
 */
export function gapLines(words, gap, existing, until = gap.end, seen = { moved: [], odd: [] }) {
    const before = existing.filter(l => l.seconds <= gap.start).slice(-3);
    const inner = existing.filter(l => l.seconds > gap.start && l.seconds < gap.end);
    const after = existing.filter(l => l.seconds >= gap.end).slice(0, 3);
    let lines = wordsToLines(wordsInRange(words, -Infinity, until), { fixLead: true });
    const prev = before[before.length - 1];
    // 빈 곳 끝에서 잘린 머리 조각("Update từ", "Em") — 뒤는 이미 있는 다음 문장이라 세 단어 이하면 넣지 않는다
    const tail = lines[lines.length - 1];
    if (tail && wordCount(tail.text) <= 3 && !/[.?!…。？！]["'”’)\]]*$/.test(tail.text)
        && words.some(w => (w.s + w.e) / 2 >= until && w.s < tail.wordEnd + 0.7)) lines = lines.slice(0, -1);
    // 빈 곳이 시작되기 전의 말 = 앞 문장이 잘려 또 적힌 것(글자가 조금 달라도: "thôi thôi nha." → "Thôi thôi nhá.").
    // 끝 시각을 모르는 문장(지시문 모델)은 그 문장부터 다시 들으므로 여기서 통째로 빠진다
    lines = lines.filter(l => (l.seconds + l.wordEnd) / 2 > gap.start && !(prev && l.seconds < gap.start && sentenceSim(bare(l.text), bare(prev.text)) === 1));

    // 앞 이웃이 또 적힌 것(통째로·꼬리만)
    while (lines.length && lines[0].seconds < gap.start + EDGE_NEAR_SEC
        && before.some(b => sameSay(lines[0].text, b.text) || isLeakedFrom(lines[0].text, b.text, 2))) lines = lines.slice(1);
    if (prev && lines.length && lines[0].seconds < gap.start + EDGE_NEAR_SEC) {
        const t = trimBoundaryOverlap(lines[0].text, prev.text, 'lead');
        if (t !== lines[0].text) lines = [{ ...lines[0], o: t, text: t }, ...lines.slice(1)];
    }
    // 뒤 이웃이 또 적힌 것
    while (lines.length && lines[lines.length - 1].seconds > gap.end - EDGE_NEAR_SEC
        && after.some(a => sameSay(lines[lines.length - 1].text, a.text) || isLeakedFrom(lines[lines.length - 1].text, a.text, 2))) lines = lines.slice(0, -1);

    // 이미 다른 시각에 적혀 있는 말: ①대목째 밀린 것(단어 시각이 없는 모델만) ②90초 안의 같은 긴 문장 ③늘어난 문장과 같은 말
    const loose = existing.filter(l => l.solidEnd === undefined);
    const shifted = shiftedLines(lines, loose);
    const close = (l, x) => l.seconds > x.seconds - DRIFT_SEC && l.seconds < Math.max(x.seconds, x.wordEnd || 0) + DRIFT_SEC;
    const already = (l) => shifted.has(l)
        || inner.some(x => close(l, x) && sameSay(l.text, x.text))
        || (wordCount(l.text) >= 4 && existing.some(x => close(l, x) && wordCount(x.text) >= 4
            && (sameSay(l.text, x.text) || (x.solidEnd === undefined && isLeakedFrom(l.text, x.text)))));
    lines = lines.filter(l => { if (!already(l)) return true; seen.moved.push(l); return false; });

    // 대본에 없는 글자 종류로만 된 문장
    const known = new Set(existing.flatMap(l => scriptsOf(l.text)));
    return lines.filter(l => {
        const s = scriptsOf(l.text);
        if (s.length === 0 || s.some(i => known.has(i))) return true;
        if (l.solidEnd !== null && wordCount(l.text) >= 2) seen.odd.push(l);
        return false;
    });
}

/** 새 문장을 시각 자리에 끼운다. 같은 시각이면 있던 문장이 앞. 있던 문장 객체는 그대로 쓴다 */
export const insertLines = (existing, added) => (added.length ? [...existing, ...added].sort(bySec) : existing);

// ── 듣다가 앱이 꺼졌을 때 이어 가기 ──
// 저장본에는 말 끝 시각(solidEnd)이 없다(sanitizeData가 뗀다). 다시 열어 이어 들을 때 없으면 기준이 '지시문 모델'로 바뀌어
// 진짜 되풀이 말이 '이미 적힌 말'로 버려지므로, 남은 일과 함께 따로 적어 두었다가 같은 시각의 문장에 되돌려 붙인다.
const at10 = (sec) => Math.round(sec * 10);
const round2 = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);
const packEnds = (lines) => lines.filter(l => l.solidEnd !== undefined).map(l => [at10(l.seconds), round2(l.solidEnd), round2(l.wordEnd)]);
function restoreEnds(lines, ends) {
    const bySecond = new Map();
    for (const e of ends || []) bySecond.set(e[0], [...(bySecond.get(e[0]) || []), e]);
    return lines.map(l => {
        const e = bySecond.get(at10(l.seconds))?.shift();
        return e ? { ...l, solidEnd: e[1], ...(e[2] === null ? {} : { wordEnd: e[2] }) } : l;
    });
}
const lineId = (l) => `${at10(l.seconds)}|${l.text}`;

/** '마저 듣기'를 누른 한 자리만 듣는 일감. data = 저장본을 거친 지금 대본(단어 시각이 없다) */
export function restForPlace(data, note, duration) {
    const to = duration > 0 ? Math.min(duration, note.end + EDGE_PAD_SEC) : note.end;
    const gap = { start: note.start, end: note.end };
    return {
        duration, missed: [], unsure: [], added: [],
        todo: [{ gap, from: Math.max(0, note.start - EDGE_PAD_SEC), to, cut: false }],
        ends: note.timed ? data.map(l => { const e = round2(l.seconds + wordCount(l.text) * SEC_PER_WORD); return [at10(l.seconds), e, e]; }) : [],
    };
}
/** 단추에 보일 길이와 어림값. 1분보다 짧으면 1분으로 친다 */
export function gapCost(n) {
    const min = Math.max(1, Math.round((n.end - n.start) / 60));
    return { min, won: Math.ceil(min * WON_PER_MIN) };
}
/** 줄을 눌러 소리를 들을 때 앞뒤로 더 들려 주는 길이(초) */
export const GAP_HEAR_PAD_SEC = 2;
/** [복구] 단추에 보일 어림값(앞뒤 여유를 붙여 세 번 들을 때. 실측 2027-01-01: Transcribe 1 1초 0.1원, 3.1 Flash Lite 1초 0.042원) */
export const restoreCost = (n) => {
    const sec = n.end - n.start;
    return Math.ceil((sec + PATCH_WIDE_SEC * 2) * 0.1 + (sec + PATCH_PAD_SEC * 2) * (0.1 + 0.042));
};
/** 한 자리를 더 들은 뒤의 표시: 그 자리의 옛 표시를 빼고, 아직 남은 것(results)만 넣는다 */
export const replaceNote = (notes, note, results) => [
    ...(notes || []).filter(n => !(n.start === note.start && n.end === note.end)),
    ...results.filter(n => n.start < note.end - 1 && note.start < n.end - 1),
].sort((a, b) => a.start - b.start);

/** 사용자가 직접 듣거나 닫은 자리는 나중에 또 듣지 않는다(값이 두 번). 남은 일이 없으면 null */
export function dropFromRest(rest, place) {
    if (!rest?.todo) return null;
    if (!place) return rest;
    const todo = rest.todo.filter(t => !overlaps(t.gap, place));
    return todo.length ? { ...rest, todo } : null;
}

const overlaps = (a, b) => a.start < b.end - 1 && b.start < a.end - 1;
const countInside = (data, n) => (data || []).filter(d => d.seconds > n.start + 1 && d.seconds < n.end - 1).length;

/**
 * 빈 곳을 찾아 다시 듣고 끼운다.
 * @param {(from:number, sec:number)=>Promise<object>} cut   소리를 잘라 보낼 파트로
 * @param {(part:object, offset:number)=>Promise<{words, finishReason, restarted}>} send  Transcribe 1 한 번
 * @param {boolean} tailHeard  끝의 빈 곳은 이미 같은 모델로 다시 들었다(끝이 음악인 영상) — 같은 소리에는 같은 답이 오므로 또 보내지 않는다
 * @param {(r:object)=>void} onStep  한 곳을 듣기 직전마다 '지금 멈추면 남길 대본'(아직 안 들은 곳은 'over')과 남은 일(rest)을 알린다.
 *   부르는 쪽이 둘 다 저장해 두면, 앱이 꺼져도 rest를 도로 넘겨 남은 곳만 이어 듣는다
 * @param {object} rest  지난번 onStep이 준 남은 일. 있으면 빈 곳을 새로 찾지 않고 남은 곳만 듣는다(이미 들은 곳은 또 듣지 않는다)
 * @returns {{ lines, notes: Array<{start,end,why:'none'|'over'|'fail'|'moved',had:number}>, listenedSec:number, added:number, addedLines:Array, tailOk:boolean }}
 *   tailOk = 맨 끝 빈 곳을 끝까지 다시 들었다('끝까지 못 받음' 표시를 거둬도 된다)
 */
export async function relistenGaps(lines, { duration = 0, cut, send, signal = null, tailHeard = false, onPartial = null, onStep = null, rest = null, minSec = GAP_MIN_SEC, budgetSec = GAP_BUDGET_SEC }) {
    const quiet = { lines, notes: [], listenedSec: 0, added: 0, addedLines: [], tailOk: false };
    if (!(duration > 0) || !Array.isArray(lines) || lines.length === 0) return quiet;
    const gaps = rest ? [] : findGaps(lines, duration, minSec).filter(g => !(tailHeard && g.end === duration));
    const { listen, over } = rest ? { listen: rest.todo, over: [] } : planGaps(gaps, duration, budgetSec, minSec);
    const missed = rest ? [...rest.missed] : over.map(g => ({ ...g, why: 'over' }));
    let out = rest ? restoreEnds(lines, rest.ends) : lines;
    let listenedSec = 0;
    let added = 0;
    const before = new Set(rest?.added || []);
    const addedLines = out.filter(l => before.has(lineId(l))); // 지난번에 끼운 문장도 '다시 들어 넣은 문장'이다
    let tailOk = !!rest?.tailOk;
    let failsInRow = 0;
    const unsure = [...(rest?.unsure || [])]; // 말은 들렸지만 넣지 않은 자리 — 남은 빈 곳을 '글 없음'이라 하지 않는다
    // timed: 단어 시각이 있는 모델의 대본 — 나중에 '마저 듣기'로 이 자리를 들을 때 기준을 맞추려고 적어 둔다(restForPlace)
    const timed = out.some(l => l.solidEnd !== undefined);
    const withHad = (list) => list.sort((a, b) => a.start - b.start).map(n => ({ ...n, had: countInside(out, n), ...(timed && n.why === 'over' ? { timed } : {}) }));
    const step = (from) => onStep?.({
        lines: out, addedLines: [...addedLines], tailOk: false,
        notes: withHad([...missed, ...listen.slice(from).map(({ gap }) => ({ start: gap.start, end: gap.end, why: 'over' }))]),
        rest: { duration, todo: listen.slice(from), missed: missed.map(({ start, end, why }) => ({ start, end, why })), unsure: [...unsure], tailOk, added: addedLines.map(lineId), ends: packEnds(out) },
    });
    for (const [k, { gap, from, to, cut: cutShort }] of listen.entries()) {
        step(k);
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        if (failsInRow >= 2) { missed.push({ start: gap.start, end: gap.end, why: 'fail' }); continue; } // 키·인터넷 문제 — 나머지도 같다
        let r;
        try {
            r = await send(await cut(from, to - from), from);
            failsInRow = 0;
        } catch (err) {
            if (err?.name === 'AbortError') throw err;
            failsInRow++;
            console.warn(`[빈 곳] ${stamp(gap.start)}~${stamp(gap.end)} 다시 듣기 실패:`, err?.message || err);
            missed.push({ start: gap.start, end: gap.end, why: 'fail' });
            continue;
        }
        listenedSec += to - from;
        // 답이 덜 왔으면(끝 사유 이상·처음으로 되돌아감·같은 말 되풀이) 마지막 줄 앞까지만 믿고 나머지는 '확인 못 함'
        const all = wordsToLines(r.words);
        const loop = loopStart(all, { minLines: LOOP_LINES });
        const broken = r.finishReason !== 'STOP' || r.restarted || loop >= 0;
        let until = gap.end;
        if (broken || cutShort) {
            const last = loop >= 0 ? all[loop] : all[all.length - 1];
            until = Math.min(gap.end, last ? last.seconds - 0.01 : gap.start);
            if (!broken && !(last?.wordEnd > to - 1)) until = to; // 앞부분만 들었어도 문장이 안 잘렸으면 들은 데까지
        }
        const seen = { moved: [], odd: [] };
        const fresh = gapLines(r.words, gap, out, until, seen);
        console.log(`[빈 곳] ${stamp(gap.start)}~${stamp(gap.end)} 다시 들음 → ${fresh.length}문장 (끝 사유 ${r.finishReason || '없음'})`);
        out = insertLines(out, fresh);
        added += fresh.length;
        addedLines.push(...fresh);
        if (until < gap.end) missed.push({ start: Math.max(gap.start, until), end: gap.end, why: broken ? 'fail' : 'over' });
        else if (gap.end === duration) tailOk = true;
        for (const l of seen.moved) unsure.push({ start: l.seconds, end: l.wordEnd, why: 'moved' });
        for (const l of seen.odd) unsure.push({ start: l.seconds, end: l.wordEnd, why: 'fail' });
        // '끝까지 못 받음' 대본의 뒷부분: 말이 나오다가 끝보다 1분 넘게 앞에서 멈췄으면 정상 끝(STOP)이어도 음악인지 덜 온 답인지 모른다
        const lastWord = all.filter(l => l.solidEnd !== null && l.seconds > gap.start).pop();
        if (gap.end === duration && until === gap.end && lastWord && duration - lastWord.wordEnd > minSec) {
            tailOk = false;
            unsure.push({ start: lastWord.wordEnd, end: duration, why: 'fail' });
        }
        // 세 단어 넘는 문장의 단어가 전부 길게 늘어났으면 모델이 그동안의 소리를 놓친 모양이다(여행 영상에서 그렇게 91초를 빠뜨렸다)
        // → '글 없음'이라 하지 않고 '확인 못 함'으로 남긴다
        for (const l of all) {
            if (l.solidEnd !== null || wordCount(l.text) < 3) continue;
            const [start, end] = [Math.max(gap.start, l.seconds), Math.min(until, l.wordEnd)];
            if (end - start > minSec) missed.push({ start, end, why: 'fail' });
        }
        if (fresh.length && onPartial) onPartial([...out]);
    }
    // 들었는데 아직 빈 곳 = 말이 없는 곳. 억지로 채우지 않고 비어 있다고만 적는다
    const why = (g) => ['fail', 'moved'].find(w => unsure.some(u => u.why === w && u.start < g.end && u.end > g.start)) || 'none';
    const silent = findGaps(out, duration, minSec).filter(g => !missed.some(m => overlaps(m, g))).map(g => ({ start: g.start, end: g.end, why: why(g) }));
    const notes = withHad([...missed, ...silent]);
    return { lines: out, notes, listenedSec, added, addedLines, tailOk };
}

// ── 다른 모델에게 한 번 더 들려 주기(2027-01-01) ──
// Transcribe 1은 어떤 소리는 잘라서 다시 들려 줘도 못 적는다(재판 영상 첫머리 45초). 같은 모델에 또 보내면 같은 답이라, 그런 곳만 다른 모델이 듣는다.
// 말 없는 곳에 지어낸 말이 들어가지 않는 것이 먼저다:
//  - '두 번 듣기'의 둘째 글이 그 시각에 말을 적었거나, Transcribe 1이 거기서 무언가 들은 모양('fail')일 때만 묻는다
//  - 요청은 한 곳에 한 번. 답이 덜 왔거나, 되풀이·이미 있는 말·대본에 없는 글자가 섞였으면 그 답은 통째로 버리고 '확인 못 함'으로 남긴다
export const RESCUE_MODEL = 'gemini-4-hydrogen'; // 조용한 구간 다섯 곳에서 지어낸 말 0(3.1 Flash Lite는 지어냈다)
export const RESCUE_MIN_SEC = 30;      // 이보다 길게 빈 곳만
export const RESCUE_MAX_SEC = 120;     // 한 곳이 이보다 길면 묻지 않는다(표시는 그대로 남는다)
export const RESCUE_BUDGET_SEC = 240;  // 영상 하나에 묻는 소리의 합. 80초에 12~35원

/** 다른 모델에게 물을 만한 크기의 빈 곳이 있나 — 글자를 견줄 수 없는 대본(한국어 등)은 이런 곳이 있을 때만 두 번 듣는다 */
export const hasRescueGap = (lines, duration) => findGaps(lines, duration, RESCUE_MIN_SEC).some(g => g.end - g.start <= RESCUE_MAX_SEC);

/** 다른 모델에게 물을 곳. lines = 지금 대본, heard = '두 번 듣기'의 둘째 글, notes = 지금 빈 곳 표시 */
export function rescuePlaces(lines, heard, notes, duration) {
    const fails = (notes || []).filter(n => n.why === 'fail');
    const skip = (notes || []).filter(n => n.why === 'over' || n.why === 'moved');
    const gaps = findGaps(lines, duration, RESCUE_MIN_SEC).map(g => ({ start: g.start, end: g.end }));
    const places = [...fails.map(n => ({ start: n.start, end: n.end })), ...gaps.filter(g => !fails.some(n => overlaps(n, g)))]
        .filter(g => !skip.some(n => overlaps(n, g)))
        .filter(g => fails.some(n => overlaps(n, g)) || (heard || []).some(l => l.seconds > g.start + 1 && l.seconds < g.end - 1 && wordCount(l.text) >= 3))
        .sort((a, b) => a.start - b.start);
    let left = RESCUE_BUDGET_SEC;
    return places.filter(g => {
        const len = g.end - g.start;
        if (len > RESCUE_MAX_SEC || len > left) return false;
        left -= len;
        return true;
    });
}

// 단어의 70% 이상이 이웃 문장에도 있다 = 이웃 문장이 조금 다르게 또 적힌 것(노래에서 앞 줄 끝을 "○○ 님, …"을 붙여 다시 적었다)
const mostlyIn = (a, b) => {
    const set = new Set((b || '').toLowerCase().split(/\s+/).map(normText));
    const w = (a || '').toLowerCase().split(/\s+/).map(normText).filter(Boolean);
    return w.length >= 3 && w.filter(x => set.has(x)).length >= w.length * 0.7;
};

// 앞 문장의 끝(뒤 문장의 머리)을 철자만 달리 또 적은 것: "…kí mẩp, 2 kí." 뒤의 "Ký mấp, hai(2) ký."
// 숫자 병기를 떼고 성조·부호와 i/y를 같게 본 세 단어 이상이 그대로 이어질 때만
const loose = (t) => tokens(t).map(w => bare(w).replace(/y/g, 'i'));
const respelt = (a, b, atEnd) => {
    const x = loose(a), y = loose(b);
    return x.length >= 3 && x.join(' ') === (atEnd ? y.slice(-x.length) : y.slice(0, x.length)).join(' ');
};

/**
 * 다른 모델의 답 → 넣을 문장. null = 답을 못 받았거나 미심쩍어 통째로 안 쓴다, [] = 새로 들린 말이 없다
 */
export function rescueLines(answer, place, existing) {
    if (!answer) return null;
    const all = answer.filter(l => wordCount(l.text) > 0);
    const inside = all.filter(l => l.seconds > place.start - 1 && l.seconds < place.end - 1);
    const before = existing.filter(l => l.seconds <= place.start).slice(-3);
    const after = existing.filter(l => l.seconds >= place.end - 1).slice(0, 3);
    const edge = (l) => [...before, ...after].some(x => sameSay(l.text, x.text) || isLeakedFrom(l.text, x.text, 2) || mostlyIn(l.text, x.text))
        || before.some(x => respelt(l.text, x.text, true)) || after.some(x => respelt(l.text, x.text, false));
    // 앞뒤 문장이 또 적힌 것은 떼고 본다(자른 소리의 양 끝)
    while (inside.length && edge(inside[0])) inside.shift();
    while (inside.length && edge(inside[inside.length - 1])) inside.pop();
    if (!inside.some(l => wordCount(l.text) >= 3)) return []; // 감탄사뿐
    const known = new Set(existing.flatMap(l => scriptsOf(l.text)));
    if (inside.some(l => { const s = scriptsOf(l.text); return s.length > 0 && !s.some(i => known.has(i)); })) return null;
    const long = inside.filter(l => wordCount(l.text) >= 4);
    const twice = long.filter((l, i) => long.some((x, j) => j < i && sameSay(x.text, l.text))).length;
    const copied = long.some(l => existing.some(x => wordCount(x.text) >= 4 && sameSay(x.text, l.text)));
    if (twice >= 2 || copied) return null;
    return inside;
}

/**
 * 다른 모델에게 물은 뒤 그 자리의 표시. added = rescueLines의 결과(거기 넣은 문장)
 *  - 넣었으면 옛 표시를 지우고, 그래도 1분 넘게 빈 데만 '글 없음'
 *  - 답을 못 받았거나 미심쩍어 버렸으면 '확인 못 함'
 *  - 두 모델 다 말이 없다고 하면 있던 표시 그대로(없었으면 '글 없음') — 말없이 넘기지 않는다
 */
export function rescueNote(notes, place, added, duration) {
    const was = (notes || []).filter(n => n.why !== 'maybe' && overlaps(n, place));
    const rest = (notes || []).filter(n => !was.includes(n));
    const put = (list) => [...rest, ...list].sort((a, b) => a.start - b.start);
    if (added?.length) {
        const inside = added.map(l => ({ seconds: l.seconds - place.start, text: l.text }));
        return put(findGaps(inside, place.end - place.start).map(g => ({ start: place.start + g.start, end: Math.min(duration || Infinity, place.start + g.end), why: 'none', had: 0 })));
    }
    if (!added) return put(was.length ? was.map(n => ({ ...n, why: 'fail' })) : [{ ...place, why: 'fail', had: 0 }]);
    return was.length ? notes : put([{ ...place, why: 'none', had: 0 }]);
}

// ── 화면 ──
/** 1:02:03이 아니라 대본의 시각처럼 62:03 */
export const gapClock = (sec) => stamp(Math.floor(sec)).slice(0, -3).replace(/^0(?=\d:)/, '');
export const gapRangeText = (n) => `${gapClock(n.start)}~${gapClock(n.end)}`;

/**
 * 지금 대본에 보일 표시만. 그사이 그 자리에 문장이 생겼으면(복구·다시 전사·나누기) 아직 1분 넘게 빈 데만 남긴다
 * — 예전엔 20분짜리 표시가 문장 하나만 생겨도 통째로 사라졌다. from = 저장된 원래 표시(닫기는 이것으로 지운다).
 */
export function visibleGapNotes(notes, data) {
    return (Array.isArray(notes) ? notes : []).flatMap(n => {
        if (countInside(data, n) <= (n.had || 0)) return [{ ...n, from: n }];
        const inside = data.filter(d => d.seconds > n.start + 1 && d.seconds < n.end - 1)
            .map(d => ({ seconds: d.seconds - n.start, text: d.text, ...(d.speechEnd > d.seconds ? { solidEnd: d.speechEnd - n.start } : {}) }));
        return findGaps(inside, n.end - n.start).map(g => ({ ...n, start: n.start + g.start, end: n.start + g.end, from: n }));
    });
}

/** 표시를 어느 문장 앞에 그릴지: 번호 → [표시]. 맨 끝이면 번호 = 문장 수 */
export function gapNotesByIndex(notes, data) {
    const map = new Map();
    for (const n of visibleGapNotes(notes, data)) {
        let i = data.findIndex(d => d.seconds >= n.end - 1);
        if (i < 0) i = data.length;
        map.set(i, [...(map.get(i) || []), n]);
    }
    return map;
}

/** 듣지 못했거나 확실하지 않은 곳(말 없음·다른 시각에 있음은 아님) */
export const isMissed = (n) => n.why === 'over' || n.why === 'fail';

/**
 * '끝까지 못 받음' 표시({at, reason})를 다시 들은 결과로 고친다: 끝까지 들었으면 거두고, 일부만 더 받았으면 그만큼 뒤로 민다(7:37 → 17:36).
 */
export function settleIncomplete(incomplete, result, duration) {
    if (!incomplete || result?.tailOk) return null;
    const miss = (result?.notes || []).filter(n => isMissed(n) && n.end >= duration - 1).pop();
    return miss && miss.start > incomplete.at ? { ...incomplete, at: miss.start } : incomplete;
}

/** 받아쓰기 직후 한 번 띄우는 안내. 확인 못 한 곳이 없으면 null */
export function gapToast(notes) {
    const miss = (notes || []).filter(isMissed);
    if (miss.length === 0) return null;
    const head = miss.slice(0, 2).map(gapRangeText).join(', ');
    return `글이 빈 곳 ${miss.length}곳은 확인 못 했어요 (${head}${miss.length > 2 ? ' 등' : ''}). 대본의 그 자리에 표시해 뒀어요.`;
}

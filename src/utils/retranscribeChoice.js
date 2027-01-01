// 다시 전사한 뒤 옛 글과 새 글을 보고 고르기 (2026-12-13 사용자 결정 '옛 글과 새 글을 보고 고르기: 만들기').
// 시험(2026-12-12)에서 딱지 문장을 다시 전사하니 20문장 중 좋아짐 6·그대로 5·나빠짐 9였다 — 새 글이 늘 낫지 않다.
// 그래서 바로 바꾸지 않고 둘을 나란히 보여 준다. 처음엔 옛 글이 골라져 있고, 그냥 닫으면 옛 글이 남는다.
// 순수 모듈 — 테스트 대상(utils/__tests__/retranscribeChoice.test.js). 화면은 SentenceEditDialogs#RetranscribeChoiceDialog.
import { matchingBlocks } from './transcriptDiff';
import { withStart } from './sentenceEdit';

// 숫자 병기 괄호 'ba(3)'·'một nghìn(1.000)'·'(7:30)'는 받아쓰기 규칙 6이 붙이는 덧말이라 비교에서 뺀다
// (2026-12-13 휴대폰 확인: "ba" ↔ "ba(3)"만 다른데 고르기 창이 떴다). 글자가 든 괄호('mét(m)')는 그대로 비교한다.
const NUM_PAREN = /\(\s*[\d.,:%/\s-]*\d[\d.,:%/\s-]*\)/g;
const norm = (w) => w.toLowerCase().normalize('NFC').replace(NUM_PAREN, '').replace(/[^\p{L}\p{M}\p{N}]/gu, '');
const joinText = (lines) => (lines || []).map(d => d?.text || '').filter(Boolean).join(' ');

/**
 * 이어 붙인 글의 단어 표시(words)를 들어갈 줄마다 다시 나눈다 → [{ seconds, words }].
 * 새 글이 두 줄 이상이면 창이 한 줄로 잇지 않고 줄마다 시각을 보여 준다(2026-12-13: "Phải!"가 이어 보였는데 따로 들어감).
 * 같은 시각의 줄(옛 글의 같은 시각 묶음)은 한 줄로 합친다 — 들어갈 때도 시각이 같아 붙어 보인다.
 */
export function lineGroups(lines, words) {
    const out = [];
    let at = 0;
    for (const d of lines || []) {
        const n = String(d?.text || '').split(/\s+/).filter(Boolean).length;
        if (!n) continue;
        const part = (words || []).slice(at, at + n);
        at += n;
        const last = out[out.length - 1];
        if (last && last.seconds === d.seconds) last.words.push(...part);
        else out.push({ seconds: d.seconds, words: part });
    }
    return out;
}

/**
 * 두 글의 다른 곳 표시. 보이는 단어(띄어쓰기 단위)마다 { text, diff } — diff = 맞은편에 없는 단어(노란 글자).
 * 문장부호·대소문자만 다른 단어는 같은 말로 본다.
 */
export function wordDiff(oldText, newText) {
    const a = String(oldText || '').split(/\s+/).filter(Boolean);
    const b = String(newText || '').split(/\s+/).filter(Boolean);
    const okA = new Uint8Array(a.length), okB = new Uint8Array(b.length);
    for (const [i, j, k] of matchingBlocks(a.map(norm), b.map(norm))) {
        for (let q = 0; q < k; q++) { okA[i + q] = 1; okB[j + q] = 1; }
    }
    return {
        old: a.map((text, i) => ({ text, diff: !okA[i] })),
        new: b.map((text, i) => ({ text, diff: !okB[i] })),
    };
}

/** 글자가 사실상 같은가(문장부호·대소문자·띄어쓰기·숫자 병기 괄호만 다름) — 같으면 고르기 창을 띄우지 않는다.
 *  띄어쓰기는 아예 빼고 비교한다('cái gì' = 'cáigì', 'ba (3)' = 'ba'). */
export function sameWords(oldText, newText) {
    const w = (t) => norm(String(t || ''));
    return w(oldText) === w(newText);
}

/**
 * 다시 전사 결과 묶음(mergeBlocks: [{ old: 옛 문장들, fresh: 새 문장들 }])을 고르기 창에 줄 항목으로.
 * 글자가 사실상 같은 묶음은 물을 것이 없어 뺀다. start·end = 미리 듣기 구간(옛·새 중 이른 시작 ~ 늦은 끝).
 */
export function choiceItems(blocks, duration = 0) {
    const out = [];
    (blocks || []).forEach((b, k) => {
        const oldText = joinText(b.old);
        const newText = joinText(b.fresh);
        if (!newText || sameWords(oldText, newText)) return;
        const starts = [...(b.old || []), ...(b.fresh || [])].map(d => d.seconds).filter(Number.isFinite);
        const ends = [...(b.old || []), ...(b.fresh || [])].map(d => d.endSeconds).filter(Number.isFinite);
        const start = starts.length ? Math.min(...starts) : 0;
        let end = ends.length ? Math.max(...ends) : start + 5;
        if (b.end > end) end = b.end;
        if (duration > 0) end = Math.min(end, duration);
        const diff = wordDiff(oldText, newText);
        out.push({
            block: k,
            oldText, newText,
            oldStart: b.old?.[0]?.seconds ?? start,
            newStart: b.fresh?.[0]?.seconds ?? start,
            oldTranslation: (b.old || []).map(d => d?.translation || '').filter(Boolean).join(' '),
            start, end: Math.max(end, start + 0.5),
            diff,
            // 들어갈 모양 그대로 — 줄마다 시각과 단어(노란 글자 표시 포함)
            oldLines: lineGroups(b.old, diff.old),
            newLines: lineGroups(b.fresh, diff.new),
        });
    });
    return out;
}

/**
 * 고른 결과로 넣을 묶음만 남긴다. picks = { [block번호]: 'new' | 'old' } — 없는 번호는 옛 글(기본).
 * 같은 글이라 묻지 않은 묶음도 넣지 않는다(바꿀 것이 없다).
 */
export function pickedBlocks(blocks, picks) {
    return (blocks || []).filter((_, k) => picks && picks[k] === 'new');
}

// ── 노란 줄 [복구] (2027-01-01 사용자 결정): 그 구간의 지금 대본과 다시 들은 글 ──
// 표시의 시작·끝은 문장 경계가 아니라 낱말 시각이고, 다시 들은 글은 문장을 다르게 나누고 시각도 조금 밀린다.
// 시각으로만 자르면 끝에 걸친 문장이 사라지거나 두 번 적혔다(진짜 노란 줄에서 창이 뜬 18곳 중 10곳, 2027-01-01 검토).
// 그래서 두 글의 낱말을 맞대어 '같은 말에서 둘 다 문장이 갈리는 자리'까지 넓혀 자르고, 그런 자리가 없으면 바꾸지 않는다.
const SAME_TIME_SEC = 1.5; // 다시 들으면 같은 말의 시각이 조금 다르다
const PAIR_SEC = 6; // 이보다 떨어진 낱말은 글자가 같아도 다른 때 한 말로 본다
const WORD_SEC = 0.5; // 대본에는 낱말 시각이 없어 한 낱말을 길어야 이만큼으로 어림한다
const GAP_LEAD_SEC = 0.5; // 표시 시작보다 이만큼 앞에서 시작한 문장부터 견준다(거기서 못 자르면 앞으로 넓힌다)
const NEAR_SEC = 0.5; // 표시 바로 곁

const pieces = (text) => String(text || '').split(/\s+/).filter(Boolean);

/** 문장들을 낱말로 펼친다 → [{ key, s, e, line, at }]. 시각은 들은 글이면 spans, 대본이면 문장 시작부터 고르게 어림. '24-hour' = '24 hour' */
function spread(lines, base = 0) {
    return lines.flatMap((l, n) => {
        const ws = pieces(l.text);
        const spans = l.spans?.length === ws.length ? l.spans : null;
        const room = (lines[n + 1]?.seconds ?? Infinity) - l.seconds;
        const step = Math.min(WORD_SEC, room > 0 ? room / ws.length : WORD_SEC);
        return ws.flatMap((w, at) => w.split(/[-–—]/).map(part => ({ key: norm(part), s: spans?.[at][0] ?? l.seconds + at * step, e: spans?.[at][1] ?? l.seconds + (at + 1) * step, line: base + n, at })));
    }).filter(w => w.key);
}

/** 차례를 지키며 같은 낱말끼리 짝짓는다(시각이 가깝고 이어진 짝을 먼저) → a의 낱말마다 b의 번호 또는 -1 */
function pairWords(a, b) {
    const W = b.length + 1;
    const best = new Float64Array((a.length + 1) * W), run = new Float64Array((a.length + 1) * W).fill(-Infinity);
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
        const c = i * W + j, up = c - W - 1;
        const dt = Math.abs(a[i - 1].s - b[j - 1].s);
        if (a[i - 1].key === b[j - 1].key && dt <= PAIR_SEC) run[c] = 1 - dt * 0.02 + Math.max(best[up], run[up] + 0.3);
        best[c] = Math.max(best[c - 1], best[c - W], run[c]);
    }
    const pair = new Int32Array(a.length).fill(-1);
    let i = a.length, j = b.length, inRun = false;
    while (i > 0 && j > 0) {
        const c = i * W + j, up = c - W - 1;
        if (inRun || (run[c] === best[c] && run[c] > best[c - 1] && run[c] > best[c - W])) {
            pair[i - 1] = j - 1;
            inRun = run[up] + 0.3 > best[up];
            i--; j--;
        } else if (best[c - 1] >= best[c - W]) j--;
        else i--;
    }
    return pair;
}

/**
 * 두 글을 함께 자를 수 있는 자리 → [{ i, w, clean }]. 대본은 i번 문장 앞, 들은 글은 w번 낱말 앞에서 자른다.
 * clean = 들은 글도 거기서 문장이 갈린다. 아니면 들은 문장을 낱말 사이에서 자르는 자리로, 양쪽 낱말이 다 맞을 때만 쓴다.
 */
function cutPlaces(data, first, last, a, b, pair, heard, range) {
    const out = [];
    const heads = (k) => k >= b.length || k === 0 || b[k].line !== b[k - 1].line;
    const close = (x, y) => Math.abs(x - y) <= SAME_TIME_SEC;
    // 세 낱말이 이어서 맞으면 시각이 더 밀렸어도 같은 자리다(대본의 낱말 시각은 어림이다)
    const sure = (k, dir) => [1, 2].every(n => pair[k + n * dir] === pair[k] + n * dir);
    const heardStart = b[0].s, heardEnd = b[b.length - 1].e;
    const soundStart = Math.min(heardStart - SAME_TIME_SEC, range?.start ?? Infinity);
    // 들은 글이 문장부호 없이 끝나면 소리가 남았어도 말이 잘린 것으로 본다
    const soundEnd = range && /[.?!…]["'”’)]*$/.test(heard[heard.length - 1].text.trim()) ? Math.max(heardEnd, range.end) : heardEnd;
    const endOf = (d, next) => Math.min(d.seconds + pieces(d.text).length * WORD_SEC, next ? next.seconds : Infinity);
    for (let i = first; i <= last + 1; i++) {
        const prev = data[i - 1], next = data[i];
        if (prev && next && !(prev.seconds < next.seconds)) continue; // 같은 시각의 문장 사이는 시각으로 못 가른다
        const nextAt = a.findIndex(w => w.line >= i);
        const lo = nextAt < 0 ? a.length : nextAt; // 이 앞까지가 앞 문장들
        const before = lo > 0 && a[lo - 1].line === i - 1 ? pair[lo - 1] : -1;
        const after = lo < a.length && a[lo].line === i ? pair[lo] : -1;
        const crosses = (w) => pair.some((p, k) => p >= 0 && (k < lo) !== (p < w));
        const add = (w, clean) => { if (!crosses(w) && !out.some(o => o.i === i && o.w === w)) out.push({ i, w, clean }); };
        // 둘 다 같은 말로 문장을 시작한다 / 둘 다 같은 말로 문장을 끝낸다
        if (after >= 0 && heads(after) && (close(next.seconds, heard[b[after].line].seconds) || sure(lo, 1))) add(after, true);
        if (before >= 0 && heads(before + 1) && (close(prev.seconds, heard[b[before].line].seconds) || close(a[lo - 1].e, b[before].e) || sure(lo - 1, -1))) add(before + 1, true);
        // 들은 소리의 양 끝: 들은 글을 끝까지 쓴다. 대본 문장이 그 끝에 걸쳐 있으면 못 쓴다 — 소리가 끊겨 못 들은 뒷말이 사라진다
        if ((!prev || endOf(prev, next) + 1 <= heardStart) && (!next || next.seconds >= soundStart)) add(0, true);
        if ((!next || next.seconds >= heardEnd - 0.3) && (!prev || before >= 0 || endOf(prev, next) + 1 <= soundEnd)) add(b.length, true);
        if (before >= 0 && after === before + 1 && !heads(after) && b[after].at !== b[before].at) add(after, false);
    }
    return out;
}

/** 들은 글의 낱말 [lo, hi)만 문장으로. 문장 가운데를 자른 자리면 그 낱말까지만 남긴다 */
function linesBetween(heard, b, lo, hi) {
    const out = [];
    for (let k = lo; k < hi;) {
        const line = heard[b[k].line];
        let q = k;
        while (q < hi && b[q].line === b[k].line) q++;
        const headCut = k > 0 && b[k - 1].line === b[k].line, tailCut = q < b.length && b[q].line === b[k].line;
        if (!headCut && !tailCut) out.push(line);
        else {
            const text = pieces(line.text).slice(headCut ? b[k].at : 0, tailCut ? b[q].at : undefined).join(' ');
            out.push(withStart({ ...line, text, o: text, wordEnd: b[q - 1].e, solidEnd: b[q - 1].e, spans: null }, headCut ? b[k].s : line.seconds));
        }
        k = q;
    }
    return out;
}

/** 넣을 문장들의 시각이 남는 앞뒤 문장을 넘지 않게 — 넘으면 창에서 본 순서와 다르게 들어간다 */
function keepBetween(lines, prev, next) {
    const lo = prev ? prev.seconds : -Infinity, hi = next ? next.seconds : Infinity;
    const eps = Math.min(0.05, (hi - lo) / 3);
    return lines.map(l => {
        const sec = Math.max(0, Math.min(hi - eps, Math.max(lo + eps, l.seconds)));
        return sec === l.seconds ? l : withStart(l, sec);
    });
}

/**
 * @param heard 앞뒤까지 넓게 다시 들은 문장들(gemini.js#hearPlace)
 * @param range 실제로 들은 소리 { start, end }. 모르면 비운다(첫 낱말 ~ 끝 낱말만 들은 것으로 보고 더 조심한다)
 * @returns {{ choice: {from, to, old, fresh, oldLines, newLines}|null, stuck: boolean }} choice: old → fresh로 바꾼다.
 *  stuck = 새로 들린 말은 있는데 안전하게 자를 자리가 없어 바꾸지 않는다. 둘 다 아니면 새로 찾은 말이 없다.
 */
export function gapPlan(data, heard, note, range = null) {
    const none = { choice: null, stuck: false };
    const lines = (heard || []).filter(l => pieces(l.text).some(norm));
    const b = spread(lines);
    if (!b.length) return none;
    // 들은 소리 둘레의 대본만 맞댄다
    let first = 0;
    while (first + 1 < data.length && data[first + 1].seconds < b[0].s) first++;
    let last = data.length - 1;
    while (last > first && data[last].seconds > b[b.length - 1].e + SAME_TIME_SEC) last--;
    const a = spread(data.slice(first, last + 1), first);
    const pair = pairWords(a, b);
    const known = new Map([...pair].flatMap((p, k) => (p >= 0 ? [[p, k]] : []))); // 들은 낱말 → 짝인 대본 낱말
    const isNew = (k) => k >= 0 && k < b.length && !known.has(k);
    const inside = (pad) => b.flatMap((w, k) => (isNew(k) && w.s >= note.start - pad && w.s < note.end + pad ? [k] : []));
    // 새 낱말 k가 든 토막이 그 자리의 대본보다 몇 낱말 긴가 — 같은 말을 다르게 들은 것('McArthur' → 'Maga for')과 빠진 말을 가른다
    const grown = (k) => {
        let lo = k, hi = k;
        while (isNew(lo - 1)) lo--;
        while (isNew(hi + 1)) hi++;
        return (hi - lo + 1) - ((known.get(hi + 1) ?? a.length) - (known.get(lo - 1) ?? -1) - 1);
    };
    // 표시 안에서 새로 들린 말. 없으면 바로 곁까지 보되, 말이 두 낱말 넘게 늘었을 때만
    let found = inside(0);
    if (!found.length) found = inside(NEAR_SEC).filter(k => grown(k) >= 2);
    if (!found.length) return none;

    // 표시 안에서 시작한 문장들(from~tail)이 기본이고, 그 양 끝에서 못 자르면 자를 수 있는 자리까지 넓힌다
    const from = data.filter(d => d.seconds < note.start - GAP_LEAD_SEC).length;
    const tail = data.filter(d => d.seconds < note.end).length;
    const places = cutPlaces(data, first, last, a, b, pair, lines, range);
    const pickFrom = (ok, far) => places.filter(ok).sort((x, y) => (y.clean - x.clean) || far(x) - far(y))[0];
    const left = (p) => p.w <= found[0], right = (p) => p.w > found[found.length - 1];
    const L = pickFrom(p => left(p) && p.i <= from, p => (from - p.i) * 1e4 - p.w);
    const R = pickFrom(p => right(p) && p.i >= tail, p => p.i * 1e4 + p.w);
    if (!L || !R) return { choice: null, stuck: true };

    const old = data.slice(L.i, R.i);
    const prev = data[L.i - 1], next = data[R.i];
    const fresh = keepBetween(linesBetween(lines, b, L.w, R.w), prev, next);
    const oldText = joinText(old), newText = joinText(fresh);
    const diff = wordDiff(oldText, newText);
    if (sameWords(oldText, newText) || !diff.new.some(w => w.diff && norm(w.text))) return none;
    const to = next ? next.seconds : Infinity;
    const starts = [...old, ...fresh].map(d => d.seconds);
    return {
        stuck: false,
        choice: {
            from: old.length ? old[0].seconds : to, to, old, fresh,
            hear: { start: Math.min(note.start, ...starts), end: Math.max(note.end, b[R.w - 1].e) }, // [소리 듣기]가 창에 보이는 글을 다 들려주게
            oldLines: lineGroups(old, diff.old).map(g => ({ ...g, sub: old.filter(d => d.seconds === g.seconds).map(d => d.translation || '').filter(Boolean).join(' ') })),
            newLines: lineGroups(fresh, diff.new),
        },
    };
}

/** 창에 보여 줄 것만. 새로 찾은 말이 없거나 안전하게 바꿀 수 없으면 null */
export const gapChoice = (data, heard, note) => gapPlan(data, heard, note).choice;

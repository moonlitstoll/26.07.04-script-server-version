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
const LOST_RUN = 4; // 이만큼 이어진 낱말이 통째로 안 들렸으면 그 문장은 다시 들은 글에 없는 것으로 본다
const QUICK_WORD_SEC = 0.25; // 안 나온 문장이 적어도 여기까지는 말하고 있었다고 볼 길이(빠른 말 기준)

const pieces = (text) => String(text || '').split(/\s+/).filter(Boolean);

/** 문장들을 낱말로 펼친다 → [{ key, s, e, line, at }]. 시각은 들은 글이면 spans, 대본이면 문장 시작부터 고르게 어림. '24-hour' = '24 hour' */
function spread(lines, base = 0) {
    return lines.flatMap((l, n) => {
        const ws = pieces(l.text);
        const spans = l.spans?.length === ws.length ? l.spans : null;
        const room = (lines[n + 1]?.seconds ?? Infinity) - l.seconds;
        const step = Math.min(WORD_SEC, room > 0 ? room / ws.length : WORD_SEC);
        return ws.flatMap((w, at) => w.split(/[-–—]/).map(part => ({ key: norm(part), s: spans?.[at][0] ?? l.seconds + at * step, e: spans?.[at][1] ?? l.seconds + (at + 1) * step, line: base + n, at, raw: part })));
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
        // 끝(첫) 낱말 하나가 다르게 들려도('to them.' → 'too.') 그 곁의 낱말이 맞고 들은 글의 문장도 거기서 갈리면 같은 자리로 본다
        // 곁의 문장을 남기는 쪽에서만 쓴다(side) — 그 문장을 바꾸는 쪽이면 다르게 들린 끝 낱말이 사라진다
        const ended = [1, 2, 3].find(n => lo >= n && a[lo - n].line === i - 1 && pair[lo - n] >= 0 && sure(lo - n, -1));
        const began = [0, 1, 2].find(n => lo + n < a.length && a[lo + n].line === i && pair[lo + n] >= 0 && sure(lo + n, 1));
        const endAt = ended > 1 ? [1, 2, 3].map(n => pair[lo - ended] + n).find(heads) : undefined;
        const startAt = began > 0 ? [0, 1, 2].map(n => pair[lo + began] - n).find(heads) : undefined;
        // 들은 글에 마침표가 없어 두 문장이 한 줄로 붙었어도, 대본의 문장이 끝난(시작한) 바로 그 자리에서 대문자로 새로 시작하면 거기서 자른다
        const capital = (k) => k > 0 && k < b.length && !heads(k) && /^\P{L}*\p{Lu}/u.test(b[k].raw) && !/^I\b/.test(b[k].raw);
        const crosses = (w) => pair.some((p, k) => p >= 0 && (k < lo) !== (p < w));
        const add = (w, clean, side = null) => { if (!crosses(w) && !out.some(o => o.i === i && o.w === w)) out.push({ i, w, clean, side }); };
        // 둘 다 같은 말로 문장을 시작한다 / 둘 다 같은 말로 문장을 끝낸다
        if (after >= 0 && heads(after) && (close(next.seconds, heard[b[after].line].seconds) || sure(lo, 1))) add(after, true);
        if (before >= 0 && heads(before + 1) && (close(prev.seconds, heard[b[before].line].seconds) || close(a[lo - 1].e, b[before].e) || sure(lo - 1, -1))) add(before + 1, true);
        // 들은 소리의 양 끝: 들은 글을 끝까지 쓴다. 대본 문장이 그 끝에 걸쳐 있으면 못 쓴다 — 소리가 끊겨 못 들은 뒷말이 사라진다
        if ((!prev || endOf(prev, next) + 1 <= heardStart) && (!next || next.seconds >= soundStart)) add(0, true);
        if ((!next || next.seconds >= heardEnd - 0.3) && (!prev || before >= 0 || endOf(prev, next) + 1 <= soundEnd)) add(b.length, true);
        if (before >= 0 && after === before + 1 && !heads(after) && b[after].at !== b[before].at) add(after, false);
        if (endAt >= 0) add(endAt, true, 'L');
        if (startAt >= 0) add(startAt, true, 'R');
        if (ended <= 2 && capital(pair[lo - ended] + 1)) add(pair[lo - ended] + 1, true, 'L');
        if (began === 0 && capital(after)) add(after, true, 'R');
    }
    return out;
}

/** 들은 글의 낱말 [lo, hi)만 문장으로 → [{ line, own: 그 문장의 낱말 번호들 }]. 문장 가운데를 자른 자리면 그 낱말까지만 남긴다 */
function linesBetween(heard, b, lo, hi) {
    const out = [];
    for (let k = lo; k < hi;) {
        const line = heard[b[k].line];
        let q = k;
        while (q < hi && b[q].line === b[k].line) q++;
        const headCut = k > 0 && b[k - 1].line === b[k].line, tailCut = q < b.length && b[q].line === b[k].line;
        const own = Array.from({ length: q - k }, (_, n) => k + n);
        if (!headCut && !tailCut) out.push({ line, own });
        else {
            const text = pieces(line.text).slice(headCut ? b[k].at : 0, tailCut ? b[q].at : undefined).join(' ');
            out.push({ line: withStart({ ...line, text, o: text, wordEnd: b[q - 1].e, solidEnd: b[q - 1].e, spans: null }, headCut ? b[k].s : line.seconds), own });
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

const lettersOf = (text) => pieces(text).map(norm).join('');

/** 소리가 문장 가운데서 시작해 들린 앞 문장의 꼬리("…impression?"의 "impression.")인가. 시각이 크게 밀려 찍히면 낱말 짝짓기가 못 알아본다 */
function isTailBit(data, line, range) {
    if (!(range?.start > 0)) return false;
    const cut = data.filter(d => d.seconds < range.start).at(-1);
    const bit = lettersOf(line.text);
    return !!cut && bit.length >= 2 && lettersOf(cut.text).endsWith(bit);
}

const bare = (key) => key.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');
/** 두 낱말이 비슷하게 들리나 — 같은 말을 조금 다르게 적은 것('Another' ↔ 'Brother', 'ma' ↔ 'má'). 절반만 같은 것('yeah' ↔ 'eat')은 딴말이다 */
function alike(p, q) {
    const x = bare(p), y = bare(q);
    const row = Array.from({ length: y.length + 1 }, (_, j) => j);
    for (let i = 1; i <= x.length; i++) {
        let diag = row[0];
        row[0] = i;
        for (let j = 1; j <= y.length; j++) {
            const keep = row[j];
            row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diag + (x[i - 1] === y[j - 1] ? 0 : 1));
            diag = keep;
        }
    }
    return 1 - row[y.length] / Math.max(x.length, y.length) >= 0.6;
}

/**
 * 대본의 [lo, hi)번 문장 가운데 다시 들은 글에 안 나온 것의 번호: 낱말 절반 넘게 짝이 없거나, LOST_RUN 넘게 이어서 통째로 빠졌다.
 * 조금 다르게 적힌 낱말과, 시각이 크게 어긋났지만 글이 그대로인 문장(elong 9369.7초 ↔ 9359.7초)은 나온 것으로 본다.
 * [from, to) = 대본에 넣을 들은 낱말. 이 밖에서 찾은 글은 들어가지 않으므로 나온 것으로 치지 않는다
 */
function unheardLines(lo, hi, a, b, pair, from, to) {
    const used = new Set([...pair].filter(p => p >= 0)), out = [];
    for (let i = lo; i < hi; i++) {
        const at = a.flatMap((w, k) => (w.line === i ? [k] : []));
        if (!at.length) continue;
        const mate = at.map(k => {
            if (pair[k] >= 0) return pair[k];
            let p = k - 1, n = k + 1;
            while (p >= 0 && pair[p] < 0) p--;
            while (n < a.length && pair[n] < 0) n++;
            for (let j = p < 0 ? 0 : pair[p] + 1; j < (n < a.length ? pair[n] : b.length); j++) {
                if (!used.has(j) && Math.abs(b[j].s - a[k].s) <= PAIR_SEC && alike(a[k].key, b[j].key)) { used.add(j); return j; }
            }
            return -1;
        });
        // 들은 줄이 거의 새 말인데 낱말 한둘만 우연히 맞은 것은('What?' ↔ 'Oh god, look at that.') 나온 것이 아니다. 둘이 같은 말로 시작했으면 나온 것이다
        const begins = pair[at[0]] >= 0 && (pair[at[0]] === 0 || b[pair[at[0]]].line !== b[pair[at[0]] - 1].line) && Math.abs(b[pair[at[0]]].s - a[at[0]].s) <= SAME_TIME_SEC;
        const real = (j) => {
            const line = b.flatMap((w, k) => (w.line === b[j].line ? [k] : []));
            return begins || line.filter(k => used.has(k)).length * 2 >= line.length;
        };
        let hit = 0, run = 0, worst = 0;
        for (const j of mate) { if (j >= 0 && real(j)) { hit++; run = 0; } else worst = Math.max(worst, ++run); }
        if (hit * 2 >= at.length && worst < LOST_RUN) continue;
        // 시각과 상관없이 이어진 글로 찾는다
        const free = b.flatMap((_, k) => (k >= from && k < to && (!used.has(k) || mate.includes(k)) ? [k] : []));
        const same = matchingBlocks(at.map(k => a[k].key), free.map(k => b[k].key)).flatMap(([, j, n]) => free.slice(j, j + n));
        if (same.length >= at.length * 0.7 && same.every(k => b[k].line === b[same[0]].line || at.length >= LOST_RUN)) same.forEach(k => used.add(k));
        else { out.push(i); mate.forEach((j, n) => { if (j >= 0 && pair[at[n]] < 0) used.delete(j); }); }
    }
    return out;
}

/**
 * 어디를 무엇으로 바꿀지 → { stuck } 또는 { none } 또는 { L, R, b, pair, found, lines }. L·R = 대본과 들은 글을 함께 자르는 두 자리
 */
function findSwap(data, lines, note, range) {
    const b = spread(lines);
    if (!b.length) return { none: true };
    const tail = data.filter(d => d.seconds < note.end).length;
    // 들은 소리 둘레의 대본만 맞댄다. 들은 글이 일찍 끝났어도 표시 안의 문장은 넣는다
    let first = 0;
    while (first + 1 < data.length && data[first + 1].seconds < b[0].s) first++;
    let last = data.length - 1;
    while (last > first && last >= tail && data[last].seconds > b[b.length - 1].e + SAME_TIME_SEC) last--;
    const a = spread(data.slice(first, last + 1), first);
    const pair = pairWords(a, b);
    const known = new Map([...pair].flatMap((p, k) => (p >= 0 ? [[p, k]] : []))); // 들은 낱말 → 짝인 대본 낱말
    const isNew = (k) => k >= 0 && k < b.length && !known.has(k);
    if (b.every((w, k) => w.line > 0 || isNew(k)) && isTailBit(data, lines[0], range)) return findSwap(data, lines.slice(1), note, range);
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
    if (!found.length) return { none: true };

    // 표시 안에서 시작한 문장들(from~tail)이 기본이고, 그 양 끝에서 못 자르면 자를 수 있는 자리까지 넓힌다
    const from = data.filter(d => d.seconds < note.start - GAP_LEAD_SEC).length;
    const places = cutPlaces(data, first, last, a, b, pair, lines, range);
    const pickFrom = (ok, far) => places.filter(ok).sort((x, y) => (y.clean - x.clean) || far(x) - far(y))[0];
    const left = (p) => p.side !== 'R' && p.w <= found[0], right = (p) => p.side !== 'L' && p.w > found[found.length - 1];
    const L = pickFrom(p => left(p) && p.i <= from, p => (from - p.i) * 1e4 - p.w);
    const R = pickFrom(p => right(p) && p.i >= tail, p => p.i * 1e4 + p.w);
    const unheard = unheardLines(L ? L.i : first, R ? R.i : last + 1, a, b, pair, L ? L.w : 0, R ? R.w : b.length).map(i => data[i]);
    return { stuck: !L || !R, L, R, a, b, pair, found, lines, unheard };
}

/**
 * 안 나온 문장(keep)을 뺀 대본으로 잡은 자리 m에, 그 문장들을 제자리에 그대로 되돌린다 → { old, fresh, next } 또는 null(가를 수 없다).
 * 새 말이 안 나온 문장과 같은 때에 들렸으면 그 문장을 다르게 들은 것일 수 있어 null.
 */
function putBack(data, rest, keep, m) {
    const { L, R, a, b, pair, found } = m;
    const at = (d) => (d ? data.indexOf(d) : -1);
    const lo = at(rest[L.i - 1]) + 1, hi = rest[R.i] ? at(rest[R.i]) : data.length;
    const walls = keep.filter(d => at(d) >= lo && at(d) < hi);
    const endOf = (d) => Math.min(d.speechEnd > d.seconds ? d.speechEnd : d.seconds + pieces(d.text).length * QUICK_WORD_SEC, data.find(x => x.seconds > d.seconds)?.seconds ?? Infinity);
    const twin = (d) => data.some(x => x !== d && x.seconds === d.seconds);
    if (walls.some(twin)) return null; // 같은 시각의 문장끼리는 시각으로 못 가른다

    const fresh = [];
    for (const { line, own } of linesBetween(m.lines, b, L.w, R.w)) {
        const mates = own.flatMap(k => { const q = pair.indexOf(k); return q >= 0 ? [at(rest[a[q].line])] : []; });
        const end = b[own[own.length - 1]].e;
        const clash = walls.filter(d => {
            const e = endOf(d), over = Math.min(e, end) - Math.max(d.seconds, line.seconds);
            return over > 0.5 || over > Math.min(e - d.seconds, end - line.seconds) / 2;
        });
        const asked = own.some(k => found.includes(k));
        if (mates.length * 2 < own.length && clash.length && (asked || mates.length)) return null;
        if (!asked && !mates.length) { // 표시 밖의 딴말은 넣지 않는다. 대본과 맞는 곳이 하나도 없으면 들은 글을 믿지 않는다
            if (!pair.some(p => p >= 0)) return null;
            continue;
        }
        // 낱말 절반 이상이 대본과 짝일 때만 그 문장을 다시 들은 줄로 보고 대본의 차례를 따른다. 'xem' 하나가 우연히 같은 새 말까지 따르면 남긴 문장을 앞지른다
        const same = mates.length * 2 >= own.length, lo = same ? Math.min(...mates) : null, hi = same ? Math.max(...mates) : null;
        const near = own.filter(k => { const q = pair.indexOf(k); return q >= 0 && Math.abs(a[q].s - b[k].s) <= SAME_TIME_SEC; });
        // 짝은 많은데 때가 달라 대본의 차례와 들은 시각이 안 나온 문장의 서로 다른 쪽을 가리키면, 비슷한 딴말('Mần răng nghĩa là gì nhỉ?' ↔ 'À mần răng có nghĩa là thế nào?')일 수 있어 못 가른다
        if (same && near.length * 2 < own.length && walls.some(d => (line.seconds < d.seconds) !== (hi < at(d)))) return null;
        fresh.push({ line, lo, hi });
    }
    // 안 나온 문장마다 앞에 올 새 문장의 수. 다시 들은 줄은 대본의 차례로, 새 말은 들은 시각으로 가른다
    const merged = [];
    let k = 0;
    for (const d of walls) {
        const i = at(d);
        while (k < fresh.length && (fresh[k].hi !== null ? fresh[k].hi < i : fresh[k].line.seconds < d.seconds)) merged.push(fresh[k++].line);
        if (fresh.slice(k).some(f => f.lo !== null && f.lo < i) || fresh.slice(0, k).some(f => f.hi !== null && f.hi > i)) return null;
        merged.push(d);
    }
    merged.push(...fresh.slice(k).map(f => f.line));
    // 양 끝에 그대로 남는 문장은 창에도 넣지 않는다
    let old = data.slice(lo, hi), out = merged;
    while (old.length && out.length && old[0] === out[0]) { old = old.slice(1); out = out.slice(1); }
    while (old.length && out.length && old.at(-1) === out.at(-1)) { old = old.slice(0, -1); out = out.slice(0, -1); }
    // 남는 문장은 시각도 그대로 두고, 새 문장만 그 사이에 넣는다
    const headAt = old.length ? at(old[0]) : hi - (merged.length - merged.lastIndexOf(out.at(-1)) - 1);
    const prev = data[headAt - 1], next = data[headAt + old.length];
    const set = [];
    for (let n = 0; n < out.length;) {
        if (walls.includes(out[n])) { set.push(out[n++]); continue; }
        let q = n;
        while (q < out.length && !walls.includes(out[q])) q++;
        set.push(...keepBetween(out.slice(n, q), set.at(-1) ?? prev, out[q] ?? next));
        n = q;
    }
    return { old, fresh: set, prev, next };
}

/**
 * @param heard 앞뒤까지 넓게 다시 들은 문장들(gemini.js#hearPlace)
 * @param range 실제로 들은 소리 { start, end }. 모르면 비운다(첫 낱말 ~ 끝 낱말만 들은 것으로 보고 더 조심한다)
 * @returns {{ choice: {from, to, old, fresh, oldLines, newLines}|null, stuck: boolean }} choice: old → fresh로 바꾼다.
 *  다시 들은 글에 안 나온 문장은 지우지 않는다 — 바꿀 구간의 양 끝이면 구간에서 빼고, 가운데면 old·fresh 양쪽에 같은 객체로 둔다.
 *  stuck = 새로 들린 말은 있는데 안전하게 자를 자리가 없어 바꾸지 않는다. 둘 다 아니면 새로 찾은 말이 없다.
 */
export function gapPlan(data, heard, note, range = null) {
    const none = { choice: null, stuck: false }, stuck = { choice: null, stuck: true };
    let lines = (heard || []).filter(l => pieces(l.text).some(norm));
    const keep = new Set();
    let rest = data, m = findSwap(rest, lines, note, range);
    // 안 나온 문장을 대본에서 빼고 다시 맞댄다. 빼면 짝이 달라져 안 나온 문장이 더 드러날 수 있어 없어질 때까지 한다
    while (!m.none && m.unheard.length) {
        const gone = new Set(m.unheard);
        // 그 문장의 일부만 들린 줄은 새 말이 아니다 — 옛 문장이 남으므로 넣으면 두 번 적힌다
        const echo = new Set();
        for (let n = 0; n < m.lines.length; n++) {
            const own = m.b.flatMap((w, k) => (w.line === n ? [k] : []));
            let run = 0, longest = 0, was = -2; // 양쪽에서 이어진 낱말만 센다 — 'the'·'it'이 우연히 맞은 것은 토막이 아니다
            for (const k of own) {
                const q = m.pair.indexOf(k), hit = q >= 0 && gone.has(rest[m.a[q].line]);
                run = hit ? (q === was + 1 ? run + 1 : 1) : 0;
                was = hit ? q : -2;
                longest = Math.max(longest, run);
            }
            if (longest * 2 >= own.length && own.length - longest <= LOST_RUN && (longest >= 3 || longest === own.length)) echo.add(m.lines[n]);
            else if (longest >= LOST_RUN) return stuck; // 안 나온 문장의 토막과 새 말이 한 줄로 붙었다
        }
        lines = m.lines.filter(l => !echo.has(l));
        gone.forEach(d => keep.add(d));
        rest = data.filter(d => !keep.has(d));
        m = findSwap(rest, lines, note, range);
    }
    if (m.none) return none;
    if (m.stuck) return stuck;

    let old, fresh, prev, next;
    if (keep.size) {
        const put = putBack(data, rest, [...keep].sort((x, y) => data.indexOf(x) - data.indexOf(y)), m);
        if (!put) return stuck;
        ({ old, fresh, prev, next } = put);
    } else {
        old = data.slice(m.L.i, m.R.i);
        prev = data[m.L.i - 1]; next = data[m.R.i];
        fresh = keepBetween(linesBetween(m.lines, m.b, m.L.w, m.R.w).map(x => x.line), prev, next);
    }
    const oldText = joinText(old), newText = joinText(fresh);
    const diff = wordDiff(oldText, newText);
    if (sameWords(oldText, newText) || !diff.new.some(w => w.diff && norm(w.text))) return none;
    const to = next ? next.seconds : Infinity;
    const starts = [...old, ...fresh].map(d => d.seconds);
    return {
        stuck: false,
        choice: {
            from: old.length ? old[0].seconds : to, to, old, fresh,
            hear: { start: Math.min(note.start, ...starts), end: Math.max(note.end, m.b[m.R.w - 1].e) }, // [소리 듣기]가 창에 보이는 글을 다 들려주게
            oldLines: lineGroups(old, diff.old).map(g => ({ ...g, sub: old.filter(d => d.seconds === g.seconds).map(d => d.translation || '').filter(Boolean).join(' ') })),
            newLines: lineGroups(fresh, diff.new),
        },
    };
}

/** 창에 보여 줄 것만. 새로 찾은 말이 없거나 안전하게 바꿀 수 없으면 null */
export const gapChoice = (data, heard, note) => gapPlan(data, heard, note).choice;

// 문장 가운데·문장째로 빠진 말 찾아 채우기(2027-01-01, 1단계가 Transcribe 1일 때만). 순수 모듈 — 소리를 자르고 보내는 일은 gemini.js#listenPlaces.
// 까닭: Transcribe 1은 말씨가 강하거나 소리가 겹치면 몇 단어를 통째로 안 적는다. 구글 답에 처음부터 없다(앱이 버린 단어는 12편에서 0개).
// 찾기: '두 번 듣기'의 둘째 글이 같은 자리에서 3단어 넘게 더 길다. 시각은 보지 않고 글의 순서로만 맞댄다(둘째 모델은 시각이 몇 분씩 어긋난다).
//   앞뒤가 지금 대본과 맞물리는 자리만 본다 — 맨 앞·맨 끝의 덩이는 둘째가 지어낸 말과 가를 수 없다(조용한 산책 영상의 첫머리 안내 말).
//   길게 늘어난 단어로도 찾아 봤지만 136곳에서 채울 말이 0곳이라 버렸다.
//   두 모델이 함께 놓친 말은 대본이 8~60초 빈 곳에서 찾는다(quietPlaces). 말하는 영상 12편에는 그런 곳이 거의 없고, 옛 영화에는 96곳 있었는데
//   그중 자막에 말이 있는 18곳을 다시 들으니 Transcribe 1이 14곳에서 새 말을 적었고 9곳은 두 모델이 같았다. 말 없는 24곳에서는 각각 1곳·0곳.
// 채우기: 그 자리만 앞뒤를 붙여 다시 듣고, **서로 다른 모델 둘이 같은 말이라고 할 때만** 넣는다. 있던 단어는 지우거나 바꾸지 않는다.
// 못 채웠으면 '이 근처에 빠진 말이 있을 수 있어요'로 남긴다.
// 기준 근거는 docs/작업기록.md 「통째로 빠지는 말 줄이기」.
import { tokens, enTokens, canon, isVietnameseScript, matchingBlocks } from './transcriptDiff';
import { STRETCHED_WORD_SEC } from '../services/transcribe1';
import { splitWords, unanalyzed, withStart, withText, withoutSpeechEnd } from './sentenceEdit';

export const PATCH_MIN_WORDS = 3;
export const PATCH_PAD_SEC = 5;         // 앞뒤로 붙이는 소리. 0.5초만 붙이면 세 모델 다 엉뚱하게 적었다
export const PATCH_WIDE_SEC = 9;        // Transcribe 1에는 더 넓게도 들려 준다 — 자르는 자리만 달라져도 못 적던 말을 적는다(채운 곳 13 → 25)
export const PATCH_MAX_SEC = 40;        // 한 곳이 이보다 길면 짧게 자를 수 없다
export const QUIET_MIN_SEC = 8;         // 이만큼 글이 비면 다시 들어 본다
export const QUIET_MAX_SEC = 60;        // 이보다 길면 받아쓴 직후의 '빈 곳 다시 듣기'가 맡는다
const MAX_EXTRA = 300;
const SENT_END = /[.?!…。？！]["'”’)\]]*$/;
const EN_NUM = /^(zero|oh|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\w+teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|point|and|first|second|third|percent|dollars?|o'clock)$/;

const pickTok = (texts) => (isVietnameseScript(texts) ? tokens : enTokens);

/** 대본 → 단어 목록 [{ line, at(문장 안 몇 번째), raw, s, e }]. spans = 문장마다 단어 시각(없으면 글자 수로 어림) */
export function wordList(lines, spans = null, duration = 0) {
    return lines.flatMap((l, line) => {
        const raws = splitWords(l.text);
        const t = spans?.[line];
        if (t?.length === raws.length) return raws.map((raw, at) => ({ line, at, raw, s: t[at][0], e: t[at][1] }));
        const end = Math.min(lines[line + 1]?.seconds ?? (duration || l.seconds + raws.length * 0.4), l.seconds + raws.length * 0.6);
        const step = Math.max(0.05, (end - l.seconds) / Math.max(1, raws.length));
        return raws.map((raw, at) => ({ line, at, raw, s: l.seconds + at * step, e: l.seconds + (at + 1) * step }));
    });
}
// 단어 목록 → 견줄 낱말 [{ w, i(단어 번호) }]
const toks = (raws, tok) => raws.flatMap((raw, i) => tok(raw).map(w => ({ w: canon(w), i })));

// 두 글이 어긋난 자리들. 우연히 맞은 낱말 하나는 이어진 것으로 본다. [{ a0,a1,b0,b1 }] = A[a0,a1)이 B[b0,b1)로 적혀 있다. 앞뒤가 맞물린 자리만
function diffs(A, B) {
    const blocks = matchingBlocks(A, B).filter(([, j, k], n, all) => {
        if (k !== 1) return true;
        const [p, q] = [all[n - 1], all[n + 1]];
        const before = p ? j - (p[1] + p[2]) : j, after = q ? q[1] - (j + 1) : 0;
        return before < 2 && after < 2; // 양옆 어느 쪽이든 두 낱말 넘게 비면 우연히 맞은 것
    });
    const out = [];
    let prev = null;
    for (const [i, j, k] of blocks) {
        if (prev && k && (i > prev[0] || j > prev[1])) out.push({ a0: prev[0], a1: i, b0: prev[1], b1: j });
        if (k) prev = [i + k, j + k];
    }
    return out;
}
// 숫자를 글자로 푼 것뿐("112" ↔ "one hundred twelve")
const numberOnly = (aRaws, b) => aRaws.some(r => /\d/.test(r)) && b.filter(w => EN_NUM.test(w) || /\d/.test(w)).length >= b.length * 0.6;

/**
 * 빠진 말이 있어 보이는 자리.
 * @returns {{ start, end, words, known }[]} start·end = 그 앞뒤 단어의 시각. words = 둘째 글에 더 있는 낱말 수, known = 대본 다른 곳에 이미 있는 말(시각만 어긋남)
 */
export function patchPlaces(words, second) {
    if (!words.length) return [];
    const tok = pickTok([words.map(w => w.raw).join(' ')]);
    const A = toks(words.map(w => w.raw), tok);
    const out = [];
    const B = (second || []).flatMap(l => tok(l.text).map(canon));
    if (A.length && B.length) {
        const seen = new Map();
        const tri = (x) => x.slice(2).map((_, i) => x.slice(i, i + 3).join(' '));
        const mine = new Set(tri(A.map(a => a.w)));
        for (const t of tri(B)) seen.set(t, (seen.get(t) || 0) + 1);
        for (const d of diffs(A.map(a => a.w), B)) {
            const extra = B.slice(d.b0, d.b1), net = extra.length - (d.a1 - d.a0);
            if (net < PATCH_MIN_WORDS || extra.length > MAX_EXTRA) continue;
            const t = tri(extra);
            if (t.length >= 8 && t.filter(x => seen.get(x) > 1).length >= t.length * 0.5) continue; // 되풀이 헛말
            if (numberOnly(A.slice(d.a0, d.a1).map(a => words[a.i].raw), extra)) continue;
            out.push({ start: words[A[d.a0 - 1].i].s, end: words[A[d.a1].i].e, words: net, known: t.length > 0 && t.filter(x => mine.has(x)).length >= t.length * 0.5 });
        }
    }
    out.sort((a, b) => a.start - b.start);
    const merged = [];
    for (const p of out) {
        const last = merged[merged.length - 1];
        if (last && p.start <= last.end + 2 && Math.max(p.end, last.end) - last.start <= PATCH_MAX_SEC) {
            last.end = Math.max(last.end, p.end); last.words += p.words; last.known = last.known && p.known;
        } else merged.push({ ...p });
    }
    return merged;
}

/** 대본이 잠깐 빈 곳. 말이 있다는 근거는 아직 없으니(quiet) 다시 들어 Transcribe 1이 말을 적을 때만 알린다. words에 진짜 단어 시각이 있어야 한다 */
export function quietPlaces(words) {
    return words.slice(1).flatMap((next, at) => {
        const w = words[at], start = Math.min(w.e, w.s + 1.5); // 늘어난 단어가 빈 곳을 가리지 않게
        const sec = next.s - start;
        return sec >= QUIET_MIN_SEC && sec < QUIET_MAX_SEC ? [{ start, end: next.s, words: 0, known: false, quiet: true, at }] : [];
    });
}

// 빈 곳에서 들린 말 = 둘레의 대본에 없는 말덩이. 둘레에 말이 적거나 같은 말이 되풀이되면 글로는 자리를 알 수 없어,
// 단어 시각이 있는 글은 그 시각이 빈 곳 안인 단어만 본다. 시각이 없는 글은 모두 돌려주고, 시각이 있는 글과 같은지로 거른다(settlePlace)
function quietExtras(words, place, heard, pad) {
    const tok = pickTok([words.map(w => w.raw).join(' ')]);
    const A = [...words.keys()].filter(i => words[i].e > place.start - pad - 1 && words[i].s < place.end + pad + 1).flatMap(i => tok(words[i].raw).map(canon));
    const B = heard.flatMap((h, i) => tok(h.raw).map(w => ({ w: canon(w), raw: h.raw, s: h.s, i })));
    const had = new Set();
    for (const [i, j, k] of matchingBlocks(A, B.map(b => b.w))) {
        if (k === 1 && i > 0 && j > 0 && i < A.length - 1 && j < B.length - 1) continue; // 우연히 맞은 낱말
        for (let n = j; n < j + k; n++) had.add(n);
    }
    const runs = [[]];
    B.forEach((b, n) => {
        const mine = !had.has(n) && (!heard.timed || (b.s > place.start - 0.3 && b.s < place.end - 0.1));
        if (mine) runs.at(-1).push(b); else if (runs.at(-1).length) runs.push([]);
    });
    return runs.filter(r => r.length >= PATCH_MIN_WORDS).map(r => ({ at: place.at, lost: 0, words: r }));
}

/**
 * 다시 들은 글(heard = [{ raw, s? }], 단어마다 시각이 있으면 heard.timed)에서, 그 자리 대본보다 더 있는 말. 앞뒤가 대본과 맞물린 것만.
 * @returns {{ at, lost, gone, words:[{raw,w,s}] }[]} at = 대본의 몇 번째 단어 뒤에 들어가나, lost = 그 자리에서 대본과 다르게 적힌 단어 수, gone = 그 단어들
 */
export function extrasIn(words, place, heard, pad = PATCH_PAD_SEC) {
    if (!heard?.length) return [];
    if (place.quiet) return quietExtras(words, place, heard, pad);
    const tok = pickTok([words.map(w => w.raw).join(' ')]);
    const from = place.start - pad - 1, to = place.end + pad + 1;
    const idx = [...words.keys()].filter(i => words[i].e > from && words[i].s < to);
    const A = idx.flatMap(i => tok(words[i].raw).map(w => ({ w: canon(w), i })));
    const B = heard.flatMap((h, i) => tok(h.raw).map(w => ({ w: canon(w), i })));
    return diffs(A.map(a => a.w), B.map(b => b.w)).filter(d => {
        const lost = A.slice(d.a0, d.a1).map(a => words[a.i].raw);
        const at = words[A[d.a0 - 1].i].s; // 넓게 들었어도 그 자리의 말만
        return at >= place.start - 3 && at <= place.end + 1 && (d.b1 - d.b0) - (d.a1 - d.a0) >= PATCH_MIN_WORDS && !numberOnly(lost, B.slice(d.b0, d.b1).map(b => b.w));
    }).map(d => ({
        at: d.a1 > d.a0 ? A[d.a1 - 1].i : A[d.a0 - 1].i, lost: d.a1 - d.a0, gone: A.slice(d.a0, d.a1).map(a => a.w),
        words: B.slice(d.b0, d.b1).map(b => ({ w: b.w, raw: heard[b.i].raw, s: heard[b.i].s, i: b.i })),
    }));
}

/** 서로 다른 두 듣기가 같이 적은 말(x의 글자로). 한 낱말까지는 달라도 되지만 여덟에 일곱은 같아야 한다. 없으면 null */
export function agreedRun(x, y) {
    let best = null;
    const blocks = matchingBlocks(x.words.map(w => w.w), y.words.map(w => w.w)).filter(b => b[2]);
    for (let s = 0; s < blocks.length; s++) {
        let same = 0;
        for (let e = s; e < blocks.length; e++) {
            const [i, j, k] = blocks[e];
            if (e > s) {
                const [pi, pj, pk] = blocks[e - 1];
                if (i - (pi + pk) > 1 || j - (pj + pk) > 1) break;
            }
            same += k;
            const len = i + k - blocks[s][0];
            if (same >= PATCH_MIN_WORDS && same >= len * 0.85 && (!best || same > best.same)) best = { from: blocks[s][0], to: i + k, same };
        }
    }
    return best;
}

// 대본이 잘못 적은 단어를 바르게 적은 것인가(wander ↔ wonder). 성조를 떼고 글자가 차례대로 절반 넘게 같으면 그렇다고 본다
const bareWord = (w) => w.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');
const soundsLike = (a, b) => {
    const x = [...bareWord(a)], y = [...bareWord(b)];
    return matchingBlocks(x, y).reduce((n, [, , k]) => n + k, 0) * 4 >= x.length + y.length;
};

/**
 * 한 자리의 결론. listens = [{ model, extras, fresh }] — 앞쪽일수록 글자·시각을 더 믿는다. fresh = 그 자리만 다시 들은 글(긴 둘째 글은 아님).
 * 빈 곳(place.quiet)에서는 둘째 모델이 지어내기도 해서(말 없는 24곳 중 4곳) Transcribe 1이 적은 말만 남은 말로 친다.
 * @returns {{ fill: {at, words, s}|null, left: boolean }} left = 넣고도(또는 못 넣고) 더 들린 말이 남았다
 */
export function settlePlace(listens, place = {}) {
    let fill = null;
    for (let i = 0; i < listens.length; i++) for (let j = i + 1; j < listens.length; j++) {
        if (listens[i].model === listens[j].model) continue;
        for (const x of listens[i].extras) for (const y of listens[j].extras) {
            if (Math.abs(x.at - y.at) > 2 || x.lost > 1 || y.lost > 1) continue;
            const run = agreedRun(x, y);
            if (run && (!fill || run.same > fill.same)) {
                const ws = x.words.slice(run.from, run.to).filter((w, k, all) => !k || all[k - 1].i !== w.i);
                // 있던 단어는 안 바꾸므로, 그 단어를 바르게 적은 말이 들어 있으면 나란히 남는다("a wander wonder how…") → 넣지 않고 알린다
                if ((x.gone || []).some(g => ws.some(w => soundsLike(g, w.w)))) continue;
                fill = { at: x.at, words: ws, s: ws[0].s, same: run.same, rest: Math.min(x.words.length, y.words.length) - run.same };
            }
        }
    }
    const more = Math.max(0, ...listens.filter(l => l.fresh && (!place.quiet || l.model === 'words')).flatMap(l => l.extras.map(x => x.words.length - x.lost)));
    return { fill, left: fill ? fill.rest >= PATCH_MIN_WORDS : more >= PATCH_MIN_WORDS };
}

/**
 * 못 채운 자리를 알릴지. 다시 들은 쪽에 없어도 알린다. 둘째 글에만 있던 3~9단어 자리 35곳을 사람 자막과 견주니 그대로 있는 말 8곳,
 * 일부만 같은 말 10곳, 없는 말 17곳이었다 — 절반쯤은 헛알림이지만, 말없이 빠뜨리는 것보다 낫다고 보고 알린다.
 * 대본 다른 곳에 이미 있는 말이면(시각만 어긋남) 알리지 않는다.
 */
export const needsNote = (place, result) => result.left || (!result.fill && !place.known && !place.quiet);

// 넣으려는 말이 둘레 90초 안의 '늘어나 찍힌 문장'에 이미 있나. Transcribe 1이 한 문장을 몇십 초로 늘여 찍으면 그 문장의 뒤 단어가 '둘레' 밖으로
// 밀려나 새 말처럼 보인다(10초에 한 말이 20~65초에 찍힘). 세 낱말씩 견줘 절반 넘게 있거나 다섯 낱말이 이어서 같으면 이미 있는 말로 본다.
// 시각이 멀쩡한 문장과는 견주지 않는다 — 정말 또 한 말이다(옛 영화에서 같은 말이 17초 뒤에 또 나왔다).
const COPY_SEC = 90;
function alreadySaid(words, sec, raws, tok) {
    const slow = new Set(words.filter(w => w.e - w.s > STRETCHED_WORD_SEC).map(w => w.line));
    const near = words.filter(w => slow.has(w.line) && Math.abs(w.s - sec) < COPY_SEC).flatMap(w => tok(w.raw).map(canon));
    const have = new Set(near.slice(2).map((_, i) => near.slice(i, i + 3).join(' ')));
    const w = raws.flatMap(r => tok(r).map(canon));
    const hit = w.slice(2).map((_, i) => have.has(w.slice(i, i + 3).join(' ')));
    return hit.filter(Boolean).length * 2 > hit.length || hit.some((_, i) => hit[i] && hit[i + 1] && hit[i + 2]);
}

const fresh = (l) => { const d = withoutSpeechEnd(unanalyzed(l)); delete d.suspectMark; return d; };
const at2 = (sec) => Math.round(sec * 100) / 100; // 시각 글자(초 둘째 자리)와 같은 값으로

/**
 * 채울 말을 대본에 넣는다. 문장 가운데면 그 자리에 끼우고, 뒤에 새 문장이 붙어 있었으면(다음 단어가 대문자) 거기서 나눈다.
 * live에서 그 문장이 그사이 바뀌었거나 가까이 늘어나 찍힌 문장에 이미 있는 말이면 넣지 않고 missed로 돌려준다. fills = [{ at, words, s, place }] (at = words 목록 번호)
 */
export function applyFills(live, lines, words, fills) {
    const next = [...live];
    const tok = pickTok([words.map(w => w.raw).join(' ')]);
    const missed = [], keys = new Set();
    let added = 0;
    // 뒤에서부터 넣어야 앞의 번호가 안 밀린다
    for (const f of [...fills].sort((a, b) => b.at - a.at)) {
        const w = words[f.at], src = lines[w.line];
        const k = next.findIndex(d => d.seconds === src.seconds && d.text === src.text);
        const raws = splitWords(src.text);
        if (k < 0 || raws[w.at] !== w.raw || keys.has(w.line)) { missed.push(f); continue; }
        if (alreadySaid(words, f.s ?? w.s, f.words.map(x => x.raw), tok)) { missed.push(f); continue; }
        keys.add(w.line);
        const after = words[f.at + 1];
        const room = after ? after.s : w.e;
        const begin = Math.min(Math.max(f.s ?? Math.min(w.s + 0.6, w.e), w.s + 0.1), Math.max(w.s + 0.1, room - 0.1));
        const mid = f.words.map(x => x.raw).join(' ');
        const mark = (l) => ({ ...l, suspectMark: { t: l.text, w: [], by: ['rescue'] } });
        const atEnd = w.at === raws.length - 1;
        if (atEnd && (SENT_END.test(w.raw) || f.place?.quiet)) {
            next.splice(k + 1, 0, mark(withStart(withText(fresh(next[k]), mid), at2(begin))));
            added++;
            continue;
        }
        const head = raws.slice(0, w.at + 1).join(' '), tail = raws.slice(w.at + 1);
        // 뒤가 새 문장처럼 대문자로 시작하면 서로 다른 말이 붙어 버린 것 → 나눈다(글자는 그대로)
        const cut = tail.length >= 2 && /^\p{Lu}/u.test(tail[0]) && !/^(I|I'\w+)$/.test(tail[0]) && (SENT_END.test(f.words.at(-1).raw) || f.words.length >= 4);
        const first = mark(withText(fresh(next[k]), `${head} ${mid}${cut || !tail.length ? '' : ` ${tail.join(' ')}`}`));
        next.splice(k, 1, first, ...(cut ? [withStart(withText(fresh(next[k]), tail.join(' ')), at2(after.s))] : []));
        added++;
    }
    return { data: next, missed, added };
}

// ── '복구'를 누른 자리(2027-01-01) ──
// 저장본에는 단어 시각이 없다. 글자 수로 어림해 두고, Transcribe 1이 다시 들은 답에서 같은 말의 시각을 빌려 온다.
const LATE_SEC = 3;
/** 저장본의 단어 목록. 다음 문장까지 오래 비면 끝 단어가 거기까지 늘어난 것으로 친다 — 늘어나 찍힌 문장인지 알 수 없어, 그 말이 또 들리면 넣지 않는다(alreadySaid) */
export function savedWords(lines, duration = 0) {
    const words = wordList(lines, null, duration);
    return words.map((w, i) => (words[i + 1]?.line > w.line && words[i + 1].s - w.e > LATE_SEC ? { ...w, e: words[i + 1].s } : w));
}
/** 표시 → 다시 들을 자리. 그 사이가 거의 비어 있으면 quietPlaces와 같은 자리로 본다 */
export function placeOf(words, note) {
    const place = { start: note.start, end: note.end, words: 0, known: false };
    const q = note.end - note.start < QUIET_MIN_SEC ? null
        : quietPlaces(words).find(p => Math.min(p.end, note.end) - Math.max(p.start, note.start) > (note.end - note.start) / 2);
    return q ? { ...place, quiet: true, at: q.at } : place;
}
/**
 * 다시 들은 글(단어 시각 있음)과 같은 말의 시각을 그 둘레 단어에 옮긴다. 사이에 낀 단어는 고르게 나눈다.
 * 문장의 시작 시각은 어림이 아니므로, 그 문장과 다음 문장의 시작 사이를 벗어나는 짝은 되풀이된 다른 말로 보고 버린다("Hold on. I got it."이 15초 앞에도 있던 영화)
 */
export function retimeWords(words, place, heard, reach = 20) {
    const idx = [...words.keys()].filter(i => words[i].e > place.start - reach && words[i].s < place.end + reach);
    if (!idx.length || !heard?.length) return words;
    const tok = pickTok([words.map(w => w.raw).join(' ')]);
    const A = idx.flatMap(i => tok(words[i].raw).map(w => ({ w: canon(w), i })));
    const B = heard.flatMap(h => tok(h.raw).map(w => ({ w: canon(w), s: h.s })));
    const begins = new Map(words.filter(w => w.at === 0).map(w => [w.line, w.s]));
    const fits = (i, s) => s > begins.get(words[i].line) - 1.5 && s < (begins.get(words[i].line + 1) ?? Infinity) + 1.5;
    const at = new Map();
    for (const [i, j, k] of matchingBlocks(A.map(a => a.w), B.map(b => b.w))) {
        if (k < 2) continue; // 우연히 맞은 낱말
        for (let n = 0; n < k; n++) if (!at.has(A[i + n].i) && fits(A[i + n].i, B[j + n].s)) at.set(A[i + n].i, B[j + n].s);
    }
    if (!at.size) return words;
    const known = [...at.keys()].sort((a, b) => a - b), [first, last] = [known[0], known.at(-1)];
    const out = [...words];
    for (const i of idx) {
        let s = at.get(i);
        if (s === undefined) {
            if (i < first) s = Math.min(words[i].s, at.get(first) - 0.01);
            else if (i > last) s = Math.max(words[i].s, at.get(last) + 0.01);
            else {
                const a = known.findLast(k => k < i), b = known.find(k => k > i);
                s = at.get(a) + (at.get(b) - at.get(a)) * (i - a) / (b - a);
            }
        }
        // 늘어난 단어는 늘어난 채로 둔다
        out[i] = { ...words[i], s, e: words[i].e - words[i].s > STRETCHED_WORD_SEC ? Math.max(words[i].e, s + 0.3) : s + 0.3 };
    }
    return out;
}
/**
 * 채울 말을 새 문장 하나로. 있던 문장은 건드리지 않는다(잘못 들어갔으면 그 문장만 지우면 된다).
 * 이미 있는 말이거나 그사이 앞 문장이 바뀌었으면 null
 */
export function lineOfFill(live, lines, words, f) {
    const w = words[f.at], src = lines[w.line];
    const k = live.findIndex(d => d.seconds === src.seconds && d.text === src.text);
    const raws = f.words.map(x => x.raw);
    if (k < 0 || alreadySaid(words, f.s ?? w.s, raws, pickTok([words.map(x => x.raw).join(' ')]))) return null;
    const next = live.find(d => d.seconds > src.seconds)?.seconds ?? Infinity;
    const begin = Math.max(src.seconds + 0.1, Math.min(f.s ?? w.s + 0.3, next - 0.1));
    const line = withStart(withText(fresh(live[k]), raws.join(' ')), at2(begin));
    return { ...line, suspectMark: { t: line.text, w: [], by: ['rescue'] } };
}

/** 둘째 글에서 그 자리 둘레의 말만 [{ raw, s }] */
export const heardNear = (second, place, sec = 90) => (second || []).filter(l => l.seconds > place.start - sec && l.seconds < place.end + sec)
    .flatMap(l => splitWords(l.text).map((raw, i) => ({ raw, s: i ? undefined : l.seconds })));

// 둘째 모델이 대본에 거의 없는 나라 글자로만 적은 줄을 뺀다(중국 드라마 더빙 162분에서 20분짜리 조각 셋을 베트남어가 아니라 중국어로 적었다).
// 그 자리는 견줄 글이 없는 곳(holes)으로 돌려준다 — 안 그러면 맞는 문장에 '다시 전사' 표시가 붙는다.
const SCRIPTS = [/\p{Script=Latin}/u, /\p{Script=Hangul}/u, /\p{Script=Han}/u, /[\p{Script=Hiragana}\p{Script=Katakana}]/u, /\p{Script=Thai}/u, /\p{Script=Cyrillic}/u, /\p{Script=Arabic}/u, /\p{Script=Devanagari}/u];
const scripts = (t) => SCRIPTS.map((re, i) => (re.test(t || '') ? i : -1)).filter(i => i >= 0);
export function dropForeign(first, second) {
    const n = new Map();
    for (const l of first) for (const k of scripts(l.text)) n.set(k, (n.get(k) || 0) + 1);
    const common = (k) => (n.get(k) || 0) >= Math.max(1, first.length * 0.03);
    const kept = [], holes = [];
    let open = null;
    for (const l of second) {
        const k = scripts(l.text);
        const odd = k.length > 0 && !k.some(common);
        if (odd) { if (!open) { open = { start: l.seconds, end: Infinity }; holes.push(open); } continue; }
        if (open) { open.end = l.seconds; open = null; }
        kept.push(l);
    }
    return { kept, holes };
}

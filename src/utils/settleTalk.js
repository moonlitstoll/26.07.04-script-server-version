// 갈린 말 가리기(2027-01-02, 1단계가 Transcribe 1일 때만). 순수 모듈 — 소리를 자르고 보내는 일은 gemini.js#hearClips.
// 까닭: '두 번 듣기'는 두 글이 다르다는 것만 알아 표시만 붙였다. 누가 맞는지는 셋째가 들어야 안다.
// 하는 일: ①첫 글(대본)과 둘째 글이 다르게 적은 자리를 글의 순서로 찾아 짧은 토막으로 묶는다(disputes → clipsOf)
//   ②그 토막만 값싼 모델(quick)이 듣고, 그래도 둘이 같은 말이 없는 칸이 있으면 가장 잘 듣는 모델(best)도 듣는다
//   ③낱말 칸마다 투표한다(settleClip): 둘이 같은 말이면 그 말, 다 다르면 best의 말로 바꾸되 표시를 남긴다
// 시각은 믿지 않는다 — 다른 글은 모두 순서로만 맞댄다.
import { tokens, enTokens, canon, isVietnameseScript, matchingBlocks } from './transcriptDiff';
import { splitWords, unanalyzed, withStart, withText, withoutSpeechEnd } from './sentenceEdit';

export const CLIP_PAD_SEC = 4;      // 앞뒤로 붙이는 소리(맞물릴 낱말이 있어야 자리를 안다)
export const CLIP_JOIN_SEC = 6;     // 이보다 가까운 갈린 자리는 한 토막으로
export const CLIP_MAX_SEC = 40;
export const SILENCE_MIN_SEC = 2;  // 글이 이만큼 비면 말이 있었는지 들어 본다
export const HOLE_WORDS = 40;
const WINDOW_WORDS = 14;            // 토막 앞뒤로 더 보는 대본 낱말 수
const SENT_END = /[.?!…。？！]["'”’)\]]*$/;

const EXPAND = { "'m": ['am'], "'re": ['are'], "'ll": ['will'], "'ve": ['have'], "'d": ["'d"], "'s": ["'s"] };
const SAME = { okay: 'ok', yeah: 'yes', yep: 'yes', "'cause": 'because', cause: 'because', cuz: 'because', em: 'them', til: 'until', till: 'until', alright: 'allright' };
// 줄임말을 풀어 적은 것뿐인 차이를 없앤다(don't ↔ do not)
function enPlain(text) {
    return enTokens(text).flatMap(t => {
        if (t === "won't") return ['will', 'not'];
        if (t === "can't" || t === 'cannot') return ['can', 'not'];
        if (t.endsWith("n't")) return [t.slice(0, -3), 'not'];
        const m = t.match(/^(.+)('(?:m|re|ll|ve|d|s))$/);
        return m ? [m[1], ...EXPAND[m[2]]] : [SAME[t] || t];
    });
}
// 대본에 없는 글자(다른 나라 말)가 든 낱말인가. 영상에 다른 나라 말이 섞이면 들은 글에 그 글자가 온다 — 대본에 넣지 않고 표시만 한다(gapRelisten#rescueLines와 같은 뜻).
// 실측(2027-01-02): 영어 야시장 영상의 세 문장에 미얀마 글자가 붙었다. 목록에 없는 글자도 대본에 없는 것으로 본다
const SCRIPTS = ['Latin', 'Hangul', 'Han', 'Hiragana', 'Katakana', 'Thai', 'Lao', 'Khmer', 'Myanmar', 'Cyrillic', 'Greek', 'Arabic', 'Hebrew', 'Devanagari', 'Bengali', 'Tamil', 'Telugu'];
function foreignTo(texts) {
    const all = texts.join(' '), known = SCRIPTS.filter(k => new RegExp(`\\p{Script=${k}}`, 'u').test(all));
    const re = new RegExp(`(?![${['Common', 'Inherited', ...known].map(k => `\\p{scx=${k}}`).join('')}])[\\p{L}\\p{M}\\p{N}]`, 'u');
    return (raw) => re.test(raw);
}
// 말은 문장마다 본다 — 한 덩이로 보면 영어 대본에 café 한 낱말만 있어도 베트남어가 된다
const pickTok = (texts) => (isVietnameseScript(texts) ? (t) => tokens(t).map(canon) : enPlain);
const toks = (raws, tok) => raws.flatMap((raw, i) => tok(raw).map(w => ({ w, i })));
const glue = (list) => list.map(x => x.w).join('');

/** 대본과 둘째 글을 통째로 한 번 맞댄다(둘째 글의 시각은 몇 분씩 어긋나기도 해서 순서로만) */
export function alignSecond(words, second) {
    const lines = new Map();
    for (const w of words) lines.set(w.line, `${lines.get(w.line) || ''} ${w.raw}`);
    const texts = [...lines.values()], plain = pickTok(texts), foreign = foreignTo(texts);
    const tok = (raw) => (foreign(raw) ? [raw] : plain(raw)); // 다른 나라 말도 한 낱말로 세야 그 자리를 안다
    const raws = (second || []).flatMap(l => splitWords(l.text));
    const A = toks(words.map(w => w.raw), tok), B = toks(raws, tok);
    return { tok, foreign, A, B, raws, blocks: matchingBlocks(A.map(x => x.w), B.map(x => x.w)) };
}

/** 두 글이 다르게 적은 자리 [{ from, to, size }] — 대본 단어 번호 [from, to). from = to면 둘째 글에만 말이 있는 자리(from 단어 앞) */
export function disputes(words, { A, B, blocks }) {
    const out = [];
    if (!A.length || !B.length) return out;
    let pa = 0, pb = 0, first = true;
    for (const [i, j, k] of blocks) {
        // 맨 앞·맨 끝의 덩이는 둘째가 지어낸 말과 가를 수 없다. 대본 쪽에만 있는 말은 본다
        if ((i > pa || j > pb) && !((first || !k) && i === pa) && glue(A.slice(pa, i)) !== glue(B.slice(pb, j))) {
            const from = A[pa]?.i ?? words.length, to = i > pa ? A[i - 1].i + 1 : from;
            // 둘째가 길게 통째로 안 적은 곳은 견줄 글이 없는 것이다(다른 나라 말로 적었거나 끊김) — 대본이 틀렸다는 근거가 아니다
            const hole = i - pa >= HOLE_WORDS && (j - pb) * 5 < i - pa;
            out.push({ from, to, size: Math.max(i - pa, j - pb), ...(hole && { hole }) });
        }
        pa = i + k; pb = j + k; first = false;
    }
    return out;
}

/** 갈린 자리들 → 들을 토막 [{ start, end, from, to, size }] (시각 차례). start·end는 말이 있는 자리(앞뒤 여유는 들을 때 붙인다) */
/**
 * 대본에 글이 잠깐 빈 곳(둘 다 조용했다면 갈린 자리로 안 잡힌다). 실측(2027-01-02, 17편): 2초 넘게 빈 71곳 중 18곳에 세 낱말 넘는 말이 있었다.
 * 둘이 함께 놓친 말은 다른 모델이 들어 봐야만 안다.
 */
export function silences(words, spots) {
    return words.slice(1).flatMap((next, n) => {
        const i = n + 1, w = words[n], start = Math.min(w.e, w.s + 1.5); // 늘어난 단어가 빈 곳을 가리지 않게
        const sec = next.s - start;
        if (sec < SILENCE_MIN_SEC || sec > CLIP_MAX_SEC - 2 * CLIP_PAD_SEC || spots.some(d => d.from <= i && d.to >= i)) return [];
        return [{ from: i, to: i, size: 1, quiet: true }];
    });
}
export function clipsOf(words, spots, { join = CLIP_JOIN_SEC, max = CLIP_MAX_SEC } = {}) {
    const out = [];
    // 한 자리가 너무 길면 대본의 낱말 시각으로 나눈다
    const short = spots.filter(d => !d.hole).flatMap(d => {
        const parts = [];
        let from = d.from;
        for (let i = d.from + 1; i < d.to; i++) if (words[i].e - words[Math.max(0, from - 1)].s > max - 4) { parts.push({ from, to: i, size: i - from }); from = i; }
        return [...parts, { ...d, from, size: parts.length ? Math.max(1, d.to - from) : d.size }];
    });
    for (const d of short) {
        const a = words[Math.max(0, d.from - 1)], b = words[Math.min(words.length - 1, d.to)];
        const p = { start: a.s, end: Math.max(a.e, b.e), from: d.from, to: d.to, size: d.size || 1 };
        const last = out[out.length - 1];
        if (last && p.start - last.end <= join && p.end - last.start <= max) {
            last.end = Math.max(last.end, p.end); last.to = Math.max(last.to, p.to); last.size += p.size;
        } else out.push(p);
    }
    return out;
}

// 글자가 얼마나 비슷한가(0~1). 비슷한 말끼리 같은 칸에 오게 한다(lamp ↔ lamb)
const simCache = new Map();
function similar(a, b) {
    const key = `${a}\n${b}`;
    if (simCache.has(key)) return simCache.get(key);
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
        const row = [i];
        for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = row;
    }
    const v = 1 - prev[b.length] / Math.max(1, a.length, b.length);
    if (simCache.size > 50000) simCache.clear();
    simCache.set(key, v);
    return v;
}

/**
 * 대본 낱말(A)을 축으로 다른 글(B)을 칸에 맞춘다.
 * @returns {{ at: (number|null|undefined)[], gap: (number[]|undefined)[] }} at[i] = A[i] 칸에 온 B 번호(없으면 null), gap[i] = A[i] 앞에 더 있는 B 번호들.
 * undefined = 그 글이 듣기 전이거나 끝난 뒤의 칸(편을 들지 않는다)
 */
export function seat(A, B) {
    // 더 있는 말은 첫 낱말만 값을 치르고 이어지는 낱말은 거의 거저다 — 길게 빠진 말 때문에 뒤쪽을 통째로 못 맞추는 일이 없게
    const n = A.length, m = B.length, SKIP = 0.6, MORE = 0.03;
    const grid = (Kind) => Array.from({ length: n + 1 }, () => new Kind(m + 1));
    const cost = grid(Float64Array), run = grid(Float64Array), how = grid(Uint8Array), on = grid(Uint8Array); // run = '더 있는 말'을 잇는 중의 값
    for (let i = 0; i <= n; i++) run[i][0] = Infinity;
    for (let j = 1; j <= m; j++) { cost[0][j] = run[0][j] = j * MORE; how[0][j] = 2; on[0][j] = j > 1 ? 1 : 0; }
    for (let i = 1; i <= n; i++) {
        cost[i][0] = i * SKIP; how[i][0] = 1;
        for (let j = 1; j <= m; j++) {
            const open = cost[i][j - 1] + (i < n ? SKIP : MORE), go = run[i][j - 1] + MORE;
            run[i][j] = Math.min(open, go); on[i][j] = go < open ? 1 : 0;
            const same = cost[i - 1][j - 1] + (A[i - 1] === B[j - 1] ? 0 : 1 - 0.6 * similar(A[i - 1], B[j - 1]));
            const drop = cost[i - 1][j] + SKIP, best = Math.min(same, drop, run[i][j]);
            cost[i][j] = best; how[i][j] = best === drop ? 1 : best === run[i][j] ? 2 : 0;
        }
    }
    const at = new Array(n).fill(null), gap = Array.from({ length: n + 1 }, () => []);
    for (let i = n, j = m; i || j;) {
        const h = how[i][j];
        if (h === 1) i--;
        else if (h === 2) { let more = true; while (more && j) { more = on[i][j] === 1; gap[i].unshift(--j); } }
        else at[--i] = --j;
    }
    const lo = at.findIndex(x => x !== null), hi = at.findLastIndex(x => x !== null);
    return { at: at.map((x, i) => (lo >= 0 && i >= lo && i <= hi ? x : undefined)), gap: gap.map((x, i) => (lo >= 0 && i > lo && i <= hi ? x : undefined)) };
}

/**
 * 다른 나라 말로 들은 자리에서는 그 글이 편을 들지 않게 한다(seat의 답 v를 고친다). 그 글은 거기 낱말을 '안 들었다'가 아니라 다른 말로 들은 것이라,
 * 둘레의 못 맞춘 칸까지 함께 비워야 대본의 말을 지우는 표가 안 된다.
 * v.odd = 표시할 대본 낱말 칸 [{ at, gap }] (gap = 그 칸 앞 사이에 낀 말)
 */
function hush(v, foreign) {
    const odd = v.list.map(x => foreign(v.raws[x.i])), n = v.at.length, seen = new Set();
    v.odd = [];
    if (!odd.includes(true)) return;
    const real = (x) => v.at[x] !== undefined && v.at[x] !== null && !odd[v.at[x]];
    for (let x = 0; x <= n; x++) {
        let y = x; // 못 맞춘 칸들 [x, y)와 그 앞뒤 사이 칸 x~y
        while (y < n && v.at[y] !== undefined && !real(y)) y++;
        const gaps = Array.from({ length: y - x + 1 }, (_, i) => x + i);
        const nums = gaps.flatMap(g => [...(v.gap[g] || []), ...(g < y && v.at[g] !== null ? [v.at[g]] : [])]);
        nums.forEach(j => seen.add(j));
        if (nums.some(j => odd[j])) {
            if (y > x) for (let g = x; g < y; g++) { v.at[g] = undefined; v.odd.push({ at: g, gap: false }); }
            else v.odd.push({ at: x, gap: true });
            for (const g of gaps) {
                const keep = y > x ? [] : v.gap[g].filter(j => !odd[j]); // 낱말 사이에 낀 말이면 다른 나라 말만 뺀다
                v.gap[g] = keep.length ? keep : undefined;
            }
        }
        x = y;
    }
    // 맞물린 데보다 앞이나 뒤에서만 들은 것
    const out = odd.flatMap((o, j) => (o && !seen.has(j) ? [j] : [])), on = [...v.at.keys()].filter(real);
    if (out.length) v.odd.push({ at: on.length && out[0] > v.at[on[0]] ? on[on.length - 1] : on[0] ?? 0, gap: false });
}

/** 편의 무게. 둘이 같으면 누가 뭐라 해도 그쪽, 다 다르면 가장 잘 듣는 모델, 그 모델이 안 들었으면 대본 그대로 */
export const VOTE = { first: 1, second: 0.95, quick: 0.9, best: 1.5 };
// '안 들렸다'는 말했다는 쪽의 절반으로 친다: 잡음·겹친 말은 여러 모델이 함께 놓치지만, 없는 말을 여럿이 똑같이 지어내지는 않는다
const SILENCE = 0.5;
// 한 모델이라도 이만큼 이어서 들은 말을 대본에 안 넣으면, 말없이 버리지 않고 표시한다
const DROP_WORDS = 5;
// 글이 이만큼(초) 빈 자리 둘레에서 누가 이만큼 들은 말을 안 넣었으면, 그 빈 시간을 가진 앞 문장에도 표시한다
const BLANK_SEC = 3, BLANK_WORDS = 3;

/**
 * 한 토막의 결론을 낱말 칸마다 투표로 낸다. aligned = alignSecond의 답, heard = { quick?: 글, best?: 글 }(그 토막만 들은 모델들의 글).
 * @returns {{ edits: {from, to, raws, sure}[], open: number, alone: number[] }} from·to = 대본 단어 번호.
 *   sure = 둘 이상이 그 말을 함. open = 아무도 편이 안 모인 칸 수(더 잘 듣는 모델에게 물을 까닭), alone = 결론을 한 모델만 말한 대본 단어 번호
 */
export function settleClip(words, clip, { tok, foreign, A: all, B, raws: secondRaws, blocks }, heard) {
    const out = { edits: [], open: 0, alone: [] };
    // 못 정한 낱말: 비싼 모델에게 물을 까닭이고, 못 물었으면 표시할 까닭이다
    const unsure = (i, n = 1, mark = i) => { out.open += n; if (!heard?.best) out.alone.push(mark); };
    // 문장 첫 단어 앞에서 빠진 말은 앞 문장의 시간에 있다 → 앞 문장에 표시해야 [다시 전사]가 그 말까지 듣는다
    const ahead = (i) => (i > 0 && words[i]?.line !== words[i - 1].line ? i - 1 : i);
    const dropped = (i) => { if (!out.alone.includes(ahead(i))) out.alone.push(ahead(i)); };
    const inClip = (i) => i >= clip.from - 1 && i <= clip.to;
    const lo = Math.max(0, clip.from - WINDOW_WORDS), hi = Math.min(words.length, clip.to + WINDOW_WORDS);
    const t0 = all.findIndex(x => x.i >= lo), t1 = all.findLastIndex(x => x.i < hi) + 1;
    if (t0 < 0 || t1 <= t0) return out;
    const A = all.slice(t0, t1).map(x => x.w);
    // 둘째 글에서 이 토막에 맞물리는 데만
    const to2 = (i) => { const b = blocks.find(([x, , k]) => i >= x && i < x + k); return b ? b[1] + i - b[0] : null; };
    let p = t0, q = t1 - 1;
    while (p >= 0 && to2(p) === null) p--;
    while (q < all.length && to2(q) === null) q++;
    const b0 = p < 0 ? 0 : to2(p), b1 = q >= all.length ? B.length : to2(q) + 1;
    const voters = [{ id: 'second', raws: secondRaws, list: B.slice(b0, b1).slice(0, 600) }];
    for (const id of ['quick', 'best']) {
        const raws = splitWords(heard?.[id]);
        if (raws.length) voters.unshift({ id, raws, list: toks(raws, tok) }); // 앞쪽일수록 글자를 먼저 빌린다
    }
    if (voters.length < 2) return out;
    for (const v of voters) {
        Object.assign(v, seat(A, v.list.map(x => x.w)));
        hush(v, foreign);
        for (const { at, gap } of v.odd) {
            const i = all[Math.min(t1 - 1, t0 + at)].i;
            if (inClip(i)) { if (gap) dropped(i); else out.alone.push(i); }
        }
    }
    // ① 낱말 칸과 그 앞 사이 칸마다 표를 센다
    const count = (mine, says) => {
        const score = new Map([[mine, { n: VOTE.first * (mine ? 1 : SILENCE), who: 1, by: null }]]);
        for (const s of says) {
            const c = score.get(s.text) || { n: 0, who: 0, by: null };
            score.set(s.text, { n: c.n + VOTE[s.v.id] * (s.text ? 1 : SILENCE), who: c.who + 1, by: c.by || s });
        }
        return score;
    };
    // 말이 있는가부터 정하고, 있으면 그중 무게가 큰 말을 고른다(다르게 들은 둘이 '안 들렸다'는 둘에게 지지 않게)
    const top = (score) => {
        const none = score.get('')?.n || 0, all = [...score].filter(([text]) => text);
        const list = all.reduce((n, [, c]) => n + c.n, 0) > none ? all : [['', score.get('')]];
        return list.reduce((a, b) => (b[1].n > a[1].n + 1e-9 ? b : a));
    };
    const say = (v, nums) => ({ v, nums, text: nums.map(n => v.list[n].w).join(' ') });
    // 칸 = { word, a, b, mine, gap: 고른 말|null, own: 고른 말|null, pin } (A의 칸 [a, b)가 대본 단어 word 하나)
    const cells = [];
    let alike = 0;
    for (let t = t0; t < t1;) {
        let e = t + 1;
        while (e < t1 && all[e].i === all[t].i) e++;
        const a = t - t0, b = e - t0, word = all[t].i, mine = A.slice(a, b).join(' ');
        const cell = { word, a, b, mine, gap: null, own: null, pin: false };
        const before = voters.filter(v => v.gap[a]).map(v => say(v, v.gap[a])), some = before.filter(x => x.text);
        if (some.length) {
            const score = count('', before), sum = some.reduce((n, x) => n + VOTE[x.v.id], 0);
            // 안 적은 것끼리 같은 것은 증거가 약하다(잡음 속 말은 여럿이 함께 놓친다) — 누가 두 낱말 넘게 들었으면 물어본다
            if (inClip(word) && ([...score.values()].every(c => c.who < 2) || (some.length < 2 && some[0].nums.length >= 2))) unsure(word, Math.max(...some.map(x => x.nums.length)), ahead(word));
            if (sum > score.get('').n) cell.gap = closest(some.map(x => ({ ...x, n: VOTE[x.v.id] })));
            else if (inClip(word) && some.some(x => x.nums.length >= DROP_WORDS)) dropped(word);
        }
        const says = voters.filter(v => v.at.slice(a, b).every(x => x !== undefined)).map(v => {
            const nums = [];
            for (let x = a; x < b; x++) { if (x > a) nums.push(...(v.gap[x] || [])); if (v.at[x] !== null) nums.push(v.at[x]); }
            return say(v, nums);
        });
        const score = count(mine, says), [text, won] = top(score);
        if (inClip(word) && says.length && [...score.values()].every(c => c.who < 2)) unsure(word);
        alike = says.length >= 2 && says.every(x => !x.text) ? alike + 1 : 0;
        if (inClip(word) && alike === 2) unsure(word); // 대본에만 있는 말이 둘 이어지면 지울지 묻는다
        if (text !== mine) cell.own = won.by || say(voters[0], []);
        cell.pin = text === mine && (won.who >= 2 || !says.length);
        // 둘이 같아 대본을 지켜도, 가장 잘 듣는 모델이 다른 말을 들었으면 표시는 남긴다
        const top1 = says.find(x => x.v.id === 'best');
        if (inClip(word) && cell.pin && top1?.text && top1.text !== mine) out.alone.push(word);
        cells.push(cell);
        t = e;
    }
    const size = (x) => toks(splitWords(x.text), tok).length;
    // ② 못(대본과 다른 글이 같이 적은 낱말) 사이의 덩이마다 글 하나를 고른다. 칸마다 고른 말을 이은 글도 후보다.
    //   같은 소리를 다르게 적은 두 글이 칸이 어긋나 나란히 들어가는 것을 막는다: 후보마다 모든 글과 얼마나 겹치나를 무게로 더해 가장 큰 것
    for (let n = 0; n < cells.length;) {
        if (cells[n].pin && !cells[n].gap) { n++; continue; }
        let m = n; // 덩이 = 못이 아닌 칸들 [n, m). 못 앞 사이 칸에만 말이 있으면 빈 덩이
        while (m < cells.length && !cells[m].pin) m++;
        const part = cells.slice(n, m), a = cells[n].a, b = m < cells.length ? cells[m].a : A.length;
        const from = cells[n].word, to = m < cells.length ? cells[m].word : cells[m - 1].word + 1;
        const tail = m < cells.length && cells[m].gap; // 못 바로 앞 사이 칸
        const touched = part.some(c => c.gap || c.own) || tail;
        const near = from <= clip.to && to >= clip.from - 1;
        if (near) {
            const views = voters.filter(v => [...Array(b - a + 1).keys()].every(x => (a + x === b && b === A.length) || (v.at[a + x] !== undefined))).map(v => {
                const nums = [];
                for (let x = a; x < b; x++) { nums.push(...(v.gap[x] || [])); if (v.at[x] !== null) nums.push(v.at[x]); }
                if (m < cells.length) nums.push(...(v.gap[b] || []));
                return { ...say(v, nums), n: VOTE[v.id] };
            });
            const mine = { v: null, nums: [], text: part.map(c => c.mine).join(' '), n: VOTE.first };
            if (touched && views.length) {
                const mixed = { v: 'mix', text: [...part.flatMap(c => [c.gap?.text, c.own ? c.own.text : c.mine]), tail?.text].filter(Boolean).join(' '), n: 0 };
                const win = closest([mine, ...views, mixed]);
                const who = [mine, ...views].filter(x => x.text === win.text).length;
                const firm = who >= 2 || (win === mixed && part.every(c => !c.own || [mine, ...views].filter(x => ` ${x.text} `.includes(` ${c.own.text} `)).length >= 2) && !tail && part.every(c => !c.gap));
                const { take, hold } = firm || win === mine ? { take: win, hold: false } : unproven(win, { mine, mixed, views, a, b, end: A.length, size });
                if (hold) dropped(from);
                else if (win.text !== mine.text) {
                    const raws = win === mixed
                        ? [...part.flatMap(c => [...borrow(c.gap), ...(c.own ? borrow(c.own) : [words[c.word].raw])]), ...borrow(tail)]
                        : borrow(take);
                    out.edits.push({ from, to, raws, sure: firm });
                }
                if (!firm) for (let i = from; i < Math.max(to, from + 1); i++) out.alone.push(i);
                const kept = size(win);
                if (views.some(v => v.nums.length - kept >= DROP_WORDS)) dropped(from);
            } else if (part.length && views.length) out.alone.push(...part.map(c => c.word));
        }
        n = m + 1; // 못 앞 사이 칸은 이 덩이가 이미 다뤘다
    }
    // ③ 길게 빈 자리: 안 넣은 말이 그 둘레에 있으면 빈 시간은 앞 문장의 것이다 → 거기서 [다시 전사]해야 그 말을 듣는다
    for (let k = Math.max(1, clip.from); k <= Math.min(words.length - 1, clip.to); k++) {
        if (words[k].s - Math.min(words[k - 1].e, words[k - 1].s + 1.5) < BLANK_SEC) continue;
        const near = cells.filter(c => Math.abs(c.word - k) <= 3);
        const placed = new Set(out.edits.filter(e => e.from <= k + 3 && e.to >= k - 3).flatMap(e => e.raws.flatMap(r => tok(r))));
        const left = (v) => near.reduce((n, c) => n + (v.gap[c.a] || []).filter(x => !placed.has(v.list[x].w)).length, 0);
        if (voters.some(v => left(v) >= BLANK_WORDS)) out.alone.push(k - 1);
    }
    out.alone = [...new Set(out.alone)].sort((x, y) => x - y);
    out.edits = out.edits.filter(e => e.raws.join(' ') !== words.slice(e.from, e.to).map(w => w.raw).join(' '));
    return out;
}
/**
 * 한 글만 말한 결론으로 대본의 말이 늘어날 때(없는 말을 넣을 수 있다) 무엇을 넣을지. 실측(2027-01-02, 33편): 세 낱말 넘게 지어낸 말 16 → 10곳, 점수는 그대로.
 *  - 그 글이 바로 옆 낱말들을 안 들었으면 더 있는 말이 아니라 그 낱말들을 다르게 들은 것이다('lên tiếng hô'를 'lên trên không'으로) → 나란히 넣지 않는다
 *  - 가장 잘 듣는 모델이 아니면 다른 글도 들은 낱말만 넣는다
 * @returns {{ take, hold: boolean }} hold = 넣지 않고 표시만
 */
function unproven(win, { mine, mixed, views, a, b, end, size }) {
    const grow = size(win) - size(mine);
    if (win === mixed || grow <= 0) return { take: win, hold: false };
    let other = 0;
    for (let x = b; x < end && win.v.at[x] === null; x++) other++;
    for (let x = a - 1; x >= 0 && win.v.at[x] === null; x--) other++;
    if (other && grow <= other + 1) return { take: win, hold: true };
    if (win.v.id === 'best') return { take: win, hold: false };
    const own = win.nums.map(n => win.v.list[n].w), shared = new Set();
    for (const o of [mine, ...views]) {
        if (o !== win && o.text) for (const [i, , k] of matchingBlocks(own, o.text.split(' '))) for (let q = 0; q < k; q++) shared.add(i + q);
    }
    const nums = win.nums.filter((_, i) => shared.has(i));
    return { take: { ...win, nums }, hold: nums.length <= size(mine) };
}
// 고른 낱말들 → 그 글의 글자(한 글자가 낱말 여럿으로 풀렸으면 한 번만)
const borrow = (x) => (x?.nums || []).map(n => x.v.list[n].i).filter((r, i, all) => r !== all[i - 1]).map(r => x.v.raws[r]);
// 후보 가운데 다른 글들과 가장 많이 겹치는 글(무게를 준 합). 빈 글은 '안 들렸다'끼리만 겹친다
function closest(list) {
    const toks = list.map(x => (x.text ? x.text.split(' ') : []));
    const gain = list.map((x, i) => list.reduce((sum, y, j) => sum + (y.n || 0) * (toks[i].length && toks[j].length ? overlap(toks[i], toks[j]) : toks[i].length === toks[j].length ? SILENCE : 0), 0));
    return list[gain.reduce((best, g, i) => (g > gain[best] + 1e-9 ? i : best), 0)];
}
// 두 낱말 묶음이 얼마나 겹치나(0~1)
function overlap(a, b) {
    return matchingBlocks(a, b).reduce((n, [, , k]) => n + k, 0) / Math.max(1, a.length, b.length);
}

const fresh = (l) => { const d = withoutSpeechEnd(unanalyzed(l)); delete d.suspectMark; return d; };
const bare = (w) => w.replace(/[.,?!…;:"“”]+$/u, '');
const isI = (w) => /^I('|$)/.test(w);

/** 바꿔 넣을 말의 글자를 대본 자리에 맞춘다: 문장 가운데로 들어오면 끝 부호를 떼고, 문장 끝 자리였으면 원래 부호를 지킨다 */
function dress(raws, { before, old, after }) {
    const out = [...raws];
    if (!out.length) return out;
    const starts = before === undefined || SENT_END.test(before);
    if (starts) out[0] = out[0].replace(/\p{L}/u, c => c.toUpperCase());
    else if (old.length && !/^\p{Lu}/u.test(old[0]) && !isI(out[0]) && /^\p{Lu}\p{Ll}*[.,?!]*$/u.test(out[0]) && /[.?!,]$/.test(before || '') === false && SENT_END.test(raws[raws.length - 1]) === false) out[0] = out[0].replace(/\p{L}/u, c => c.toLowerCase());
    const tail = old.length ? (old[old.length - 1].match(/[.,?!…;:"”]+$/u) || [''])[0] : '';
    const end = out.length - 1;
    if (after === undefined) { if (!/[.?!…]$/.test(out[end])) out[end] = bare(out[end]) + (tail || ''); }
    else if (old.length) out[end] = bare(out[end]) + tail;
    else if (!/^\p{Lu}/u.test(after)) out[end] = bare(out[end]);
    return out;
}

/**
 * 결론을 대본에 넣는다. live에서 그 문장이 그사이 바뀌었으면 건드리지 않는다.
 * 여러 문장에 걸친 자리는 지운 단어가 있던 문장마다 단어 수대로 나눠 넣는다. 말이 다 없어진 문장은 지운다.
 * @returns {{ data, changed: number, missed: edits }} data의 바뀐 문장은 분석을 비운다. 셋이 다 다르던 자리가 든 문장에는 표시를 남긴다
 */
// 비어 있는(null) 시각을 앞뒤 단어 사이에 고르게 채운다. 맨 앞은 앞 문장 끝(from)부터, 맨 뒤는 다음 문장 시작(to) 전까지(말 빠르기 0.6초를 넘기지 않게)
function spread(times, from, to, end, whole) {
    for (let i = 0; i < times.length; i++) {
        if (times[i] !== null) continue;
        let j = i;
        while (j < times.length && times[j] === null) j++;
        const n = j - i, b = j < times.length ? times[j] : Math.max(end, to);
        let a = i ? Math.min(b, j < times.length ? times[i - 1] + 0.3 : Math.max(end, times[i - 1])) : Math.min(from, b);
        if (i === 0 && !whole(j)) a = Math.max(a, b - n * 0.4); // 뒤 단어와 한 문장이면 그 바로 앞에 붙은 말이다
        const step = Math.min((b - a) / n, 0.6);
        for (let q = 0; q < n; q++) times[i + q] = a + step * q;
        i = j;
    }
}
// 받아쓴 대본은 늘 한 줄에 한 문장이다. 채운 말로 한 줄에 문장이 여럿이 되면 나눈다 — 그 사이에 말할 시간이 있을 때만(겹쳐 말한 것은 그대로)
function bySentence(raws, times, end) {
    const fits = (a, b, till) => till - times[a] >= Math.max(0.5, 0.12 * (b - a));
    const cuts = raws.flatMap((r, i) => (i + 1 < raws.length && SENT_END.test(r) ? [i + 1] : []));
    const out = [];
    let a = 0;
    cuts.forEach((c, n) => {
        const b = cuts[n + 1] ?? raws.length;
        if (!fits(a, c, times[c]) || !fits(c, b, b < raws.length ? times[b] : Math.max(end, times[raws.length - 1] + 0.3))) return;
        out.push([a, c]);
        a = c;
    });
    out.push([a, raws.length]);
    return out.map(([x, y]) => ({ text: raws.slice(x, y).join(' '), sec: Math.round(times[x] * 100) / 100 }));
}
export function applyEdits(live, lines, words, edits, alone = []) {
    const doubt = new Set(alone.map(i => words[Math.min(words.length - 1, Math.max(0, i))]?.line));
    const rows = new Map(); // 문장 번호 → 바꿀 것 [{ a, b, raws, sure }] (문장 안 단어 번호)
    const put = (line, e) => rows.set(line, [...(rows.get(line) || []), e]);
    const count = new Map();
    for (const w of words) count.set(w.line, (count.get(w.line) || 0) + 1);
    for (const e of edits) {
        if (e.from === e.to) { // 끼우기: 앞 단어가 문장 끝이면 뒤 문장 머리에, 아니면 앞 단어 뒤에
            const p = words[e.from - 1], q = words[e.from];
            if (!p && !q) continue;
            const toNext = q && (!p || (p.line !== q.line && SENT_END.test(p.raw) && !/[.?!…]$/.test(e.raws.at(-1) || '')));
            if (toNext) put(q.line, { a: q.at, b: q.at, raws: e.raws, sure: e.sure });
            else put(p.line, { a: p.at + 1, b: p.at + 1, raws: e.raws, sure: e.sure });
            continue;
        }
        const part = [];
        for (let i = e.from; i < e.to; i++) {
            const w = words[i], last = part[part.length - 1];
            if (last?.line === w.line) last.b = w.at + 1; else part.push({ line: w.line, a: w.at, b: w.at + 1 });
        }
        let used = 0;
        const total = e.to - e.from;
        part.forEach((p, n) => {
            const upto = n === part.length - 1 ? e.raws.length : Math.round(e.raws.length * (part.slice(0, n + 1).reduce((s, x) => s + x.b - x.a, 0) / total));
            put(p.line, { a: p.a, b: p.b, raws: e.raws.slice(used, upto), sure: e.sure });
            used = upto;
        });
    }
    const next = [...live], missed = [];
    let changed = 0;
    for (const [line, list] of [...rows].sort((x, y) => y[0] - x[0])) {
        const src = lines[line];
        const k = next.findIndex(d => d.seconds === src.seconds && d.text === src.text);
        const raws = splitWords(src.text);
        if (k < 0 || raws.length !== count.get(line)) { missed.push(...list); continue; }
        const head = words.findIndex(w => w.line === line), last = words[head + raws.length - 1];
        const times = raws.map((_, i) => (i ? words[head + i].s : src.seconds)); // 단어 시작 시각. 새로 넣은 단어는 null → 아래에서 사이를 고르게
        for (const e of list.sort((x, y) => y.a - x.a || y.b - x.b)) {
            const put = dress(e.raws, { before: raws[e.a - 1], old: raws.slice(e.a, e.b), after: raws[e.b] });
            raws.splice(e.a, e.b - e.a, ...put);
            times.splice(e.a, e.b - e.a, ...put.map((_, i) => (i < e.b - e.a ? times[e.a + i] : null)));
        }
        spread(times, head > 0 ? Math.min(words[head - 1].e, words[head - 1].s + 1.5) + 0.1 : 0, words[head + count.get(line)]?.s ?? last.e + 1, last.e, (j) => SENT_END.test(raws[j - 1]));
        if (raws.length && /\p{L}/u.test(raws[0])) raws[0] = raws[0].replace(/\p{L}/u, c => (/^\p{Lu}/u.test(splitWords(src.text)[0]) ? c.toUpperCase() : c));
        const text = raws.join(' ');
        if (text === src.text) continue;
        changed++;
        if (!/[\p{L}\p{N}]/u.test(text)) { next.splice(k, 1); continue; }
        const unsure = list.some(e => !e.sure);
        const made = withText(fresh(next[k]), text);
        // 글자가 바뀐 문장은 나중에 붙이는 표시(옛 글자로 찾는다)가 못 찾으므로 여기서 함께 붙인다
        const by = unsure ? ['rescue'] : doubt.has(line) ? ['listen'] : null;
        const pieces = bySentence(raws, times, last.e);
        next.splice(k, 1, ...pieces.map(({ text: t, sec }) => {
            const one = pieces.length === 1 ? made : withText(made, t);
            const d = Math.abs(sec - src.seconds) < 0.02 ? one : withStart(one, sec);
            return by ? { ...d, suspectMark: { t, w: [], by } } : d;
        }));
    }
    return { data: next, changed, missed };
}

/**
 * 가린 뒤에도 '다르게 들림' 표시를 둘 문장 번호. flags = 두 글이 다른 문장(transcriptDiff#listenFlagsCovered).
 * 토막을 들어 결론이 난 문장은 빼고, 결론을 한 모델만 말한 낱말이 든 문장은 더한다. 둘째가 통째로 안 적은 곳(hole)은 다르다는 근거가 없다.
 */
export function marksLeft(words, { clips, spots, alone }, flags) {
    const lineAt = (i) => words[Math.min(words.length - 1, Math.max(0, i))].line;
    const settled = new Set(), blank = new Set();
    for (const c of clips) if (c.heard) for (let l = lineAt(c.from - 1); l <= lineAt(c.to); l++) settled.add(l);
    for (const d of spots) if (d.hole) for (let l = lineAt(d.from); l <= lineAt(d.to - 1); l++) blank.add(l);
    return [...new Set([...flags.filter(at => !settled.has(at) && !blank.has(at)), ...alone.map(lineAt)])].sort((a, b) => a - b);
}

const LEAD_STRETCH_SEC = 3; // 첫 단어가 이보다 길면 시작 시각이 의심스럽다
/**
 * 첫 단어가 길게 늘어난 문장의 시작을 바로잡는다. 노래에서 앞 외침 한 마디가 첫 가사에 붙어 문장이 23초 일찍 시작했다.
 * 늘어난 단어는 제자리에서 시작하고 뒤가 조용한 것일 때도 있어(실측 4곳 중 2곳), 둘째 글의 문장 시작이 '단어가 끝나는 때'와 맞고 지금 시각과는 멀 때만 옮긴다.
 * words = 첫 글의 단어(patchTalk#wordList), second = 둘째 글 줄
 */
export function fixLeads(live, lines, words, second) {
    let next = live, moved = 0;
    words.forEach((w, n) => {
        const follow = words[n + 1];
        if (w.at !== 0 || w.e - w.s <= LEAD_STRETCH_SEC || follow?.line !== w.line) return;
        const at = w.e - 0.3, src = lines[w.line];
        const near = second.some(l => Math.abs(l.seconds - at) <= 1.5 && tokens(l.text).slice(0, 2).some(t => t === tokens(follow.raw)[0]));
        if (!near || at - src.seconds <= LEAD_STRETCH_SEC || second.some(l => Math.abs(l.seconds - src.seconds) <= 1.5)) return;
        const k = next.findIndex(d => d.seconds === src.seconds);
        // 그사이 앞에 말이 더 들어갔거나 사용자가 고쳤으면 그대로 둔다
        if (k < 0 || next.filter(d => d.seconds === src.seconds).length > 1 || !splitWords(next[k].text).slice(0, 2).includes(follow.raw)) return;
        if (next === live) next = [...live];
        next[k] = withStart(next[k], Math.round(at * 100) / 100);
        moved++;
    });
    return { data: next, moved };
}

const LATE_SEC = 3, TWIN_WORDS = 3;
const guessed = (sec) => Math.abs(sec * 50 - Math.round(sec * 50)) > 1e-3;
/**
 * 몇 초 늦게 찍힌 문장을 당긴다. 받아쓰는 모델이 단어 시각을 못 맞추면 글자 수대로 나눠 찍는데(0.02초 눈금을 벗어난다, 단어의 0.5%), 그때 시작도 4~10초 늦어
 * 말이 빠진 것처럼 비고 그 문장을 누르면 뒷말이 나왔다. 둘째 글의 시각도 틀릴 때가 있어 다 맞을 때만:
 *  단어 시각이 어림이고, 바로 앞 문장의 시각이 두 글에서 같고, 둘째 글의 같은 문장이 앞 문장 끝에 바로 붙어 있다. 이어진 문장도 같이 늦었으면 함께 당긴다.
 * spans = 첫 글 문장마다의 단어 시각(없으면 null), 나머지는 fixLeads와 같다
 */
export function fixLates(live, lines, spans, words, second) {
    const head = (text) => tokens(text).slice(0, TWIN_WORDS).join(' ');
    const twin = (l) => (tokens(l.text).length < TWIN_WORDS ? null : second.find(s => s.seconds > l.seconds - 15 && s.seconds < l.seconds + 1.5 && head(s.text) === head(l.text)));
    const lastOf = new Map(words.map(w => [w.line, w]));
    let next = live, moved = 0, run = 0; // run = 바로 앞 문장이 늦은 초
    for (let i = 1; i < lines.length; i++) {
        const l = lines[i], p = lines[i - 1], end = lastOf.get(i - 1), before = run;
        const marks = spans?.[i] || [], t = marks.filter(([s]) => guessed(s)).length * 2 >= Math.max(1, marks.length) ? twin(l) : null;
        const late = t ? l.seconds - t.seconds : 0;
        run = 0;
        if (late <= LATE_SEC || !end) continue;
        const pt = twin(p);
        if (before ? Math.abs(late - before) > 1.5 : !pt || Math.abs(pt.seconds - p.seconds) > 1 || Math.abs(t.seconds - Math.min(end.e, end.s + 1.5)) > 1.5) continue;
        run = late;
        const k = next.findIndex(d => d.seconds === l.seconds && splitWords(d.text)[0] === splitWords(l.text)[0]);
        if (k < 0 || (k > 0 && next[k - 1].seconds >= t.seconds)) continue;
        if (next === live) next = [...live];
        next[k] = withStart(next[k], t.seconds);
        moved++;
    }
    return { data: next, moved };
}

// 다시 전사한 뒤 옛 글과 새 글을 보고 고르기 (2026-12-13 사용자 결정 '옛 글과 새 글을 보고 고르기: 만들기').
// 시험(2026-12-12)에서 딱지 문장을 다시 전사하니 20문장 중 좋아짐 6·그대로 5·나빠짐 9였다 — 새 글이 늘 낫지 않다.
// 그래서 바로 바꾸지 않고 둘을 나란히 보여 준다. 처음엔 옛 글이 골라져 있고, 그냥 닫으면 옛 글이 남는다.
// 순수 모듈 — 테스트 대상(utils/__tests__/retranscribeChoice.test.js). 화면은 SentenceEditDialogs#RetranscribeChoiceDialog.
import { matchingBlocks } from './transcriptDiff';
import { indicesInRange, rangeNeighbors, isLeakedFrom, withStart, splitWords } from './sentenceEdit';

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
const GAP_LEAD_SEC = 0.5; // 표시 시작보다 이만큼 앞에서 시작한 문장까지 견준다
const SAME_START_SEC = 1.5; // 다시 들으면 같은 말의 시각이 조금 다르다
const holds = (a, b) => sameWords(a, b) || isLeakedFrom(a, b) || isLeakedFrom(b, a);

/**
 * @param heard 앞뒤까지 넓게 다시 들은 문장들
 * @returns {{ from, to, old, fresh, oldLines, newLines }|null} old → fresh로 바꾼다. 다시 들은 글에 새로 나온 말이 없으면 null
 */
export function gapChoice(data, heard, note) {
    const from = Math.max(0, note.start - GAP_LEAD_SEC), to = note.end;
    const old = indicesInRange(data, from, to).map(i => data[i]);
    const { prev, next } = rangeNeighbors(data, from, to);
    const before = data[prev], after = data[next];
    const inside = (heard || []).filter(l => l.seconds >= from && l.seconds < to);
    // 구간 밖 이웃 문장의 말이 시각만 조금 밀려 들어온 것은 뺀다 — 바꾸면 같은 말이 두 번 적힌다
    const neighbor = (l) => !old.some(o => isLeakedFrom(l.text, o.text)) && (
        (!!before && l.seconds < before.seconds + splitWords(before.text).length * 0.6 && isLeakedFrom(l.text, before.text))
        || (!!after && after.seconds - l.seconds < SAME_START_SEC && isLeakedFrom(l.text, after.text)));
    const fresh = inside.filter(l => !neighbor(l));
    // 반대로 구간 끝 문장의 말이 살짝 밖에 찍혔으면 그 문장의 시각으로 데려온다 — 안 그러면 바꿀 때 그 말이 사라진다
    for (const edge of new Set([old[0], old[old.length - 1]])) {
        if (!edge || inside.some(l => holds(l.text, edge.text))) continue;
        const out = (heard || []).find(l => !inside.includes(l) && Math.abs(l.seconds - edge.seconds) < SAME_START_SEC && holds(l.text, edge.text));
        if (out) fresh.push(withStart(out, edge.seconds));
    }
    fresh.sort((a, b) => a.seconds - b.seconds);
    const oldText = joinText(old), newText = joinText(fresh);
    const diff = wordDiff(oldText, newText);
    if (sameWords(oldText, newText) || !diff.new.some(w => w.diff && norm(w.text))) return null;
    return {
        from, to, old, fresh,
        oldLines: lineGroups(old, diff.old).map(g => ({ ...g, sub: old.filter(d => d.seconds === g.seconds).map(d => d.translation || '').filter(Boolean).join(' ') })),
        newLines: lineGroups(fresh, diff.new),
    };
}

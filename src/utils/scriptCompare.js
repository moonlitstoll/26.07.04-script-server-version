// 따로 고친 두 대본을 견줘 '어느 글로 할까요?' 창에 보일 다른 곳만 뽑는다(화면은 SentenceEditDialogs#ScriptPickDialog).
// 순수 모듈 — 시험은 utils/__tests__/scriptCompare.test.js
import { matchingBlocks } from './transcriptDiff';
import { sanitizeData } from './mediaUtils';
import { metaOfRaw } from './scriptStore';

const open = (raw) => {
    let p = null;
    try { p = JSON.parse(raw); } catch { /* 깨진 글 — 문장 0개로 보인다 */ }
    const data = Array.isArray(p) ? p : p?.data;
    return { lines: Array.isArray(data) ? sanitizeData(data) : [], savedAt: Number(metaOfRaw(raw)?.savedAt) || 0 };
};
const wordsOf = (line) => line.text.split(/\s+/).filter(Boolean);

// 문장들을 [{ seconds, words: [{ text, diff }], sub: 번역 }]로. diff = 맞은편에 없는 낱말(노란 글자).
// 사용자가 고친 것이라 문장부호·대소문자만 달라도 표시한다
function sides(a, b) {
    const wa = a.map(wordsOf), wb = b.map(wordsOf);
    const same = [new Set(), new Set()];
    for (const [i, j, k] of matchingBlocks(wa.flat(), wb.flat())) for (let q = 0; q < k; q++) { same[0].add(i + q); same[1].add(j + q); }
    return [[a, wa, same[0]], [b, wb, same[1]]].map(([lines, words, ok]) => {
        let n = 0;
        return lines.map((l, i) => ({ seconds: l.seconds, sub: l.translation, words: words[i].map(text => ({ text, diff: !ok.has(n++) })) }));
    });
}

/**
 * @returns {{ now: {savedAt, count}, kept: {savedAt, count}, spots: {at, now: 줄들, kept: 줄들}[], quiet: number }}
 *  spots = 글이나 번역이 다른 곳(시각순), quiet = 글·번역은 같고 단어 풀이나 시각만 다른 문장 수
 */
export function compareScripts(rawNow, rawKept) {
    const a = open(rawNow), b = open(rawKept);
    const spots = [];
    let quiet = 0;
    const add = (x, y) => {
        const [now, kept] = sides(x, y);
        spots.push({ at: Math.min(...[...x, ...y].map(l => l.seconds)), now, kept });
    };
    let i = 0, j = 0;
    for (const [bi, bj, size] of matchingBlocks(a.lines.map(l => l.text), b.lines.map(l => l.text))) {
        if (bi > i || bj > j) add(a.lines.slice(i, bi), b.lines.slice(j, bj));
        for (let k = 0; k < size; k++) {
            const x = a.lines[bi + k], y = b.lines[bj + k];
            if (x.translation !== y.translation) add([x], [y]);
            else if (JSON.stringify(x) !== JSON.stringify(y)) quiet++;
        }
        i = bi + size;
        j = bj + size;
    }
    return { now: { savedAt: a.savedAt, count: a.lines.length }, kept: { savedAt: b.savedAt, count: b.lines.length }, spots, quiet };
}

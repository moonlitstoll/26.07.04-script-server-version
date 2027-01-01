// '두 번 듣기'의 둘째 글에만 있는 말덩이 찾기(2027-01-01). 지금 대본에서 통째로 빠진 말일 수 있어 그 근처에 한 줄로 알린다
// (대본에는 넣지 않는다 — 둘째 모델은 시각이 몇 분씩 어긋나고, 조용한 곳에서 말을 지어내기도 한다).
// 그래서 시각은 보지 않고 글의 순서로만 맞댄다: 앞뒤가 지금 대본과 맞물리는 자리에서, 둘째 글이 훨씬 길 때만. 순수 모듈.
// 기준 근거(저장된 두 모델의 답 35편)는 docs/작업기록.md 「Transcribe 1을 메인으로 쓰기 전 보완」.
import { tokens, enTokens, canon, isVietnameseScript, matchingBlocks } from './transcriptDiff';

export const MISSING_MIN_WORDS = 10; // 둘째 글이 이만큼 더 길 때만(6으로 낮추면 알림이 두 배 넘게 늘고 헛알림이 더 늘었다)
const MISSING_MAX_WORDS = 300;       // 이보다 길면 빠진 말이 아니라 되풀이 헛말이거나 글이 통째로 어긋난 것
const TAIL_SEC = 5;

const triples = (w) => w.slice(2).map((_, i) => w.slice(i, i + 3).join(' '));

/**
 * @param {{seconds:number,text:string}[]} first  지금 대본(시간순)
 * @param {{seconds:number,text:string}[]} second 한 번 더 받아쓴 줄
 * @returns {{start:number,end:number,words:number}[]} start·end = 지금 대본에서 그 말이 들어갈 앞뒤 문장의 시각
 */
export function missingTalk(first, second, minWords = MISSING_MIN_WORDS) {
    if (!first?.length || !second?.length) return [];
    const tok = isVietnameseScript(first.map(l => l.text)) ? tokens : enTokens;
    const last = Math.max(...second.map(l => l.seconds)) + TAIL_SEC;
    const A = first.flatMap((l, i) => (l.seconds <= last ? tok(l.text).map(w => [i, canon(w)]) : []));
    const B = second.flatMap(l => tok(l.text).map(canon));
    if (!A.length) return [];
    const inFirst = new Set(triples(A.map(a => a[1])));
    const count = new Map();
    for (const t of triples(B)) count.set(t, (count.get(t) || 0) + 1);
    const out = [];
    let [pi, pj] = [0, 0];
    for (const [i, j, k] of matchingBlocks(A.map(a => a[1]), B)) {
        const extra = B.slice(pj, j);
        // 앞뒤가 다 지금 대본과 맞물려야 한다: 맨 앞·맨 끝의 덩이는 둘째가 지어낸 말과 가를 수 없다(조용한 산책 영상의 첫머리 안내 말)
        if (pi > 0 && i < A.length && extra.length - (i - pi) >= minWords && extra.length <= MISSING_MAX_WORDS) {
            const t = triples(extra);
            const known = t.filter(x => inFirst.has(x)).length / t.length;      // 대본 다른 곳에 이미 있는 말(시각만 어긋남)
            const again = t.filter(x => count.get(x) > 1).length / t.length;    // 둘째 글 안에서 되풀이된 말(헛말)
            if (known < 0.5 && again < 0.5) out.push({ start: first[A[pi - 1][0]].seconds, end: first[A[i][0]].seconds, words: extra.length - (i - pi) });
        }
        [pi, pj] = [i + k, j + k];
    }
    return out;
}

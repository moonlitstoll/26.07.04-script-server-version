// 이웃 문장과 겹치는 글 찾기·잘라내기 — gemini.js(다시 전사)와 gapRelisten.js(빈 곳 다시 듣기)가 같이 쓴다. 순수 함수.

// 문장 유사도(0~1): a의 단어 중 b에 들어있는 비율(포함도). 딸려온 이웃 문장 판별에 사용.
export const sentenceSim = (a, b) => {
    if (!a || !b) return 0;
    const norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
    const wa = norm(a);
    const wb = new Set(norm(b));
    if (wa.length === 0 || wb.size === 0) return 0;
    let inter = 0;
    for (const x of wa) if (wb.has(x)) inter++;
    return inter / wa.length;
};

const normWordForTrim = (w) => (w || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
// [구간 재전사 경계 정리] 이웃 문장과 겹치는 경계 단어열을 잘라낸다.
//  - mode 'lead' : text의 '앞'과 neighbor의 '뒤'가 겹치면(=앞 문장 꼬리) 앞을 제거
//  - mode 'trail': text의 '뒤'와 neighbor의 '앞'이 겹치면(=다음 문장 머리) 뒤를 제거
// 흔한 한 단어 오제거를 막기 위해 '겹친 글자 수 4 이상'일 때만 자른다.
export function trimBoundaryOverlap(text, neighbor, mode) {
    if (!text || !neighbor) return text;
    const words = text.split(/\s+/).filter(Boolean);
    const nWords = neighbor.split(/\s+/).filter(Boolean);
    if (words.length < 2 || nWords.length === 0) return text;
    const w = words.map(normWordForTrim);
    const n = nWords.map(normWordForTrim);
    const maxK = Math.min(words.length - 1, n.length, 10); // 문장을 통째로 지우진 않게 상한
    let best = 0;
    let bestChars = 0;
    for (let k = 1; k <= maxK; k++) {
        let ok = true;
        let chars = 0;
        for (let i = 0; i < k; i++) {
            const a = mode === 'lead' ? w[i] : w[words.length - k + i];
            const b = mode === 'lead' ? n[n.length - k + i] : n[i];
            if (!a || a !== b) { ok = false; break; }
            chars += a.length;
        }
        if (ok) { best = k; bestChars = chars; }
    }
    if (best > 0 && bestChars >= 4) {
        return mode === 'lead'
            ? words.slice(best).join(' ')
            : words.slice(0, words.length - best).join(' ');
    }
    return text;
}

// 문장 하나 다시 전사(교체 모드)에서 늦게 찍힌 뒷줄을 원래 문장 구간 안으로 옮긴다. 순수 모듈 — 테스트 대상
// (services/__tests__/retranscribeSelect.test.js, gemini.js#selectWindowSentences가 부른다).
//
// 실측(2026-12-13, Gara 1화, 다시 받아쓰기 4 Hydrogen): "Mua. Đứng lại."(00:55.60, 대사 끝 56.85)를 다시 전사하니
// 두 줄 "Ấy! Mua! Đứng lại!"(55.45) + "Phải!"(63.95)가 왔다. 정답 대본의 phải는 57.05. 시각을 더하는 기준(조각 시작 53.6)은
// 맞았다 — 첫 줄 55.45가 정답 55.3과 맞는다. 모델이 둘째 줄을 조각 안 10.35초(소리가 큰 자리)로 적은 것이다.
// 교체 모드는 '이 문장을 갈아 끼우기'라 다음 문장 시작(69.9)까지를 창으로 듣는데, 앞·뒤 문장과 안 닮은 줄은 전부 받아서
// 원래 문장이 끝난 뒤 7초나 지난 줄이 그대로 들어갔다.
//
// 규칙: 둘째 줄부터, 원래 문장이 끝난 시각(limit) + 1초보다 늦게 시작하는 줄은 원래 문장 안으로 옮긴다.
//  - limit = 원래 문장(같은 시각 묶음)의 대사 끝 시각 중 가장 늦은 값. 없으면 시작 + max(3초, 단어 수 × 0.4초).
//    3초는 앱이 대사 끝을 모를 때 쓰는 문장 길이(endSeconds = 시작 + 3)와 같고, 단어당 0.4초는 긴 문장을 넉넉히 잡는 값.
//  - 어디로: 늦은 줄들 바로 앞의 제때 줄 시작 ~ limit 사이를 글자 수 비율로 나눈다(문장 자르기의 estimateSplitTime과 같은 방식).
//    늦게 찍힌 줄은 대개 같은 말의 꼬리라, limit(대사 끝)에 두면 그 말을 놓친다.
//  - 첫 줄은 건드리지 않는다(이 사례 밖. 첫 줄이 늦으면 다른 문제다).
import { estimateSplitTime, formatStamp, splitWords } from './sentenceEdit';

export const LATE_TOLERANCE_SEC = 1.0;  // 원래 대사 끝을 이만큼까지 넘는 줄은 그대로 둔다
const FALLBACK_SPAN_SEC = 3;            // 대사 끝을 모를 때 문장 길이(endSeconds = 시작 + 3과 같은 값)
const FALLBACK_SEC_PER_WORD = 0.4;

const textOf = (s) => s?.text ?? s?.o ?? '';
const withStart = (item, sec) => {
    const stamp = formatStamp(sec);
    return { ...item, seconds: sec, startSeconds: sec, s: stamp, timestamp: stamp };
};

/** 원래 문장이 끝난 시각 — 대사 끝(selfEnd)이 있으면 그것, 없으면 어림 */
export function selfSpanEnd({ blockStart, selfEnd, selfText = '', lines = [] }) {
    if (Number.isFinite(selfEnd) && selfEnd > blockStart) return selfEnd;
    const words = Math.max(splitWords(selfText).length, splitWords(lines.map(textOf).join(' ')).length);
    return blockStart + Math.max(FALLBACK_SPAN_SEC, words * FALLBACK_SEC_PER_WORD);
}

/**
 * lines(시각순, 절대 시각)에서 늦게 찍힌 뒷줄을 원래 문장 안으로 옮긴 새 배열. 옮길 것이 없으면 같은 배열.
 * @param {{blockStart:number, selfEnd?:number, selfText?:string}} span
 */
export function pullLateLines(lines, { blockStart, selfEnd = null, selfText = '' } = {}) {
    if (!Array.isArray(lines) || lines.length < 2 || !Number.isFinite(blockStart)) return lines;
    const limit = selfSpanEnd({ blockStart, selfEnd, selfText, lines });
    const late = (s) => (s.seconds ?? 0) > limit + LATE_TOLERANCE_SEC;
    const first = lines.findIndex((s, i) => i > 0 && late(s));
    if (first < 0) return lines;
    const anchor = lines[first - 1];
    const tail = lines.slice(first);
    const from = Math.min(anchor.seconds ?? blockStart, limit);
    const text = [anchor, ...tail].map(textOf).join(' ');
    let wordIdx = splitWords(textOf(anchor)).length;
    let prev = anchor.seconds ?? blockStart;
    const moved = tail.map((s) => {
        let t = estimateSplitTime(from, limit, text, wordIdx);
        if (!(t > prev + 0.05)) t = prev + 0.1; // 순서가 뒤바뀌거나 같은 시각(묶음)이 되지 않게
        wordIdx += splitWords(textOf(s)).length;
        prev = t;
        return withStart(s, Math.round(t * 100) / 100);
    });
    return [...lines.slice(0, first), ...moved];
}

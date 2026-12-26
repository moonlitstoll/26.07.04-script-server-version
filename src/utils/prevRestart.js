// ⏮(이전) 2초 규칙 (2026-12-13 사용자 결정 — 롤플레이 앱과 같은 규칙):
// 지금 문장을 2초 넘게 들었으면 ⏮은 이전 문장이 아니라 지금 문장의 처음으로 간다.
// 2초 이하면 원래 동작(이전 문장, 묶음 반복 중엔 묶음 안 이전 문장, 잠금 화면은 이전 묶음).
//
// 판단 방식도 롤플레이와 같다: '재생 위치 − 지금 문장의 시작 시각 > 2'.
// (롤플레이 src/app/page.tsx handlePrev의 `audio.currentTime - lineStart > 2`)
// 문장 시작 시각은 앞 여유(bufferTime)를 뺀 값이 아니라 문장 자체의 시작(seconds)이다 —
// ⏮으로 옮기면 앞 여유 자리(seconds − bufferTime)에 서므로, 바로 다시 눌러도 이 값은 2보다 작아 이전 문장으로 간다.
//
// 적용하는 곳: 화면 ⏮ 짧게 누르기(아래 줄·한 손 버튼), 키보드 ←(2026-12-26 사용자 결정), 잠금 화면·이어폰 ⏮.
// 적용하지 않는 곳: 화면 ⏮ 길게 누르기와 Shift+←(앞 대본·이전 묶음), ←를 꾹 눌러 생긴 자동 반복(앞 문장으로 계속 간다).

export const PREV_RESTART_SEC = 2;

/**
 * ⏮을 눌렀을 때 지금 문장의 처음으로 되돌아가야 하는가.
 * @param {Array<{seconds:number}>} data  대본
 * @param {number} cur  지금 문장 번호
 * @param {number} now  재생 위치(초)
 */
export const shouldRestartLine = (data, cur, now) => {
    if (!Array.isArray(data) || !data[cur] || !Number.isFinite(now)) return false;
    const start = data[cur].seconds;
    if (!Number.isFinite(start)) return false;
    return now - start > PREV_RESTART_SEC;
};

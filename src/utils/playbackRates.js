// 재생 배속 — 범위 0.5~2.0. 자주 쓰는 6칸은 바로 탭, 그 사이 값은 −/+ 0.1씩(창 유지).
// 2026-12-09 사용자 결정: 배속은 전부 0.1 단위로 통일(0.75·1.25 칸을 빼고, −/+는 0.1 눈금에 맞춤).
// 순수 함수라 화면 없이 테스트한다.
export const RATE_MIN = 0.5;
export const RATE_MAX = 2.0;
export const RATE_STEP = 0.1;
export const RATE_PRESETS = [0.5, 0.7, 0.8, 1.0, 1.2, 1.5];

const round2 = (r) => Math.round(r * 100) / 100;

export function clampRate(r) {
    const n = Number(r);
    if (!Number.isFinite(n)) return 1.0;
    return round2(Math.min(RATE_MAX, Math.max(RATE_MIN, n)));
}

// dir = -1 | +1. 0.1 눈금의 바로 다음 값으로 간다 — 예전 0.75 같은 저장값도 0.8(+)·0.7(−)로 올라탄다.
// (예전엔 그냥 0.1을 더해 1.25 → 1.15 → … → 0.65처럼 0.7·1.0으로 돌아올 수 없었다 — 휴대폰 검증 2026-12-09)
export function stepRate(r, dir) {
    const cur = clampRate(r);
    const tenths = cur * 10;
    const onGrid = Math.abs(tenths - Math.round(tenths)) < 1e-6;
    const next = dir > 0
        ? (onGrid ? Math.round(tenths) + 1 : Math.ceil(tenths))
        : (onGrid ? Math.round(tenths) - 1 : Math.floor(tenths));
    return clampRate(next / 10);
}

// "1x", "0.75x", "1.5x" — 끝의 0은 떼서 버튼이 좁아도 들어가게
export function fmtRate(r) {
    return `${String(round2(clampRate(r)))}x`;
}

// 한 손 버튼(대본 위에 흐리게 떠 있는 이전·재생·다음·반복·번역 보기) — 순수 계산.
//
// 휴대폰을 한 손으로 들면 맨 아래 줄 버튼은 엄지를 구부려야 닿는다(2026-12-08 사용자 요청).
// 같은 버튼을 화면 옆 가운데쯤에 한 벌 더 띄운다. 동작은 아래 줄과 한 부품(TransportButtons.jsx)이고
// 여기에는 '어디에, 얼마나 크게'만 있다.

// 설정값(miniapp_float_side). 기본 끔 — PC에서는 필요 없고, 휴대폰에서 한 번 켜면 그 기기에 남는다.
export const FLOAT_SIDES = ['off', 'left', 'right'];
export const DEFAULT_FLOAT_SIDE = 'off';
export const normalizeFloatSide = (v) => (FLOAT_SIDES.includes(v) ? v : DEFAULT_FLOAT_SIDE);

// 높이(miniapp_float_top) = 대본 영역 위에서부터 버튼 묶음 가운데까지의 비율(%).
export const FLOAT_TOP_MIN = 10;
export const FLOAT_TOP_MAX = 90;
export const FLOAT_TOP_STEP = 5;
export const DEFAULT_FLOAT_TOP = 60;
export const clampFloatTop = (v) => {
    const n = parseFloat(v);
    if (!Number.isFinite(n)) return DEFAULT_FLOAT_TOP;
    return Math.min(FLOAT_TOP_MAX, Math.max(FLOAT_TOP_MIN, Math.round(n)));
};

// 위에서부터 순서: 자주 누르는 이전·재생·다음이 가운데(엄지가 가장 편한 자리), 가끔 누르는 둘이 위아래 끝.
export const FLOAT_ORDER = ['analysis', 'prev', 'play', 'next', 'loop'];

export const FLOAT_SIZE = 44;          // 버튼 한 개(px)
export const FLOAT_SIZE_MIN = 30;      // 자리가 모자라도 이보다 작게는 안 줄인다
export const FLOAT_GAP = 8;
export const FLOAT_GAP_TIGHT = 4;
// 버튼 둘레의 보이지 않는 여유(px). 조금 빗나간 누름이 뒤의 문장으로 가지 않고 가까운 버튼으로 간다
// (여유가 없으면 버튼 옆 6px을 누를 때 그 밑의 문장으로 이동했다 — 2026-12-08 화면 시험).
export const FLOAT_HIT_PAD = 6;
// 버튼에서 대본 칸 가장자리까지(px). 화면 끝의 밀기 손잡이(원핸드 오퍼레이션 등)에 가리지 않게 안쪽으로 들인다.
export const FLOAT_EDGE = 10;
// 진하기(miniapp_float_alpha, %): 평소에는 뒤의 글자가 비칠 만큼 흐리게, 누르는 동안만 진하게(FLOAT_OPACITY_PRESSED).
// 처음엔 20% 고정이었는데 어두운·밝은 화면과 쓰는 자리마다 알맞은 값이 달라 설정 막대로 뺐다(2026-12-08 사용자 요청).
// 60%를 넘기면 버튼이 대본 글자를 가려 위를 막았다.
export const FLOAT_ALPHA_MIN = 10;
export const FLOAT_ALPHA_MAX = 60;
export const FLOAT_ALPHA_STEP = 10;
export const DEFAULT_FLOAT_ALPHA = 20;
export const clampFloatAlpha = (v) => {
    const n = parseFloat(v);
    if (!Number.isFinite(n)) return DEFAULT_FLOAT_ALPHA;
    const stepped = Math.round(n / FLOAT_ALPHA_STEP) * FLOAT_ALPHA_STEP;
    return Math.min(FLOAT_ALPHA_MAX, Math.max(FLOAT_ALPHA_MIN, stepped));
};
export const FLOAT_OPACITY_PRESSED = 0.95;

// 대본 영역 가장자리 여유. 아래쪽은 진행바의 누르는 자리(대본 영역 끝 14px에 겹침)를 비켜 간다.
const EDGE_TOP = 8;
const EDGE_BOTTOM = 20;

// 대본 영역 높이와 설정 높이로 버튼 묶음의 자리(top, px)와 크기를 정한다.
// 영역이 낮으면(영상을 키웠을 때 등) 먼저 간격·크기를 줄이고, 어느 높이를 골라도 영역 밖으로 나가지 않게 가둔다.
export function placeFloat({ areaH, topPct, count = FLOAT_ORDER.length }) {
    const room = areaH - EDGE_TOP - EDGE_BOTTOM;
    const need = (size, gap) => count * size + (count - 1) * gap;
    let size = FLOAT_SIZE;
    let gap = FLOAT_GAP;
    if (need(size, gap) > room) {
        gap = FLOAT_GAP_TIGHT;
        size = Math.max(FLOAT_SIZE_MIN, Math.min(FLOAT_SIZE, Math.floor((room - (count - 1) * gap) / count)));
    }
    const height = need(size, gap);
    const center = (areaH * clampFloatTop(topPct)) / 100;
    const maxTop = Math.max(EDGE_TOP, areaH - EDGE_BOTTOM - height);
    const top = Math.round(Math.min(maxTop, Math.max(EDGE_TOP, center - height / 2)));
    return { top, size, gap, height };
}

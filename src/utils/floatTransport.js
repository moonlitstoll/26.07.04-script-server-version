// 한 손 버튼(대본 위에 흐리게 떠 있는 이전·재생·다음·반복·번역 보기) — 순수 계산.
//
// 휴대폰을 한 손으로 들면 맨 아래 줄 버튼은 엄지를 구부려야 닿는다(2026-12-08 사용자 요청).
// 같은 버튼을 화면 옆 가운데쯤에 한 벌 더 띄운다. 동작은 아래 줄과 한 부품(TransportButtons.jsx)이고
// 여기에는 '어디에, 얼마나 크게'만 있다.

// 켬/끔(miniapp_float_on) + 좌우 자리(miniapp_float_x). 기본 끔 — PC에서는 필요 없고, 휴대폰에서 한 번 켜면 그 기기에 남는다.
// 좌우 = 0(왼쪽 끝) ~ 100(오른쪽 끝). 오른쪽 끝에서는 카드의 복사 아이콘을 덮어서, 안쪽으로 밀 수 있게 막대로 바꿨다(2026-12-20 사용자 요청).
// 예전 '끔/왼쪽/오른쪽'(miniapp_float_side)은 읽기만 한다 — 새 값이 저장되기 전까지 쓰던 자리가 그대로 이어진다.
export const FLOAT_X_MIN = 0;
export const FLOAT_X_MAX = 100;
export const DEFAULT_FLOAT_X = 100;
export const readFloatOn = (saved, oldSide) => (saved === 'true' || saved === 'false' ? saved === 'true' : oldSide === 'left' || oldSide === 'right');
export const readFloatX = (saved, oldSide) => {
    const n = parseFloat(saved);
    if (!Number.isFinite(n)) return oldSide === 'left' ? FLOAT_X_MIN : DEFAULT_FLOAT_X;
    return clampFloatX(n);
};
export const clampFloatX = (v) => {
    const n = parseFloat(v);
    if (!Number.isFinite(n)) return DEFAULT_FLOAT_X;
    return Math.min(FLOAT_X_MAX, Math.max(FLOAT_X_MIN, Math.round(n)));
};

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
// 진하기(miniapp_float_alpha, %): 뒤의 글자가 비칠 만큼 흐리게. 눌러도 진해지지 않는다
// (처음엔 누르는 동안 95%였는데 그 순간 뒤의 글자가 가려져 뺐다 — 2026-12-08 사용자 요청).
// 처음엔 20% 고정이었는데 어두운·밝은 화면과 쓰는 자리마다 알맞은 값이 달라 설정 막대로 뺐다(2026-12-08 사용자 요청).
// 60%를 넘기면 버튼이 대본 글자를 가려 위를 막았다.
// 아래는 10%였는데 더 흐리게 쓰고 싶다고 해서 1%까지 1% 단위로 넓혔다(2026-12-20 사용자 요청).
// 0%는 안 된다 — 아예 안 보이는 버튼이 문장 누르기를 가로챈다.
export const FLOAT_ALPHA_MIN = 1;
export const FLOAT_ALPHA_MAX = 60;
export const FLOAT_ALPHA_STEP = 1;
export const DEFAULT_FLOAT_ALPHA = 20;
export const clampFloatAlpha = (v) => {
    const n = parseFloat(v);
    if (!Number.isFinite(n)) return DEFAULT_FLOAT_ALPHA;
    const stepped = Math.round(n / FLOAT_ALPHA_STEP) * FLOAT_ALPHA_STEP;
    return Math.min(FLOAT_ALPHA_MAX, Math.max(FLOAT_ALPHA_MIN, stepped));
};

// 묶음(둘레 여유 포함)의 왼쪽 자리(CSS). 대본 칸 폭은 기기마다 달라 %로 계산하게 맡긴다.
// 0% = 왼쪽 끝에서, 100% = 오른쪽 끝에서 각각 버튼이 FLOAT_EDGE만큼 안쪽.
export function floatLeftCss({ xPct, size }) {
    const edge = FLOAT_EDGE - FLOAT_HIT_PAD;
    const used = size + FLOAT_HIT_PAD * 2 + edge * 2;
    return `calc(${edge}px + (100% - ${used}px) * ${clampFloatX(xPct) / 100})`;
}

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

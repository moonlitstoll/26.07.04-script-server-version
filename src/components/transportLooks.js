// 이전·재생·다음·반복·번역 보기 버튼의 '모양' 두 벌(아래 줄 / 한 손 버튼).
// 동작은 TransportButtons.jsx 한 곳에 있고, 두 자리의 차이는 이 파일의 모양뿐이다.

// 컨트롤 바는 모든 크기를 min(Nvw, 최대px)로 잡는다.
// 브라우저 확대(110% 등)를 하면 CSS 뷰포트 폭이 줄어드는데, px 고정값이면
// 바 전체 폭이 화면을 넘겨 마지막 버튼(반복)이 잘려 나간다. vw 비례로 두면
// 확대 시 버튼·썸네일·간격이 함께 축소돼 어떤 배율에서도 한 줄에 다 들어온다.
// 아이콘도 같이 줄여야 하므로 lucide의 size 대신 클래스로 지정(SVG 속성보다 CSS가 우선).
export const ICON_SM = 'w-[min(4.2vw,16px)] h-[min(4.2vw,16px)]';
export const ICON_MD = 'w-[min(4.8vw,18px)] h-[min(4.8vw,18px)]';
export const ICON_LG = 'w-[min(5.3vw,20px)] h-[min(5.3vw,20px)]';

// 묶음 수 배지: absolute라 버튼의 min-content 폭에 1px도 기여하지 않는다.
// (하단 바는 폭 여유가 9px뿐이라 인라인으로 넣으면 반복 버튼이 잘린다)
const LOOP_BADGE = 'pointer-events-none absolute -top-1 -right-1 min-w-[13px] h-[13px] px-[2px] rounded-full bg-amber-500 text-white dark:bg-amber-600 dark:text-amber-50 text-[9px] font-black leading-[13px] text-center shadow-sm';

const REPEAT_TONE = {
    line: 'bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 border-amber-200 dark:border-amber-800 shadow-sm',
    group: 'bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 border-amber-200 dark:border-amber-800 shadow-sm',
    all: 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 border-indigo-200 dark:border-indigo-800',
    fav: 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 border-indigo-200 dark:border-indigo-800',
    script: 'bg-white dark:bg-slate-800 text-slate-400 dark:text-slate-500 border-slate-200 dark:border-slate-700',
};

// 아래 줄 모양
export const BAR_LOOK = {
    iconSm: ICON_SM,
    iconMd: ICON_MD,
    iconLg: ICON_LG,
    analysis: ({ showAnalysis, showBreakdown }) => `flex items-center justify-center shrink-0 min-w-[min(9vw,44px)] min-h-[min(11vw,44px)] rounded-lg border transition-all ${!showAnalysis ? 'bg-white dark:bg-slate-800 text-slate-400 dark:text-slate-500 border-slate-200 dark:border-slate-700' : showBreakdown ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800' : 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 border-indigo-100 dark:border-indigo-900'}`,
    step: 'select-none touch-manipulation flex items-center justify-center shrink-0 min-w-[min(9vw,44px)] min-h-[min(11vw,44px)] text-slate-400 dark:text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors',
    play: 'w-[min(10vw,44px)] h-[min(10vw,44px)] shrink-0 bg-indigo-600 hover:bg-indigo-700 text-white rounded-full flex items-center justify-center shadow-lg shadow-indigo-200 dark:shadow-black/40 transition-transform active:scale-95',
    // 반복 방식(utils/repeatMode)별 색: 한 문장·묶음 = 주황(예전 '반복 켬'), 전체·즐겨찾기 = 남색(다른 대본으로 넘어감),
    // 이 대본 = 회색(예전 '반복 끔').
    loop: (mode) => `relative flex items-center justify-center shrink-0 min-w-[min(9vw,44px)] min-h-[min(11vw,44px)] rounded-lg border transition-all ${REPEAT_TONE[mode] || REPEAT_TONE.script}`,
    loopIcon: (mode) => (mode === 'line' || mode === 'group' ? 'animate-pulse' : ''),
    // 지금 반복 방식 글자(전체·즐겨찾기·이 대본·1문장·묶음) — absolute라 버튼 폭에 안 보탠다
    repeatTag: 'pointer-events-none absolute -bottom-1.5 left-1/2 -translate-x-1/2 px-1 rounded bg-inherit border border-current text-[9px] leading-[12px] font-bold whitespace-nowrap',
    badge: LOOP_BADGE,
};

// 한 손 버튼 모양: 둥근 판. 묶음 전체가 흐리게 떠 있어서(FloatingTransport가 진하기를 건다) 판 색은
// 바탕과 반대로 잡는다(밝은 화면엔 어두운 판, 어두운 화면엔 밝은 판) — 흐려도 자리가 보이게.
// 크기는 묶음이 정해 주는 --fs(자리가 모자라면 줄어든다).
const FLOAT_DISC = 'select-none touch-manipulation relative flex items-center justify-center shrink-0 w-[var(--fs)] h-[var(--fs)] rounded-full shadow-md';
const FLOAT_PLAIN = `${FLOAT_DISC} bg-slate-900 text-white dark:bg-white dark:text-slate-900`;
export const FLOAT_LOOK = {
    iconSm: 'w-[18px] h-[18px]',
    iconMd: 'w-5 h-5',
    iconLg: 'w-5 h-5',
    analysis: () => FLOAT_PLAIN,
    step: FLOAT_PLAIN,
    play: `${FLOAT_DISC} bg-indigo-600 text-white`,
    loop: (mode) => (mode === 'line' || mode === 'group' ? `${FLOAT_DISC} bg-amber-500 text-white`
        : (mode === 'all' || mode === 'fav') ? `${FLOAT_DISC} bg-indigo-500 text-white` : FLOAT_PLAIN),
    loopIcon: () => '',
    repeatTag: 'pointer-events-none absolute -bottom-1 left-1/2 -translate-x-1/2 px-0.5 rounded bg-white text-slate-900 text-[8px] leading-[10px] font-bold whitespace-nowrap',
    badge: LOOP_BADGE,
};

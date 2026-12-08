import { useEffect, useRef, useSyncExternalStore } from 'react';
import { subscribeLayers, openLayerCount, closeTopLayer } from './useEscapeToClose';

// 휴대폰 '뒤로' 버튼 (2026-12-08 점검: 무엇이 열려 있든 앱에서 나가 버렸다).
// 뒤로를 누르면 가장 위에 있는 것 하나만 닫는다: 창·팝오버 → 고치기(선택 모드) → 대본(첫 화면으로).
// 첫 화면에서 누르면 예전처럼 앱에서 나간다.
//
// 방식: 닫을 것 하나에 방문 기록 칸(막이) 하나. 창·고치기·대본을 열 때(손으로 누른 직후) 그 수만큼 쌓아 두고,
// '뒤로'를 누르면 브라우저가 칸을 하나 빼며 popstate를 보내 그때 맨 위 하나를 닫는다 — 이때 칸을 다시 쌓지 않는다.
// ⚠️ 크롬은 사람이 화면을 건드리지 않은 채 쌓은 칸이 있으면 그 앞 칸을 '뒤로'에서 건너뛴다(기록 조작 막기).
//    첫 판은 '뒤로'로 닫은 직후 칸을 다시 쌓아서, 두 번째 '뒤로'에서 앱이 꺼졌다(2026-12-08 휴대폰 실측).
//    그래서 쌓기는 사용자가 방금 화면을 눌렀을 때(navigator.userActivation.isActive)만 한다.
// X·ESC·바깥 누르기로 닫혀 칸이 남으면 0.4초 뒤 남는 만큼 직접 뺀다(안 빼면 '뒤로'를 헛눌러야 한다).
// 창을 닫자마자 다른 창·대본이 열리는 순간 사이에 빼고 쌓기를 되풀이하지 않게 기다렸다 뺀다.

// 뒤로를 누르면 무엇을 닫는가(순수 — 시험 有)
export function backAction({ layers, selectMode, inTranscript }) {
    if (layers > 0) return 'layer';
    if (selectMode) return 'select';
    if (inTranscript) return 'home';
    return null;
}

export const BACK_RELEASE_MS = 400;

// 닫을 것이 몇 겹인가 — 칸을 그 수만큼 쌓는다
export function backDepth({ layers, selectMode, inTranscript }) {
    return layers + (selectMode ? 1 : 0) + (inTranscript ? 1 : 0);
}

const canPush = () => {
    const ua = typeof navigator !== 'undefined' ? navigator.userActivation : null;
    return !ua || ua.isActive;
};

export function useBackButton({ selectMode, inTranscript, onExitSelect, onHome }) {
    const layers = useSyncExternalStore(subscribeLayers, openLayerCount);
    const depth = backDepth({ layers, selectMode, inTranscript });
    const pushedRef = useRef(0); // 우리가 쌓아 둔 칸 수
    const skipRef = useRef(0);   // 우리가 직접 뺀(history.go) 만큼 popstate를 무시
    const depthRef = useRef(depth);
    const latest = useRef(null);
    useEffect(() => { latest.current = { selectMode, inTranscript, onExitSelect, onHome }; depthRef.current = depth; });

    useEffect(() => {
        const onPop = () => {
            if (skipRef.current > 0) { skipRef.current -= 1; return; }
            if (pushedRef.current === 0) return; // 우리가 쌓은 칸이 아니다
            pushedRef.current -= 1;
            const s = latest.current;
            if (!s) return;
            const act = backAction({ layers: openLayerCount(), selectMode: s.selectMode, inTranscript: s.inTranscript });
            if (act === 'layer') closeTopLayer();
            else if (act === 'select') s.onExitSelect();
            else if (act === 'home') s.onHome();
        };
        window.addEventListener('popstate', onPop);
        return () => window.removeEventListener('popstate', onPop);
    }, []);

    useEffect(() => {
        if (depth > pushedRef.current) {
            if (!canPush()) return undefined; // 손으로 연 게 아니면 쌓지 않는다(위 ⚠️)
            while (pushedRef.current < depth) {
                window.history.pushState({ backGuard: pushedRef.current + 1 }, '');
                pushedRef.current += 1;
            }
            return undefined;
        }
        if (depth === pushedRef.current) return undefined;
        const t = setTimeout(() => {
            const extra = pushedRef.current - depthRef.current;
            if (extra <= 0) return;
            pushedRef.current -= extra;
            skipRef.current += 1;
            window.history.go(-extra);
        }, BACK_RELEASE_MS);
        return () => clearTimeout(t);
    }, [depth]);
}

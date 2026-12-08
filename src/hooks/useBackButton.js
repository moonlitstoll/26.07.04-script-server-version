import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { subscribeLayers, openLayerCount, closeTopLayer } from './useEscapeToClose';

// 휴대폰 '뒤로' 버튼 (2026-12-08 점검: 무엇이 열려 있든 앱에서 나가 버렸다).
// 뒤로를 누르면 가장 위에 있는 것 하나만 닫는다: 창·팝오버 → 고치기(선택 모드) → 대본(첫 화면으로).
// 첫 화면에서 누르면 예전처럼 앱에서 나간다.
//
// 방식: 닫을 것이 있는 동안 방문 기록에 칸 하나(막이)를 쌓아 둔다. 뒤로를 누르면 브라우저가 그 칸을 빼며
// popstate를 보내고, 그때 맨 위 하나를 닫는다. 아직 닫을 것이 남았으면 막이를 다시 쌓는다.
// X·ESC·바깥 누르기로 다 닫혀 닫을 것이 없어지면 막이를 직접 뺀다(안 빼면 첫 화면에서 뒤로를 두 번 눌러야 나간다).
// 창을 닫자마자 다른 창·대본이 열리는 순간 사이에 빼고 쌓기를 되풀이하지 않게 0.4초 기다렸다 뺀다.

// 뒤로를 누르면 무엇을 닫는가(순수 — 시험 有)
export function backAction({ layers, selectMode, inTranscript }) {
    if (layers > 0) return 'layer';
    if (selectMode) return 'select';
    if (inTranscript) return 'home';
    return null;
}

export const BACK_RELEASE_MS = 400;

export function useBackButton({ selectMode, inTranscript, onExitSelect, onHome }) {
    const layers = useSyncExternalStore(subscribeLayers, openLayerCount);
    const hasSomething = backAction({ layers, selectMode, inTranscript }) !== null;
    const guardRef = useRef(false); // 우리가 쌓은 막이가 기록 맨 위에 있나
    const skipRef = useRef(0);      // 우리가 직접 뺀(history.back) 만큼 popstate를 무시
    const [tick, setTick] = useState(0);
    const latest = useRef(null);
    useEffect(() => { latest.current = { selectMode, inTranscript, onExitSelect, onHome }; });

    useEffect(() => {
        const onPop = () => {
            if (skipRef.current > 0) { skipRef.current -= 1; return; }
            if (!guardRef.current) return; // 우리가 쌓은 칸이 아니다
            guardRef.current = false;
            const s = latest.current;
            if (!s) return;
            const act = backAction({ layers: openLayerCount(), selectMode: s.selectMode, inTranscript: s.inTranscript });
            if (act === 'layer') closeTopLayer();
            else if (act === 'select') s.onExitSelect();
            else if (act === 'home') s.onHome();
            // 닫히지 않았거나(확인창이 떠서 그대로 있는 경우 등) 아직 남았으면 아래 효과가 막이를 다시 쌓는다
            setTick((t) => t + 1);
        };
        window.addEventListener('popstate', onPop);
        return () => window.removeEventListener('popstate', onPop);
    }, []);

    useEffect(() => {
        if (hasSomething) {
            if (!guardRef.current) {
                window.history.pushState({ backGuard: true }, '');
                guardRef.current = true;
            }
            return undefined;
        }
        if (!guardRef.current) return undefined;
        const t = setTimeout(() => {
            if (!guardRef.current) return;
            guardRef.current = false;
            skipRef.current += 1;
            window.history.back();
        }, BACK_RELEASE_MS);
        return () => clearTimeout(t);
    }, [hasSomething, tick]);
}

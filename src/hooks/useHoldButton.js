import { useRef, useEffect } from 'react';

// 한 버튼에 '짧게 누르기'와 '길게 누르기'를 나눠 준다(플레이어의 이전·다음 버튼: 톡 = 문장, 꾹 = 묶음).
// 길게 눌러 동작이 나간 뒤 손을 떼면 브라우저가 click도 보내므로 그 click 한 번은 버린다.
// 키보드(Enter·Space)로 누른 것은 pointerdown이 없어 늘 '짧게 누르기'다.
export const HOLD_MS = 400;

// 길게 누른 뒤 따라온 click을 버릴지. 꾹 누른 채 버튼 밖에서 떼면 click이 안 와서 '꾹 눌렀음'이 남는다.
// 그 뒤 Tab으로 와서 누른 Enter·Space(click의 detail 0)까지 버리면 그 한 번이 무시됐다(2026-12-08 점검) — 키보드 누름은 버리지 않는다.
export const swallowAfterHold = (held, detail) => held && detail !== 0;

export const useHoldButton = (onTap, onHold, ms = HOLD_MS) => {
    const cb = useRef({ onTap, onHold });
    useEffect(() => { cb.current = { onTap, onHold }; });
    const timer = useRef(null);
    const held = useRef(false);
    const clear = () => {
        if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    };
    useEffect(() => clear, []);
    return {
        onPointerDown: (e) => {
            if (e.button > 0) return;           // 마우스 오른쪽·가운데 버튼은 무시
            held.current = false;
            clear();
            timer.current = setTimeout(() => {
                timer.current = null;
                held.current = true;
                cb.current.onHold?.();
            }, ms);
        },
        onPointerUp: clear,
        onPointerLeave: clear,
        onPointerCancel: clear,                 // 누른 채 화면을 밀면(스크롤) 취소
        onClick: (e) => {
            const swallow = swallowAfterHold(held.current, e.detail);
            held.current = false;
            if (swallow) { e.preventDefault(); return; }
            cb.current.onTap?.();
        },
        onContextMenu: (e) => e.preventDefault(),   // 휴대폰 길게 누르기 메뉴 막기
    };
};

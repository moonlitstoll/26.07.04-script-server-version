import { describe, it, expect, vi } from 'vitest';

// 훅을 React 없이 돌린다: useRef는 상자, useEffect는 바로 실행.
vi.mock('react', () => ({
    useRef: (v) => ({ current: v }),
    useEffect: (fn) => { fn(); },
}));

import { swallowAfterHold, useHoldButton, HOLD_MS } from '../useHoldButton';

describe('이전·다음 꾹 누르기 뒤 click 버리기', () => {
    it('꾹 누른 뒤 손을 떼며 온 click(detail 1)은 버린다', () => {
        expect(swallowAfterHold(true, 1)).toBe(true);
    });
    it('꾹 누르고 밖에서 뗀 뒤 Tab으로 와서 누른 Enter(detail 0)는 버리지 않는다', () => {
        expect(swallowAfterHold(true, 0)).toBe(false);
    });
    it('꾹 누르지 않았으면 버리지 않는다', () => {
        expect(swallowAfterHold(false, 1)).toBe(false);
    });
});

describe('실제 훅 — 꾹 누르고 밖에서 뗀 뒤', () => {
    const press = () => {
        vi.useFakeTimers();
        const tap = vi.fn(); const hold = vi.fn();
        // eslint-disable-next-line react-hooks/rules-of-hooks -- React 없이 훅을 직접 돌리는 시험
        const h = useHoldButton(tap, hold);
        h.onPointerDown({ button: 0 });
        vi.advanceTimersByTime(HOLD_MS + 10);
        h.onPointerLeave();              // 버튼 밖으로 나가서 뗌 → click 안 옴
        vi.useRealTimers();
        return { h, tap, hold };
    };
    it('Tab으로 와서 누른 Enter는 짧게 누르기로 처리된다', () => {
        const { h, tap, hold } = press();
        expect(hold).toHaveBeenCalledTimes(1);
        h.onClick({ detail: 0, preventDefault() {} });
        expect(tap).toHaveBeenCalledTimes(1);
    });
    it('버튼 위에서 떼며 온 click은 여전히 버린다(묶음 넘기기 뒤 문장 이동이 또 일어나지 않게)', () => {
        const { h, tap } = press();
        h.onClick({ detail: 1, preventDefault() {} });
        expect(tap).toHaveBeenCalledTimes(0);
        h.onClick({ detail: 1, preventDefault() {} });   // 그다음 click은 정상
        expect(tap).toHaveBeenCalledTimes(1);
    });
});

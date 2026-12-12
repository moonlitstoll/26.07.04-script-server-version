import { useEffect, useRef, useState } from 'react';
import { createWakeLock } from '../utils/wakeLock';

// active인 동안 화면을 켜 둔다. 돌려주는 값 = 지금 실제로 잡고 있는지(미지원·거절이면 false).
export function useWakeLock(active) {
    const [held, setHeld] = useState(false);
    const ref = useRef(null);
    useEffect(() => {
        const w = createWakeLock({ nav: navigator, doc: document, onChange: setHeld });
        ref.current = w;
        document.addEventListener('visibilitychange', w.onVisible);
        return () => {
            document.removeEventListener('visibilitychange', w.onVisible);
            w.set(false);
            ref.current = null;
        };
    }, []);
    useEffect(() => { ref.current?.set(!!active); }, [active]);
    return held;
}

import { useEffect, useRef, useState } from 'react';
import { TransportButton } from './TransportButtons';
import { FLOAT_LOOK } from './transportLooks';
import { FLOAT_ORDER, clampFloatAlpha, FLOAT_OPACITY_PRESSED, FLOAT_HIT_PAD, FLOAT_EDGE, placeFloat } from '../utils/floatTransport';

// 한 손 버튼: 대본 위에 흐리게 떠 있는 이전·재생·다음·반복·번역 보기.
// 버튼 자체는 아래 줄과 같은 부품(TransportButton)이고, 여기는 자리·진하기만 맡는다.
//
// 대본 스크롤 영역의 '첫 자식'으로 넣는다(높이 0인 sticky 줄 + 그 안의 absolute 묶음).
// 스크롤 영역 밖에 겹쳐 올리면 버튼 위에서 시작한 밀기가 대본을 못 움직인다 — 안에 두면 평소처럼 밀린다
// (밀면 브라우저가 pointercancel을 보내 꾹 누르기도 취소된다).
// areaRef = 대본 스크롤 영역. 높이를 재서 묶음이 영역 밖으로 안 나가게 한다(영상을 키우면 영역이 낮아진다).
// alphaPct = 평소 진하기(설정 %, 10~60).
const FloatingTransport = ({ transport, side, topPct, alphaPct, areaRef }) => {
    const [areaH, setAreaH] = useState(0);
    const [pressed, setPressed] = useState(false);
    const releaseTimer = useRef(null);

    useEffect(() => {
        const el = areaRef.current;
        if (!el) return undefined;
        const read = () => setAreaH(el.clientHeight);
        read();
        if (typeof ResizeObserver === 'undefined') {
            window.addEventListener('resize', read);
            return () => window.removeEventListener('resize', read);
        }
        const ro = new ResizeObserver(read);
        ro.observe(el);
        return () => ro.disconnect();
    }, [areaRef]);

    useEffect(() => () => clearTimeout(releaseTimer.current), []);

    if (!areaH) return null;
    const { top, size, gap } = placeFloat({ areaH, topPct });
    const press = () => { clearTimeout(releaseTimer.current); setPressed(true); };
    // 손을 떼도 잠깐은 진하게 둔다 — 톡 누르면 진해진 것을 볼 틈이 없다
    const release = () => { clearTimeout(releaseTimer.current); releaseTimer.current = setTimeout(() => setPressed(false), 250); };

    return (
        <div className="sticky top-0 h-0 z-40 max-w-3xl mx-auto pointer-events-none">
            {/* 버튼 사이 틈과 둘레 여유(FLOAT_HIT_PAD)를 눌러도 뒤의 문장이 눌리지 않게 묶음이 누름을 받는다 —
                휴대폰 크롬은 그런 누름을 가장 가까운 버튼으로 보낸다. 여유만큼 자리를 바깥으로 당겨 버튼 위치는 그대로다. */}
            <div
                role="group"
                aria-label="한 손 버튼"
                data-float-transport={side}
                className="absolute flex flex-col pointer-events-auto transition-opacity duration-150"
                style={{
                    top: `${top - FLOAT_HIT_PAD}px`,
                    [side === 'left' ? 'left' : 'right']: `${FLOAT_EDGE - FLOAT_HIT_PAD}px`,
                    padding: `${FLOAT_HIT_PAD}px`,
                    gap: `${gap}px`,
                    '--fs': `${size}px`,
                    opacity: pressed ? FLOAT_OPACITY_PRESSED : clampFloatAlpha(alphaPct) / 100,
                }}
                onPointerDown={press}
                onPointerUp={release}
                onPointerCancel={release}
                onPointerLeave={release}
                onClick={(e) => e.stopPropagation()}
            >
                {FLOAT_ORDER.map((kind) => (
                    <TransportButton key={kind} kind={kind} look={FLOAT_LOOK} t={transport} />
                ))}
            </div>
        </div>
    );
};

export default FloatingTransport;

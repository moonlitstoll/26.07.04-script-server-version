import { useEffect, useRef } from 'react';
import { CheckCircle, XCircle } from 'lucide-react';

const Toast = ({ message, type = 'success', onClose, duration = 2500, action = null }) => {
    // [중요] onClose를 ref로 고정하고 deps에서 뺀다.
    // App이 onClose를 인라인 화살표로 넘기므로 렌더마다 참조가 바뀌는데, 재생 중에는
    // currentTime 틱(100ms)마다 App이 리렌더된다 → deps에 onClose가 있으면 매 틱
    // cleanup+setTimeout이 반복돼 타이머가 영원히 만료되지 않는다(토스트가 안 사라짐).
    const onCloseRef = useRef(onClose);
    useEffect(() => { onCloseRef.current = onClose; });
    useEffect(() => {
        const timer = setTimeout(() => onCloseRef.current && onCloseRef.current(), duration);
        return () => clearTimeout(timer);
    }, [duration]);

    return (
        // 탭하면 즉시 닫힘: 모바일에서 앱을 잠깐 벗어나면 백그라운드 타이머가 멈춰
        // 토스트가 한참 남아 보이는 문제의 탈출구 (action 버튼은 자체 onClick에서 닫음)
        // 바깥 틀은 좌우 12px만 남기고 화면 폭을 쓴다. 예전엔 left-1/2 + 가운데 옮기기라 상자가 화면 절반 폭에 갇혀
        // "1개 / 문장 / 삭제 / 됨"이 한 낱말씩 네 줄로 접혔다(2026-12-08 점검, 327px 화면에서 폭 164px).
        // 바깥 틀은 누르기를 통과시키고(pointer-events-none) 안내 상자만 누를 수 있다.
        <div className="fixed bottom-24 inset-x-3 z-[200] flex justify-center pointer-events-none animate-in slide-in-from-bottom-4 fade-in duration-300">
            <div
            onClick={onClose}
            // 화면 읽기 기능이 안내를 읽어 주게: 성공은 status(조용히), 오류는 alert(바로)
            role={type === 'error' ? 'alert' : 'status'}
            aria-live={type === 'error' ? 'assertive' : 'polite'}
            className={`pointer-events-auto cursor-pointer max-w-md flex items-center gap-3 px-4 py-3 rounded-2xl shadow-xl font-bold text-sm ${
                type === 'success'
                    ? 'bg-emerald-600 text-white shadow-emerald-200 dark:shadow-black/40'
                    : 'bg-red-600 text-white shadow-red-200 dark:shadow-black/40'
            }`}>
                <div className="flex items-center gap-2 min-w-0">
                    {type === 'success'
                        ? <CheckCircle size={18} className="shrink-0" />
                        : <XCircle size={18} className="shrink-0" />
                    }
                    <span className="min-w-0">{message}</span>
                </div>
                {action && (
                    <button
                        onClick={() => { action.onClick(); onClose(); }}
                        className="shrink-0 px-3 py-1 rounded-lg bg-white/25 hover:bg-white/40 text-white font-bold text-xs transition-colors"
                    >
                        {action.label}
                    </button>
                )}
            </div>
        </div>
    );
};

export default Toast;

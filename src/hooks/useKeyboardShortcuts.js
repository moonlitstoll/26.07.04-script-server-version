import { stepRate as stepRateBy } from '../utils/playbackRates';
import { useEffect } from 'react';
import { focusedByKeyboard } from '../utils/inputModality';
import { hasOpenModal } from './useEscapeToClose';

// 전역 키보드 단축키
// Space: 재생/일시정지, Enter: 반복 방식 바꾸기, B: 분석 토글,
// ←/→: 문장 이동(묶음 반복 중엔 묶음 안에서, 2초 넘게 들었으면 ←는 그 문장 처음으로), Shift+←/→: 이전·다음 대본(묶음 반복 중엔 묶음), ↑/↓: 5초 탐색, [ / ]: 배속 -/+
//
// 화면에 같은 일을 하는 버튼이 있으면 그 버튼과 같은 함수를 받는다(2026-12-26 — 반복 버튼이 다섯 가지로 바뀔 때
// Enter만 예전 켜기/끄기로 남아 '묶음 ↔ 이 대본'만 오갔다). 버튼 동작을 바꾸면 여기로 넘기는 것도 같이 볼 것.
// 2026-11-27 점검에서 정한 규칙(화면에서 눌러 확인):
//  ① 마우스로 누른 문장·해설·버튼에 초점이 남아 있어도 Space·Enter는 단축키다. Tab으로 온 경우만 '그 칸 누르기'.
//  ② 뒤 화면을 가리는 창(설정·편집 창·확인창·도움말)이 열려 있으면 쉰다 — 창 안의 버튼·입력은 브라우저 기본 동작대로.
//  ③ Space·Enter·B·?는 꾹 눌러도 한 번(자동 반복 무시). 화살표·배속은 꾹 눌러 연속으로 넘기는 게 편해 그대로.
//  ④ Ctrl·Alt·Meta와 같이 누른 키는 건드리지 않는다(Alt+← 뒤로 가기 등 브라우저 기능).
const NO_REPEAT = new Set(['Space', 'Enter', 'KeyB']);
// '?' — 한글 입력 상태에서 글자 대신 'Process'로 들어와도 자리(Shift+/)로 알아본다(다른 단축키는 원래 자리로 본다)
const isHelpKey = (e) => e.key === '?' || (e.key === 'Process' && e.code === 'Slash' && e.shiftKey);
export const useKeyboardShortcuts = ({
    mediaUrl,
    activeFile,
    togglePlay,
    cycleRepeat,
    toggleGlobalAnalysis,
    lastActionTimeRef,
    videoRef,
    onToggleHelp,
    playbackRate,
    handleRateChange,
    onPrev,
    onNext,
    onHoldPrev,
    onHoldNext,
    helpOpen = false,
}) => {
    useEffect(() => {
        // 이번 Space 누름을 단축키로 썼는지 — 뗄 때 초점 남은 버튼이 한 번 더 눌리지 않게 막는 데 쓴다
        let spaceTaken = false;
        const handleKeyDown = (e) => {
            if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable) return;
            if (e.ctrlKey || e.altKey || e.metaKey) return;
            // 창이 열려 있으면 쉰다. 도움말 창만은 '?'로 다시 닫을 수 있게 둔다.
            if (hasOpenModal()) {
                if (helpOpen && isHelpKey(e) && !e.repeat) { e.preventDefault(); if (onToggleHelp) onToggleHelp(); }
                return;
            }
            // 버튼/링크 등 포커스된 인터랙티브 요소에서 Space·Enter는 네이티브 활성(클릭)에 맡긴다.
            // (전역 핸들러까지 같이 실행되면 재생↔정지가 2번 토글돼 상쇄되는 버그 방지)
            // 단, Tab으로 초점을 옮긴 경우만 — 마우스로 누른 문장·해설·버튼에 초점이 남아 있으면 단축키로 쓴다
            // (2026-11-27 사용자 보고: 문장을 누른 뒤 Space가 그 문장으로 이동·스크롤했다. Enter도 같았다).
            if ((e.code === 'Space' || e.code === 'Enter') && focusedByKeyboard() && e.target.closest('button, a, [role="button"]')) {
                // 꾹 누른 Enter는 브라우저가 버튼을 계속 다시 누른다(반복 방식이 휙휙 돌아감) — 여기서도 한 번만
                if (e.repeat && e.code === 'Enter') e.preventDefault();
                return;
            }

            // '?' (Shift+/) : 단축키 도움말 토글 — 파일이 없어도 동작
            if (isHelpKey(e)) { e.preventDefault(); if (!e.repeat && onToggleHelp) onToggleHelp(); return; }

            if (!mediaUrl || !activeFile?.data?.length) return;

            // 꾹 눌러 생긴 자동 반복은 한 번으로 친다(재생↔정지가 연달아 바뀌던 것). 페이지 스크롤 등 기본 동작만 막는다.
            if (e.repeat && NO_REPEAT.has(e.code)) { e.preventDefault(); return; }

            // 배속 조절: [ 느리게 / ] 빠르게 — 화면의 −/+와 같은 규칙(0.1 눈금에 맞춤, utils/playbackRates)
            const stepRate = (dir) => {
                if (!handleRateChange) return;
                const cur = typeof playbackRate === 'number' ? playbackRate : 1.0;
                const next = stepRateBy(cur, dir);
                if (next !== cur) handleRateChange(next);
            };

            switch (e.code) {
                case 'Space':
                    e.preventDefault();
                    spaceTaken = true;
                    togglePlay();
                    break;
                case 'Enter':
                    e.preventDefault();
                    cycleRepeat();
                    break;
                case 'KeyB':
                    e.preventDefault();
                    toggleGlobalAnalysis();
                    break;
                case 'ArrowLeft':
                    e.preventDefault();
                    // 그냥 누르면 화면 ⏮ 짧게, Shift와 같이 누르면 길게 누르기와 같다. 꾹 눌러 생긴 반복인지도 알린다.
                    (e.shiftKey ? onHoldPrev : onPrev)(e.repeat);
                    break;
                case 'ArrowRight':
                    e.preventDefault();
                    (e.shiftKey ? onHoldNext : onNext)(e.repeat);
                    break;
                case 'ArrowUp':
                    e.preventDefault();
                    if (videoRef.current) {
                        lastActionTimeRef.current = Date.now();
                        videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime - 5);
                    }
                    break;
                case 'ArrowDown':
                    e.preventDefault();
                    if (videoRef.current) {
                        lastActionTimeRef.current = Date.now();
                        videoRef.current.currentTime = Math.min(videoRef.current.duration || 0, videoRef.current.currentTime + 5);
                    }
                    break;
                case 'BracketLeft':
                    e.preventDefault();
                    stepRate(-1);
                    break;
                case 'BracketRight':
                    e.preventDefault();
                    stepRate(+1);
                    break;
            }
        };
        // 마우스로 누른 버튼에 초점이 남아 있을 때 Space를 떼는 순간 그 버튼이 한 번 더 눌리지 않게
        // (버튼의 Space 누르기는 키를 뗄 때 일어난다 — 재생/일시정지와 겹쳐 두 번 바뀌는 것 방지)
        const handleKeyUp = (e) => {
            if (e.code !== 'Space') return;
            const taken = spaceTaken;
            spaceTaken = false;
            if (taken && e.target.closest?.('button, a, [role="button"]')) e.preventDefault();
        };
        window.addEventListener('keydown', handleKeyDown);
        window.addEventListener('keyup', handleKeyUp);
        return () => {
            window.removeEventListener('keydown', handleKeyDown);
            window.removeEventListener('keyup', handleKeyUp);
        };
    }, [mediaUrl, activeFile, togglePlay, cycleRepeat, toggleGlobalAnalysis, lastActionTimeRef, videoRef, onToggleHelp, playbackRate, handleRateChange, onPrev, onNext, onHoldPrev, onHoldNext, helpOpen]);
};

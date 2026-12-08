import { Play, Pause, Eye, EyeOff, BookOpen, Repeat, SkipBack, SkipForward } from 'lucide-react';
import { analysisButtonText } from '../utils/analysisView';
import { useHoldButton } from '../hooks/useHoldButton';

// 이전·재생·다음·반복·번역 보기 버튼 — 아래 줄(PlayerControls)과 한 손 버튼(FloatingTransport)이 같이 쓰는 부품.
//
// 버튼이 하는 일(누르면 무슨 일이 나는지, 꾹 누르기, 이름표, 아이콘이 보여 주는 상태)은 이 파일 한 곳에만 있다.
// 두 자리의 차이는 모양(look)뿐이다 — 그래서 동작을 고치면 두 자리가 같이 고쳐진다(2026-12-08 사용자 조건).
// 한쪽 자리에만 다른 동작을 넣지 말 것. 모양을 바꿀 때는 transportLooks.js의 BAR_LOOK / FLOAT_LOOK만 고친다.
//
// t = App이 한 번 만들어 두 자리에 똑같이 넘기는 값·동작 묶음(transport):
//   isPlaying, togglePlay, currentSentenceIdx, handlePrev, handleNext, handlePrevGroup, handleNextGroup,
//   isGlobalLoopActive, loopGroupSize, toggleLoop, showAnalysis, showBreakdown, onCycleAnalysis, setShowAnalysis, drillMode

// 번역/분석 3단계 순환: 👁 접힘 → 📖 풀이 펼침 → 🚫 숨김 (아이콘이 지금 상태를 보여준다).
// 가리기에서는 👁 번역 → 📖 정답·해설 → 🚫 문장만
const AnalysisButton = ({ look, t }) => {
    const { showAnalysis, showBreakdown = false, onCycleAnalysis, setShowAnalysis, drillMode = false } = t;
    const text = analysisButtonText({ showAnalysis, showBreakdown }, drillMode);
    return (
        <button
            onClick={() => (onCycleAnalysis ? onCycleAnalysis() : setShowAnalysis(!showAnalysis))}
            title={text.title}
            aria-label={text.label}
            className={look.analysis({ showAnalysis, showBreakdown })}
        >
            {!showAnalysis ? <EyeOff className={look.iconSm} /> : showBreakdown ? <BookOpen className={look.iconSm} /> : <Eye className={look.iconSm} />}
        </button>
    );
};

// 이전·다음: 톡 = 문장(묶음 반복 중엔 묶음 안에서), 꾹 = 이전·다음 묶음. 묶음 반복이 아니면 꾹도 한 문장.
const StepButton = ({ dir, look, t }) => {
    const tap = dir < 0 ? t.handlePrev : t.handleNext;
    const group = dir < 0 ? t.handlePrevGroup : t.handleNextGroup;
    const hold = useHoldButton(() => tap(t.currentSentenceIdx), () => (group || tap)(t.currentSentenceIdx));
    const groupLoopOn = t.isGlobalLoopActive && t.loopGroupSize > 1;
    const name = dir < 0 ? '이전' : '다음';
    const Icon = dir < 0 ? SkipBack : SkipForward;
    return (
        <button {...hold} aria-label={`${name} 문장`} title={groupLoopOn ? `${name} 문장 (길게 누르면 ${name} 묶음)` : `${name} 문장`} style={{ WebkitTouchCallout: 'none' }} className={look.step}>
            <Icon className={`${look.iconMd} fill-current`} />
        </button>
    );
};

const PlayButton = ({ look, t }) => (
    <button
        onClick={t.togglePlay}
        aria-label={t.isPlaying ? '일시정지' : '재생'}
        className={look.play}
    >
        {t.isPlaying
            ? <Pause className={look.iconLg} fill="currentColor" />
            : <Play className={`${look.iconLg} ml-0.5`} fill="currentColor" />}
    </button>
);

const LoopButton = ({ look, t }) => {
    const { isGlobalLoopActive, loopGroupSize = 1, toggleLoop } = t;
    return (
        <button
            onClick={toggleLoop}
            aria-label={isGlobalLoopActive
                ? `문장 반복 끄기${loopGroupSize > 1 ? ` (${loopGroupSize}문장 묶음)` : ''}`
                : '문장 반복 켜기'}
            aria-pressed={isGlobalLoopActive}
            className={look.loop(isGlobalLoopActive)}
            title={loopGroupSize > 1 ? `${loopGroupSize}문장 묶음 반복` : 'Toggle Global Sentence Loop'}
        >
            <Repeat className={`${look.iconSm} ${look.loopIcon(isGlobalLoopActive)}`} />
            {loopGroupSize > 1 && (
                <span className={look.badge}>
                    {loopGroupSize}
                </span>
            )}
        </button>
    );
};

// kind: 'analysis' | 'prev' | 'play' | 'next' | 'loop'
export const TransportButton = ({ kind, look, t }) => {
    if (kind === 'analysis') return <AnalysisButton look={look} t={t} />;
    if (kind === 'prev') return <StepButton dir={-1} look={look} t={t} />;
    if (kind === 'next') return <StepButton dir={1} look={look} t={t} />;
    if (kind === 'play') return <PlayButton look={look} t={t} />;
    if (kind === 'loop') return <LoopButton look={look} t={t} />;
    return null;
};

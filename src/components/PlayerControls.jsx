import { useRef, useEffect, useState } from 'react';
import { Play, AlertCircle } from 'lucide-react';
import { formatClock } from '../utils/timeUtils';
import { fmtRate } from '../utils/playbackRates';
import { SpeedPopover } from './ToolbarPopovers';
import { TransportButton } from './TransportButtons';
import { BAR_LOOK, ICON_LG } from './transportLooks';

// 바 높이(평소). 진행바는 바 맨 위 가장자리의 띠라 줄을 차지하지 않는다.
// 이력: 85px → 56px(2026-10-18, 대본 한 줄이라도 더) → 74px(2026-10-31, 사용자: 영상이 좀 커도 된다).
// 74 = 390px 폭 휴대폰에서 가로 영상이 폭상한(≈132px)에 딱 닿는 높이(132 ÷ 16/9). 더 높여도
// 가로 영상은 폭에 걸려 안 커지고 바만 두꺼워진다.
const BAR_H = 74;
// 영상 칸을 탭해 키웠을 때: 영상이 버튼 줄 위의 자기 줄로 올라가 화면 폭을 거의 다 쓴다.
// 높이 상한 = 보이는 화면의 40%(세로 영상이 대본을 다 덮지 않게). 버튼 줄은 영상이 옆에 없으니 56px.
const EXPANDED_MAX_H = '40dvh';
const CTRL_H_EXPANDED = 56;
// 작은 상태에서 영상 칸이 보장할 최소 폭(탭해서 키우는 자리). 세로 영상은 74px 높이에서
// 폭이 42px뿐이라 비율을 이 폭까지 끌어올린다(좌우에 검은 띠, 키우면 제 비율로 돌아간다).
const PREVIEW_MIN_W = 44;

// 영상 프리뷰 박스의 가로세로비. 박스를 영상 비율에 맞춰야 object-contain의
// 검은 띠가 사라지고 남는 자리를 전부 그림에 쓸 수 있다.
const PREVIEW_ASPECT_MAX = 16 / 9;

// 영상 박스가 가져갈 수 있는 최대 폭.
// 폭마다 새 창을 띄워 버튼 행의 min-content를 실측한 결과:
//   버튼 필요 폭 R(W) ≈ 0.6W + 15px   (240/280/327/390/430px에서 158/182/210/248/271px)
//   → 영상에 남는 폭 = W - R(W) = 0.4W - 15px
// 여기서 여유 9px을 뺀 값이 상한이다. 박스 폭은 '높이 × 영상비율'로 파생되어
// 화면이 좁아져도 스스로 줄지 않고, Chrome은 aspect-ratio로 정해진 폭을
// flex-shrink 대상으로 보지 않으므로 max-width로 직접 막아야 한다.
const PREVIEW_MAX_W = 'calc(40vw - 24px)';

// transport = 이전·재생·다음·반복·번역 보기 버튼이 쓰는 값·동작 묶음. App이 한 번 만들어 여기와 한 손 버튼
// (FloatingTransport)에 똑같이 넘긴다 — 버튼 자체는 TransportButtons.jsx 한 부품이다.
const PlayerControls = ({
    transport,
    attachVideo, mediaUrl, currentTime, duration,
    playbackRate, showSpeedMenu,
    seekTo, handleRateChange, setShowSpeedMenu,
    processFiles, onMediaError
}) => {
    const { isPlaying, togglePlay } = transport;
    // 백그라운드 연속재생: 소리는 <audio>가 담당(videoRef가 여기 붙음).
    // 크롬은 <video>를 화면 꺼짐 시 자동 정지시키나 <audio>는 계속 재생하므로,
    // 재생/클럭을 오디오로 옮기고 <video>는 음소거 시각 프리뷰로만 쓴다.
    const visualVideoRef = useRef(null);

    // 프리뷰 박스 비율: 영상 메타데이터를 읽어 실제 비율로 맞춘다.
    // 파일이 바뀌면 렌더 중에 기본값으로 되돌린다(effect+setState 대신 React 권장 패턴).
    const [previewAspect, setPreviewAspect] = useState(PREVIEW_ASPECT_MAX);
    // 그림이 있는 파일(영상)인가 — 소리만 있는 파일은 칸을 탭하면 예전처럼 재생/정지, 영상은 크게/작게
    const [hasPicture, setHasPicture] = useState(false);
    // 영상 칸 크게 보기(탭 토글). 파일이 바뀌면 작게로 되돌린다.
    const [expanded, setExpanded] = useState(false);
    const [aspectSrc, setAspectSrc] = useState(mediaUrl);
    if (aspectSrc !== mediaUrl) {
        setAspectSrc(mediaUrl);
        setPreviewAspect(PREVIEW_ASPECT_MAX);
        setHasPicture(false);
        setExpanded(false);
    }
    const handleLoadedMetadata = (e) => {
        const v = e.currentTarget;
        if (Number.isFinite(playbackRate) && playbackRate > 0) v.playbackRate = playbackRate;   // 불러오며 1로 돌아간 배속 다시
        if (!v.videoWidth || !v.videoHeight) return;   // 오디오 전용 파일
        setHasPicture(true);
        setPreviewAspect(Math.min(PREVIEW_ASPECT_MAX, v.videoWidth / v.videoHeight));
    };
    const isExpanded = expanded && hasPicture;
    // 작은 상태에선 최소 탭 폭을 보장하는 비율로(세로 영상은 좌우 검은 띠), 키우면 제 비율
    const boxAspect = isExpanded ? previewAspect : Math.max(previewAspect, PREVIEW_MIN_W / BAR_H);
    // 영상 칸 아래 시각 표시에 총 길이까지 넣을 폭이 되는가(≈90px↑). 작은 상태는 높이 74 × 비율,
    // 키운 상태는 화면 폭 또는 40dvh × 비율이라 세로 영상도 충분히 넓다
    const boxWide = isExpanded || boxAspect >= 1.2;

    // 뮤트 프리뷰 영상: 재생/정지 따라감 (백그라운드에선 재생 안 함)
    useEffect(() => {
        const vid = visualVideoRef.current;
        if (!vid) return;
        if (isPlaying && vid.paused && !document.hidden) vid.play().catch(() => { /* noop */ });
        else if (!isPlaying && !vid.paused) vid.pause();
    }, [isPlaying, mediaUrl]);

    // 뮤트 프리뷰도 소리와 같은 배속으로. 예전엔 배속이 <audio>에만 걸려 그림은 늘 1배속으로 앞서가다가
    // 아래 '0.4초 드리프트 보정'에 끌려 되돌아갔다 — 0.6x에서 1.2초마다 그림이 0.45초씩 뒤로 튀었다
    // (2026-10-31 휴대폰 녹화를 원본 프레임과 맞춰 확인). defaultPlaybackRate도 같이: 새 src를
    // 불러오면 playbackRate가 default로 되돌아가기 때문.
    useEffect(() => {
        const vid = visualVideoRef.current;
        if (!vid || !Number.isFinite(playbackRate) || playbackRate <= 0) return;
        try {
            vid.defaultPlaybackRate = playbackRate;
            vid.playbackRate = playbackRate;
        } catch { /* noop */ }
    }, [playbackRate, mediaUrl]);

    // 화면 꺼짐 시 뮤트 프리뷰 정지 / 복귀 시 재개 (소리는 <audio>가 계속 냄)
    useEffect(() => {
        const onVis = () => {
            const vid = visualVideoRef.current;
            if (!vid) return;
            if (document.hidden) { try { vid.pause(); } catch { /* noop */ } }
            else if (isPlaying) vid.play().catch(() => { /* noop */ });
        };
        document.addEventListener('visibilitychange', onVis);
        return () => document.removeEventListener('visibilitychange', onVis);
    }, [isPlaying]);

    // 진행바 끌기: 누르는 동안은 손가락 위치만 보여주고(시각·막대), 손을 떼면 그 자리로 한 번만 이동한다.
    // 끄는 내내 이동하면 반복·대사만 엔진이 매번 위치를 다시 잡아 소리가 튄다. null = 끌고 있지 않음.
    const [dragRatio, setDragRatio] = useState(null);
    // 배속 팝오버 앵커(누른 버튼 좌표, 열 때 1회) — 열림 여부(showSpeedMenu)는 App이 쥔다(대본 탭하면 닫히게)
    const [speedAnchor, setSpeedAnchor] = useState(null);
    const ratioAt = (e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        return rect.width ? Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) : 0;
    };
    const onSeekDown = (e) => {
        if (!duration) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        setDragRatio(ratioAt(e));
    };
    const onSeekMove = (e) => { if (dragRatio !== null) setDragRatio(ratioAt(e)); };
    const onSeekUp = (e) => {
        if (dragRatio === null) return;
        const r = ratioAt(e);
        setDragRatio(null);
        // 멈춰 있었으면 멈춘 채 자리만 옮긴다(손을 떼도 재생 안 함, 2026-12-09)
        if (duration) seekTo(r * duration, { keepPaused: !isPlaying });
    };
    const shownTime = dragRatio !== null && duration ? dragRatio * duration : currentTime;

    // 뮤트 프리뷰: 큰 드리프트(시크 등)만 오디오 위치로 보정 (미세 드리프트는 무시)
    useEffect(() => {
        const vid = visualVideoRef.current;
        if (!vid) return;
        if (Math.abs((vid.currentTime || 0) - currentTime) > 0.4) {
            try { vid.currentTime = currentTime; } catch { /* noop */ }
        }
    }, [currentTime]);

    return (
        <div className="relative flex-none bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-700 z-50 shadow-lg pb-safe">

            {/* 진행바 = 바 맨 위 가장자리의 6px 띠(전체 폭). 예전엔 시각 글자와 한 줄(≈27px)을 차지했다 —
                시각은 영상 칸 아래에 겹쳐 적는다. 누르는 자리 24px: 띠 위로 14px은 대본 영역 끝에 겹치고(바가 z-50이라
                띠가 이긴다), 아래 4px은 버튼 줄 여백. touch-none: 끄는 동안 화면이 안 밀리게 */}
            <div
                role="slider"
                aria-label="재생 위치"
                aria-valuemin={0}
                aria-valuemax={Math.round(duration || 0)}
                aria-valuenow={Math.round(shownTime || 0)}
                aria-valuetext={formatClock(shownTime)}
                className="absolute inset-x-0 -top-[14px] h-6 pb-1 z-10 flex items-end cursor-pointer group touch-none select-none"
                onPointerDown={onSeekDown}
                onPointerMove={onSeekMove}
                onPointerUp={onSeekUp}
                onPointerCancel={() => setDragRatio(null)}
            >
                <div className="relative w-full h-1.5 bg-slate-100 dark:bg-slate-700 overflow-hidden">
                    <div className="absolute inset-0 w-full h-full group-hover:bg-slate-200/40 dark:group-hover:bg-slate-600/40 transition-colors" />
                    <div
                        className={`h-full bg-indigo-500 relative group-hover:bg-indigo-600 shadow-[0_0_8px_rgba(99,102,241,0.5)] ${dragRatio !== null ? '' : 'transition-all duration-300'}`}
                        style={{ width: `${duration ? (shownTime / duration) * 100 : 0}%` }}
                    />
                </div>
            </div>

            {/* 평소: 영상 칸 | 버튼 줄 (한 줄, 높이 BAR_H). 키우면: 영상 줄 위 / 버튼 줄 아래.
                <video>가 다시 만들어지지 않게(재생 위치·그림 유지) 같은 자리의 요소를 두고 배치만 바꾼다. */}
            <div
                className={`max-w-5xl mx-auto flex ${isExpanded ? 'flex-col items-center pt-2' : 'flex-row items-stretch'}`}
                style={isExpanded ? undefined : { height: `${BAR_H}px` }}
            >

                {/* 사운드+클럭 드라이버: 오디오 요소(화면 꺼져도 자동정지 안 됨).
                    display:none은 피하고 sr-only로 렌더 트리에 유지. */}
                {/* onError: blob 링크가 죽으면(모바일 메모리 회수 등) App이 저장소 원본으로 재연결한다.
                    이게 없으면 '검은 화면 + 재생 불가'가 되고 사용자는 재업로드밖에 방법이 없다. */}
                {mediaUrl && <audio ref={attachVideo} src={mediaUrl} className="sr-only" onError={onMediaError} />}

                {/* Left: Video Thumbnail or Recovery UI

                    영상 그림의 크기는 '박스 높이'가 지배한다(특히 세로 영상: 그림 = 비율×높이,
                    폭을 아무리 줘도 안 커진다). 그래서 박스는 반드시 바 전체 높이를 쓴다.
                    진행바를 별도 행으로 빼면 그 25px만큼 박스 높이가 깎여 세로 영상이 정확히
                    절반이 된다 — 그래서 진행바는 오른쪽 컨트롤 열 안에 둔다.

                    height = min(바 높이, 폭상한 ÷ 비율)로 잡아 박스가 그림에 딱 붙게 한다.
                    (h-full로만 두면 가로 영상이 폭상한에 걸려 위아래 검은 띠가 다시 생긴다.)
                    테두리(border)는 오른쪽 컨트롤 열이 border-l로 그린다 — 여기에 border를 주면
                    box-sizing:border-box 때문에 aspect-ratio가 테두리 포함 폭에 걸려
                    안쪽 그림이 1px 깎이고, 그 순간 세로 영상이 폭 지배로 뒤집혀 높이까지 손해다.

                    탭: 영상이면 크게/작게(키우면 버튼 줄 위 자기 줄로 올라가 화면 폭을 거의 다 쓴다), 소리만이면 예전처럼 재생/정지.
                    소리만 있는 파일의 검은 칸은 사용자 결정으로 그대로 두되, 아래에 시각(지금/전체)을 적어 쓸모를 준다
                    — 진행바를 띠로 올리면서 시각 글자가 갈 자리가 여기뿐이다. */}
                <div
                    role={mediaUrl ? 'button' : undefined}
                    aria-label={mediaUrl ? (hasPicture ? (isExpanded ? '영상 작게' : '영상 크게') : (isPlaying ? '일시정지 (소리 칸)' : '재생 (소리 칸)')) : undefined}
                    onClick={mediaUrl ? (hasPicture ? () => setExpanded(x => !x) : togglePlay) : undefined}
                    className={`relative bg-black self-center shrink-0 overflow-hidden group flex items-center justify-center ${mediaUrl ? 'cursor-pointer' : 'w-[min(26vw,120px)] h-full'}`}
                    style={!mediaUrl ? undefined : isExpanded ? {
                        aspectRatio: previewAspect,
                        width: `min(calc(100% - 16px), calc(${EXPANDED_MAX_H} * ${previewAspect}))`,
                    } : {
                        aspectRatio: boxAspect,
                        height: `min(100%, calc(${PREVIEW_MAX_W} / ${boxAspect}))`,
                        maxWidth: PREVIEW_MAX_W,
                    }}
                >
                        {mediaUrl ? (
                        <>
                            <video
                                ref={visualVideoRef}
                                src={mediaUrl}
                                className="w-full h-full object-contain"
                                onLoadedMetadata={handleLoadedMetadata}
                                playsInline
                                muted
                            />
                            {!isPlaying && (
                                <div className="absolute inset-0 flex items-center justify-center bg-black/20 pointer-events-none">
                                    <Play className={`${ICON_LG} text-white ml-0.5`} fill="white" />
                                </div>
                            )}
                            {/* 시각: 끄는 동안은 손가락 위치의 시각. 칸이 좁으면 지금 시각만.
                                '좁다'는 계산이 아니라 실제로 본다 — 한 줄 높이로 자르고 줄바꿈을 허용해, 전체 길이가
                                안 들어가면 둘째 줄로 밀려 안 보이게 한다(휴대폰 글자 크기 설정이 크면 같은 칸에서도 넘친다).
                                높이를 em으로 잡아야 글자가 커져도 한 줄이 맞는다.
                                2026-10-31: className을 따옴표 문자열에 ${}로 써서 글자 크기가 통째로 빠진 채 배포됐다
                                (본문 크기로 커져 `08:18 / 12:`로 잘림) — 조건부 클래스는 반드시 백틱. */}
                            <div className={`absolute inset-x-0 bottom-0 px-0.5 bg-black/55 text-white ${isExpanded ? 'text-xs' : 'text-[10px]'} h-[1.4em] leading-[1.4em] overflow-hidden flex flex-wrap justify-center font-mono font-bold tabular-nums pointer-events-none`}>
                                <span className="whitespace-nowrap">{formatClock(shownTime)}</span>
                                {boxWide && <span className="whitespace-nowrap">&nbsp;/ {duration ? formatClock(duration) : '00:00'}</span>}
                            </div>
                        </>
                    ) : (
                        <div className="flex flex-col items-center justify-center p-1 text-center gap-1">
                            <div className="flex items-center gap-0.5 text-[9px] font-bold text-slate-300 dark:text-slate-600 leading-tight whitespace-nowrap">
                                <AlertCircle className="w-3 h-3 shrink-0 text-red-400" /> 원본 없음
                            </div>
                            <label className="px-1.5 py-0.5 bg-indigo-600 hover:bg-indigo-700 text-white text-[9px] font-bold rounded cursor-pointer transition-colors">
                                연결하기
                                <input type="file" className="hidden" onChange={(e) => { processFiles(e.target.files); e.target.value = ''; }} accept="audio/*,video/*" />
                            </label>
                        </div>
                    )}
                </div>

                {/* Right: Controls Column (버튼 줄 — 진행바는 바 맨 위 띠로 올라갔다) */}
                <div
                    className={`min-w-0 flex flex-col justify-center border-slate-100 dark:border-slate-700 ${isExpanded ? 'flex-none w-full mt-2 border-t' : 'flex-1 border-l'}`}
                    style={isExpanded ? { height: `${CTRL_H_EXPANDED}px` } : undefined}
                >

                    {/* Control Buttons */}
                    <div className="flex items-center justify-between px-2 pl-1 py-1 gap-[min(1vw,4px)]">

                        {/* Speed & Analysis */}
                        <div className="flex items-center gap-[min(1vw,4px)]">
                            {/* 배속: 탭 → 위로 뜨는 팝오버(6칸 + −/+). 앵커는 누를 때 한 번 재서 넘긴다(툴바 팝오버와 같은 방식) */}
                            <button
                                onClick={(e) => {
                                    e.stopPropagation();
                                    const r = e.currentTarget.getBoundingClientRect();
                                    setSpeedAnchor({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
                                    setShowSpeedMenu(!showSpeedMenu);
                                }}
                                aria-label={`재생 속도 ${fmtRate(playbackRate)}`}
                                aria-expanded={showSpeedMenu}
                                aria-haspopup="dialog"
                                className={`
                    flex items-center justify-center gap-0.5 px-[min(1.5vw,6px)] rounded-lg font-bold transition-all border
                    text-[min(2.9vw,11px)] min-w-[min(9vw,44px)] min-h-[min(11vw,44px)]
                    ${showSpeedMenu ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'}
                  `}
                            >
                                {fmtRate(playbackRate)}
                            </button>
                            {showSpeedMenu && speedAnchor && (
                                <SpeedPopover
                                    anchor={speedAnchor}
                                    current={playbackRate}
                                    onPick={handleRateChange}
                                    onClose={() => setShowSpeedMenu(false)}
                                />
                            )}

                            <TransportButton kind="analysis" look={BAR_LOOK} t={transport} />
                        </div>

                        {/* Main Controls */}
                        <div className="flex items-center gap-[min(1.2vw,6px)]">
                            <TransportButton kind="prev" look={BAR_LOOK} t={transport} />
                            <TransportButton kind="play" look={BAR_LOOK} t={transport} />
                            <TransportButton kind="next" look={BAR_LOOK} t={transport} />
                        </div>

                        {/* Right: Loop Only */}
                        <div className="flex items-center gap-[min(1vw,4px)]">
                            <TransportButton kind="loop" look={BAR_LOOK} t={transport} />
                        </div>

                    </div>
                </div>

            </div>
        </div>
    );
};

export default PlayerControls;

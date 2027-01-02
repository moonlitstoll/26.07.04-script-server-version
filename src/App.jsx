import { Fragment, useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import {
  AlertCircle, Pause, RotateCcw, X, EyeOff, Repeat, FastForward, Loader2, ChevronDown, Wand2, Settings as SettingsIcon
} from 'lucide-react';
import { clampLoopGroupSize, slidingGroupBounds } from './utils/loopGroups';
import { stage1FailureNotice } from './utils/failureNotice';
import { selectRowExtras, DRILL_LEVELS } from './utils/toolbarMenu';
import { validSpeechEnd } from './utils/speechSegments';
import { speechEndMissingSet } from './utils/speechEndMerge';
import { nextAnalysisView, DRILL_VIEW_START } from './utils/analysisView';

// 상단 툴바 칩 공통 크기 — 높이 24px(h-6) 고정, 글자·간격만 min(Nvw, 최대px).
// 툴바는 대본이 한 줄이라도 더 보이게 최대한 얇게 둔다(사용자 결정 2026-10-18: 누르기 편함보다 대본 면적).
// 한때 36px로 키웠다가 툴바가 31→45px로 두꺼워져 되돌렸다. 지금 툴바 전체 ≈29px(칩 24 + 위아래 2 + 선 1).
// 보이는 칩을 가리기·묶음·대사만 3개로 줄이고 편집 기능은 오른쪽 끝 '고치기' 버튼 하나로 모아
// 390px 폭에서 가리기를 켜도 한 줄에 들어온다. 그보다 좁은 화면만 가로 스와이프(고치기 버튼은 늘 보임).
// 아이콘은 lucide size 대신 클래스로 지정(SVG 속성보다 CSS가 우선).
const CHIP_BASE = 'shrink-0 whitespace-nowrap inline-flex items-center justify-center gap-[min(0.9vw,4px)] px-[min(1.6vw,6px)] text-[min(3.1vw,13px)] font-bold transition-colors';
const CHIP = `${CHIP_BASE} h-6 rounded-lg border`;
// 선택 모드 줄 버튼도 같은 높이 — 모드를 바꿔도 툴바 높이가 안 튄다
const SEL_BASE = 'shrink-0 inline-flex items-center justify-center h-6 rounded-lg text-xs font-bold whitespace-nowrap';
const SEL_OUTLINE = `${SEL_BASE} px-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors`;
const SEL_PLAIN = `${SEL_OUTLINE} text-slate-600 dark:text-slate-300 enabled:hover:bg-slate-50 dark:enabled:hover:bg-slate-700`;
const SEL_DELETE = `${SEL_OUTLINE} text-red-600 dark:text-red-400 enabled:hover:bg-red-50 dark:enabled:hover:bg-red-950/40`;
const CHIP_ICON = 'w-[min(3.4vw,14px)] h-[min(3.4vw,14px)] shrink-0';
// 칩을 눌렀을 때 팝오버 앵커로 쓸 좌표(열 때 1회 스냅샷)
const anchorOf = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, bottom: r.bottom }; };

// 분석 진행 띠의 글 — 지난 시간과 '지금 뭘 하는지'(재시도·자동 교정). 숫자만 있으면 묶음 하나가 재시도 중일 때
// 몇 분씩 멈춘 것처럼 보여 사용자가 고장으로 오해했다(2026-10-18 휴대폰 보고: 230/255에서 한참 그대로).
const Stage2ProgressText = ({ progress }) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const sec = Math.max(0, Math.floor((now - (progress.startedAt || now)) / 1000));
  const elapsed = sec >= 60 ? `${Math.floor(sec / 60)}분 ${sec % 60}초` : `${sec}초`;
  return (
    <span className="flex-1 min-w-0 truncate font-medium">
      분석 중… {progress.done}/{progress.total} · {elapsed}
      {progress.note && <span className="ml-2 font-normal opacity-80">{progress.note}</span>}
    </span>
  );
};

// 대사 끝을 찾는 중에 대본을 나가려 할 때(홈·목록의 닫기 둘 다). 버튼이 기본값인 빨간 '삭제'로 나와
// 대본이 지워지는 줄 알았다(휴대폰 점검 2026-12-12) → 사라지는 건 찾던 결과뿐임을 말하고 버튼은 '나가기'.
const LEAVE_WHILE_DETECTING = '대사 끝나는 곳을 찾는 중입니다. 지금 나가면 찾던 결과가 저장되지 않습니다. 대본은 그대로 남아요. 나갈까요?';

import { useSettings } from './hooks/useSettings';
import { useWakeLock } from './hooks/useWakeLock';
import { transcribeProgress } from './utils/transcribeProgress';
import { useTheme } from './hooks/useTheme';
import { useMediaAnalysis } from './hooks/useMediaAnalysis';
import { useMediaCache } from './hooks/useMediaCache';
import { useAudioPlayer } from './hooks/useAudioPlayer';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useFavorites } from './hooks/useFavorites';
import { useAppUpdate } from './hooks/useAppUpdate';
import { useBackButton } from './hooks/useBackButton';
import { usePreviewPlayer } from './hooks/usePreviewPlayer';
import { formatClock } from './utils/timeUtils';
import { gapNotesByIndex, GAP_HEAR_PAD_SEC } from './services/gapRelisten';
import { ANALYSIS_VERSION } from './services/prompts';

// Components
import GapNote from './components/GapNote';
import ErrorBoundary from './components/ErrorBoundary';
import TranscriptItem from './components/TranscriptItem';
import SettingsModal from './components/SettingsModal';
import CacheHistoryModal from './components/CacheHistoryModal';
import PlayerControls from './components/PlayerControls';
import FloatingTransport from './components/FloatingTransport';
import EmptyState from './components/EmptyState';
import ConfirmModal from './components/ConfirmModal';
import Toast from './components/Toast';
import PassphraseGate from './components/PassphraseGate';
import WorkspaceHeader from './components/WorkspaceHeader';
import NoActiveFile from './components/NoActiveFile';
import ShortcutsHelp from './components/ShortcutsHelp';
import TrashModal from './components/TrashModal';
import { LoopPopover, DrillPopover } from './components/ToolbarPopovers';
import { RetranscribeDialog, SplitDialog, SpeechEndDialog, RetranscribeChoiceDialog, GapChoiceDialog, ScriptPickDialog } from './components/SentenceEditDialogs';
import { getPassphrase, setPassphrase as persistPassphrase, CLOUD_ENABLED } from './services/cloudSync';
import { getLastPos, setLastPos, getLastLine, setLastLine } from './utils/viewPosition';
import { readRecent } from './utils/recentOpen';
import {
  nextRepeatMode, isLoopMode, playsOn, loopSizeFor, effectiveRepeatMode, orderScripts, playlistFor, neighborScript,
  startLineFor, isFirstStop, isLastStop, REPEAT_NOTICE, NO_FAVORITES_NOTICE,
} from './utils/repeatMode';
import { mediaStore } from './utils/MediaStore';
import { getTrash, clearTrash, flushTrash, trashNotice } from './utils/trashUtils';
import { makeRemap, remapIndices } from './utils/lineAnchors';
import { recoverGate } from './utils/mediaRecover';
import { lineKey } from './utils/liveMerge';
import { shouldRestartLine } from './utils/prevRestart';
import { parseCacheEntry, shouldShowStaleNotice, dismissCacheStale, dismissCacheNoise } from './utils/cacheUtils';
import { SCRIPT_PREFIX, scriptKeys, scriptStoreNotice, flushScripts, readScript, lostScripts, closeLostScripts, scriptAsides, pickScriptAside } from './utils/scriptStore';
import ScriptNotices from './components/ScriptNotices';
import { getCacheDisplayName } from './utils/cacheStatus';
import { noiseWarningOf } from './utils/noiseWarning';


const App = () => {
  const { config, updateField } = useSettings();
  // 라이트/다크: 설정값을 <html>의 dark 클래스로 반영(시스템 모드면 기기 설정 변화도 따라감)
  useTheme(config.theme);

  // 기기 간 동기화용 비밀 암호
  const [passphrase, setPassphraseState] = useState(() => getPassphrase());
  const { apiKey, stage1Model, stage2Model, stage3Model, bufferTime, temperature, topP, antiRecitation, markerChar, markerInterval, chunkEnabled, chunkMinutes, realignEnabled } = config;

  // Multi-file state
  const [files, setFiles] = useState([]);
  const [activeFileId, setActiveFileId] = useState(null);
  // 미디어 자가 복구 콜백이 최신 값을 stale closure 없이 읽기 위한 거울 ref
  const filesRef = useRef(files);
  const activeFileIdRef = useRef(activeFileId);
  // 그리기가 끝나는 그 자리에서 바로 맞춘다(useLayoutEffect). 예전처럼 한 박자 늦게(useEffect) 맞추면, 그 사이에 분석·전사가
  // 사본에 써 둔 최신 대본을 옛 화면 상태로 덮어 버려 결과가 빈 대본에 합쳐질 수 있었다(2026-11-21 시험에서 재현).
  useLayoutEffect(() => { filesRef.current = files; activeFileIdRef.current = activeFileId; });

  // UI state
  const [showSettings, setShowSettings] = useState(false);
  // 번역/분석 표시 — config에 있어 마지막 설정이 유지된다(miniapp_show_analysis).
  // setter 모양을 유지해 PlayerControls 등 기존 호출부를 그대로 둔다. updateField가
  // 안정 참조(useCallback [])라 이 래퍼도 안정적 → memo된 카드가 재생 틱마다 리렌더되지 않는다.
  // 가리기 중에는 저장하지 않는 drillView를 쓴다(문장만 → 번역 → 정답·해설, utils/analysisView).
  // 일반 화면 설정을 건드리지 않으니 가리기를 끄거나 앱을 다시 열면 원래 눈 상태 그대로다.
  const [drillMode, setDrillMode] = useState(false);
  const [drillView, setDrillView] = useState(DRILL_VIEW_START);
  const showAnalysis = drillMode ? drillView.showAnalysis : config.showAnalysis;
  const setShowAnalysis = useCallback((v) => updateField('showAnalysis', v), [updateField]);
  const [showSpeedMenu, setShowSpeedMenu] = useState(false);
  const [showCacheHistory, setShowCacheHistory] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [isSwitchingFile, setIsSwitchingFile] = useState(false);

  // 구간 선택 재전사 모드
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIdxs, setSelectedIdxs] = useState(() => new Set());
  // 삭제 문장 휴지통
  const [showTrash, setShowTrash] = useState(false);
  const [trashNonce, setTrashNonce] = useState(0);
  const [confirmState, setConfirmState] = useState(null);
  // 대본 저장 칸을 못 열었거나 못 읽은 대본이 있으면 켜자마자 알린다(utils/scriptStore)
  const [toastState, setToastState] = useState(() => {
    const message = scriptStoreNotice() || trashNotice();
    return message ? { message, type: 'error', duration: 15000 } : null;
  });

  const showConfirm = useCallback((opts) => setConfirmState(opts), []);
  // 토스트 자리는 하나. '실행취소' 버튼이 달린 토스트가 떠 있는 동안 뒤따르는 보통 안내(재분석 시작 등)가
  // 그걸 덮어 실행취소 기회가 사라졌다 → 버튼 달린 토스트는 오류 안내와, 방금 누른 단추의 답(answer)에만 밀린다.
  // _k: 안내마다 다른 번호 → <Toast key>. 없으면 같은 길이의 안내가 이어 뜰 때 앞 안내의 남은 시간을 물려받아
  // 새 '실행취소' 안내가 2~3초 만에 사라졌다(2026-11-19 점검, 화면 재현).
  const toastSeqRef = useRef(0);
  const showToast = useCallback((opts) => {
    const next = opts ? { ...opts, _k: ++toastSeqRef.current } : opts;
    setToastState(prev => ((prev?.action && !next?.action && next?.type !== 'error' && !next?.answer) ? prev : next));
  }, []);
  // 문장 복사가 안 됐을 때만 안내한다(성공은 카드 아이콘의 체크로 — 2026-12-08 사용자 결정)
  const handleCopyFail = useCallback(() => {
    showToast({ message: '복사하지 못했어요. 문장을 길게 눌러 골라 복사해 주세요.', type: 'error' });
  }, [showToast]);

  // 보관함 잠그기: 이 기기에 저장된 암호를 지우고 암호 입력창으로 복귀 (클라우드 대본은 보존)
  const lockVault = useCallback(() => {
    showConfirm({
      message: "보관함을 잠글까요? 이 기기에 저장된 암호가 지워지고 암호 입력창으로 돌아갑니다. (클라우드에 저장된 대본은 지워지지 않습니다)",
      onConfirm: () => {
        persistPassphrase('');
        setPassphraseState('');
        setShowSettings(false);
      },
    });
  }, [showConfirm]);

  // 분석의 괄호 속 단어 풀이 전체 펼침/접힘(기본 접힘). 카드의 분석 칸을 탭하면 그 카드만 뒤집힌다.
  const showBreakdown = drillMode ? drillView.showBreakdown : config.showBreakdown;
  // 하단 눈 버튼·키보드 B: 접힘 → 펼침 → 숨김 → 접힘 3단계 순환(utils/analysisView).
  // 두 설정을 함께 읽어야 해서 최신값을 ref로 본다 — 값을 deps에 넣으면 콜백 참조가 바뀌어
  // memo된 TranscriptItem이 재생 틱마다 리렌더된다(토글 콜백의 안정 참조 규칙과 같은 이유).
  const analysisViewRef = useRef({ showAnalysis, showBreakdown });
  const drillModeRef = useRef(drillMode);
  useEffect(() => {
    analysisViewRef.current = { showAnalysis, showBreakdown };
    drillModeRef.current = drillMode;
  }, [showAnalysis, showBreakdown, drillMode]);
  const toggleGlobalAnalysis = useCallback(() => {
    const next = nextAnalysisView(analysisViewRef.current);
    analysisViewRef.current = next; // 연타해도 한 단계씩 넘어가게
    if (drillModeRef.current) { setDrillView(next); return; }
    updateField('showBreakdown', next.showBreakdown);
    updateField('showAnalysis', next.showAnalysis);
  }, [updateField]);
  const stage2AbortRef = useRef(new Map()); // fileId → 그 영상 분석의 중단 스위치(영상마다 따로)
  // 현재 Stage 2가 돌고 있는 파일: Map<fileId, 실행중인 개수>.
  // 왜 필요한가: loadCache는 미분석 문장이 남아 있으면 Stage 2를 새로 시작하는데,
  // runStage2는 첫 줄에서 기존 실행을 abort한다 → 분석 중인 대본을 목록에서 다시 탭하면
  // 진행 중이던 요청이 죽고 마지막 저장 지점부터 다시 돈다(중복 API 비용).
  // f.isAnalyzing으로는 판별할 수 없다 — 그 값은 '전사(Stage 1) 중'만 true이고
  // Stage 2가 시작되기 전에 이미 false로 내려간다.
  // 개수(Map)로 세는 이유: 같은 파일에 재분석 등이 겹쳐 돌 때 안쪽 실행이 끝나면서
  // 바깥 실행의 표시까지 지워버리는 것을 막기 위함.
  const stage2ActiveRef = useRef(new Map());

  // ─── [자가 복구] 재생 링크가 죽었을 때 저장소 원본으로 되살리기 ───
  // blob URL은 '업로드 때 고른 파일'을 가리키는 임시 링크라, 모바일에서 메모리 회수·백그라운드
  // 복귀 후 무효가 되는 일이 잦다. 무효가 돼도 문자열은 남아 화면엔 검은 영상만 뜨고 재생이 안 된다.
  // → 미디어 요소가 error를 내면 IndexedDB 원본으로 새 주소를 만들어 갈아끼운다.
  // 파일당 최대 2회까지만 시도한다 — 복구한 주소가 또 죽으면 원본 자체 문제이므로,
  // error→복구→error 무한 루프에 빠지지 않게 상한을 둔다.
  // 횟수는 '1분 안에 2번'으로 센다(utils/mediaRecover.recoverGate). 예전엔 파일당 평생 2번이라, 오래 켜 둔
  // 앱에서 세 번째로 링크가 죽으면 아무 표시 없이 재생이 안 됐다(2026-11-22, 조용한 오류 점검 ⑤).
  const mediaRecoverRef = useRef(new Map());
  // 재생기(useAudioPlayer)는 이 아래에서 만들어지므로 ref로 건네받는다: { prepare, el }
  const playerRecoverRef = useRef(null);
  // 복구를 포기할 때: 안내가 가리키는 "연결하기"는 재생 주소가 없을 때만 보인다(PlayerControls).
  // 죽은 주소 문자열을 그대로 두면 검은 칸만 남아 안내를 따라 할 방법이 없다 → 요소가 실제로 죽어 있으면 주소를 비운다.
  const giveUpMedia = useCallback((fileId, { quiet = false } = {}) => {
    const el = playerRecoverRef.current?.el();
    if (el && el.error) setFiles(prev => prev.map(x => (x.id === fileId ? { ...x, url: null } : x)));
    if (!quiet) showToast({ message: '영상을 읽을 수 없어요. 하단 "연결하기"로 원본 파일을 다시 선택해 주세요.', type: 'error', duration: 7000 });
  }, [showToast]);
  const handleMediaError = useCallback(async () => {
    const f = filesRef.current.find(x => x.id === activeFileIdRef.current);
    if (!f?.file?.name) return;
    const key = `${f.file.name}_${f.file.size}`;
    const gate = recoverGate(mediaRecoverRef.current.get(key), Date.now());
    if (!gate.ok) {
      // 복구한 링크가 곧바로 또 죽는다(원본 자체 문제). 조용히 두지 않고 알린다 —
      // 단, 요소가 실제로 죽어 있을 때만(파일을 바꾸는 찰나의 오류에는 알리지 않는다).
      // 안내는 1분에 한 번만 띄우되, 주소 비우기("연결하기" 보이게)는 매번 한다 —
      // 안내 뒤 같은 파일을 곧바로 다시 열었을 때 아무 표시 없는 검은 칸이 되지 않게(재검토 지적).
      const el = playerRecoverRef.current?.el();
      if (el && el.error) {
        giveUpMedia(f.id, { quiet: !!gate.next.warned });
        mediaRecoverRef.current.set(key, { ...gate.next, warned: true });
      }
      return;
    }
    mediaRecoverRef.current.set(key, gate.next);
    try {
      const blob = await mediaStore.getFileFlexible(f.file.name, f.file.size);
      if (!blob || !blob.size) {
        giveUpMedia(f.id);
        return;
      }
      const fresh = URL.createObjectURL(blob);
      // 갈아끼우면 요소가 처음부터 다시 불러와져 자리가 0초로 돌아가고 방금 누른 ▶도 없던 일이 된다.
      // 갈아끼우기 직전에 듣던 자리·재생 여부를 적어 두면 재생기가 새 주소가 준비된 뒤 되돌린다.
      if (activeFileIdRef.current === f.id) playerRecoverRef.current?.prepare();
      setFiles(prev => prev.map(x => (x.id === f.id ? { ...x, url: fresh } : x)));
      console.log('[MediaRecover] 재생 링크가 끊겨 저장소 원본으로 재연결했습니다.');
    } catch (e) {
      console.warn('[MediaRecover] 복구 실패:', e);
      giveUpMedia(f.id);
    }
  }, [giveUpMedia]);

  // Derived active file
  const activeFile = files.find(f => f.id === activeFileId);
  const transcriptData = useMemo(() => activeFile?.data || [], [activeFile?.data]);
  const mediaUrl = activeFile?.url || null;
  const isAnalyzing = activeFile?.isAnalyzing || false;
  // 분석/전환 중이 아니라 본문 콘텐츠를 보여줄 준비가 됐는지 (배너·툴바 게이팅 공통 조건)
  const contentReady = !isAnalyzing && !isSwitchingFile;
  // 툴바(가리기·묶음·대사만·고치기)를 그릴 수 있는 상태인가 — 실제로 보이는지는 toolbarOpen/selectMode
  const toolbarAvailable = !!activeFile && contentReady && !activeFile.error && transcriptData.length > 0;

  // [캐시 버저닝] 활성 파일의 분석이 옛 규칙(낮은 version)으로 만들어졌는지 판정 → 재분석 권장 배너.
  //  분석 진행 정도(analyzedCount)가 바뀔 때만 캐시 메타를 다시 읽어 반응(재분석하면 배너 사라짐).
  const analyzedCount = transcriptData.filter(d => d.isAnalyzed).length;
  // 재분석이 도는 중(아직 차례가 안 온 문장이 옛 분석을 들고 있음) — 그동안은 '옛 대본' 안내를 숨긴다.
  // 안 숨기면 진행 중에 [전체 재분석]이 다시 보여, 누르면 끝난 문장까지 또 요청한다.
  const reanalyzing = transcriptData.some(d => d._prev);
  // 노란 줄 [닫기]를 누른 횟수 — 닫음은 저장소(metadata.staleDismissed)에 적히므로 다시 읽게 하려는 신호
  const [staleDismissTick, setStaleDismissTick] = useState(0);
  const isStaleAnalysis = useMemo(() => {
    if (!activeFile?.file?.name || transcriptData.length === 0) return false;
    if (analyzedCount === 0) return false; // 아직 분석 전이면 배너 불필요
    const key = `gemini_analysis_${activeFile.file.name}_${activeFile.file.size}`;
    const meta = parseCacheEntry(key)?.metadata;
    return meta ? shouldShowStaleNotice(meta) : false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFile?.id, analyzedCount, transcriptData.length, staleDismissTick]);
  // [닫기]: 이 대본만, 분석 규칙이 다시 바뀔 때(ANALYSIS_VERSION이 오를 때)까지 안 띄운다.
  // 나중에 새 규칙으로 정리하고 싶으면 문장을 골라 '분석만 다시'를 쓰면 된다(2026-11-23 사용자 결정).
  const dismissStaleNotice = () => {
    if (activeFile?.file) dismissCacheStale(activeFile.file);
    setStaleDismissTick(t => t + 1);
  };

  // 말소리가 거의 없는 영상 경고(utils/noiseWarning.js): 문장 절반 넘게 '두 번 듣기' 딱지. 대본은 그대로 둔다.
  // [닫기]는 그 대본 저장본에 적는다(metadata.noiseDismissed) — 다시 열어도 안 뜬다.
  const noiseWarning = useMemo(() => noiseWarningOf(transcriptData), [transcriptData]);
  const [noiseDismissTick, setNoiseDismissTick] = useState(0);
  const noiseDismissed = useMemo(() => {
    if (!activeFile?.file?.name) return false;
    const meta = parseCacheEntry(`gemini_analysis_${activeFile.file.name}_${activeFile.file.size}`)?.metadata;
    return !!meta?.noiseDismissed;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFile?.id, noiseDismissTick]);
  const dismissNoiseNotice = () => {
    if (activeFile?.file) dismissCacheNoise(activeFile.file);
    setNoiseDismissTick(t => t + 1);
  };

  // 글이 오래 빈 곳 표시: 그 자리(다음 문장 바로 앞)에 얇은 줄. 그사이 문장이 채워지면 저절로 사라진다(services/gapRelisten)
  const gapNotesAt = useMemo(() => gapNotesByIndex(activeFile?.gapNotes, transcriptData), [activeFile?.gapNotes, transcriptData]);

  // [자동 업데이트] 배포된 새 번들 감지 → 새로고침 안내 배너
  const updateReady = useAppUpdate();

  // ─── 가리기 학습(클로즈) ───
  // 난이도·회차는 config에 있어 새로고침/앱 재시작 후에도 유지된다.
  // (가리기 모드 on/off는 일부러 휘발로 둔다 — '고급/전체'로 저장된 채 켜져 열리면
  //  문장이 통째로 가려져 '대본이 안 보인다'가 되기 때문. 난이도 선택기는 drillMode일 때만
  //  렌더되므로, 저장된 난이도는 사용자가 가리기를 켤 때 칩 하이라이트로 바로 보인다.)
  const difficulty = config.difficulty;  // 'easy' | 'mid' | 'hard' | 'full' (단어 약 25·50·75·100% 가림)
  const drillRound = config.drillRound;  // '새 문제' 누를 때마다 +1 → 시드 변경(껐다 켜도 유지)

  // ─── 반복 다섯 가지(utils/repeatMode, 2026-12-13 사용자 결정) ───
  // 전체·즐겨찾기 = 대본 끝에서 다른 대본으로, 이 대본 = 예전 '반복 끔', 한 문장·묶음 = 예전 문장 반복.
  const repeatMode = config.repeatMode;
  // 즐겨찾기 (기기 간 동기화) — 반복 방식(즐겨찾기 0개면 '이 대본'처럼)을 정하는 데 필요해 재생기보다 먼저 만든다
  const { favorites, isFavorite, toggleFavorite } = useFavorites(passphrase);
  const effRepeatMode = effectiveRepeatMode(repeatMode, favorites.length);
  const effLoopN = loopSizeFor(repeatMode, config.loopGroupSize);
  // 대본 끝까지 들었을 때(전체·즐겨찾기) 할 일 — 아래에서 다음 대본 열기가 만들어진 뒤 채운다
  const scriptEndRef = useRef(null);
  const onScriptEnd = useCallback(() => scriptEndRef.current?.(), []);

  // Hooks
  const {
    videoRef, attachVideo, activeSentenceIdx, currentTime, duration, playbackRate, isGlobalLoopActive, isPlaying,
    manualScrollNonce, handleRateChange, seekTo, togglePlay, jumpToSentence, armLoop,
    handlePrev, handleNext, stepInLoopGroup, tapSentence, resetPlayerState, activeIdxRef, lastActionTimeRef, restoreTo,
    loopAnchorIdx, loopTargetIdxRef, prepareMediaRecover
  } = useAudioPlayer({
    activeFile, bufferTime, loopGroupSize: effLoopN, loopActive: isLoopMode(repeatMode), playsOn: playsOn(effRepeatMode), onScriptEnd,
    speechOnly: !!config.speechOnlyEnabled, speechTailPad: config.speechTailPad,
  });
  useLayoutEffect(() => { playerRecoverRef.current = { prepare: prepareMediaRecover, el: () => videoRef.current }; });

  // 반복 단추: 전체 → 즐겨찾기 → 이 대본 → 한 문장 → 묶음 → 전체. 바뀐 방식을 짧게 알린다(롤플레이와 같은 문구).
  const repeatModeRef = useRef(repeatMode);
  const favoritesRef = useRef(favorites);
  useLayoutEffect(() => { repeatModeRef.current = repeatMode; favoritesRef.current = favorites; });
  const setRepeatMode = useCallback((next, { notify = true } = {}) => {
    repeatModeRef.current = next;
    updateField('repeatMode', next);
    armLoop(isLoopMode(next), playsOn(effectiveRepeatMode(next, favoritesRef.current.length)));
    if (!notify) return;
    const n = loopSizeFor(next, config.loopGroupSize);
    const message = next === 'fav' && favoritesRef.current.length === 0 ? NO_FAVORITES_NOTICE
      : next === 'group' ? `${n}문장 묶음으로 반복해요` : REPEAT_NOTICE[next];
    showToast({ message, type: 'success', duration: 2000 });
  }, [updateField, config.loopGroupSize, showToast, armLoop]);
  const cycleRepeat = useCallback(() => setRepeatMode(nextRepeatMode(repeatModeRef.current)), [setRepeatMode]);

  // 묶음 크기 변경: 2 이상을 고르면 묶음 반복으로 바꾼다(안 바꾸면 "골랐는데 아무 일도 안 남"이 된다).
  // 1을 고르면 묶음 반복 중일 때만 한 문장 반복으로. 묶음 수는 2 이상만 기억한다(다음에 묶음으로 돌아올 때 쓴다).
  const changeLoopGroupSize = useCallback((n) => {
    const v = clampLoopGroupSize(n);
    if (v > 1) {
      updateField('loopGroupSize', v);
      if (repeatModeRef.current !== 'group') setRepeatMode('group', { notify: false });
    } else if (repeatModeRef.current === 'group') {
      setRepeatMode('line', { notify: false });
    }
  }, [updateField, setRepeatMode]);

  // 툴바 팝오버(한 번에 하나): null=닫힘, { kind: 'loop'|'drill'|'fix', anchor: 누른 칩 좌표(열 때 1회 스냅샷) }
  const [toolbarPopover, setToolbarPopover] = useState(null);
  const closeToolbarPopover = useCallback(() => setToolbarPopover(null), []);
  // 툴바(칩 줄)는 평소 숨김 — 제목 줄 버튼으로 연다(사용자 결정: 작은 화면에 대본 한 줄이라도 더).
  // 일부러 저장하지 않는다: 한 번 열어 두고 잊으면 '평소 숨김'이 깨진다. 앱을 새로 열면 다시 숨김.
  const [toolbarOpen, setToolbarOpen] = useState(false);
  const toggleToolbar = useCallback(() => setToolbarOpen(o => !o), []);

  // [대사만 재생] 이 파일에 대사 끝 시각(speechEnd) 데이터가 하나라도 있는가
  // (없으면 칩 탭 = 감지 실행, 있으면 칩 탭 = 켜기/끄기 토글. 엔진은 문장별로 알아서 폴백)
  const hasSpeechEnds = useMemo(
    () => transcriptData.some(d => typeof d.speechEnd === 'number'),
    [transcriptData]
  );
  // 유효한 감지값이 없는 문장 수 — 칩 배지(!N)로 표시, 탭하면 그 문장들만 재감지
  // speechEndSkipped(이미 시도했으나 모델이 판단 못 한 구간)는 제외 — 안 그러면 배지가 영원히 안 사라진다
  // 카드의 '대사 끝 없음' 배지(판단 불가 + 미감지, 블록 기준) — 탭하면 그 문장 직접 맞추기 창
  const speechEndMissingIdxs = useMemo(() => speechEndMissingSet(transcriptData, duration), [transcriptData, duration]);
  const missingSpeechEnds = useMemo(
    () => (hasSpeechEnds ? transcriptData.filter(d => validSpeechEnd(d) === null && !d.speechEndSkipped).length : 0),
    [transcriptData, hasSpeechEnds]
  );

  // 지금 반복 중인 묶음의 범위 (카드 띠 표시용). 묶음 반복이 꺼져 있으면 null.
  // 엔진·←/→와 같은 slidingGroupBounds를 쓰므로 띠와 실제 반복 구간이 어긋날 수 없다.
  const loopGroup = useMemo(() => {
    if (!isGlobalLoopActive || effLoopN <= 1 || loopAnchorIdx < 0 || loopAnchorIdx >= transcriptData.length) return null;
    return slidingGroupBounds(transcriptData, loopAnchorIdx, effLoopN);
  }, [isGlobalLoopActive, effLoopN, loopAnchorIdx, transcriptData]);

  // 묶음 반복 중 이전·다음은 두 가지다(2026-12-07 사용자 결정):
  //   짧게(화면 버튼 톡, ←/→)        = 묶음 안에서 한 문장씩, 끝에서는 묶음 안에서 돈다 → goPrev/goNext
  //   길게(화면 버튼 꾹, Shift+←/→, 잠금화면) = 이전·다음 묶음으로 → goPrevGroup/goNextGroup
  // 아래 stepLoopGroup은 '묶음 단위' 이동(다음/이전 묶음의 첫 문장으로).
  // 기준은 반드시 앵커(loopTargetIdxRef, 동기 ref) — 하이라이트(activeSentenceIdx)를 쓰면
  // 묶음 [10~14]에서 12번을 듣던 중 →를 눌렀을 때 17로 튀어 15·16이 통째로 스킵된다.
  // 반환값 true = 묶음 이동을 처리했음(문장 단위 이동을 하지 말 것).
  const stepLoopGroup = useCallback((dir, cur) => {
    if (!isGlobalLoopActive || effLoopN <= 1 || transcriptData.length === 0) return false;
    const anchor = loopTargetIdxRef.current;
    const hasAnchor = typeof anchor === 'number' && anchor >= 0 && anchor < transcriptData.length;
    // 아직 한 번도 재생하지 않았으면(묶음 기준도 강조 문장도 없음) 여기서 옮기지 않는다
    // → stepNav가 첫 문장부터 시작한다. 안 그러면 '다음 묶음'이 첫 묶음을 건너뛰었다(2026-12-08 점검).
    if (!hasAnchor && !(cur >= 0 && cur < transcriptData.length)) return false;
    const base = hasAnchor ? anchor : cur;
    const g = slidingGroupBounds(transcriptData, base, effLoopN);
    if (!g) return false;
    let target;
    if (dir > 0) {
      // 다음 묶음 = 지금 묶음 끝의 다음 문장부터. 대본 끝이면 처음으로 순환.
      target = g.end + 1 < transcriptData.length ? g.end + 1 : 0;
    } else if (g.start > 0) {
      // 이전 묶음 = 지금 묶음 시작에서 N문장 앞. (형제 블록에 걸리면
      // slidingGroupBounds가 알아서 블록 시작으로 당기므로 그대로 점프해도 안전)
      target = Math.max(0, g.start - effLoopN);
    } else {
      // 첫 묶음에서 ← = 마지막 묶음(대본 끝에서 N문장 앞)으로 순환
      target = Math.max(0, transcriptData.length - effLoopN);
    }
    jumpToSentence(target);
    return true;
  }, [isGlobalLoopActive, effLoopN, transcriptData, loopTargetIdxRef, jumpToSentence]);

  // [함정 #4] 반복 재조준은 jumpToSentence가 loopTargetIdxRef를 갱신하므로 자동 해결.
  // byGroup = true면 묶음 단위, false면 묶음 안 문장 단위. 묶음 반복이 아니면 둘 다 평소처럼 한 문장씩.
  const stepNav = useCallback((dir, byGroup, fromArg) => {
    const cur = (typeof fromArg === 'number' && fromArg >= 0) ? fromArg : (activeIdxRef.current ?? -1);
    if (transcriptData.length === 0) return;
    if (byGroup ? stepLoopGroup(dir, cur) : stepInLoopGroup(dir)) return;   // 묶음 반복 중
    if (cur < 0) { jumpToSentence(0); return; }               // [함정 #6] 미재생 → 첫 문장(건너뜀 방지)
    if (dir > 0) handleNext(cur); else handlePrev(cur);
  }, [jumpToSentence, handleNext, handlePrev, activeIdxRef, transcriptData.length, stepLoopGroup, stepInLoopGroup]);
  const goNext = useCallback((fromArg) => stepNav(1, false, fromArg), [stepNav]);
  const goPrev = useCallback((fromArg) => stepNav(-1, false, fromArg), [stepNav]);
  const goNextGroup = useCallback((fromArg) => stepNav(1, true, fromArg), [stepNav]);
  const goPrevGroup = useCallback((fromArg) => stepNav(-1, true, fromArg), [stepNav]);

  // ⏮ 2초 규칙(utils/prevRestart, 롤플레이 앱과 같은 규칙 — 2026-12-13 사용자 결정):
  // 지금 문장을 2초 넘게 들었으면 지금 문장의 처음으로(묶음 반복 중이면 묶음은 그대로 — tapSentence),
  // 아니면 원래 동작. 화면 ⏮ 짧게 누르기, 키보드 ←(2026-12-26), 잠금 화면 ⏮에 쓴다. 길게 누르기·Shift+←는 그대로.
  const restartLineIfLong = useCallback((fromArg) => {
    const cur = (typeof fromArg === 'number' && fromArg >= 0) ? fromArg : (activeIdxRef.current ?? -1);
    const v = videoRef.current;
    if (!v || !shouldRestartLine(transcriptData, cur, v.currentTime)) return false;
    tapSentence(cur);
    return true;
  }, [transcriptData, activeIdxRef, videoRef, tapSentence]);
  // ─── 다른 대본으로 넘어가기(전체·즐겨찾기 반복, 길게 누르기, 잠금 화면) ───
  // 목록에서 대본을 고른 순간의 목록 순서. 대본을 열면 그 대본이 목록 맨 위로 올라가므로(최근 연 순서) 그때그때 세면
  // '바로 아래'가 계속 바뀐다 → 고른 순간의 순서를 지킨다(utils/repeatMode.playlistFor).
  const playlistSnapRef = useRef(null);
  const stage1RunningIdRef = useRef(null); // 아래에서 만드는 훅의 함수
  const scriptListNow = useCallback(() => {
    const favs = favoritesRef.current;
    const isFav = (id) => favs.includes(id);
    let ids = [];
    try { ids = scriptKeys().map(k => k.slice(SCRIPT_PREFIX.length)); } catch { /* 저장소 접근 불가 */ }
    // 첫 받아쓰기가 아직 안 끝난(빈 곳을 다시 듣는 중인) 대본은 목록에 보여도 아직 틀 수 없다 → 넘어갈 곳에서 뺀다
    ids = ids.filter(id => !stage1RunningIdRef.current?.(id));
    return { order: orderScripts(ids, isFav, readRecent()), isFav };
  }, []);
  // 다른 대본을 열고 나서 바로 틀 대본 — 위치 복원(아래 useLayoutEffect)이 보고 지운다
  const autoPlayOpenRef = useRef(null);
  const scriptSwitchRef = useRef(false);   // 다음 대본을 여는 중(끝 감지가 연달아 와도 한 번만)
  const loadCacheRef = useRef(null);
  // step: +1 다음 / -1 앞. byHold: 길게 누르기(전체·즐겨찾기가 아니어도 전체 목록 순서로 넘어간다).
  // 반환값 true = 다른 대본을 열기 시작함. false = 갈 다른 대본이 없음(부른 쪽이 이 대본 안에서 처리).
  const goScript = useCallback((step, { byHold = false } = {}) => {
    const cur = activeFileRef.current;
    if (!cur?.file?.name || scriptSwitchRef.current || !loadCacheRef.current) return false;
    const curId = `${cur.file.name}_${cur.file.size}`;
    const { order, isFav } = scriptListNow();
    const mode = repeatModeRef.current;
    if (!byHold && !playsOn(mode)) return false;
    const listMode = mode === 'fav' && order.some(isFav) ? 'fav' : 'all';
    const target = neighborScript(playlistFor(listMode, playlistSnapRef.current, order, isFav), curId, step);
    if (!target) return false;
    scriptSwitchRef.current = true;
    autoPlayOpenRef.current = target;
    Promise.resolve(loadCacheRef.current(`gemini_analysis_${target}`, { keepRecent: true, seamless: true }))
      .finally(() => { scriptSwitchRef.current = false; });
    return true;
  }, [scriptListNow]);
  // 지금 반복 방식에서 대본 끝·처음을 넘어가는가(전체·즐겨찾기, 즐겨찾기 0개면 아님)
  const crossesScripts = useCallback(() => {
    const mode = repeatModeRef.current;
    if (!playsOn(mode)) return false;
    if (mode !== 'fav') return true;
    const { order, isFav } = scriptListNow();
    return order.some(isFav);
  }, [scriptListNow]);
  const curIdxOf = useCallback((fromArg) => ((typeof fromArg === 'number' && fromArg >= 0) ? fromArg : (activeIdxRef.current ?? -1)), [activeIdxRef]);
  // ⏭: 마지막 문장이면 다음 대본(전체·즐겨찾기). 갈 대본이 없으면(하나뿐) 평소처럼 이 대본 처음으로.
  const crossNext = useCallback((fromArg) => crossesScripts() && isLastStop(transcriptData, curIdxOf(fromArg)) && goScript(1), [crossesScripts, transcriptData, curIdxOf, goScript]);
  // ⏮(2초 규칙으로 앞 문장으로 갈 때): 첫 문장이면 앞 대본.
  const crossPrev = useCallback((fromArg) => crossesScripts() && isFirstStop(transcriptData, curIdxOf(fromArg)) && goScript(-1), [crossesScripts, transcriptData, curIdxOf, goScript]);
  const tapPrev = useCallback((fromArg) => { if (!restartLineIfLong(fromArg) && !crossPrev(fromArg)) goPrev(fromArg); }, [restartLineIfLong, crossPrev, goPrev]);
  const tapNext = useCallback((fromArg) => { if (!crossNext(fromArg)) goNext(fromArg); }, [crossNext, goNext]);
  // 잠금 화면: 묶음 반복이면 지금처럼 묶음 단위. 전체·즐겨찾기면 대본 끝·처음에서 다른 대본으로.
  const lockPrev = useCallback(() => { if (!restartLineIfLong() && !crossPrev()) goPrevGroup(); }, [restartLineIfLong, crossPrev, goPrevGroup]);
  const lockNext = useCallback(() => { if (!crossNext()) goNextGroup(); }, [crossNext, goNextGroup]);
  // 화면 ⏮⏭ 길게 누르기: 묶음 반복이면 지금처럼 앞·다음 묶음. 그 밖에는 앞·다음 대본
  // (즐겨찾기 반복이면 즐겨찾기 순서, 그 밖에는 전체 목록 순서). 다른 대본이 없으면 짧게 누르기와 같다.
  const holdPrev = useCallback((fromArg) => {
    if (repeatModeRef.current === 'group') { goPrevGroup(fromArg); return; }
    if (!goScript(-1, { byHold: true })) goPrev(fromArg);
  }, [goScript, goPrevGroup, goPrev]);
  const holdNext = useCallback((fromArg) => {
    if (repeatModeRef.current === 'group') { goNextGroup(fromArg); return; }
    if (!goScript(1, { byHold: true })) goNext(fromArg);
  }, [goScript, goNextGroup, goNext]);
  // 키보드 ←/→ = 화면 ⏮⏭ 짧게(←는 2초 규칙까지 같다), Shift+←/→ = 길게(2026-12-26).
  // 꾹 눌러 생긴 자동 반복(repeat)으로는 다른 대본으로 넘어가지 않는다 — 화면 버튼도 한 번 누름에 한 번만 넘어간다.
  // ←를 꾹 누르는 동안(자동 반복)은 2초 규칙도 쉰다 — 한 문장 처음에 갇히지 않고 앞 문장으로 계속 간다.
  const keyPrev = useCallback((repeat) => {
    if (!repeat) { tapPrev(); return; }
    if (crossesScripts() && isFirstStop(transcriptData, curIdxOf())) return;
    goPrev();
  }, [tapPrev, crossesScripts, transcriptData, curIdxOf, goPrev]);
  const keyNext = useCallback((repeat) => {
    if (repeat && crossesScripts() && isLastStop(transcriptData, curIdxOf())) return;
    if (!crossNext()) goNext();
  }, [crossesScripts, transcriptData, curIdxOf, crossNext, goNext]);
  const keyHoldPrev = useCallback((repeat) => { if (!repeat || repeatModeRef.current === 'group') holdPrev(); }, [holdPrev]);
  const keyHoldNext = useCallback((repeat) => { if (!repeat || repeatModeRef.current === 'group') holdNext(); }, [holdNext]);
  // 대본 끝까지 들음(전체·즐겨찾기): 다음 대본. 갈 대본이 없으면(하나뿐) 이 대본 처음부터 다시.
  useEffect(() => {
    scriptEndRef.current = () => {
      if (scriptSwitchRef.current) return;
      if (crossesScripts() && goScript(1)) return;
      seekTo(0);
    };
  });

  // 이전·재생·다음·반복·번역 보기 버튼이 쓰는 값·동작 묶음. 아래 줄(PlayerControls)과 한 손 버튼(FloatingTransport)에
  // 이것 하나를 똑같이 넘긴다 — 두 자리의 버튼이 늘 같은 동작을 하게(2026-12-08 사용자 조건). 한쪽에만 따로 넘기지 말 것.
  const transport = {
    isPlaying, togglePlay,
    currentSentenceIdx: activeSentenceIdx,
    handlePrev: tapPrev, handleNext: tapNext, handlePrevGroup: holdPrev, handleNextGroup: holdNext,
    isGlobalLoopActive, loopGroupSize: effLoopN, repeatMode, cycleRepeat,
    showAnalysis, showBreakdown, onCycleAnalysis: toggleGlobalAnalysis, setShowAnalysis, drillMode,
  };

  // [함정 #8] 잠금화면/알림(MediaSession)의 이전·다음은 '묶음 단위'(거기엔 길게 누르기가 없다 — 사용자 결정).
  // 등록은 여기 한 곳, 한 번만 — 핸들러는 ref로 최신 함수를 부른다. 예전엔 useAudioPlayer도 따로 등록해
  // 대본이 바뀔 때마다(분석 배치·편집) 그쪽이 다시 덮어써, 잠금화면 버튼만 묶음을 무시했다.
  // 알림 버튼 탭은 사용자 제스처라 백그라운드에서도 seek+play가 정상 동작한다.
  // ⏮은 2초 규칙을 거친다(lockPrev — 2초 넘게 들었으면 지금 문장 처음, 아니면 이전 묶음).
  // ⏭은 전체·즐겨찾기 반복에서 마지막 문장이면 다음 대본(lockNext), 그 밖에는 지금처럼 다음 묶음(문장).
  const goPrevRef = useRef(lockPrev);
  const goNextRef = useRef(lockNext);
  useEffect(() => { goPrevRef.current = lockPrev; goNextRef.current = lockNext; }, [lockPrev, lockNext]);
  // 재생 주소가 바뀌면(다른 대본으로 넘어감) 다시 등록한다 — 소리 파일을 바꾼 뒤 잠금 화면 단추가 사라지지 않게
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const set = (a, h) => { try { ms.setActionHandler(a, h); } catch { /* 미지원 무시 */ } };
    set('previoustrack', () => goPrevRef.current());
    set('nexttrack', () => goNextRef.current());
    return () => { set('previoustrack', null); set('nexttrack', null); };
  }, [mediaUrl]);

  // 대본 스크롤 컨테이너 (위치 저장/복원용)
  const scrollContainerRef = useRef(null);
  const restoredForRef = useRef(null);   // 위치 복원을 이미 처리한 activeFile.id
  const scrollRafRef = useRef(0);
  const activeFileRef = useRef(activeFile);
  // 렌더 직후 동기화(이벤트 핸들러가 최신 activeFile을 보도록) — 전환 시 지연 방지
  useLayoutEffect(() => { activeFileRef.current = activeFile; }, [activeFile]);

  const refreshCacheKeysRef = useRef(null);

  // 감지 완료 안내의 [그 문장 보기] — 훅보다 아래에서 정의되는 선택 상태를 쓰므로 ref로 넘긴다
  const revealSentenceRef = useRef(null);
  // 문장 다시 전사 뒤 '어느 글로 할까요?' 창(2026-12-13). 훅이 고른 결과를 기다린다 — 닫으면 전부 지금 글.
  const [retxChoice, setRetxChoice] = useState(null); // { fileId, items, resolve }
  const chooseRetranscribe = useCallback((payload) => new Promise(resolve => setRetxChoice({ ...payload, resolve })), []);
  // 노란 줄 [복구]로 다시 들은 글을 보고 고르는 창(2027-01-01). 그 대본을 보고 있을 때만 띄운다 — 다른 대본 위에 뜨면 엉뚱한 글을 고르게 된다
  const [gapPick, setGapPick] = useState(null); // { fileId, note, oldLines, newLines, hear, resolve }
  const chooseGap = useCallback((payload) => (activeFileRef.current?.id === payload.fileId
    ? new Promise(resolve => setGapPick({ ...payload, resolve })) : Promise.resolve('away')), []);
  useEffect(() => {
    if (!gapPick || gapPick.fileId === activeFileId) return;
    gapPick.resolve(null); // 창이 떠 있는데 대본이 바뀌었다(잠금화면 다음 곡 등) = 고르지 않고 닫기
    setGapPick(null);
  }, [gapPick, activeFileId]);
  const { autoSpeechEnds, unsavedKeys, retryUnsaved, forgetTranscript, dismissIncomplete, dismissGapNote, listenGap, gapBusy, isDragging, onDragOver, onDragLeave, onDrop, processFiles, runStage2, retryAnalysis, resumeRelisten, stage1RunningId, retranscribeSentences, retranscribeRange, splitSentence, setSpeechEndManual, reanalyzeSentences, recoverGap, deleteSentences, restoreSentences, cancelStage1, stage1Busy, stage2Progress, stage2Paused, resumePaused, detectSpeechEndsForFile, speechDetectBusy } = useMediaAnalysis({
    setFiles, setActiveFileId, setIsSwitchingFile, resetPlayerState,
    refreshCacheKeys: () => refreshCacheKeysRef.current && refreshCacheKeysRef.current(),
    apiKey, claudeApiKey: config.claudeApiKey, stage1Model, stage2Model, stage3Model, temperature, topP, antiRecitation, markerChar, markerInterval, chunkEnabled, chunkMinutes, realignEnabled, speechAutoDetect: config.speechAutoDetect, listenTwiceEnabled: config.listenTwiceEnabled, askSuspectsEnabled: config.askSuspectsEnabled, stage2AbortRef, stage2ActiveRef, filesRef,
    showToast,
    onTrashChange: () => setTrashNonce(n => n + 1),
    onRevealSentence: (fileId, idx, item) => revealSentenceRef.current && revealSentenceRef.current(fileId, idx, item),
    chooseGap,
    chooseRetranscribe,
  });

  useLayoutEffect(() => { stage1RunningIdRef.current = stage1RunningId; });

  // 받아쓰기(다시 전사 포함)·번역이 도는 동안만 화면을 켜 둔다. 끝·실패·중단·인터넷 끊겨 멈춤이면 셋 다 꺼져 풀린다.
  const retranscribing = useMemo(() => files.some(f => (f.data || []).some(d => d.isRetranscribing)), [files]);
  const screenKeptOn = useWakeLock(stage1Busy || !!stage2Progress || retranscribing);

  // [회귀방지] TranscriptItem(memo)에 넘길 콜백을 안정화 — 재생 중 currentTime 틱마다
  // 인라인 함수가 새로 생겨 모든 문장 카드가 리렌더되던 문제 방지. reanalyzeSentences는
  // 매 렌더 새 신원일 수 있어 ref로 최신값을 참조하고, 콜백 자체는 activeFileId에만 의존.
  const reanalyzeRef = useRef(reanalyzeSentences);
  useEffect(() => { reanalyzeRef.current = reanalyzeSentences; });
  const handleRetryOne = useCallback((i) => reanalyzeRef.current(activeFileId, [i]), [activeFileId]);

  // [정확도 배지] 커버리지 위반(A1)·전사의심(B3) 배지 탭 → 확인창 후 그 문장만 재처리.
  // 확인창을 거치는 이유: 배지는 헤더에 상시 노출이라 오탭 한 번이 곧 API 호출(비용)이기 때문.
  const retranscribeRef = useRef(retranscribeSentences);
  useEffect(() => { retranscribeRef.current = retranscribeSentences; });
  // 확인창이 떠 있는 사이 문장 수가 바뀔 수 있다(진행 중이던 다시 전사가 끝남 등) → 띄울 때의 대본을 잡아 두고,
  // [확인]을 누른 순간 같은 문장의 지금 번호로 바꿔 실행한다. 그 문장이 없어졌으면 실행하지 않고 알린다.
  const resolveNow = useCallback((fileId, opened, idxs) => {
    const cur = activeFileRef.current;
    const now = (cur?.id === fileId && Array.isArray(cur.data) && Array.isArray(opened)) ? remapIndices(opened, cur.data, idxs) : [];
    if (now.length === 0) showToast({ message: '그 문장이 그사이 바뀌었어요. 다시 눌러 주세요.', type: 'error' });
    return now;
  }, [showToast]);
  const handleCoverageRetry = useCallback((i) => {
    const opened = activeFileRef.current?.data;
    showConfirm({
      message: '이 문장만 다시 분석할까요? (문장 1개 분석 비용이 발생합니다)',
      confirmText: '재분석',
      danger: false,
      onConfirm: () => { const now = resolveNow(activeFileId, opened, [i]); if (now.length) reanalyzeRef.current(activeFileId, now); },
    });
  }, [activeFileId, showConfirm, resolveNow]);
  const handleRetranscribeOne = useCallback((i) => {
    const opened = activeFileRef.current?.data;
    showConfirm({
      // 바로 바꾸지 않고 다 들은 뒤 지금 글과 새 글을 보여 주고 고르게 한다(2026-12-13 사용자 결정)
      message: '이 문장만 다시 들을까요? 다 들으면 전과 후를 보여 드려요.',
      confirmText: '다시 전사',
      danger: false,
      onConfirm: () => { const now = resolveNow(activeFileId, opened, [i]); if (now.length) retranscribeRef.current(activeFileId, now); },
    });
  }, [activeFileId, showConfirm, resolveNow]);

  // [대사만 재생] 칩 동작: 감지 데이터 없으면 확인창 → 감지 1회 실행(성공 시 자동 켜기),
  // 있으면 켜기/끄기 토글만 (감지 결과는 캐시에 저장돼 있어 추가 비용 0).
  const handleSpeechOnlyChip = () => {
    if (speechDetectBusy) return;
    if (!hasSpeechEnds) {
      showConfirm({
        message: '대사 구간을 감지할까요? 오디오를 한 번 보내 문장마다 대사가 끝나는 시각을 알아냅니다. (받아쓰기 1회와 비슷한 비용 · 결과는 저장되어 계속 재사용)',
        confirmText: '감지 시작',
        danger: false,
        onConfirm: async () => {
          const ok = await detectSpeechEndsForFile(activeFileId);
          if (ok) updateField('speechOnlyEnabled', true);
        },
      });
      return;
    }
    updateField('speechOnlyEnabled', !config.speechOnlyEnabled);
  };

  // 미감지 문장만 재감지 (이미 감지된 문장은 안 건드림 — 부분 실패의 저비용 복구 경로)
  const handleDetectMissing = () => {
    if (speechDetectBusy) return;
    showConfirm({
      message: `아직 감지 안 된 ${missingSpeechEnds}개 문장만 다시 감지할까요? (이미 감지된 문장은 그대로 유지되고, 오디오 1회 전송 비용이 듭니다)`,
      confirmText: '재감지',
      danger: false,
      onConfirm: () => detectSpeechEndsForFile(activeFileId, { onlyMissing: true }),
    });
  };

  const { cacheKeys, deleteLocal, deleteServer, clearLocalCache,
    loadCache, refreshCacheKeys, cloudItems, cloudStatus, refreshCloud, loadCloud, localVideoIds, cloudDownload } = useMediaCache({
    files, setFiles, setActiveFileId, setShowSettings, setShowCacheHistory, setIsSwitchingFile,
    resetPlayerState, runStage2, apiKey, stage2Model, stage2AbortRef, stage2ActiveRef, filesRef, showConfirm, showToast,
    onPurge: forgetTranscript, autoSpeechEnds, resumeRelisten, stage1RunningId
  });

  useLayoutEffect(() => { loadCacheRef.current = loadCache; });

  // 저장 칸 안내(첫 화면): 비워져 없어진 대본 알리기, 두 곳에서 따로 고친 대본은 어느 글을 쓸지 묻기(utils/scriptStore)
  const [asksHidden, setAsksHidden] = useState(false); // [나중에] — 이번에만 숨긴다. 다시 켜면 또 묻는다
  const [scriptPick, setScriptPick] = useState(null); // { ids, at, busy } — 차례로 보일 따로 고친 글
  const atHome = files.length === 0;
  const asides = atHome ? scriptAsides() : [];
  const openAsks = asides.filter(a => !a.done);
  const keptAsides = asksHidden ? asides : asides.filter(a => a.done);
  const pickAt = scriptPick ? scriptPick.ids.findIndex((id, i) => i >= scriptPick.at && asides.some(a => a.id === id)) : -1;
  const pickNow = pickAt >= 0 ? asides.find(a => a.id === scriptPick.ids[pickAt]) : null;
  const showPicks = (list) => setScriptPick({ ids: list.map(a => a.id), at: 0, busy: false });
  const finishPick = async (choice) => {
    if (!choice) { setScriptPick(null); return; }
    const id = pickNow.key.slice(SCRIPT_PREFIX.length);
    // 받아쓰는 중이거나 저장 못 한 변경이 남은 대본은 그 결과가 곧 덮는다 → 끝난 뒤에 고르게 한다
    if (stage1RunningId(id) || unsavedKeys.has(id)) {
      setScriptPick(null);
      showToast({ message: '이 대본은 지금 받아쓰거나 저장하는 중이에요. 끝난 뒤에 골라 주세요.', type: 'error', duration: 6000 });
      return;
    }
    setScriptPick(p => p && { ...p, busy: true });
    const { ok } = await pickScriptAside(pickNow.id, choice === 'kept');
    refreshCacheKeys();
    setScriptPick(p => (ok && p && pickAt + 1 < p.ids.length ? { ...p, at: pickAt + 1, busy: false } : null));
    showToast(ok
      ? { message: choice === 'kept' ? '고른 글로 바꿨어요. 쓰던 글도 남겨 뒀어요.' : '지금 글을 그대로 써요. 다른 글도 남겨 뒀어요.', type: 'success', duration: 4000, answer: true }
      : { message: '고른 글을 저장하지 못했어요. 두 글 모두 그대로 있어요. 앱을 껐다가 켠 뒤 다시 골라 주세요.', type: 'error', duration: 7000 });
  };

  // 저장 공간이 꽉 차 저장 못 한 대본이 있을 때, 다른 대본을 지워 공간이 생기면 바로 다시 저장한다
  const cacheCountRef = useRef(cacheKeys.length);
  useEffect(() => {
    if (cacheKeys.length < cacheCountRef.current && unsavedKeys.size > 0) retryUnsaved({ silent: true });
    cacheCountRef.current = cacheKeys.length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKeys.length]);


  // 구간 선택 재전사: 문장 선택 토글 (memo된 TranscriptItem용 안정 핸들러)
  const toggleSelectIdx = useCallback((idx) => {
    setSelectedIdxs(prev => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx); else next.add(idx);
      return next;
    });
  }, []);

  const exitSelectMode = useCallback(() => {
    setSelectMode(false);
    setSelectedIdxs(new Set());
  }, []);

  // 파일이 바뀌면 선택 모드 해제 (렌더 중 상태 조정 — React 권장 패턴, 효과 아님)
  const [prevActiveIdForSelect, setPrevActiveIdForSelect] = useState(activeFileId);
  if (prevActiveIdForSelect !== activeFileId) {
    setPrevActiveIdForSelect(activeFileId);
    if (selectMode) setSelectMode(false);
    if (selectedIdxs.size > 0) setSelectedIdxs(new Set());
  }

  // 선택 구간 전사부터 다시 (Phase 1 + Phase 2). 받아쓰기는 3단계 모델, 새 문장 분석은 2단계 모델.
  // 확인창에서 '문장별로 다시'(기존, 기본값)와 '한 구간으로 다시'(시각 조정·미리 듣기) 중 고른다.
  // editDialog: null | { kind: 'retranscribe', fileId, idxs:Set } | { kind: 'split' | 'speechEnd', fileId, idx }
  const [editDialog, setEditDialog] = useState(null);

  // [번호 따라가기] 고른 문장과 편집 창의 문장은 '몇 번째'로 기억한다. 그사이 문장 수가 바뀌면(실행취소로 문장이 돌아옴,
  // 다시 전사가 끝나 문장이 늘어남, 휴지통 복구) 같은 번호가 옆 문장을 가리켜 고른 문장 대신 옆 문장이 지워지거나 잘렸다
  // (2026-11-19 점검, 화면 재현). 대본이 바뀌면 같은 문장의 새 번호로 옮기고, 없어진 문장은 선택에서 뺀다.
  // (렌더 중 상태 조정 — 위 '파일이 바뀌면 선택 모드 해제'와 같은 패턴)
  const liveData = activeFile?.data;
  const [selBase, setSelBase] = useState({ id: activeFileId, data: liveData });
  if (selBase.id !== activeFileId || selBase.data !== liveData) {
    setSelBase({ id: activeFileId, data: liveData });
    if (selBase.id === activeFileId && Array.isArray(selBase.data) && Array.isArray(liveData)
      && (selectedIdxs.size > 0 || editDialog?.fileId === activeFileId)) {
      const remap = makeRemap(selBase.data, liveData);
      const move = (set) => {
        const next = new Set();
        for (const i of set) { const j = remap(i); if (j !== null) next.add(j); }
        const same = next.size === set.size && [...next].every(j => set.has(j));
        return same ? set : next;
      };
      if (selectedIdxs.size > 0) {
        const next = move(selectedIdxs);
        if (next !== selectedIdxs) setSelectedIdxs(next);
      }
      if (editDialog?.fileId === activeFileId) {
        let next = editDialog;
        if (editDialog.kind === 'retranscribe') {
          const idxs = move(editDialog.idxs);
          next = idxs.size === 0 ? null : (idxs === editDialog.idxs ? editDialog : { ...editDialog, idxs });
        } else {
          const j = remap(editDialog.idx);
          next = j === null ? null : (j === editDialog.idx ? editDialog : { ...editDialog, idx: j });
        }
        if (next !== editDialog) setEditDialog(next);
        if (next === null) showToast({ message: '고치려던 문장이 그사이 바뀌어 창을 닫았어요. 다시 골라 주세요.', type: 'error' });
      }
    }
  }
  // 확인창이 떠 있는 사이에도 번호가 바뀔 수 있다 → 확인을 누른 순간의 선택을 쓴다
  const selectedIdxsRef = useRef(selectedIdxs);
  useEffect(() => { selectedIdxsRef.current = selectedIdxs; }, [selectedIdxs]);
  const liveSelection = (fileId) => {
    const idxs = activeFileRef.current?.id === fileId ? [...selectedIdxsRef.current] : [];
    if (idxs.length === 0) showToast({ message: '고른 문장이 그사이 없어졌어요. 다시 골라 주세요.', type: 'error' });
    return idxs;
  };
  const confirmRetranscribe = () => {
    if (!activeFile || selectedIdxs.size === 0) return;
    setEditDialog({ kind: 'retranscribe', fileId: activeFile.id, idxs: new Set(selectedIdxs) });
  };
  // 문장 자르기(일부 삭제·둘로 나누기) — 문장 1개를 골랐을 때만
  const confirmSplit = () => {
    if (!activeFile || selectedIdxs.size !== 1) return;
    setEditDialog({ kind: 'split', fileId: activeFile.id, idx: [...selectedIdxs][0] });
  };
  // 카드의 '대사 끝 없음' 배지 → 그 문장의 '대사 끝 맞추기' 창 (선택 모드를 거치지 않는다)
  const handleSpeechEndFix = useCallback((i) => {
    if (speechDetectBusy) return; // 감지 중엔 결과가 덮어쓸 수 있어 막는다(선택 모드 '대사만'과 같은 규칙)
    setEditDialog({ kind: 'speechEnd', fileId: activeFileId, idx: i });
  }, [activeFileId, speechDetectBusy]);
  // 감지 완료 안내의 [그 문장 보기]: 그 문장으로 이동하고 선택해 둔다 → 바로 '대사 끝'으로 직접 맞추기
  useEffect(() => {
    revealSentenceRef.current = (fileId, idx, item) => {
      const data = activeFileRef.current?.id === fileId ? activeFileRef.current?.data : null; // 그사이 다른 영상으로 옮겼으면 무시
      if (!data) return;
      // 안내가 떠 있는 동안(15초) 문장 수가 바뀌었을 수 있다 → 번호가 아니라 그 문장으로 찾는다
      const at = item ? data.findIndex(d => lineKey(d) === lineKey(item)) : (data[idx] ? idx : -1);
      if (at < 0) return;
      setSelectMode(true);
      setSelectedIdxs(new Set([at]));
      jumpToSentence(at);
    };
  });
  // 미리 듣기 전에 본 플레이어를 멈춘다(소리 겹침 방지)
  const pauseMainPlayer = useCallback(() => {
    const v = videoRef.current;
    if (v && !v.paused) togglePlay();
  }, [videoRef, togglePlay]);

  // '빠진 말이 있을 수 있어요' 줄을 누르면 그 자리의 소리만 낸다(요청 없음). 반복·대사만이 자리를 옮기지 않게 미리 듣기 재생기를 쓴다
  const gapPreview = usePreviewPlayer(mediaUrl, { onStart: pauseMainPlayer, rate: playbackRate });
  const stopGapPreview = gapPreview.stop;
  // 본 영상을 틀거나 다른 대본으로 가면 멈춘다. 본 영상이 멈출 때는 끄지 않는다 — 줄을 누르면 본 영상부터 멈추므로, 그때 막 튼 소리까지 꺼졌다
  useEffect(() => { if (isPlaying) stopGapPreview(); }, [isPlaying, stopGapPreview]);
  useEffect(() => stopGapPreview, [activeFileId, stopGapPreview]);
  const gapSound = (n) => ({ start: n.start - GAP_HEAR_PAD_SEC, end: n.end + GAP_HEAR_PAD_SEC, name: n.start });
  const playGap = (n) => {
    if (!gapPreview.available) { showToast({ message: '소리를 읽을 수 없어요. 하단 "연결하기"로 원본 파일을 연결해 주세요.', type: 'error' }); return; }
    const s = gapSound(n);
    gapPreview.play(s.start, s.end, s.name);
  };
  const gapNoteLine = (n) => (
    <GapNote key={n.start} note={n} busy={gapBusy.has(`${activeFileId}|${n.start}`)} playing={gapPreview.playing === n.start} onPlay={() => playGap(n)}
      onListen={() => listenGap(activeFileId, n)} onClose={() => dismissGapNote(activeFileId, n.from)} />
  );

  // 휴지통(삭제 문장) — 현재 파일 기준 (원시값 의존으로 컴파일러 경고 회피)
  const trashName = activeFile?.file?.name || '';
  const trashSize = activeFile?.file?.size || 0;
  const trashItems = useMemo(
    () => (trashName ? getTrash(trashName, trashSize) : []),
    // trashNonce: 삭제/복구 후 휴지통 재조회를 강제하는 트리거(의도된 의존)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [trashName, trashSize, trashNonce]
  );

  const handleTrashRestore = (items) => {
    if (!activeFile) return;
    restoreSentences(activeFile.id, items);
  };

  const handleTrashClear = () => {
    if (!activeFile?.file?.name) return;
    showConfirm({
      message: '휴지통을 비울까요? 보관된 삭제 문장들이 영구 삭제되어 더는 복구할 수 없습니다.',
      onConfirm: () => {
        clearTrash(activeFile.file.name, activeFile.file.size).then(r => {
          if (!r.ok) showToast({ message: '휴지통을 비우지 못했어요. 앱을 껐다가 켠 뒤 다시 비워 주세요.', type: 'error' });
        });
        setTrashNonce(n => n + 1);
        setShowTrash(false);
      },
    });
  };

  // 선택 문장 삭제 (중복·불필요 정리)
  // 확인창 없이 바로 삭제 — 10초 '실행취소' 토스트 + 휴지통으로 복구 가능하므로 별도 확인 불필요.
  const confirmDelete = () => {
    if (!activeFile || selectedIdxs.size === 0) return;
    const idxs = [...selectedIdxs];
    const fileId = activeFile.id;
    deleteSentences(fileId, idxs);
    exitSelectMode();
  };

  // 빈칸 구간 복구 — 선택 문장은 그대로 두고, 그 앞·뒤 이웃 사이 빈칸에서 지워진 문장 복구
  const confirmRecover = () => {
    if (!activeFile || selectedIdxs.size !== 1) return;
    const fileId = activeFile.id;
    showConfirm({
      message: `선택한 문장은 그대로 두고, 그 앞·뒤 이웃 문장 사이에서 실수로 지워진 문장을 다시 듣고 복구합니다. (양쪽 자동 확인, 실측 시각·자동 분석) 진행할까요?`,
      confirmText: '복구',
      danger: false,
      onConfirm: () => {
        const now = liveSelection(fileId);
        if (now.length === 1) recoverGap(fileId, now[0], 'both');
        exitSelectMode();
      },
    });
  };

  // 선택 구간 분석만 다시 (Phase 2만 — 전사는 보존). 설정의 Stage 2 모델 사용.
  const confirmReanalyze = () => {
    if (!activeFile || selectedIdxs.size === 0) return;
    const idxs = [...selectedIdxs];
    const fileId = activeFile.id;
    showConfirm({
      message: `선택한 ${idxs.length}개 문장의 번역·분석만 다시 합니다. 받아쓴 문장과 시각은 그대로 유지됩니다. 진행할까요?`,
      confirmText: '분석 다시',
      danger: false,
      onConfirm: () => {
        const now = liveSelection(fileId);
        if (now.length > 0) reanalyzeSentences(fileId, now);
        exitSelectMode();
      },
    });
  };

  // 선택 문장의 대사 끝 시각만 다시 감지(고치기 줄 '대사 끝') — 문장 글자·타임스탬프는 그대로.
  // 들어보니 대사만이 이상한(안 넘어가는) 문장만 골라 고칠 때. 그 문장 주변 오디오만 전송(비용 비례).
  const confirmDetectSpeech = () => {
    if (!activeFile || selectedIdxs.size === 0) return;
    if (speechDetectBusy) return; // 다른 감지 진행 중이면 무반응+선택소실이 되므로 차단(칩/배지 핸들러와 동일 패턴)
    const idxs = [...selectedIdxs];
    const fileId = activeFile.id;
    // 문장 1개면 'AI에게 맡기기 / 끝 직접 맞추기' 창 — 직접 맞추기는 ±버튼·미리 듣기로 끝 시각을 정한다(무료)
    if (idxs.length === 1) { setEditDialog({ kind: 'speechEnd', fileId, idx: idxs[0] }); return; }
    showConfirm({
      message: `선택한 ${idxs.length}개 문장의 '대사 끝나는 지점'만 다시 감지해 '대사만' 건너뛰기를 고칩니다. 문장 글자·번역·분석은 그대로예요. (그 구간 오디오만 전송, 감지되면 기존 값을 새로 바꿔요) 진행할까요?`,
      confirmText: '끝 다시 찾기',
      danger: false,
      onConfirm: () => {
        const now = liveSelection(fileId);
        if (now.length > 0) detectSpeechEndsForFile(fileId, { indices: now });
        exitSelectMode();
      },
    });
  };

  // [캐시 버저닝] 낡은 분석을 최신 규칙으로 전체 재분석 (전사·타임스탬프는 보존, 분석만 다시).
  // 이미 최신 규칙으로 분석된 문장(av가 현재 버전)은 빼고 보낸다 — 재분석이 도중에 끊겼다가 다시 누를 때 끝난 문장까지 또 요청하지 않게.
  const confirmReanalyzeAll = () => {
    if (!activeFile || transcriptData.length === 0) return;
    const fileId = activeFile.id;
    const allIdxs = transcriptData.map((d, i) => (d.av === ANALYSIS_VERSION ? -1 : i)).filter(i => i >= 0);
    if (allIdxs.length === 0) return;
    const scope = allIdxs.length === transcriptData.length ? `이 대본 전체(${allIdxs.length}개 문장)` : `옛 규칙으로 분석된 ${allIdxs.length}개 문장`;
    showConfirm({
      message: `${scope}의 번역·분석을 최신 규칙으로 다시 합니다. 받아쓴 문장과 시각은 그대로 유지됩니다. 진행할까요?`,
      confirmText: '전체 재분석',
      danger: false,
      // [확인]을 누른 순간의 대본으로 다시 고른다(그사이 문장 수가 바뀌었을 수 있다)
      onConfirm: () => {
        const cur = activeFileRef.current;
        if (cur?.id !== fileId || !Array.isArray(cur.data)) return;
        const now = cur.data.map((d, i) => (d.av === ANALYSIS_VERSION ? -1 : i)).filter(i => i >= 0);
        if (now.length > 0) reanalyzeRef.current(fileId, now);
      },
    });
  };

  useEffect(() => {
    refreshCacheKeysRef.current = refreshCacheKeys;
  }, [refreshCacheKeys]);


  useEffect(() => {
    if (showSettings || showCacheHistory) refreshCacheKeys();
    if (showCacheHistory) refreshCloud();
  }, [showSettings, showCacheHistory, refreshCacheKeys, refreshCloud]);

  // 암호가 설정되면 클라우드 보관함 목록을 미리 불러온다
  useEffect(() => {
    if (passphrase) refreshCloud();
  }, [passphrase, refreshCloud]);

  // [위치 기억 - 스크롤] 대본을 스크롤할 때 화면 맨 위 문장을 저장 (재생 안 해도 기록됨)
  const saveScrollPos = () => {
    const c = scrollContainerRef.current;
    const f = activeFileRef.current;
    if (!c || !f || f.isAnalyzing || !f.file?.name || !f.data?.length) return;
    // 복원이 끝난 파일만 저장 (전환 중 컨테이너 리셋으로 0이 덮어써지는 것 방지)
    if (restoredForRef.current !== f.id) return;
    const items = c.querySelectorAll('[data-idx]');
    if (!items.length) return;
    const cTop = c.getBoundingClientRect().top;
    let topIdx = 0;
    for (const el of items) {
      // 컨테이너 상단을 지나 걸쳐 있는 첫 아이템 = 지금 보고 있는 문장
      if (el.getBoundingClientRect().bottom > cTop + 8) { topIdx = Number(el.dataset.idx); break; }
    }
    const item = f.data[topIdx];
    if (item) setLastPos(f.file.name, f.file.size, topIdx, item.seconds);
  };

  // [듣던 문장 기억] 하이라이트가 옮겨질 때마다 그 대본의 '마지막으로 듣던 문장'을 적는다(utils/viewPosition).
  // 다른 대본으로 넘어가거나 목록에서 다시 열 때 이 문장부터 듣는다. 대본을 바꾸는 중(isSwitchingFile)엔 적지 않는다 —
  // 바꾸기 직전 재생기를 0초로 돌리면서 옛 대본의 하이라이트가 첫 문장으로 옮겨지는데, 그걸 적으면 듣던 자리를 잃는다.
  useEffect(() => {
    const f = activeFileRef.current;
    if (isSwitchingFile || !f?.file?.name || f.isAnalyzing || activeSentenceIdx < 0) return;
    if (restoredForRef.current !== f.id) return;   // 위치 복원 전(열자마자)의 값은 옛 상태일 수 있다
    const item = f.data?.[activeSentenceIdx];
    if (item) setLastLine(f.file.name, f.file.size, activeSentenceIdx, item.seconds);
  }, [activeSentenceIdx, activeFileId, isSwitchingFile]);

  const onTranscriptScroll = () => {
    if (scrollRafRef.current) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = 0;
      saveScrollPos();
    });
  };

  // (재생 하이라이트 기반 저장은 제거됨: activeFile 재생성 시 낡은 idx로 스크롤 저장을 덮어쓰는
  //  버그가 있었음. 재생 중엔 활성 문장 자동 스크롤 → onScroll → 스크롤 저장으로 이미 위치가 기록됨.)

  // 목록에서 대본 열기. 지금 열려 있는 대본을 다시 누른 경우(재생 주소를 되살리려고 누르기도 한다) 듣던 문장을 기억해 둔다 —
  // 예전엔 loadCache가 재생 위치를 0초로 돌린 뒤, '이미 복원한 대본'이라 복원을 건너뛰어 처음으로 돌아갔다(2026-11-19 점검, 화면 재현).
  const reopenPosRef = useRef(null);
  // 플레이어의 '연결하기'(원본 없는 대본에 영상 붙이기). 고른 파일이 이 대본의 영상(이름·크기)이 아니면 먼저 묻는다 —
  // 예전엔 말없이 그 파일을 새로 열었고, 저장된 대본이 없는 파일이면 새 받아쓰기(요금)까지 바로 시작됐다(2026-12-08 점검).
  const connectMedia = useCallback((fileList) => {
    const picked = Array.from(fileList || []);
    if (picked.length === 0) return;
    const cur = activeFile?.file;
    const f = picked[0];
    if (!cur?.name || (f.name === cur.name && f.size === cur.size)) { processFiles(picked); return; }
    showConfirm({
      message: `고른 파일이 이 대본의 영상이 아니에요. 그래도 열면 고른 파일이 따로 열리고, 저장된 대본이 없는 파일이면 새로 받아쓰기가 시작돼요(요금이 들어요). 이 대본: ${cur.name} · 고른 파일: ${f.name}`,
      confirmText: '그래도 열기',
      danger: false,
      onConfirm: () => processFiles(picked),
    });
  }, [activeFile, processFiles, showConfirm]);

  const openTranscript = (key) => {
    // 목록에서 고른 순간의 목록 순서 — 전체·즐겨찾기 반복과 길게 누르기가 이 순서로 넘겨 다닌다
    playlistSnapRef.current = scriptListNow().order;
    autoPlayOpenRef.current = null;
    const cur = activeFileRef.current;
    if (cur?.file?.name && !cur.isAnalyzing && key === `gemini_analysis_${cur.file.name}_${cur.file.size}`) {
      // 연달아 두 번 누르면 둘째는 재생 위치가 이미 0으로 돌아간 뒤다 → 방금(3초 안) 기억한 자리가 있으면 그대로 둔다
      const kept = reopenPosRef.current;
      if (!(kept && kept.id === cur.id && Date.now() - kept.at < 3000)) {
        const idx = activeIdxRef.current;
        const item = cur.data?.[idx];
        reopenPosRef.current = item ? { id: cur.id, idx, key: lineKey(item), at: Date.now() } : null;
      }
      restoredForRef.current = null; // 아래 위치 복원이 한 번 더 돌게
    }
    return loadCache(key);
  };

  // [위치 복원] 대본이 렌더된 직후, 화면에 그리기 '전에' 저장 위치로 스크롤 (맨 위 깜빡임 방지)
  useLayoutEffect(() => {
    if (!activeFile || activeFile.isAnalyzing || isSwitchingFile) return;
    if (!activeFile.file?.name || !activeFile.data?.length) return;
    if (restoredForRef.current === activeFile.id) return;
    restoredForRef.current = activeFile.id;

    const pos = getLastPos(activeFile.file.name, activeFile.file.size);
    // 다른 대본에서 넘어왔으면(전체·즐겨찾기 반복·⏮⏭·잠금 화면) 자리를 잡고 바로 튼다
    const scriptId = `${activeFile.file.name}_${activeFile.file.size}`;
    const play = autoPlayOpenRef.current === scriptId;
    autoPlayOpenRef.current = null;
    // 열려 있던 대본을 다시 연 경우: 재생 자리는 듣던 문장으로, 화면은 보던 자리(없으면 그 문장)로
    const keep = reopenPosRef.current?.id === activeFile.id ? reopenPosRef.current : null;
    reopenPosRef.current = null;
    if (keep) {
      let at = activeFile.data.findIndex(d => lineKey(d) === keep.key);
      if (at < 0 && activeFile.data[keep.idx]) at = keep.idx;
      if (at >= 0) {
        const view = pos && activeFile.data[pos.idx] ? pos.idx : at;
        const el = scrollContainerRef.current?.querySelector(`[data-idx="${view}"]`);
        if (el) el.scrollIntoView({ block: 'start' });
        restoreTo(at, activeFile.data[at].seconds, { play });
        return;
      }
    }
    // 마지막으로 하이라이트된(듣던) 문장부터. 끝까지 들었으면 첫 문장부터(utils/repeatMode.startLineFor, 2026-12-13).
    const line = startLineFor(getLastLine(activeFile.file.name, activeFile.file.size), activeFile.data.length);
    if (line !== null || play) {
      const at = line ?? 0;
      const el = scrollContainerRef.current?.querySelector(`[data-idx="${at}"]`);
      if (el) el.scrollIntoView({ block: 'start' });
      restoreTo(at, activeFile.data[at].seconds, { play });
      return;
    }
    const item = pos ? activeFile.data[pos.idx] : null;
    if (!item) return;

    // 페인트 전에 동기적으로 스크롤 → 처음부터 그 위치에 그려짐(맨 위로 튀지 않음)
    const el = scrollContainerRef.current?.querySelector(`[data-idx="${pos.idx}"]`);
    if (el) el.scrollIntoView({ block: 'start' });
    restoreTo(pos.idx, item.seconds);            // 재생 커서·하이라이트
  }, [activeFile, isSwitchingFile, restoreTo]);

  // Keyboard Shortcuts
  useKeyboardShortcuts({
    mediaUrl, activeFile, togglePlay, cycleRepeat, toggleGlobalAnalysis,
    lastActionTimeRef, videoRef,
    onToggleHelp: () => setShowShortcuts(s => !s),
    helpOpen: showShortcuts,
    playbackRate, handleRateChange,
    onPrev: keyPrev, onNext: keyNext,
    onHoldPrev: keyHoldPrev, onHoldNext: keyHoldNext,
  });

  const removeFile = (id, e) => {
    e.stopPropagation();
    // 대사 구간 감지 중인 항목을 닫으면, 감지가 끝났을 때 결과를 써넣을 항목이 사라져
    // 로컬 저장(persistCache)까지 통째로 건너뛴다 → 메모리·캐시 양쪽에서 전량 소실.
    // 감지는 isAnalyzing을 세우지 않아 다른 경고에 안 걸리므로 여기서 따로 확인한다.
    if (speechDetectBusy === id) {
      showConfirm({
        message: LEAVE_WHILE_DETECTING,
        confirmText: '나가기',
        danger: false,
        onConfirm: () => doRemoveFile(id),
      });
      return;
    }
    // 전사 중인 항목을 닫아도 전사는 멈추지 않는다(홈으로 나갈 때와 같다) → 그 사실을 알린다
    if (files.some(f => f.id === id && f.isAnalyzing)) {
      showToast({ message: "닫아도 받아쓰기는 계속되고, 끝나면 목록에 저장돼요. 멈추려면 '받아쓰기 중단'을 누르세요.", type: 'success', duration: 6000 });
    }
    doRemoveFile(id);
  };

  const doRemoveFile = (id) => {
    if (activeFileId === id) stage2AbortRef.current.get(id)?.abort();
    setFiles(prev => {
      const fileToRemove = prev.find(f => f.id === id);
      if (fileToRemove && fileToRemove.url) URL.revokeObjectURL(fileToRemove.url);
      const newFiles = prev.filter(f => f.id !== id);
      if (activeFileId === id) {
        setActiveFileId(newFiles.length > 0 ? newFiles[0].id : null);
      }
      return newFiles;
    });
  };

  // 홈으로: 분석 중이면 실수로 작업을 날리지 않도록 확인
  // '새 버전 새로고침' — 작업 중이면 먼저 묻는다. 예전엔 전사 중에 눌러도 바로 새로고침돼 전사가 처음부터 다시 됐다(비용도 다시).
  // 분석(번역·풀이)만 도는 중이면 묻지 않는다 — 묶음마다 저장되고, 다시 열면 남은 문장을 이어서 분석한다.
  const handleUpdateReload = () => {
    const reload = () => Promise.allSettled([flushScripts(), flushTrash()]).then(() => window.location.reload()); // 적히는 중인 대본·휴지통이 있으면 마저 적고
    const ask = (message) => showConfirm({ message, confirmText: '새로고침', danger: true, onConfirm: reload });
    if (files.some(f => f.isAnalyzing)) {
      ask('지금 받아쓰는 중이에요. 새로고침하면 받아쓰기가 처음부터 다시 되고 비용도 다시 듭니다. 받아쓰기가 끝난 뒤에 눌러도 돼요. 그래도 새로고침할까요?');
    } else if (files.some(f => (f.data || []).some(d => d.isRetranscribing))) {
      ask('문장을 다시 전사하는 중이에요. 새로고침하면 그 결과를 못 받습니다(비용은 듭니다). 그래도 새로고침할까요?');
    } else if (speechDetectBusy) {
      ask('대사 구간을 감지하는 중이에요. 새로고침하면 감지 결과가 저장되지 않고 사라집니다. 그래도 새로고침할까요?');
    } else if (unsavedKeys.size > 0) {
      ask('저장 공간이 꽉 차 저장 못 한 변경이 있어요. 새로고침하면 그 내용이 사라집니다. 그래도 새로고침할까요?');
    } else {
      reload();
    }
  };

  const handleHome = () => {
    const doHome = () => { setFiles([]); setActiveFileId(null); resetPlayerState(); };
    // 감지 중에도 경고한다 — 감지는 isAnalyzing을 세우지 않아 예전엔 경고 없이 조용히 날아갔다
    if (speechDetectBusy) {
      showConfirm({
        message: LEAVE_WHILE_DETECTING,
        confirmText: '나가기',
        danger: false,
        onConfirm: doHome,
      });
    } else if (files.some(f => f.isAnalyzing)) {
      // 사실대로 알린다: 홈으로 나가도 전사·분석은 멈추지 않고 끝나면 목록에 저장된다(사용자 결정: 멈추지 않는다).
      // 예전 문구는 '작업이 사라집니다'였고 버튼도 '삭제'였다 — 실제로는 비용이 그대로 나가고 대본이 저장됐다.
      showConfirm({
        message: "받아쓰는 중입니다. 홈으로 나가도 받아쓰기와 번역은 계속되고(비용 포함), 끝나면 목록에 저장됩니다. 멈추려면 취소한 뒤 '받아쓰기 중단'을 누르세요.",
        confirmText: '나가기',
        danger: false,
        onConfirm: doHome,
      });
    } else {
      doHome();
    }
  };

  // 휴대폰 '뒤로': 맨 위 창·팝오버 → 고치기 → 대본(첫 화면으로) 순서로 하나씩 닫는다. 첫 화면에서는 앱을 나간다.
  useBackButton({ selectMode, inTranscript: files.length > 0, onExitSelect: exitSelectMode, onHome: handleHome });

  // Shared overlays for both Empty and Main states
  const overlays = (
    <>
      {confirmState && (
        <ConfirmModal
          message={confirmState.message}
          confirmText={confirmState.confirmText}
          danger={confirmState.danger}
          onConfirm={() => { confirmState.onConfirm(); setConfirmState(null); }}
          onCancel={() => setConfirmState(null)}
        />
      )}
      {/* 고르는 창이 떠 있는 동안은 숨긴다 — 앞 줄의 '실행취소' 안내가 들은 글의 끝을 가렸다. 닫으면 다시 보인다 */}
      {toastState && !gapPick && !pickNow && (
        <Toast
          key={toastState._k}
          message={toastState.message}
          type={toastState.type}
          action={toastState.action}
          duration={toastState.duration}
          onClose={() => setToastState(null)}
        />
      )}
      {cloudDownload && (
        <div className="fixed bottom-28 left-1/2 -translate-x-1/2 z-[110] flex items-center gap-3 px-5 py-3 bg-slate-900/90 dark:bg-slate-700/95 text-white rounded-2xl shadow-xl backdrop-blur-sm animate-in fade-in slide-in-from-bottom-2 duration-200">
          <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
          <span className="text-sm font-bold whitespace-nowrap">
            영상 받는 중{cloudDownload.percent != null ? ` ${cloudDownload.percent}%` : '...'}
          </span>
        </div>
      )}
      {toolbarPopover?.kind === 'loop' && (
        <LoopPopover
          anchor={toolbarPopover.anchor}
          current={effLoopN}
          onPick={changeLoopGroupSize}
          onClose={closeToolbarPopover}
        />
      )}
      {toolbarPopover?.kind === 'drill' && (
        <DrillPopover
          anchor={toolbarPopover.anchor}
          difficulty={difficulty}
          onPickDifficulty={(v) => {
            if (v === difficulty) return;
            updateField('difficulty', v);
            setDrillView(DRILL_VIEW_START); // 새 문제는 문장만 보이는 단계부터(정답이 먼저 보이지 않게)
          }}
          onNewRound={() => {
            updateField('drillRound', r => r + 1);
            setDrillView(DRILL_VIEW_START);
          }}
          onClose={closeToolbarPopover}
        />
      )}
      {pickNow && (
        <ScriptPickDialog
          key={pickNow.id}
          name={getCacheDisplayName(pickNow.key).replace(/\.[^.]+$/, '')}
          nowRaw={readScript(pickNow.key)}
          keptRaw={pickNow.raw}
          asked={!pickNow.done}
          step={scriptPick.ids.length > 1 ? `${pickAt + 1} / ${scriptPick.ids.length}` : ''}
          busy={scriptPick.busy}
          onDone={finishPick}
        />
      )}
      {showShortcuts && <ShortcutsHelp onClose={() => setShowShortcuts(false)} />}
      {showTrash && (
        <TrashModal
          items={trashItems}
          onRestore={handleTrashRestore}
          onClear={handleTrashClear}
          onClose={() => setShowTrash(false)}
        />
      )}
    </>
  );

  // ─── 비밀 암호 게이트 (동기화 활성화 전 최초 1회) ───
  // 클라우드가 꺼져 있으면 암호가 필요 없으므로 게이트를 건너뛴다
  // (CLOUD_ENABLED=false면 getPassphrase가 항상 ''을 반환해 이 조건이 영원히 참이 된다).
  if (CLOUD_ENABLED && !passphrase) {
    return (
      <PassphraseGate onSubmit={(p) => { persistPassphrase(p); setPassphraseState(p); }} />
    );
  }

  // ─── Empty State ───
  if (files.length === 0) {
    return (
      <>
      <EmptyState
        isDragging={isDragging}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        processFiles={processFiles}
        showSettings={showSettings}
        setShowSettings={setShowSettings}
        config={config}
        updateField={updateField}
        onLockVault={CLOUD_ENABLED ? lockVault : null}
        cacheKeys={cacheKeys}
        loadCache={openTranscript}
        deleteLocal={deleteLocal}
        deleteServer={deleteServer}
        clearLocalCache={clearLocalCache}
        localVideoIds={localVideoIds}
        isFavorite={isFavorite}
        toggleFavorite={toggleFavorite}
        cloudItems={cloudItems}
        cloudStatus={cloudStatus}
        loadCloud={loadCloud}
        notice={(
          <ScriptNotices
            lost={lostScripts()}
            asks={asksHidden ? [] : openAsks}
            onPick={() => showPicks(openAsks)}
            onCloseLost={() => { closeLostScripts(); refreshCacheKeys(); }}
            onCloseAsks={() => setAsksHidden(true)}
          />
        )}
        keptCount={keptAsides.length}
        onShowKept={() => showPicks(keptAsides)}
      />
      {overlays}
      </>
    );
  }

  // ─── Main Workspace ───
  // 높이는 h-dvh(지금 보이는 화면). h-screen(100vh)은 휴대폰에서 '주소창이 숨었을 때' 높이라
  // 주소창이 보이는 동안 앱이 화면보다 길어져 페이지째 밀리고 제목 줄이 위로 사라졌다(2026-10-31).
  return (
    <div
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className="flex flex-col h-dvh bg-[#F8FAFC] dark:bg-slate-900 text-slate-800 dark:text-slate-200 overflow-hidden font-sans animate-in fade-in duration-700 relative"
    >
      {/* Drag Overlay */}
      {isDragging && (
        <div className="absolute inset-0 z-50 bg-indigo-500/10 backdrop-blur-sm flex items-center justify-center p-10 border-4 border-indigo-500 border-dashed m-4 rounded-3xl pointer-events-none">
          <h2 className="text-4xl font-bold text-indigo-600 dark:text-indigo-400">놓으면 파일이 추가됩니다</h2>
        </div>
      )}

      {/* Header */}
      <WorkspaceHeader
        activeFile={activeFile}
        isAnalyzing={isAnalyzing}
        isSwitchingFile={isSwitchingFile}
        paused={stage2Paused.has(activeFileId)}
        findingSpeechEnds={!!activeFileId && speechDetectBusy === activeFileId}
        onHome={handleHome}
        onOpenHistory={() => setShowCacheHistory(true)}
        onOpenSettings={() => setShowSettings(true)}
        onShowShortcuts={() => setShowShortcuts(true)}
        // 툴바를 그릴 수 있을 때만 버튼을 보인다. 선택 모드 중엔 편집 버튼 줄이 툴바 자리라 늘 열려 있다.
        onToggleToolbar={toolbarAvailable && !selectMode ? toggleToolbar : null}
        toolbarOpen={toolbarOpen}
        // 숨긴 채 '화면을 바꾸는' 모드(가리기)가 켜져 있으면 버튼에 점 — '왜 대본이 가려졌지'를 알 수 있게.
        // 대사만은 재생만 바꾸고 화면은 그대로라 뺐다(설정처럼 유지되는 값이라 넣으면 점이 늘 떠 뜻이 없어진다 — 사용자 지적).
        toolbarModesOn={drillMode}
      />

      {/* [자동 업데이트] 새 번들 배포 감지 → 새로고침 안내 (모바일 stale 번들 방지) */}
      {updateReady && (
        <div className="flex-none flex items-center gap-2 px-3 py-1.5 bg-indigo-600 text-white text-xs sm:text-sm">
          <RotateCcw size={14} className="shrink-0" />
          <span className="flex-1 min-w-0 font-medium leading-tight">새 버전이 나왔어요. 새로고침하면 최신 기능이 적용됩니다.</span>
          <button
            onClick={handleUpdateReload}
            className="shrink-0 px-2.5 py-1 rounded-lg bg-white text-indigo-700 font-bold hover:bg-indigo-50 transition-colors"
          >
            새로고침
          </button>
        </div>
      )}

      {/* 저장 실패 — 저장될 때까지 계속 떠 있는다(예전엔 2.5초 안내 한 번뿐이라 다시 열면 사라져 있었다) */}
      {activeFile?.file?.name && unsavedKeys.has(`${activeFile.file.name}_${activeFile.file.size}`) && (
        <div data-banner="unsaved" className="flex-none flex items-center gap-2 px-3 py-1.5 bg-red-50 dark:bg-red-950/40 border-b border-red-200 dark:border-red-800 text-red-800 dark:text-red-200 text-xs sm:text-sm">
          <span className="flex-1 min-w-0 font-medium leading-tight">저장 공간이 꽉 차 최근 변경이 저장되지 않았어요. 목록에서 안 쓰는 대본을 지워 주세요.</span>
          <button
            onClick={() => retryUnsaved()}
            className="shrink-0 px-2.5 py-1 rounded-lg bg-red-500 hover:bg-red-600 text-white dark:bg-red-500/25 dark:hover:bg-red-500/40 dark:text-red-100 dark:border dark:border-red-500/40 font-bold transition-colors"
          >
            다시 저장
          </button>
        </div>
      )}

      {/* 전사를 끝까지 못 받은 대본 — 어디부터 빠졌는지. 닫을 때까지 남는다(다시 열어도). 예전엔 12초 안내가 지나가면 흔적이 없었다 */}
      {activeFile?.incomplete && contentReady && (
        <div data-banner="incomplete" className="flex-none flex items-center gap-2 px-3 py-1.5 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 text-xs sm:text-sm">
          <span className="flex-1 min-w-0 font-medium leading-tight">{formatClock(activeFile.incomplete.at)} 뒤 일부를 못 받았어요. 그 부근 문장을 고르고 '복구'를 눌러 채워 주세요.</span>
          <button
            onClick={() => dismissIncomplete(activeFile.id)}
            className="shrink-0 px-2.5 py-1 rounded-lg border border-amber-300 dark:border-amber-700 font-bold hover:bg-amber-100 dark:hover:bg-amber-900/40 transition-colors"
          >
            닫기
          </button>
        </div>
      )}

      {/* 말소리가 거의 없는 영상 — 받아쓰기가 잡음을 대사로 지어냈을 수 있다(문장 절반 넘게 '두 번 듣기' 딱지) */}
      {noiseWarning.show && !noiseDismissed && contentReady && (
        <div data-banner="noise" className="flex-none flex items-center gap-2 px-3 py-1.5 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 text-xs sm:text-sm">
          <span className="flex-1 min-w-0 font-medium leading-tight">이 영상은 말소리가 거의 없거나 잘못 들었을 수 있어요. ({noiseWarning.total}문장 중 {noiseWarning.marked}개가 두 번 들어 보니 달랐어요)</span>
          <button
            onClick={dismissNoiseNotice}
            className="shrink-0 px-2.5 py-1 rounded-lg border border-amber-300 dark:border-amber-700 font-bold hover:bg-amber-100 dark:hover:bg-amber-900/40 transition-colors"
          >
            닫기
          </button>
        </div>
      )}

      {/* [캐시 버저닝] 옛 규칙으로 분석된 파일 → 최신 규칙으로 재분석 권장 배너 */}
      {isStaleAnalysis && contentReady && !reanalyzing && (
        <div data-banner="stale" className="flex-none flex items-center gap-2 px-3 py-1.5 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 text-xs sm:text-sm">
          <RotateCcw size={14} className="shrink-0" />
          <span className="flex-1 min-w-0 font-medium leading-tight">문장을 뜻 단위로 끊는 방식으로 바뀌었어요. 재분석하면 새 방식으로 보입니다.</span>
          <button
            onClick={confirmReanalyzeAll}
            className="shrink-0 px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-white dark:bg-amber-500/25 dark:hover:bg-amber-500/40 dark:text-amber-100 dark:border dark:border-amber-600 font-bold transition-colors"
          >
            전체 재분석
          </button>
          <button
            onClick={dismissStaleNotice}
            className="shrink-0 px-2.5 py-1 rounded-lg border border-amber-300 dark:border-amber-700 font-bold hover:bg-amber-100 dark:hover:bg-amber-900/40 transition-colors"
          >
            닫기
          </button>
        </div>
      )}

      {/* [재분석 진행] 전체 스피너가 없는 백그라운드 분석(재분석·이어서분석) 중 상단에 진행률 표시 */}
      {stage2Progress?.[activeFileId] && contentReady && (
        <div className="flex-none flex items-center gap-2 px-3 py-1.5 bg-emerald-50 dark:bg-emerald-950/40 border-b border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs sm:text-sm">
          <div className="w-3.5 h-3.5 shrink-0 border-2 border-emerald-300 dark:border-emerald-700 border-t-emerald-600 rounded-full animate-spin" />
          <Stage2ProgressText progress={stage2Progress[activeFileId]} />
        </div>
      )}

      {/* 인터넷이 끊겨 멈춘 분석 — 연결되면 저절로 이어지고 이 띠도 사라진다(useMediaAnalysis#resumePaused) */}
      {stage2Paused.has(activeFileId) && contentReady && (
        <div data-banner="paused" className="flex-none flex items-center gap-2 px-3 py-1.5 bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 text-xs sm:text-sm">
          <Pause size={14} className="shrink-0" />
          <span className="flex-1 min-w-0 font-medium leading-tight">{stage2Paused.get(activeFileId) === 'user' ? '번역 멈춤' : '인터넷이 끊겨 멈춤'} ({transcriptData.filter(d => d.isAnalyzed).length}/{transcriptData.length})</span>
          <button
            onClick={() => resumePaused(activeFileId)}
            className="shrink-0 px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-white dark:bg-amber-500/25 dark:hover:bg-amber-500/40 dark:text-amber-100 dark:border dark:border-amber-600 font-bold transition-colors"
          >
            이어서 하기
          </button>
        </div>
      )}

      {/* Content Area */}
      <div className="flex-1 flex flex-col overflow-hidden relative">
        {activeFile ? (
          <div className="flex flex-col h-full">
            {/* 구간 다시 전사 툴바 */}
            {toolbarAvailable && (toolbarOpen || selectMode) && (
              <div className="shrink-0 border-b border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm">
                <div className="max-w-3xl mx-auto px-3 md:px-6 py-0.5 flex items-center justify-between gap-1.5">
                  {!selectMode ? (
                    <>
                    {/* 보이는 칩은 공부에 쓰는 3개(가리기·묶음·대사만)뿐. 줄바꿈 금지(한 줄 고정) —
                        390px 폭이면 스크롤 없이 들어오고, 더 좁으면 이 줄만 가로 스와이프. */}
                    <div className="flex items-center gap-1 overflow-x-auto min-w-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                      {/* 🙈 가리기 학습 (클로즈): 왼쪽 = 켜기/끄기, 켜져 있으면 오른쪽 = 난이도·새 문제 팝오버.
                          켜진 동안 왼쪽은 눈 아이콘만 — 옆의 난이도 이름이 '가리기 중'을 알려 주고, 그래야 칩이 한 줄에 든다 */}
                      <div className={`shrink-0 h-6 inline-flex items-stretch rounded-lg border overflow-hidden ${drillMode ? 'border-indigo-600' : 'border-indigo-100 dark:border-indigo-900'}`}>
                        <button
                          onClick={() => { setDrillMode(d => !d); setDrillView(DRILL_VIEW_START); }}
                          aria-pressed={drillMode}
                          aria-label={drillMode ? '가리기 끄기' : undefined}
                          className={`${CHIP_BASE} ${drillMode ? 'min-w-8 bg-indigo-600 text-white hover:bg-indigo-700' : 'text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100 dark:hover:bg-indigo-900/50'}`}
                        >
                          <EyeOff className={CHIP_ICON} />{!drillMode && ' 가리기'}
                        </button>
                        {drillMode && (
                          <button
                            onClick={(e) => setToolbarPopover({ kind: 'drill', anchor: anchorOf(e.currentTarget) })}
                            aria-label="가리기 난이도·새 문제"
                            aria-haspopup="dialog"
                            className={`${CHIP_BASE} border-l border-indigo-400 bg-indigo-600 text-white hover:bg-indigo-700`}
                          >
                            {DRILL_LEVELS.find(([v]) => v === difficulty)?.[1] || '초급'}
                            <ChevronDown className={CHIP_ICON} />
                          </button>
                        )}
                      </div>

                      {/* 🔁 묶음 반복: 한 번에 몇 문장을 묶어 반복할지 (1 = 기존 한 문장 반복).
                          탭 → 팝오버에서 −/+·프리셋 */}
                      <button
                        onClick={(e) => setToolbarPopover({ kind: 'loop', anchor: anchorOf(e.currentTarget) })}
                        title="반복을 켰을 때 한 번에 반복할 문장 수 — 탭해서 고르기"
                        aria-label="묶음 문장 수 바로 선택"
                        aria-haspopup="dialog"
                        className={`${CHIP} ${effLoopN > 1
                          ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-slate-500 dark:text-slate-400 hover:bg-amber-100 dark:hover:bg-amber-900/50'
                          : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-700'}`}
                      >
                        <Repeat className={`${CHIP_ICON} ${effLoopN > 1 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400 dark:text-slate-500'}`} />
                        묶음
                        <span className={`font-black tabular-nums ${effLoopN > 1 ? 'text-amber-700 dark:text-amber-300' : 'text-slate-600 dark:text-slate-300'}`}>{effLoopN}</span>
                      </button>

                      {/* 🎧 대사만 재생: 반복 시 대사 끝~다음 대사 사이 긴 배경음악/무음 건너뛰기.
                          감지 데이터가 없으면 탭 = 감지 실행(확인창), 있으면 탭 = 켜기/끄기 */}
                      <button
                        onClick={handleSpeechOnlyChip}
                        disabled={speechDetectBusy === activeFileId}
                        aria-pressed={!!(config.speechOnlyEnabled && hasSpeechEnds)}
                        title={speechDetectBusy === activeFileId
                          ? '대사 구간 감지 중...'
                          : !hasSpeechEnds
                            ? '대사 구간을 감지하면, 재생 중 대사 사이 배경음악·무음을 건너뜁니다 (오디오 1회 전송)'
                            : config.speechOnlyEnabled
                              ? '대사만 재생 켜짐 — 탭하면 끄기'
                              : '재생·반복 중 대사 사이 긴 배경음악·무음 건너뛰기 — 탭하면 켜기'}
                        className={`${CHIP} relative ${config.speechOnlyEnabled && hasSpeechEnds
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : hasSpeechEnds
                            ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 border-emerald-200 dark:border-emerald-800'
                            : 'text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border-slate-200 dark:border-slate-700'}`}
                      >
                        {speechDetectBusy === activeFileId
                          ? <Loader2 className={`${CHIP_ICON} animate-spin`} />
                          : <FastForward className={CHIP_ICON} />} 대사만
                        {/* 미감지 잔여 표시 = 오른쪽 위 점(누르는 자리 아님 — 개수와 재감지는 고치기 줄의 '빠진 대사 N').
                            예전 !N 배지는 칩 안의 두 번째 탭 자리라 엄지로 못 골랐다 */}
                        {hasSpeechEnds && missingSpeechEnds > 0 && speechDetectBusy !== activeFileId && (
                          <span title={`${missingSpeechEnds}개 문장 미감지 — '고치기'에서 그 문장들만 재감지`} className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-amber-500">
                            <span className="sr-only">{missingSpeechEnds}개 문장 미감지</span>
                          </span>
                        )}
                      </button>

                    </div>

                    {/* 고치기: 한 번 탭 = 문장 골라서 고치기(선택 모드). 예전 '⋯' 메뉴는 두 번 눌러야 했다(사용자 2026-11-18).
                        휴지통·빠진 대사 끝 재감지는 고치기 줄 안으로 옮겼다. 스와이프 줄 밖이라 늘 보인다 */}
                    <button
                      onClick={() => setSelectMode(true)}
                      aria-label="문장 골라서 고치기"
                      title="문장 골라서 고치기 — 전사·분석·대사 끝·복구·자르기·삭제·휴지통"
                      className={`${CHIP} ${drillMode ? 'min-w-8' : ''} text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border-slate-200 dark:border-slate-700`}
                    >
                      {/* 가리기 중엔 아이콘만 — 327px에서 칩 줄이 넘치지 않게.
                          가리기 칩이 켜진 동안 눈 아이콘만 남기는 것과 같은 규칙 */}
                      <Wand2 className={CHIP_ICON} />{!drillMode && ' 고치기'}
                    </button>
                    </>
                  ) : (
                    <>
                    <div className="flex-1 min-w-0 flex flex-col gap-1">
                      {/* 윗줄 = 상태, 아랫줄 = 고른 문장에 할 일(삭제는 실행취소·휴지통이 있어 같이 둔다). 버튼 자리는 고정이고, 지금 못 쓰는 버튼은 흐리게만 한다.
                          색은 회색 하나, 삭제 글자만 빨강(예전엔 6색이라 난잡했다 — 사용자 2026-11-18). 327px에 맞추려고 아이콘은 뺐다.
                          버튼이 더 늘면 스크롤 말고 윗줄 빈자리 → '⋯' 메뉴 순서로 넣는다 */}
                      <div className="flex items-center gap-1">
                        <button
                          onClick={exitSelectMode}
                          aria-label="선택 취소"
                          title="선택 취소"
                          className={`${SEL_BASE} w-7 text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 transition-colors`}
                        >
                          <X size={14} />
                        </button>
                        {/* 줄어드는 건 이 글자뿐 — 휴지통·빠진 대사 숫자가 커져도 버튼은 안 밀린다 */}
                        <span className="flex-1 min-w-0 truncate text-xs font-bold text-slate-600 dark:text-slate-300 tabular-nums">
                          {selectedIdxs.size > 0 ? `${selectedIdxs.size}개 선택` : '문장 선택'}
                        </span>
                        {/* 있을 때만(문장을 고르기 전에만): 휴지통(지운 문장 되살리기)·빠진 대사 끝 재감지 */}
                        {selectRowExtras({ trashCount: trashItems.length, missingSpeechEnds, speechBusy: !!speechDetectBusy, selectedCount: selectedIdxs.size }).map((it) => (
                          <button
                            key={it.id}
                            onClick={it.id === 'trash' ? () => setShowTrash(true) : handleDetectMissing}
                            title={it.title}
                            className={SEL_PLAIN}
                          >
                            {it.label}
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={confirmRetranscribe}
                          disabled={selectedIdxs.size === 0}
                          title="해당 구간 오디오를 다시 들어 받아쓰기부터 새로 (분석도 자동)"
                          className={SEL_PLAIN}
                        >
                          전사
                        </button>
                        <button
                          onClick={confirmReanalyze}
                          disabled={selectedIdxs.size === 0}
                          title="받아쓴 문장과 시각은 그대로 두고 번역·분석만 다시"
                          className={SEL_PLAIN}
                        >
                          분석
                        </button>
                        <button
                          onClick={confirmDetectSpeech}
                          disabled={selectedIdxs.size === 0 || speechDetectBusy === activeFileId}
                          title="선택 문장의 대사가 끝나는 지점만 다시 맞추기 — '대사만 재생'이 안 넘어가는 문장 교정 (글자·분석 그대로)"
                          className={SEL_PLAIN}
                        >
                          대사 끝
                        </button>
                        <button
                          onClick={confirmRecover}
                          disabled={selectedIdxs.size !== 1}
                          title="문장 1개 선택 후 사용 — 그 앞·뒤 이웃 사이 빈칸에서 실수로 지워진 문장 복구 (선택 문장 유지·자동 분석)"
                          className={SEL_PLAIN}
                        >
                          복구
                        </button>
                        <button
                          onClick={confirmSplit}
                          disabled={selectedIdxs.size !== 1}
                          title="문장 1개 선택 후 사용 — 단어 사이를 잘라 앞/뒷부분만 지우거나 두 문장으로 만들기"
                          className={SEL_PLAIN}
                        >
                          자르기
                        </button>
                        <button
                          onClick={confirmDelete}
                          disabled={selectedIdxs.size === 0}
                          title="선택한 문장을 대본에서 삭제 (중복·불필요 정리)"
                          className={SEL_DELETE}
                        >
                          삭제
                        </button>
                      </div>
                    </div>
                    </>
                  )}
                </div>
              </div>
            )}
            <div ref={scrollContainerRef} onScroll={onTranscriptScroll} className="flex-1 w-full overflow-y-auto bg-[#F8FAFC] dark:bg-slate-900" onClick={() => { setShowSpeedMenu(false); }}>
              {/* 한 손 버튼: 설정에서 켰을 때만. 고치기(문장 선택) 중에는 문장을 눌러 골라야 해서 숨긴다 */}
              {config.floatOn && !selectMode && (
                <FloatingTransport transport={transport} xPct={config.floatX} topPct={config.floatTop} alphaPct={config.floatAlpha} areaRef={scrollContainerRef} />
              )}
              {/* PC에서 카드가 1100px까지 늘어나 풀이 한 줄이 90자를 넘었다 → 3xl(768px). 툴바도 같은 폭 */}
              <div className="max-w-3xl mx-auto px-2 md:px-6 pb-32">
                {isAnalyzing || isSwitchingFile ? (
                  <div className="flex flex-col items-center justify-center py-20 space-y-6">
                    <div className="relative w-20 h-20">
                      <div className="absolute inset-0 border-4 border-indigo-100 dark:border-indigo-900 rounded-full"></div>
                      <div className="absolute inset-0 border-4 border-indigo-600 rounded-full border-t-transparent animate-spin"></div>
                    </div>
                    <div className="text-center">
                      <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100 break-all">{activeFile.file.name}</h3>
                      <p className="text-slate-500 dark:text-slate-400">
                        {/* isAnalyzing = 전사(Stage 1) 중. 받은 문장 수는 스트리밍으로 늘어난다 */}
                        {!isAnalyzing
                          ? '대본 여는 중...'
                          : '받아쓰는 중…'
                        }
                      </p>
                      {isAnalyzing && transcriptData.length > 0 && (
                        <p className="mt-1 text-sm font-bold text-slate-700 dark:text-slate-300 tabular-nums">{transcribeProgress(transcriptData, activeFile.mediaDuration)}</p>
                      )}
                      {isAnalyzing && screenKeptOn && (
                        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">받아쓰는 동안 화면이 꺼지지 않아요</p>
                      )}
                    </div>
                    {isAnalyzing && (
                      <button
                        onClick={() => cancelStage1(activeFile.id)}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-600 dark:hover:text-red-400 hover:border-red-200 dark:hover:border-red-800 transition-all"
                      >
                        <X size={16} /> 받아쓰기 중단
                      </button>
                    )}
                  </div>
                ) : activeFile.error ? (
                  // 사유별 한국어 한 줄 + 맞는 버튼(utils/failureNotice). 원문은 '자세히'에 접어 둔다 —
                  // 예전엔 영어 제목 + SDK 원문 그대로라 비개발자가 뭘 해야 할지 알 수 없었다(점검 P0).
                  (() => {
                    const n = stage1FailureNotice(activeFile.error);
                    const retryBtn = (primary) => (
                      <button
                        onClick={() => retryAnalysis(activeFile.id)}
                        className={primary
                          ? 'inline-flex items-center gap-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl transition-all shadow-md shadow-indigo-100 dark:shadow-black/40'
                          : 'inline-flex items-center gap-2 px-4 py-2.5 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 transition-all'}
                      >
                        <RotateCcw size={16} /> 다시 시도
                      </button>
                    );
                    return (
                      <div className="max-w-xl mx-auto p-6 bg-red-50 dark:bg-red-950/40 rounded-2xl border border-red-100 dark:border-red-900 text-center">
                        <AlertCircle size={32} className="mx-auto mb-3 text-red-500 dark:text-red-400" />
                        <h3 className="font-bold text-lg mb-1 text-red-700 dark:text-red-300">{n.title}</h3>
                        {n.detail && <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">{n.detail}</p>}
                        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                          {n.action === 'settings' ? (
                            <>
                              <button
                                onClick={() => setShowSettings(true)}
                                className="inline-flex items-center gap-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl transition-all shadow-md shadow-indigo-100 dark:shadow-black/40"
                              >
                                <SettingsIcon size={16} /> 설정 열기
                              </button>
                              {retryBtn(false)}
                            </>
                          ) : retryBtn(true)}
                        </div>
                        {n.raw && n.raw !== n.title && (
                          <details className="mt-4 text-left">
                            <summary className="cursor-pointer text-xs font-bold text-slate-500 dark:text-slate-400 select-none">자세히 (컴퓨터가 보낸 원문)</summary>
                            <pre className="mt-2 p-2 rounded-lg bg-white/70 dark:bg-slate-900/60 text-[11px] leading-snug text-slate-600 dark:text-slate-400 whitespace-pre-wrap break-all">{n.raw}</pre>
                          </details>
                        )}
                      </div>
                    );
                  })()
                ) : transcriptData.length === 0 ? (
                  <div className="text-center py-20 text-slate-500 dark:text-slate-400">
                    <p className="font-bold">받아쓴 문장이 없어요</p>
                    <p className="text-sm mt-1">이 파일에서 말소리를 찾지 못했어요. 다른 파일로 해 보세요.</p>
                  </div>
                ) : (
                  <div key={activeFileId} className="space-y-1 min-h-[200px] relative">
                    <ErrorBoundary>
                      {transcriptData.map((item, idx) => {
                        const isActive = idx === activeSentenceIdx;
                        const compositeKey = `${activeFileId}-${idx}-${item.seconds}`;
                        return (
                          <Fragment key={compositeKey}>
                          {gapNotesAt.get(idx)?.map(gapNoteLine)}
                          <TranscriptItem
                            item={item}
                            idx={idx}
                            isActive={isActive}
                            manualScrollNonce={isActive ? manualScrollNonce : 0}
                            seekTo={seekTo}
                            jumpToSentence={tapSentence}
                            isLooping={isActive && isGlobalLoopActive}
                            isGlobalLooping={isGlobalLoopActive}
                            showAnalysis={showAnalysis}
                            showBreakdown={showBreakdown}
                            toggleGlobalAnalysis={toggleGlobalAnalysis}
                            selectMode={selectMode}
                            isSelected={selectedIdxs.has(idx)}
                            onToggleSelect={toggleSelectIdx}
                            onRetryAnalysis={handleRetryOne}
                            onCoverageRetry={handleCoverageRetry}
                            onRetranscribe={handleRetranscribeOne}
                            speechEndMissing={speechDetectBusy !== activeFileId && speechEndMissingIdxs.has(idx)}
                            onSpeechEndFix={handleSpeechEndFix}
                            drillMode={drillMode}
                            difficulty={difficulty}
                            drillRound={drillRound}
                            inLoopGroup={!!loopGroup && idx >= loopGroup.start && idx <= loopGroup.end}
                            groupLoopOn={!!loopGroup}
                            onCopyFail={handleCopyFail}
                            analysisPaused={stage2Paused.has(activeFileId)}
                          />
                          </Fragment>
                        );
                      })}
                      {gapNotesAt.get(transcriptData.length)?.map(gapNoteLine)}
                    </ErrorBoundary>
                  </div>
                )}
              </div>
            </div>

            {/* Bottom Player Controls */}
            <PlayerControls
              transport={transport}
              attachVideo={attachVideo}
              mediaUrl={mediaUrl}
              currentTime={currentTime}
              duration={duration}
              playbackRate={playbackRate}
              showSpeedMenu={showSpeedMenu}
              seekTo={seekTo}
              handleRateChange={handleRateChange}
              setShowSpeedMenu={setShowSpeedMenu}
              processFiles={connectMedia}
              onMediaError={handleMediaError}
            />
          </div>
        ) : (
          <NoActiveFile
            stage1Model={stage1Model}
            stage2Model={stage2Model}
            onOpenSettings={() => setShowSettings(true)}
            onOpenHistory={() => setShowCacheHistory(true)}
          />
        )}
      </div>

      {/* Settings Modal */}
      {showSettings && (
        <SettingsModal
          config={config}
          updateField={updateField}
          onLockVault={CLOUD_ENABLED ? lockVault : null}
          onClose={() => setShowSettings(false)}
        />
      )}

      {/* Cache History Modal */}
      {showCacheHistory && (
        <CacheHistoryModal
          cacheKeys={cacheKeys}
          files={files}
          runningKeys={new Set(files.filter(f => f.file?.name && (f.isAnalyzing || stage2ActiveRef.current.get(f.id))).map(f => `${f.file.name}_${f.file.size}`))}
          activeFile={activeFile}
          activeFileId={activeFileId}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          loadCache={openTranscript}
          processFiles={processFiles}
          removeFile={removeFile}
          setActiveFileId={setActiveFileId}
          cloudItems={cloudItems}
          loadCloud={loadCloud}
          deleteLocal={deleteLocal}
          deleteServer={deleteServer}
          clearLocalCache={clearLocalCache}
          localVideoIds={localVideoIds}
          isFavorite={isFavorite}
          toggleFavorite={toggleFavorite}
          onClose={() => setShowCacheHistory(false)}
        />
      )}

      {editDialog?.kind === 'retranscribe' && activeFile?.id === editDialog.fileId && (
        <RetranscribeDialog
          data={activeFile.data}
          selectedIdxs={editDialog.idxs}
          duration={duration}
          mediaUrl={mediaUrl}
          playbackRate={playbackRate}
          onPausePlayer={pauseMainPlayer}
          onSentenceMode={() => { retranscribeSentences(editDialog.fileId, [...editDialog.idxs]); setEditDialog(null); exitSelectMode(); }}
          onRangeMode={(start, end) => { retranscribeRange(editDialog.fileId, start, end); setEditDialog(null); exitSelectMode(); }}
          onClose={() => setEditDialog(null)}
        />
      )}
      {retxChoice && (
        <RetranscribeChoiceDialog
          items={retxChoice.items}
          mediaUrl={activeFile?.id === retxChoice.fileId ? mediaUrl : null}
          playbackRate={playbackRate}
          onPausePlayer={pauseMainPlayer}
          onDone={(picks) => { retxChoice.resolve(picks); setRetxChoice(null); }}
        />
      )}
      {gapPick && activeFile?.id === gapPick.fileId && (
        <GapChoiceDialog
          oldLines={gapPick.oldLines}
          newLines={gapPick.newLines}
          preview={gapPreview}
          sound={{ ...gapSound(gapPick.hear), name: gapPick.note.start }}
          onDone={(pick) => { gapPick.resolve(pick); setGapPick(null); }}
        />
      )}
      {editDialog?.kind === 'split' && activeFile?.id === editDialog.fileId && activeFile.data[editDialog.idx] && (
        <SplitDialog
          data={activeFile.data}
          idx={editDialog.idx}
          duration={duration}
          mediaUrl={mediaUrl}
          playbackRate={playbackRate}
          onPausePlayer={pauseMainPlayer}
          onApply={(opts) => { splitSentence(editDialog.fileId, editDialog.idx, opts); setEditDialog(null); exitSelectMode(); }}
          onClose={() => setEditDialog(null)}
        />
      )}
      {editDialog?.kind === 'speechEnd' && activeFile?.id === editDialog.fileId && activeFile.data[editDialog.idx] && (
        <SpeechEndDialog
          data={activeFile.data}
          idx={editDialog.idx}
          duration={duration}
          mediaUrl={mediaUrl}
          playbackRate={playbackRate}
          onPausePlayer={pauseMainPlayer}
          onDetect={() => { detectSpeechEndsForFile(editDialog.fileId, { indices: [editDialog.idx] }); setEditDialog(null); exitSelectMode(); }}
          onApply={(se) => { setSpeechEndManual(editDialog.fileId, editDialog.idx, se); setEditDialog(null); exitSelectMode(); }}
          onClose={() => setEditDialog(null)}
        />
      )}

      {overlays}
    </div>
  );
};

export default App;

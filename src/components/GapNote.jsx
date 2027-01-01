import { X, Play, Square } from 'lucide-react';
import { gapRangeText, gapCost, restoreCost } from '../services/gapRelisten';

// 대본에서 글이 1분 넘게 빈 자리에 놓는 얇은 한 줄(services/gapRelisten).
//   'over'(다시 듣는 한도를 넘음)·'fail'(다시 듣기 실패) → 주황: 말이 빠졌을 수 있으니 직접 들어 봐야 한다
//     'over'는 아직 안 들은 곳이라 [마저 듣기] 단추가 있다(길이와 어림값을 누르기 전에 보인다). 누른 곳만 듣는다
//   'moved'(들린 말이 대본의 다른 시각에 이미 있음)     → 주황: 글은 있는데 시각이 어긋났다
//   'maybe'('두 번 듣기'의 둘째 글에만 있는 말)         → 주황: 이 근처에 빠진 말이 있을 수 있다(대본에는 안 넣었다)
//     글을 누르면 그 자리의 소리만 난다(돈 안 듦). [복구]를 눌러야 다시 듣고, 들은 글은 창에서 보고 고른다 — 줄 전체를 단추로 만들지 않는다(잘못 눌러 요금이 나가지 않게)
//   'none'(다시 들었는데 말이 없음)                     → 흐린 글: 음악 등, 빠진 것이 아니다
const ACT = 'shrink-0 px-1.5 py-0.5 rounded font-bold leading-tight bg-amber-200/70 dark:bg-amber-500/25 hover:bg-amber-200 dark:hover:bg-amber-500/30';

export default function GapNote({ note, busy = false, playing = false, onListen, onPlay, onClose }) {
    const missed = note.why !== 'none';
    const cost = gapCost(note);
    return (
        <div
            data-gap={note.why}
            className={`flex items-center gap-2 px-3 py-0.5 rounded-lg text-xs ${missed
                ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200'
                : 'text-slate-400 dark:text-slate-500'}`}
        >
            {note.why === 'maybe' ? (
                <button type="button" data-gap-play onClick={onPlay} aria-label={`${gapRangeText(note)} 소리 ${playing ? '멈추기' : '듣기'}`} className="flex-1 min-w-0 flex items-center gap-1.5 text-left leading-tight rounded hover:bg-slate-500/10">
                    {playing ? <Square size={10} className="shrink-0 fill-current" /> : <Play size={10} className="shrink-0 fill-current" />}
                    <span className="min-w-0"><b>이 근처에 빠진 말이 있을 수 있어요</b> <span className="tabular-nums whitespace-nowrap">{gapRangeText(note)}</span></span>
                </button>
            ) : <span className="flex-1 min-w-0 leading-tight">
                {note.why === 'moved' ? <b>이 부분의 글은 다른 시각에 적혀 있어요</b> : missed ? <b>이 부분은 확인 못 했어요</b> : '(글 없음)'} <span className="tabular-nums">{gapRangeText(note)}</span>
            </span>}
            {(note.why === 'over' || note.why === 'maybe') && (busy
                ? <span data-gap-busy className="shrink-0 font-bold animate-pulse">듣는 중…</span>
                : note.why === 'maybe' ? (
                    <button type="button" data-gap-restore onClick={onListen} className={ACT}>
                        복구 <span className="font-normal tabular-nums">약 {restoreCost(note)}원</span>
                    </button>
                ) : (
                    <button type="button" data-gap-listen onClick={onListen} className={ACT}>
                        마저 듣기 <span className="font-normal tabular-nums">{cost.min}분·약 {cost.won}원</span>
                    </button>
                ))}
            <button type="button" onClick={onClose} aria-label={`${gapRangeText(note)} 표시 닫기`} disabled={busy} className="shrink-0 p-1 rounded disabled:opacity-30 hover:bg-slate-500/10">
                <X size={12} />
            </button>
        </div>
    );
}

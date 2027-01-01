import { X } from 'lucide-react';
import { gapRangeText } from '../services/gapRelisten';

// 대본에서 글이 1분 넘게 빈 자리에 놓는 얇은 한 줄(services/gapRelisten).
//   'over'(다시 듣는 한도를 넘음)·'fail'(다시 듣기 실패) → 주황: 말이 빠졌을 수 있으니 직접 들어 봐야 한다
//   'moved'(들린 말이 대본의 다른 시각에 이미 있음)     → 주황: 글은 있는데 시각이 어긋났다
//   'none'(다시 들었는데 말이 없음)                     → 흐린 글: 음악 등, 빠진 것이 아니다
export default function GapNote({ note, onClose }) {
    const missed = note.why !== 'none';
    return (
        <div
            data-gap={note.why}
            className={`flex items-center gap-2 px-3 py-0.5 rounded-lg text-xs ${missed
                ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200'
                : 'text-slate-400 dark:text-slate-500'}`}
        >
            <span className="flex-1 min-w-0 leading-tight">
                {note.why === 'moved' ? <b>이 부분의 글은 다른 시각에 적혀 있어요</b> : missed ? <b>이 부분은 확인 못 했어요</b> : '(글 없음)'} <span className="tabular-nums">{gapRangeText(note)}</span>
            </span>
            <button type="button" onClick={onClose} aria-label={`${gapRangeText(note)} 표시 닫기`} className="shrink-0 p-1 rounded hover:bg-slate-500/10">
                <X size={12} />
            </button>
        </div>
    );
}

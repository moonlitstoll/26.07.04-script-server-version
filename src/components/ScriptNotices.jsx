import { getCacheDisplayName } from '../utils/cacheStatus';

// 첫 화면 위쪽의 저장 칸 안내 두 가지(utils/scriptStore). 둘 다 닫을 수 있다.
//  lost: 새 칸이 비워져 없어진 대본 — 닫을 때까지 켤 때마다 보인다
//  asks: 두 곳에서 따로 고친 대본 — 닫으면 이번에만 숨고, 고를 때까지 켤 때마다 다시 묻는다
const title = (name) => name.replace(/\.[^.]+$/, '');
const BOX = 'rounded-2xl border px-4 py-3 text-left bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 space-y-1.5';
const QUIET_BTN = 'px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 text-xs font-bold hover:bg-amber-100 dark:hover:bg-amber-900/40 transition-colors';
const Names = ({ names }) => (
    <ul className="max-h-28 overflow-y-auto text-xs leading-snug list-disc pl-4 space-y-0.5">
        {names.map((n, i) => <li key={i} className="break-words">{title(n)}</li>)}
    </ul>
);

export default function ScriptNotices({ lost, asks, onPick, onCloseLost, onCloseAsks }) {
    const askKeys = [...new Set(asks.map(a => a.key))];
    return (
        <>
            {lost && (
                <div data-banner="script-lost" role="alert" className={BOX}>
                    <p className="text-sm font-bold leading-snug">{lost.left > 0 ? '저장된 대본이 비워져 예전 것만 보여요.' : '저장된 대본이 비워졌어요.'}</p>
                    {lost.gone.length > 0 && (
                        <>
                            <p className="text-xs font-bold">없어진 대본 {lost.gone.length}개 — 영상을 다시 올려 받아써야 해요</p>
                            <Names names={lost.gone} />
                        </>
                    )}
                    {lost.back.length > 0 && (
                        <>
                            <p className="text-xs font-bold">예전 글로 돌아간 대본 {lost.back.length}개 — 그 뒤에 고친 내용은 없어졌어요</p>
                            <Names names={lost.back} />
                        </>
                    )}
                    <div className="flex justify-end"><button type="button" onClick={onCloseLost} className={QUIET_BTN}>닫기</button></div>
                </div>
            )}
            {askKeys.length > 0 && (
                <div data-banner="script-ask" role="status" className={BOX}>
                    <p className="text-sm font-bold leading-snug">따로 고친 글이 있는 대본이 {askKeys.length}개 있어요. 어느 글을 쓸지 골라 주세요.</p>
                    <Names names={askKeys.map(getCacheDisplayName)} />
                    <div className="flex justify-end gap-2">
                        <button type="button" onClick={onCloseAsks} className={QUIET_BTN}>나중에</button>
                        <button type="button" onClick={onPick} className="px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-600 text-white dark:bg-amber-500/25 dark:hover:bg-amber-500/40 dark:text-amber-100 dark:border dark:border-amber-600 transition-colors">고르기</button>
                    </div>
                </div>
            )}
        </>
    );
}

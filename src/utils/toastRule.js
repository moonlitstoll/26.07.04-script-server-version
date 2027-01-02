// 안내(토스트) 자리는 하나. 떠 있는 안내(prev)와 새 안내(next) 가운데 무엇을 보일지.
// - 단추(실행취소)가 달린 안내는 보통 안내에 밀리지 않는다. 오류 안내와, 방금 누른 단추의 답(answer)에만 밀린다.
// - hold = 지금 안 누르면 되돌릴 길이 없는 안내(휴지통에 못 남김). 오류에도 안 밀리고, 밀린 안내(가장 나중 것)는 닫힌 뒤에 보인다(prev.next).
export function nextToast(prev, next) {
    if (!next || next.action || next.answer) return next;
    if (prev?.hold) return { ...prev, next };
    return prev?.action && next.type !== 'error' ? prev : next;
}

// 문장 복사 (2026-12-08 사용자 결정): 카드 머리 줄 오른쪽 끝 아이콘 → 그 카드의 문장만.
// 시각·화자는 빼고, 한 카드에 문장이 둘이면 한 줄로 붙인다. 숫자 괄호(hai(2))는 화면 그대로 둔다 —
// 괄호를 지우는 규칙은 lít(L) 같은 것까지 잘못 지울 수 있다. 번역 복사는 만들지 않았다.
export const sentenceCopyText = (item) => String(item?.text ?? '').replace(/\s+/g, ' ').trim();

// 클립보드에 넣고 성공 여부를 돌려준다. 클립보드 API가 없거나 거절되면(오래된 브라우저·권한) 숨긴 글 칸 복사로 한 번 더.
// env는 시험용(가짜 navigator·document를 넣는다).
export async function copyToClipboard(text, env = globalThis) {
    if (!text) return false;
    try {
        if (env.navigator?.clipboard?.writeText) {
            await env.navigator.clipboard.writeText(text);
            return true;
        }
    } catch { /* 아래 방식으로 */ }
    const doc = env.document;
    if (!doc?.body) return false;
    const ta = doc.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.opacity = '0';
    doc.body.appendChild(ta);
    try {
        ta.select();
        return !!doc.execCommand?.('copy');
    } catch {
        return false;
    } finally {
        ta.remove();
    }
}

// 대본별 '마지막으로 보던 문장' 위치를 이 기기 localStorage에 저장/복원한다. (기기 로컬 전용)
// 식별자는 앱 전반과 동일하게 "{이름}_{크기}" (재생성되는 런타임 file.id가 아님).

const KEY = 'miniapp_last_pos';

const loadAll = () => {
    try { return JSON.parse(localStorage.getItem(KEY)) || {}; }
    catch { return {}; }
};
const writeAll = (m) => {
    try { localStorage.setItem(KEY, JSON.stringify(m)); } catch { /* quota 초과 무시 */ }
};

const idOf = (name, size) => `${name}_${size}`;

// { idx, seconds } 반환 (없으면 null)
export const getLastPos = (name, size) => {
    if (!name) return null;
    const v = loadAll()[idOf(name, size)];
    return v && typeof v.idx === 'number' ? v : null;
};

export const setLastPos = (name, size, idx, seconds) => {
    if (!name || idx == null || idx < 0) return;
    const all = loadAll();
    const key = idOf(name, size);
    const cur = all[key];
    if (cur && cur.idx === idx) return; // 같은 위치면 불필요한 쓰기 생략
    all[key] = { idx, seconds };
    writeAll(all);
};

// 대본별 '마지막으로 하이라이트된(듣던) 문장'. 다른 대본으로 넘어가거나 목록에서 다시 열 때 이 문장부터 듣는다
// (2026-12-13 사용자 결정 — utils/repeatMode.startLineFor). 위의 '보던 자리'(스크롤 맨 위 문장)와 따로 둔다:
// 스크롤만 하고 듣지 않은 자리로 재생 커서가 옮겨지지 않게.
const LINE_KEY = 'miniapp_last_line';

const loadLines = () => {
    try { return JSON.parse(localStorage.getItem(LINE_KEY)) || {}; }
    catch { return {}; }
};

// { idx, seconds } 반환 (없으면 null)
export const getLastLine = (name, size) => {
    if (!name) return null;
    const v = loadLines()[idOf(name, size)];
    return v && typeof v.idx === 'number' ? v : null;
};

export const setLastLine = (name, size, idx, seconds) => {
    if (!name || idx == null || idx < 0) return;
    const all = loadLines();
    const key = idOf(name, size);
    const cur = all[key];
    if (cur && cur.idx === idx) return;
    all[key] = { idx, seconds };
    try { localStorage.setItem(LINE_KEY, JSON.stringify(all)); } catch { /* quota 초과 무시 */ }
};

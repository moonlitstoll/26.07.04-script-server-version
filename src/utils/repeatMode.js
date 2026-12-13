// 반복 다섯 가지와 '다음·앞 대본' 고르기 (2026-12-13 사용자 결정 — 롤플레이 앱과 같은 방식).
//
//   all    전체      대본 끝까지 들으면(또는 마지막 문장에서 ⏭) 목록 바로 아래 대본으로. 마지막 뒤는 첫 대본.
//   fav    즐겨찾기  같은 규칙을 별 단 대본끼리만(목록의 즐겨찾기 순서). 0개면 '이 대본'처럼, 1개면 그 대본만 돈다.
//   script 이 대본    끝에서 같은 대본 처음으로(예전 '반복 끔').
//   line   한 문장    예전 '문장 반복'(묶음 수 1).
//   group  묶음      예전 '묶음 반복'(묶음 수 2 이상). 지금 동작 그대로.
//
// 반복 단추는 넓은 것에서 좁은 것으로 돈다: 전체 → 즐겨찾기 → 이 대본 → 한 문장 → 묶음 → 전체.
// 다음·앞 대본을 고르는 곳(대본 끝, ⏮⏭, 길게 누르기, 잠금 화면)은 모두 이 파일의 함수를 쓴다 — 서로 어긋나지 않게.

export const REPEAT_MODES = ['all', 'fav', 'script', 'line', 'group'];
export const DEFAULT_REPEAT_MODE = 'script';

export const REPEAT_LABEL = { all: '전체', fav: '즐겨찾기', script: '이 대본', line: '1문장', group: '묶음' };
export const REPEAT_NOTICE = {
    all: '전체 대본을 이어서 반복해요',
    fav: '즐겨찾기한 대본만 이어서 반복해요',
    script: '이 대본만 반복해요',
    line: '한 문장만 반복해요',
    group: '묶음으로 반복해요',
};
export const NO_FAVORITES_NOTICE = '즐겨찾기한 대본이 없어서 이 대본만 반복해요';

export const nextRepeatMode = (mode) => REPEAT_MODES[(REPEAT_MODES.indexOf(mode) + 1) % REPEAT_MODES.length];

/** 문장(한 문장·묶음)을 되감는 반복인가 — 재생 엔진의 '문장 반복' 경로. */
export const isLoopMode = (mode) => mode === 'line' || mode === 'group';

/** 대본 끝에서 다른 대본으로 넘어가는가(전체·즐겨찾기). */
export const playsOn = (mode) => mode === 'all' || mode === 'fav';

/** 묶음 반복일 때 엔진에 넘길 문장 수. 묶음은 2 이상, 그 밖에는 1(한 문장 반복이거나 반복 경로를 안 탐). */
export const loopSizeFor = (mode, groupSize) => {
    if (mode !== 'group') return 1;
    const n = Math.trunc(Number(groupSize));
    return Number.isFinite(n) && n >= 2 ? Math.min(n, 20) : 2;
};

/**
 * 저장된 반복 방식을 읽는다. 새 값이 없으면 예전 값(반복 켜짐 + 묶음 수)에서 옮긴다:
 * 반복 꺼짐 → 이 대본, 켜짐 + 1문장 → 한 문장, 켜짐 + 2문장 이상 → 묶음. 아무것도 없으면 이 대본.
 * @param {string|null} saved      miniapp_repeat_mode
 * @param {string|null} oldActive  miniapp_loop_active ('true'|'false'|null)
 * @param {number} groupSize       miniapp_loop_group_size (이미 정리된 값)
 */
export const readRepeatMode = (saved, oldActive, groupSize) => {
    if (REPEAT_MODES.includes(saved)) return saved;
    if (oldActive === 'true') return Number(groupSize) > 1 ? 'group' : 'line';
    return DEFAULT_REPEAT_MODE;
};

/**
 * 즐겨찾기 모드인데 별 단 대본이 하나도 없으면 '이 대본'처럼 동작한다.
 * @param {string} mode
 * @param {number} favCount  목록에 있는 즐겨찾기 대본 수
 */
export const effectiveRepeatMode = (mode, favCount) => (mode === 'fav' && !(favCount > 0) ? 'script' : mode);

/**
 * 대본 목록 화면과 같은 순서: 즐겨찾기 묶음이 위, 나머지가 아래, 각 묶음 안은 최근에 연 순서.
 * (EmptyState·기록 창이 쓰는 규칙과 같다 — recentOpen.sortByRecent는 기록이 같으면 원래 순서 유지)
 * @param {string[]} ids        대본 식별자("{이름}_{크기}")
 * @param {(id:string)=>boolean} isFav
 * @param {Record<string,number>} recent  readRecent() 결과
 */
export const orderScripts = (ids, isFav, recent = {}) => {
    const at = (id) => recent[id] || 0;
    const byRecent = (list) => [...list].sort((a, b) => at(b) - at(a));
    return [...byRecent(ids.filter(id => isFav(id))), ...byRecent(ids.filter(id => !isFav(id)))];
};

/**
 * 넘겨 다닐 목록. 순서는 대본을 목록에서 고른 순간의 순서(snapshot)를 지킨다 — 대본을 열면 그 대본이 목록 맨 위로
 * 올라가므로(최근 연 순서), 매번 지금 순서로 세면 '바로 아래'가 계속 바뀐다. snapshot에 없는 대본(그 뒤에 새로 생김)은
 * 지금 순서대로 뒤에 붙이고, 지워진 대본은 뺀다.
 * @param {string} mode         반복 방식(effectiveRepeatMode를 거친 값)
 * @param {string[]|null} snapshot
 * @param {string[]} current    지금 목록 순서(orderScripts)
 * @param {(id:string)=>boolean} isFav
 */
export const playlistFor = (mode, snapshot, current, isFav) => {
    const exists = new Set(current);
    const base = Array.isArray(snapshot) ? snapshot.filter(id => exists.has(id)) : [];
    const seen = new Set(base);
    const list = [...base, ...current.filter(id => !seen.has(id))];
    return mode === 'fav' ? list.filter(id => isFav(id)) : list;
};

/**
 * 지금 대본에서 step(+1 다음 / -1 앞)만큼 떨어진 대본. 끝에서는 반대쪽 끝으로 돈다.
 * 지금 대본은 돌려주지 않는다: null = 갈 다른 대본이 없음(목록에 하나뿐이거나 비었음).
 * 지금 대본이 목록에 없으면(즐겨찾기 모드인데 별이 없는 대본 등) 다음은 첫 대본, 앞은 마지막 대본.
 */
export const neighborScript = (list, currentId, step) => {
    const n = Array.isArray(list) ? list.length : 0;
    const at = n ? list.indexOf(currentId) : -1;
    for (let k = 1; k <= n; k++) {
        const i = at < 0 ? (step > 0 ? k - 1 : n - k) : (((at + step * k) % n) + n) % n;
        if (list[i] !== currentId) return list[i];
    }
    return null;
};

/**
 * 다른 대본을 열 때 어느 문장부터 들을지: 마지막으로 하이라이트된 문장부터.
 * 단 그 대본을 끝까지 들었으면(마지막 문장에서 끝났으면) 첫 문장부터.
 * @param {{idx:number}|null} last  기억해 둔 마지막 문장
 * @param {number} length           대본 문장 수
 * @returns {number|null}  문장 번호. 기억이 없거나 대본이 비었으면 null(예전 방식으로 연다)
 */
export const startLineFor = (last, length) => {
    if (!(length > 0) || !last || !Number.isInteger(last.idx) || last.idx < 0) return null;
    return last.idx >= length - 1 ? 0 : last.idx;
};

/** 같은 시각을 공유하는 형제 문장까지 한 칸으로 볼 때, 이 문장이 대본의 첫 칸인가. */
export const isFirstStop = (data, cur) => Array.isArray(data) && data.length > 0 && cur >= 0 && cur < data.length
    && data[cur].seconds <= data[0].seconds;

/** 이 문장이 대본의 마지막 칸인가(뒤에 더 늦게 시작하는 문장이 없다). */
export const isLastStop = (data, cur) => {
    if (!Array.isArray(data) || cur < 0 || cur >= data.length) return false;
    for (let i = cur + 1; i < data.length; i++) if (data[i].seconds > data[cur].seconds) return false;
    return true;
};

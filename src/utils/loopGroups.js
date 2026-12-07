// 묶음 반복(N문장 반복)의 묶음 경계를 만든다.
//
// 방식: '앵커 슬라이딩'. 묶음 = [앵커 문장, 앵커+N-1]. 어느 문장을 누르든
// 그 문장부터 N개가 반복되므로, "막힌 문장부터 연습"이라는 쉐도잉 흐름과 맞는다.
// 대본 끝에서 N개가 안 남으면 남은 만큼만 묶는다(처음으로 감아 이어붙이지 않음 —
// 반복 엔진은 연속 시간 구간 하나를 돌리는 구조라 끝↔처음을 붙일 수 없다).
//
// 형제 문장 블록은 절대 쪼개지 않는다:
//   여러 문장이 같은 seconds를 공유하는 블록이 실제로 존재한다(sentenceSplitter가 뭉친 줄을
//   문장별로 쪼개되 시각은 그대로 복사한다). 이 문장들은 오디오상 구분이 불가능해서,
//   앵커가 블록 중간이면 블록 시작까지 당기고, 끝 경계가 블록 중간이면 블록 끝까지 늘린다.
//   그래서 묶음이 N보다 커질 수 있고, 탭한 문장보다 앞에서 시작할 수도 있다(띠로 표시됨).
//
// 이 함수가 유일한 경계 계산원이다 — 반복 엔진(useAudioPlayer), 주황 띠(App),
// ←/→ 묶음 이동(App)이 모두 이 함수를 쓰므로 세 곳이 어긋날 수 없다.

export const LOOP_GROUP_MIN = 1;
export const LOOP_GROUP_MAX = 20;

export const clampLoopGroupSize = (n) => {
    const v = typeof n === 'number' ? n : parseInt(n, 10);
    if (!Number.isFinite(v)) return LOOP_GROUP_MIN;
    return Math.min(LOOP_GROUP_MAX, Math.max(LOOP_GROUP_MIN, Math.trunc(v)));
};

/**
 * 앵커 문장이 속한 묶음의 경계.
 * @returns {{start:number, end:number} | null}  N<=1이거나 데이터가 없으면 null (묶음 경로 꺼짐)
 */
export const slidingGroupBounds = (data, anchor, n) => {
    const size = clampLoopGroupSize(n);
    if (size <= 1 || !Array.isArray(data) || data.length === 0) return null;

    let s = Math.min(Math.max(typeof anchor === 'number' ? anchor : 0, 0), data.length - 1);
    // 앵커가 형제 블록 중간이면 블록 시작으로 (블록은 시작 시각이 같아 오디오상 쪼갤 수 없음)
    while (s > 0 && data[s - 1].seconds === data[s].seconds) s--;

    let e = Math.min(s + size - 1, data.length - 1);
    // 끝 경계가 형제 블록 중간이면 블록 끝까지 흡수
    // (<=는 반복 엔진의 다음 문장 탐색과 같은 방어적 비교 — 정렬 이상 데이터에도 안전)
    while (e + 1 < data.length && data[e + 1].seconds <= data[e].seconds) e++;

    return { start: s, end: e };
};

/**
 * 묶음 안에서 앞뒤 문장으로 한 칸 (묶음은 그대로, 끝에서는 묶음 안에서 돈다).
 * 같은 시각을 공유하는 형제 문장들은 소리로 가를 수 없으므로 한 칸으로 친다(그 블록의 첫 문장으로 간다).
 * @param {{start:number,end:number}} g  slidingGroupBounds 결과
 * @param {number} cur  지금 문장(묶음 밖이면 가까운 끝 칸으로 친다)
 * @param {number} dir  +1 다음 / -1 이전
 * @returns {number|null}  갈 문장 번호. 묶음을 못 쓰면 null
 */
export const stepWithinGroup = (data, g, cur, dir) => {
    if (!g || !Array.isArray(data) || !data[g.start] || !data[g.end]) return null;
    // 묶음 안의 '칸'(시각이 달라지는 자리) 시작 번호들
    const stops = [];
    for (let i = g.start; i <= g.end; i++) {
        if (i === g.start || data[i].seconds > data[i - 1].seconds) stops.push(i);
    }
    // 지금 문장이 든 칸(묶음 앞쪽 밖이면 첫 칸, 뒤쪽 밖이면 마지막 칸)
    let at = 0;
    for (let k = 0; k < stops.length; k++) if (stops[k] <= cur) at = k;
    const next = (at + (dir > 0 ? 1 : -1) + stops.length) % stops.length;
    return stops[next];
};

/**
 * 묶음 반복 중 문장을 눌렀을 때: 그 문장이 지금 묶음 안이면 true (묶음은 그대로 두고 그 문장으로만 간다).
 * 묶음 밖이거나 묶음이 없으면 false (누른 문장부터 새 묶음).
 * @param {Array<{seconds:number}>} data
 * @param {number|null} anchor  지금 묶음의 기준 문장
 * @param {number} n  묶음 크기
 * @param {number} index  누른 문장
 */
export const isInsideLoopGroup = (data, anchor, n, index) => {
    if (!Array.isArray(data) || !data[anchor] || !data[index]) return false;
    const g = slidingGroupBounds(data, anchor, n);
    return !!g && index >= g.start && index <= g.end;
};

/**
 * 방금 고른 문장(묶음 안 이동·묶음 안 누르기)이 아직 '지금 나오는 문장'인가.
 * 재생 위치가 그 문장의 앞 여유 구간 ~ 다음 문장 시작 전이면 true.
 * 짧은 문장(0.6초 "Ừ.")은 보호 시간(1.5초)보다 먼저 끝난다 — 지나간 뒤에도 그 문장을 기준으로 세면
 * 이전·다음이 한 칸 어긋난다(2026-12-08 점검). 묶음 끝에서 처음으로 되감긴 뒤도 '지나간 것'이다.
 * @param {Array<{seconds:number}>} data
 * @param {number} idx   방금 고른 문장
 * @param {number} now   재생 위치(초)
 * @param {number} lead  문장 시작 앞에 두는 여유(초)
 */
export const pinStillPlaying = (data, idx, now, lead = 0) => {
    if (!Array.isArray(data) || !data[idx] || !Number.isFinite(now)) return false;
    const start = data[idx].seconds;
    if (now < start - lead - 0.3) return false;                 // 되감겨서 앞에 있음
    let j = idx + 1;
    while (j < data.length && !(data[j].seconds > start)) j++;  // 같은 시각 형제는 건너뛴다
    return j >= data.length || now < data[j].seconds;
};

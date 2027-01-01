// 첫 받아쓰기의 시각이 통째로 어긋나 있을 때(3.1 Flash Lite), 다시 들은 말이 이미 다른 시각에 적혀 있는지 찾는다. 순수 함수.
//
// 실측(2027-01-01, 저장된 답): 여행 영상은 120초, 먹방 영상은 334초에서 690초까지 점점 더 일찍 찍혀 있었다. '몇 초 안의 비슷한 문장'만 보면
//  - 폭이 좁으면 이미 있는 말이 또 들어가고(먹방에서 200문장 가까이), 넓으면 멀리 있는 비슷한 말 때문에 진짜 말이 버려진다.
// 그래서 한 문장이 아니라 '여러 문장이 같은 순서로, 비슷한 간격으로' 이어질 때만 이미 적힌 대목으로 본다.

const words = (t) => (t || '').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
const share = (a, bSet) => a.filter(w => bSet.has(w)).length / a.length;

const MIN_RUN = 3;          // 이만큼 이어져야 대목으로 본다
const MIN_RUN_WORDS = 12;   // 짧은 인사말 셋이 우연히 이어진 것을 거른다
const LINK_SEC = 45;        // 대목 안에서 다음 짝까지의 간격(다시 들은 쪽)
const SLACK_SEC = 12;       // 두 쪽 간격의 차이 허용

/**
 * @param {Array<{seconds,text}>} fresh    다시 들은 문장(시간순)
 * @param {Array<{seconds,text}>} existing 지금 대본(시간순). 단어 시각이 없는 모델이 적은 문장만 넘긴다
 * @returns {Set<object>} 이미 다른 시각에 적혀 있는 fresh 문장
 */
export function shiftedLines(fresh, existing) {
    const F = fresh.map(l => words(l.text));
    const E = existing.map(l => words(l.text));
    const fSets = F.map(w => new Set(w));
    const eSets = E.map(w => new Set(w));
    // 짝 = 서로 단어의 60%가 겹침. 여섯 단어가 넘으면 한쪽이 다른 쪽에 3/4 들어 있어도 짝(한 문장이 둘로 나뉘어 적힌 것).
    // 짧은 쪽이 들어 있는 것만으로는 안 된다 — 긴 문장에는 흔한 단어 서넛이 늘 들어 있어 진짜 새 말 7문장이 버려졌다(여행 영상 93:52~94:42)
    const pairs = [];
    F.forEach((f, i) => E.forEach((e, j) => {
        if (!f.length || !e.length) return;
        const small = Math.min(f.length, e.length);
        const [fe, ef] = [share(f, eSets[j]), share(e, fSets[i])];
        if (small <= 2 ? f.join(' ') === e.join(' ') : Math.min(fe, ef) >= 0.6 || (small >= 6 && Math.max(fe, ef) >= 0.75)) pairs.push({ i, j, f: fresh[i].seconds, e: existing[j].seconds, n: small, best: small, run: 1, prev: null });
    }));
    // 순서와 간격이 맞는 가장 긴 이어짐(짝은 i, j 순서로 이미 정렬돼 있다)
    pairs.forEach((p, k) => {
        for (let q = k - 1; q >= 0 && p.f - pairs[q].f <= LINK_SEC; q--) {
            const o = pairs[q];
            if (o.i === p.i || o.j > p.j || Math.abs((p.f - o.f) - (p.e - o.e)) > SLACK_SEC) continue;
            if (o.best + p.n > p.best) { p.best = o.best + p.n; p.run = o.run + 1; p.prev = o; }
        }
    });
    const found = new Set();
    const used = new Set();
    for (const top of [...pairs].sort((a, b) => b.best - a.best)) {
        if (top.run < MIN_RUN || top.best < MIN_RUN_WORDS || used.has(top)) continue;
        for (let p = top; p; p = p.prev) {
            if (used.has(p)) break;
            used.add(p);
            found.add(fresh[p.i]);
            const o = p.prev;
            if (!o) break;
            // 두 짝 사이에 낀 문장: 대본 쪽에도 그 사이에 짝 없는 문장이 있으면 같은 말을 다르게 들은 것이다.
            // 대본 쪽에 아무것도 없으면 정말 빠졌던 말이므로 남긴다
            const room = E.slice(o.j + 1, p.j).reduce((n, w) => n + w.length, 0);
            const between = F.slice(o.i + 1, p.i).reduce((n, w) => n + w.length, 0);
            if (between && room >= between / 2) for (let i = o.i + 1; i < p.i; i++) found.add(fresh[i]);
        }
    }
    return found;
}

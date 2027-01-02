// [문장 휴지통] 삭제한 대본 문장을 파일별로 보관해 나중에 복구할 수 있게 한다.
// 실행취소 시간이 지나도 여기서 개별/전체 복구가 가능하다.
// 키: miniapp_trash_{파일명}_{크기}, 값: 삭제된 문장 객체 배열(최신이 앞).
// 저장은 대본과 같은 코드(utils/scriptStore)로, 따로 둔 DB에 한다. 예전엔 좁은 localStorage라 꽉 차면 지운 문장이 말없이 안 남았다.
// 같은 DB에 섞지 않는 까닭: 옛 판으로 되돌리면 휴지통이 대본 목록에 나온다.
// 경위는 docs/작업기록.md 「휴지통도 새 저장 칸으로 (2027-01-02)」.
import { createScriptStore, isQuotaError } from './scriptStore';

const TRASH_PREFIX = 'miniapp_trash_';
const MAX_TRASH = 300; // 파일당 보관 상한(폭주 방지)

const keyFor = (name, size) => `${TRASH_PREFIX}${name}_${size}`;

// 문장 동일성 판별용 키(시각+본문). 중복 저장/복구 방지에 사용.
export const sentenceKey = (it) =>
    `${Math.round((it?.seconds || 0) * 100)}|${(it?.text ?? it?.o ?? '').trim().toLowerCase()}`;

// ── 같은 시각으로 묶인 문장의 순서 ──
// 전사가 여러 문장에 같은 시각을 찍는 일이 있다(묶음). 대본은 시각으로만 줄을 세우므로, 그런 문장을 지웠다가
// 휴지통에서 되살리면 묶음 맨 뒤에 붙었다 — [A, B, C]에서 A를 지웠다 살리면 [B, C, A] (2026-11-19 점검, 화면 재현).
// 그래서 지울 때 '그 묶음의 순서'(_tie)를 같이 적어 두고, 되살릴 때 그 순서대로 끼운다.
const secKey = (it) => Math.round((it?.seconds || 0) * 100);
const tieText = (it) => (it?.text ?? it?.o ?? '').trim();

/**
 * 지울 문장에 묶음 순서를 적어 돌려준다(묶음이 아니면 그대로).
 * 같은 묶음에서 먼저 지운 문장이 휴지통에 있으면 그 순서표를 이어 쓴다 — 하나씩 지워 묶음이 줄어도 처음 순서가 남는다.
 */
export function withTieHints(prevData, deletedItems, trashNow = []) {
    return (deletedItems || []).map((it) => {
        const s = secKey(it);
        const group = (prevData || []).filter(d => secKey(d) === s).map(tieText);
        let best = null;
        for (const t of trashNow || []) {
            if (secKey(t) !== s || !Array.isArray(t._tie)) continue;
            if (group.every(x => t._tie.includes(x)) && (!best || t._tie.length > best.length)) best = t._tie;
        }
        const order = best || (group.length > 1 ? group : null);
        return order ? { ...it, _tie: order } : it;
    });
}

// 순서표에 없는 문장(그사이 글자가 바뀐 형제 — 다시 전사·자르기)의 자리를 짐작한다.
// 앞뒤로 아는 문장 사이에 '비어 있는 순서'의 수와 모르는 문장의 수가 딱 맞을 때만 차례로 짝짓는다.
// 예) 순서표 [A, B, C]에서 A를 되살리는데 대본이 [B', C]면 → 빈 순서는 B 하나, 모르는 문장도 B' 하나 → B' = B 자리.
// 안 맞으면 그대로 둔다(-1) — 그 문장은 자리 판단에 쓰지 않는다.
function guessRanks(members, size, mine) {
    const known = new Set(members.map(m => m[1]).filter(r => r >= 0));
    let i = 0;
    while (i < members.length) {
        if (members[i][1] >= 0) { i++; continue; }
        let j = i;
        while (j < members.length && members[j][1] < 0) j++;
        const lo = i > 0 ? members[i - 1][1] : -1;
        const hi = j < members.length ? members[j][1] : size;
        const free = [];
        for (let r = lo + 1; r < hi; r++) if (r !== mine && !known.has(r)) free.push(r);
        if (free.length === j - i) for (let k = i; k < j; k++) members[k][1] = free[k - i];
        i = j;
    }
}

/**
 * 되살릴 문장을 지금 대본에 끼운다. 순서표가 있고 같은 시각 문장이 남아 있으면 그 순서 자리에
 * (순서표에서 자기보다 뒤인 첫 문장 앞), 아니면 맨 뒤에 붙인다(뒤따르는 시각 정렬이 제자리로 보낸다 — 예전과 같다).
 */
export function mergeRestored(cur, toAdd) {
    const out = [...(cur || [])];
    for (const it of toAdd || []) {
        const order = Array.isArray(it?._tie) ? it._tie : null;
        const mine = order ? order.indexOf(tieText(it)) : -1;
        let at = -1;
        if (mine >= 0) {
            const s = secKey(it);
            const members = []; // [대본 번호, 순서표 자리(-1 = 순서표에 없음)]
            for (let i = 0; i < out.length; i++) {
                if (secKey(out[i]) === s) members.push([i, order.indexOf(tieText(out[i]))]);
            }
            guessRanks(members, order.length, mine);
            const next = members.find(m => m[1] > mine);
            if (next) at = next[0];
        }
        if (at >= 0) out.splice(at, 0, it); else out.push(it);
    }
    return out;
}

// ── 저장 칸 ──
const parse = (raw) => { try { const a = JSON.parse(raw); return Array.isArray(a) ? a : null; } catch { return null; } };
// 옛 칸의 휴지통을 어디까지 봤나 = 그 안에서 가장 나중에 지운 시각
const stamp = (raw) => String(Math.max(0, ...(parse(raw) || []).map(it => it?._trashedAt || 0)));
// 옛 칸에 새로 들어온 문장(옛 판 탭, 새 칸을 못 연 날)만 새 칸 휴지통 앞에 더한다. 이미 본 것은 되살렸거나 비운 것일 수 있어 다시 넣지 않는다.
// 더할 것이 없으면 null
const mergeTrash = (raw, old, src) => {
    const cur = parse(raw) || [];
    const has = new Set(cur.map(sentenceKey));
    const late = (parse(old) || []).filter(it => (src === null || (it?._trashedAt || 0) > Number(src)) && !has.has(sentenceKey(it)));
    return late.length ? JSON.stringify([...late, ...cur].slice(0, MAX_TRASH)) : null;
};
// 켤 때 정하는 규칙(뜻은 scriptStore#decideScript와 같고, 'ask' 자리에서 묻지 않고 합친다)
const decideTrash = (old, rec) => {
    if (!rec) return 'copy';
    const mine = rec.del ? 'gone' : 'keep';
    if (old == null || !parse(old)) return mine;
    if (!rec.edited) return rec.raw === old ? 'keep' : 'copy';
    return mergeTrash(rec.raw, old, rec.src) === null ? mine : 'ask';
};
// 쪽지·표시 이름은 휴지통 접두사(miniapp_trash_)로 시작하면 안 된다 — 휴지통으로 센다
const store = createScriptStore({ kind: {
    tag: '휴지통 저장', db: 'MediaSmartTrashDB', channel: 'miniapp_trash', prefix: TRASH_PREFIX,
    note: 'miniapp_trashbox_wip_', flag: 'miniapp_trashbox_store', stamp, decide: decideTrash, merge: mergeTrash,
} });
export const initTrashStore = store.init;
export const flushTrash = store.flush;
export const closeTrashStore = store.close;
export const trashReport = store.report;
// 켠 직후 사용자에게 알릴 것(없으면 null)
export const trashNotice = () => (store.report().lost || store.report().unreadable.length
    ? '지운 문장 휴지통을 다 읽지 못했어요. 앱을 완전히 껐다가 다시 켜 주세요.' : null);

// 못 적은 휴지통(키). 내용은 메모리에 있으므로 자리가 나면 다시 적는다(retryTrash)
const unwritten = new Set();
// 아래 쓰기는 모두 화면에는 바로 반영되고, 다 적힌 결과를 약속(Promise)으로 준다: { ok } — 실패를 말없이 넘기지 말 것.
const put = (key, list) => {
    let done;
    try { done = store.write(key, JSON.stringify(list)) ?? Promise.resolve({ ok: true }); }
    catch (e) { console.warn('[Trash] 저장 실패:', e); done = Promise.resolve({ ok: false, reason: isQuotaError(e) ? 'quota' : 'error' }); }
    return done.then(r => {
        if (!r.ok) unwritten.add(key); else if (!r.superseded) unwritten.delete(key);
        return r;
    });
};
const drop = (key) => {
    unwritten.delete(key);
    try { return store.remove(key); }
    catch (e) { console.warn('[Trash] 비우기 실패:', e); return Promise.resolve({ ok: false, reason: 'error' }); }
};

export const getTrash = (name, size) => {
    try { return parse(store.read(keyFor(name, size))) || []; } catch { return []; }
};

// 삭제된 문장들을 휴지통에 추가(중복은 건너뜀, 최신이 앞).
export const addToTrash = (name, size, items) => {
    const cur = getTrash(name, size);
    const seen = new Set(cur.map(sentenceKey));
    const add = [];
    for (const it of items || []) {
        const k = sentenceKey(it);
        if (!seen.has(k)) { seen.add(k); add.push({ ...it, _trashedAt: Date.now() }); }
    }
    if (add.length === 0) return Promise.resolve({ ok: true });
    return put(keyFor(name, size), [...add, ...cur].slice(0, MAX_TRASH));
};

// 복구 등으로 특정 문장들을 휴지통에서 제거.
export const removeFromTrash = (name, size, items) => {
    const rm = new Set((items || []).map(sentenceKey));
    if (rm.size === 0) return Promise.resolve({ ok: true });
    return put(keyFor(name, size), getTrash(name, size).filter(it => !rm.has(sentenceKey(it))));
};

// 자리가 났을 때 못 적은 휴지통을 다시 적는다
export const retryTrash = () => { for (const key of [...unwritten]) put(key, parse(store.read(key)) || []); };

// 휴지통을 두 칸에서 모두 비운다
export const clearTrash = (name, size) => drop(keyFor(name, size));

// 대본 키(`이름_크기`)로 그 대본의 휴지통을 지운다 — '이 기기의 대본 전부 지우기'용
export const clearTrashById = (fileKey) => drop(`${TRASH_PREFIX}${fileKey}`);

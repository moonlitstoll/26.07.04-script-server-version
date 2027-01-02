// 대본 저장 칸. 대본(gemini_analysis_{이름}_{크기})을 읽고 쓰고 세고 지우는 일은 모두 여기를 거친다.
//
// 예전엔 localStorage(약 5MB, 대본 24개면 거의 참)에 넣었다. 지금은 IndexedDB(기기 남은 공간만큼)에 넣는다.
// 앱 곳곳이 대본을 기다림 없이 읽으므로, 켤 때 한 번 메모리에 올려 두고 읽기는 메모리에서, 쓰기는 메모리+IndexedDB에 한다.
//
// [영상 DB와 따로 두는 까닭] 영상이 든 MediaSmartAnalyzerDB의 버전을 올리면, 옛 판으로 되돌렸을 때(또는 저장돼 있던 옛 화면이
//   열렸을 때) 옛 코드가 VersionError로 영상을 하나도 못 연다. '영상 캐시 비우기'와도 섞이지 않게 DB를 새로 만든다.
// [옛 칸] localStorage의 대본은 옮긴 뒤에도 그대로 둔다(사용자가 그 대본을 지울 때만 같이 지운다). 옛 판으로 되돌리면 옮길 때의 대본이 보인다.
// [새 칸을 못 쓸 때] init이 mode 'ls'로 끝나고, 예전과 똑같이 localStorage를 바로 읽고 쓴다.
// [비워짐] 어떤 대본이 있었는지 목록(LIST)을 localStorage에 적어 두고, 켤 때 새 칸에 없으면 알린다(lost).
// [따로 고친 글] 새 칸과 옛 칸에서 따로 고쳤으면 새 칸 글을 보여 주고, 옛 칸 글은 KEPT에 남겨 어느 것을 쓸지 묻는다(asides·pickAside).
// [휴지통] 지운 문장의 휴지통도 같은 코드로 따로 둔 DB에 넣는다(utils/trashUtils가 kind를 넘긴다). 대본과 다른 것은 아래 SCRIPT_KIND 설명에.
// 자세한 경위는 docs/작업기록.md 「대본 저장 칸 (2027-01)」.

export const SCRIPT_PREFIX = 'gemini_analysis_';
const STORE = 'scripts'; // { key, raw, rev, edited, src, del, at }
const KEPT = 'kept';     // 따로 고친 글 { key, raw, at, done } — done이 없으면 아직 안 고른 것. 고른 뒤에도 지우지 않는다
// 급할 때 적어 두는 쪽지: 새 칸에 다 못 적었는데 앱이 숨거나, 새 칸 쓰기가 실패했을 때. 다음에 켤 때 새 칸에 옮겨 적는다.
// 접두사가 대본 키와 달라야 한다 — 옛 판이 대본으로 세지 않게.
const NOTE_PREFIX = 'miniapp_script_wip_';
// 무엇을 담는 칸인지: note = 쪽지 접두사, flag = 새 칸을 써 본 적이 있는 기기인가.
// 휴지통은 stamp·decide·merge를 더 준다: 두 칸에 따로 들어간 것을 묻지 않고 합친다(merge). 그래서 목록·없어짐 알림·KEPT·이어 적기는 안 쓴다.
const SCRIPT_KIND = { tag: '대본 저장', db: 'MediaSmartScriptsDB', channel: 'miniapp_scripts', prefix: SCRIPT_PREFIX, note: NOTE_PREFIX, flag: 'miniapp_script_store' };
const LIST = 'miniapp_script_list'; // 새 칸에 다 적힌 대본 { "{이름}_{크기}": 새 칸에서 고친 글의 savedAt, 옮긴 그대로면 0 }
const LOST = 'miniapp_script_lost'; // 새 칸이 비워져 없어진 대본(사용자가 안내를 닫을 때까지) { gone: [], back: [] }
// 새 칸도 쪽지도 꽉 차 옛 칸 자리에 적은 글의 지문. 새 칸 글에서 이어 고친 것이라 '따로 고친 글'로 묻지 않는다
const CARRY_PREFIX = 'miniapp_script_carry_';

// 용량 초과(QuotaExceededError)를 브라우저별 name/code 차이까지 감안해 판별
export function isQuotaError(e) {
    if (!e) return false;
    return e.name === 'QuotaExceededError'
        || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' // Firefox
        || e.code === 22 || e.code === 1014
        || /quota|exceeded/i.test(e.message || '');
}

// 저장된 글자에서 메타데이터만 꺼낸다. 없으면 null, 옛 형식(메타데이터 없음)이면 {}.
// 대본 전체를 풀지 않고 끝에 붙은 메타데이터 조각만 푼다(실패하면 전체를 푼다).
export function metaOfRaw(raw) {
    if (!raw) return null;
    const at = raw.lastIndexOf('"metadata":');
    if (at > 0) {
        try {
            const m = JSON.parse('{' + raw.slice(at)).metadata;
            if (m && typeof m === 'object') return m;
        } catch { /* 아래에서 전체를 푼다 */ }
    }
    try {
        const p = JSON.parse(raw);
        return (p && typeof p === 'object' && !Array.isArray(p) && p.metadata) || {};
    } catch { return null; }
}
const savedAtOf = (raw) => Number(metaOfRaw(raw)?.savedAt) || 0;
// 문장 부분만 견준다(저장 시각·안내 닫음 표시만 다르면 같은 글)
const linesPart = (raw) => { const at = raw.lastIndexOf('"metadata":'); return at < 0 ? raw : raw.slice(0, at); };
const sameLines = (a, b) => linesPart(a) === linesPart(b);

// 글자 지문(53비트). '옛 칸의 대본이 옮긴 뒤로 바뀌었나'만 본다.
export function fingerprint(s) {
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        a = Math.imul(a ^ c, 2654435761);
        b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return `${s.length}:${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`;
}

// 켤 때 대본 하나를 어떻게 할지. old = 옛 칸의 글자, rec = 새 칸의 기록(둘 중 하나는 있다).
//  'copy'  옛 칸 것을 새 칸에 복사  ·  'keep' 새 칸 것을 쓴다  ·  'gone' 지운 대본(되살리지 않는다)
//  'ask'   두 칸에서 따로 고쳤다 — 새 칸 것을 쓰고, 옛 칸 것은 KEPT에 남겨 사용자에게 묻는다(시각으로 고르지 않는다)
// carried = 옛 칸 것이 새 칸 글에서 이어 고친 것인가(CARRY_PREFIX)
export function decideScript(old, rec, carried = false) {
    if (!rec) return 'copy';
    if (old == null) return rec.del ? 'gone' : 'keep';
    if (rec.del) return rec.src !== fingerprint(old) && savedAtOf(old) > rec.at ? 'copy' : 'gone';
    if (!rec.edited) return rec.raw === old || metaOfRaw(old) === null ? 'keep' : 'copy';
    // 새 칸에서 고친 대본: 옛 칸이 옮길 때 그대로면 절대 덮지 않는다
    if (rec.src === fingerprint(old)) return 'keep';
    if (carried) return savedAtOf(old) > savedAtOf(rec.raw) ? 'copy' : 'keep';
    return metaOfRaw(old) === null || sameLines(old, rec.raw) ? 'keep' : 'ask';
}

const withTimeout = (promise, ms, what) => {
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} 시간 초과`)), ms); });
    return Promise.race([promise, late]).finally(() => clearTimeout(timer));
};
const reqDone = (req) => new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = (e) => { e.preventDefault?.(); reject(req.error); }; // 하나를 못 읽어도 나머지는 읽는다
});
const txDone = (tx) => new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error('저장이 취소됨'));
});

export function createScriptStore({
    kind = SCRIPT_KIND,
    idb = () => globalThis.indexedDB,
    ls = () => globalThis.localStorage,
    channel = () => (typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(kind.channel)),
    openMs = 5000, loadMs = 30000, writeMs = 15000,
} = {}) {
    const { tag, prefix: PREFIX, note: NOTE, merge } = kind;
    const { stamp = fingerprint, decide = decideScript } = kind; // stamp = 옛 칸의 것을 어디까지 봤나(src)
    let mode = 'ls';         // 'idb'로 바뀌기 전에는 예전 그대로(시험·새 칸을 못 쓰는 기기)
    let db = null;
    let bc = null;
    let lastRev = 0;
    const mem = new Map();     // key → { raw, rev, src } — 지금 대본(지운 것은 없음)
    const pending = new Map(); // key → { rev, raw, del } — 아직 새 칸에 안 적힌 것
    const notes = new Map();   // key → rev — localStorage에 적어 둔 쪽지
    const carried = new Map(); // key → 지문 — 이 창이 옛 칸 자리에 이어 적은 글(CARRY를 못 적었어도 알아보게)
    const saving = new Map();  // key → 마지막 저장의 결과(약속)
    const listeners = new Set();
    let kept = [];             // KEPT의 사본 [{ id, key, raw, at, done }]
    let lostNow = null;        // 이번에 켤 때 알아낸 없어진 대본(LOST를 못 적어도 알리려고)
    let made = false;          // 이번에 켤 때 새 칸을 처음 만들었나(= 비어 있었다)
    let report = { mode, total: 0, copied: 0, matched: 0, failed: [], unreadable: [], lost: false };

    const nextRev = () => (lastRev = Math.max(Date.now(), lastRev + 1));
    const lsKeys = (prefix) => Object.keys(ls()).filter(k => k.startsWith(prefix));

    // ── 쪽지 ──
    const writeNote = (key, { rev, raw, del }) => {
        try {
            ls().setItem(NOTE + key, `${JSON.stringify({ rev, del: !!del })}\n${raw ?? ''}`);
            notes.set(key, rev);
            return true;
        } catch { return false; }
    };
    const readNote = (key) => {
        try {
            const s = ls().getItem(NOTE + key);
            const cut = s.indexOf('\n');
            const { rev, del } = JSON.parse(s.slice(0, cut));
            return { rev, del, raw: del ? null : s.slice(cut + 1) };
        } catch { return null; }
    };
    const dropNote = (key) => {
        notes.delete(key);
        try { ls().removeItem(NOTE + key); } catch { /* 다음에 켤 때 rev를 보고 버린다 */ }
    };

    // ── 대본 목록(비워졌는지 알아보는 용) ──
    const readJson = (k) => { try { const v = JSON.parse(ls().getItem(k)); return v && typeof v === 'object' ? v : null; } catch { return null; } };
    const writeJson = (k, v) => { try { ls().setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
    const idOf = (key) => key.slice(SCRIPT_PREFIX.length);
    // 새 칸에 다 적힌 뒤에만 부른다 — 먼저 적으면 쓰는 도중 꺼졌을 때 '없어졌다'고 잘못 알린다. 지울 때(at = null)는 먼저 뺀다
    const listScript = (key, at) => {
        if (merge) return;
        const list = readJson(LIST) || {}, id = idOf(key);
        if (at === null ? !(id in list) : list[id] === at) return;
        if (at === null) delete list[id]; else list[id] = at;
        writeJson(LIST, list);
    };
    // 목록에는 있는데 새 칸에 없는 대본. 지운 대본은 새 칸에 '지웠음'이 남아 있어 세지 않는다
    const findLost = (list, recs) => {
        const gone = [], back = [];
        for (const [id, at] of Object.entries(list)) {
            const key = SCRIPT_PREFIX + id;
            if (recs.has(key) || report.unreadable.includes(key)) continue;
            const old = ls().getItem(key);
            if (old == null) gone.push(id);
            else if (at && savedAtOf(old) !== at) back.push(id); // 새 칸에서 고친 글은 없어지고 옛 칸의 글만 남았다
        }
        return gone.length || back.length ? { gone, back } : null;
    };
    const saveLost = (found) => {
        const was = readJson(LOST);
        const both = (k) => [...new Set([...(was?.[k] || []), ...(found[k] || [])])];
        lostNow = { gone: both('gone'), back: both('back') };
        return writeJson(LOST, lostNow);
    };

    // ── 새 칸 ──
    const openDb = () => withTimeout(new Promise((resolve, reject) => {
        const req = idb().open(kind.db, 1);
        req.onupgradeneeded = () => {
            made = true;
            req.result.createObjectStore(STORE, { keyPath: 'key' });
            req.result.createObjectStore(KEPT, { autoIncrement: true });
        };
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
            const d = req.result;
            const lost = () => { if (db === d) db = null; };
            d.onclose = lost; // 기기가 저장소를 비우거나 끊었을 때 → 다음 쓰기가 다시 연다
            d.onversionchange = () => { d.close(); lost(); };
            resolve(d);
        };
    }), openMs, '새 저장 칸 열기');

    // 한 번에 하나씩, 부른 그 자리에서 바로 보낸다(기다렸다 보내면 그사이 앱이 닫힐 수 있다). 순서는 IndexedDB가 지켜 준다.
    const putNow = (rec) => {
        const tx = db.transaction(STORE, 'readwrite', { durability: 'strict' });
        const done = txDone(tx);
        tx.objectStore(STORE).put(rec);
        tx.commit?.();
        return done;
    };

    // 옛 칸의 그 대본 자리를 덮어도 되나: 비었거나, 이미 본 글(src)이거나, 우리가 이어 적은 글일 때만
    const canCover = (key, src) => {
        const old = ls().getItem(key);
        if (old == null) return true;
        const is = fingerprint(old);
        return is === src || is === carried.get(key) || is === readJson(CARRY_PREFIX + key)?.is;
    };

    // 결과: { ok:true } | { ok:true, superseded:true }(그 뒤에 또 저장함 — 그쪽 결과를 보라) | { ok:false, reason, message }
    const commit = async (rec) => {
        const { key, rev, raw, del } = rec;
        pending.set(key, { rev, raw, del });
        const latest = () => pending.get(key)?.rev === rev;
        let err = null;
        try {
            try {
                await withTimeout(putNow(rec), writeMs, '대본 저장');
            } catch (e) {
                if (db && e?.name !== 'InvalidStateError') throw e;
                db = await openDb(); // 연결이 끊겨 있었다 → 다시 열고 한 번 더
                if (!latest()) return { ok: true, superseded: true };
                await withTimeout(putNow(rec), writeMs, '대본 저장');
            }
        } catch (e) { err = e; }

        if (!latest()) return { ok: true, superseded: true };
        pending.delete(key);
        if (!err) {
            if (notes.has(key)) dropNote(key);
            listScript(key, del ? null : savedAtOf(raw));
            bc?.postMessage(key);
            return { ok: true };
        }
        console.warn(`[${tag}] 새 칸에 못 적음:`, err);
        if (writeNote(key, rec)) return { ok: true, held: true };
        // 쪽지 자리도 없으면 옛 칸의 그 대본 자리에 덮어쓴다(다음에 켤 때 더 최근이라 이쪽을 쓴다).
        // 그 자리의 글이 아직 KEPT에 못 남긴 '따로 고친 글'이면 하나뿐인 사본이다 → 덮지 않고 실패라고 말한다
        if (!del && !merge) try {
            if (canCover(key, rec.src)) {
                ls().setItem(key, raw);
                const is = fingerprint(raw);
                carried.set(key, is);
                writeJson(CARRY_PREFIX + key, { is });
                return { ok: true, held: true };
            }
        } catch { /* 둘 다 꽉 참 */ }
        return { ok: false, reason: isQuotaError(err) ? 'quota' : 'error', message: err?.message || String(err) };
    };

    // 켤 때만 쓰는 쓰기: 정한 뒤로 그 대본이 바뀌었으면(다른 창이 먼저 옮기고 고침) 건드리지 않고 false
    const putIfSame = async (rec, was) => {
        // 그대로 복사하는 것은 디스크 확인을 기다리지 않는다 — 옛 칸이 남아 있고, 켤 때마다 다시 견준다
        const tx = db.transaction(STORE, 'readwrite', { durability: rec.edited ? 'strict' : 'relaxed' });
        const done = txDone(tx);
        done.catch(() => {});
        const store = tx.objectStore(STORE);
        const cur = await reqDone(store.get(rec.key));
        const same = (cur?.rev ?? 0) === (was?.rev ?? 0);
        if (same) store.put(rec);
        await done;
        return same;
    };

    // ── 따로 고친 글 ──
    const readKept = async (names) => {
        const box = names.objectStore(KEPT);
        const [ids, rows] = await Promise.all([reqDone(box.getAllKeys()), reqDone(box.getAll())]);
        return ids.map((id, i) => ({ ...rows[i], id, done: !!rows[i].done }));
    };
    const loadKept = async () => { kept = await readKept(db.transaction(KEPT)); };
    // 옛 칸에서 따로 고친 글을 KEPT에 남기고, 새 칸 기록에는 '이 옛 글은 이미 봤다'(src)고 적는다. 글은 바꾸지 않는다
    const setAside = async (key, old) => {
        const src = fingerprint(old);
        const tx = db.transaction([STORE, KEPT], 'readwrite', { durability: 'strict' });
        const done = txDone(tx);
        done.catch(() => {});
        const cur = await reqDone(tx.objectStore(STORE).get(key));
        const rows = await readKept(tx);
        if (cur && !cur.del && cur.src !== src) { // 다른 창이 먼저 했으면 그대로 둔다
            tx.objectStore(STORE).put({ ...cur, src });
            if (!rows.some(k => k.key === key && k.raw === old)) tx.objectStore(KEPT).add({ key, raw: old, at: Date.now() });
        }
        await done;
        return src;
    };
    // 대본을 지우면 그 대본의 따로 고친 글은 더 묻지 않는다(같은 파일로 새로 만든 대본에 옛 글을 묻지 않게). 글은 남긴다
    const dropAsks = (key) => {
        const open = kept.filter(k => k.key === key && !k.done);
        if (!open.length || !db) return;
        try {
            const box = db.transaction(KEPT, 'readwrite').objectStore(KEPT);
            for (const k of open) { k.done = true; box.put({ key, raw: k.raw, at: k.at, done: true }, k.id); }
        } catch (e) { console.warn(`[${tag}] 지운 대본의 따로 고친 글 표시를 못 바꿈:`, e); }
    };
    // 사용자가 고름. useKept면 남겨 둔 글을 쓰고 쓰던 글을 KEPT에 더한다. KEPT에서는 어느 쪽도 지우지 않는다
    const pickAside = async (id, useKept) => {
        const fail = { ok: false };
        const row = kept.find(k => k.id === id);
        if (mode === 'ls' || !row || pending.has(row.key)) return fail; // 적히는 중인 글이 있으면 끝난 뒤에
        const { key } = row;
        const shown = mem.get(key);
        if (!shown) return fail;
        try {
            db ??= await openDb();
            const tx = db.transaction([STORE, KEPT], 'readwrite', { durability: 'strict' });
            const done = txDone(tx);
            done.catch(() => {});
            const cur = await reqDone(tx.objectStore(STORE).get(key));
            const rows = await readKept(tx);
            const same = cur && !cur.del && cur.raw === shown.raw && rows.some(k => k.id === id);
            let rec = null;
            if (same) {
                const box = tx.objectStore(KEPT);
                box.put({ key, raw: row.raw, at: row.at, done: true }, id);
                if (useKept) {
                    rec = { ...cur, raw: row.raw, rev: nextRev(), edited: true, at: Date.now() };
                    tx.objectStore(STORE).put(rec);
                    const mine = rows.find(k => k.key === key && k.raw === cur.raw);
                    if (!mine) box.add({ key, raw: cur.raw, at: Date.now(), done: true });
                }
            }
            await withTimeout(done, writeMs, '고른 글 저장');
            if (!same) return fail; // 그사이 다른 창이 바꿨다 — 보고 고른 글이 아니다
            if (rec) {
                mem.set(key, { raw: rec.raw, rev: rec.rev, src: rec.src });
                listScript(key, savedAtOf(rec.raw));
            }
            await loadKept();
            bc?.postMessage(key);
            return { ok: true };
        } catch (e) {
            console.warn(`[${tag}] 고른 글을 못 적음(두 글 모두 그대로):`, e);
            return fail;
        }
    };
    // ── 휴지통: 옛 칸에 따로 들어간 것을 새 칸에 합친다 ──
    const mergeOld = async (key, old) => {
        const tx = db.transaction(STORE, 'readwrite', { durability: 'strict' });
        const done = txDone(tx);
        done.catch(() => {});
        let rec = await reqDone(tx.objectStore(STORE).get(key));
        const raw = merge(rec.del ? null : rec.raw, old, rec.src);
        if (raw !== null) { // null = 다른 창이 먼저 합쳤다
            rec = { ...rec, raw, rev: nextRev(), edited: true, src: stamp(old), del: false, at: Date.now() };
            tx.objectStore(STORE).put(rec);
        }
        await done;
        return rec;
    };
    const getRec = (key) => reqDone(db.transaction(STORE).objectStore(STORE).get(key));

    const load = async (usedBefore) => {
        const list = merge ? {} : readJson(LIST); // 새 칸보다 먼저 읽는다 — 나중에 읽으면 그사이 다른 창이 만든 대본을 없어진 것으로 본다
        const keys = await reqDone(db.transaction(STORE).objectStore(STORE).getAllKeys());
        const recs = new Map();
        const store = db.transaction(STORE).objectStore(STORE);
        const got = await Promise.allSettled(keys.map(k => reqDone(store.get(k))));
        got.forEach((r, i) => {
            if (r.status === 'fulfilled' && r.value) { recs.set(keys[i], r.value); lastRev = Math.max(lastRev, r.value.rev); }
            else if (r.status === 'rejected') report.unreadable.push(keys[i]);
        });

        // 쪽지 먼저: 새 칸보다 나중 것만 적용한다
        for (const k of lsKeys(NOTE)) {
            const key = k.slice(NOTE.length);
            const note = readNote(key);
            const was = recs.get(key);
            if (!note || note.rev <= (was?.rev ?? 0)) { dropNote(key); continue; }
            lastRev = Math.max(lastRev, note.rev);
            const old = ls().getItem(key);
            const rec = { key, raw: note.raw, del: note.del, rev: note.rev, edited: true, src: was?.src ?? (note.del || old == null ? null : stamp(old)), at: note.rev };
            recs.set(key, rec);
            notes.set(key, note.rev);
            try { await putIfSame(rec, was); dropNote(key); } catch (e) { console.warn(`[${tag}] 쪽지를 새 칸에 못 옮김(쪽지는 그대로 둠):`, e); }
        }

        // 목록이 없는데(이 기능 전) 써 본 적이 있는 새 칸이 비어 있었으면, 이름은 몰라도 비워진 것은 안다
        const lost = list ? findLost(list, recs) : (usedBefore && made ? {} : null);

        // 옛 칸 → 새 칸. 적고, 다시 읽어 글자까지 견주고, 맞은 것만 새 칸 것을 쓴다
        const oldKeys = lsKeys(PREFIX);
        const moving = [], asking = [];
        for (const key of oldKeys) {
            const old = ls().getItem(key);
            if (report.unreadable.includes(key)) { mem.set(key, { raw: old, rev: 0, src: stamp(old) }); continue; }
            const was = recs.get(key);
            const act = decide(old, was, was?.edited && readJson(CARRY_PREFIX + key)?.is === fingerprint(old));
            if (act === 'ask') asking.push({ key, old });
            if (act !== 'copy') continue;
            const src = stamp(old);
            mem.set(key, { raw: old, rev: 0, src }); // 확인될 때까지는 옛 칸 것을 쓴다
            recs.delete(key);
            moving.push({ key, was, rec: { key, raw: old, rev: nextRev(), edited: false, src, del: false, at: Date.now() } });
        }
        await Promise.all(moving.map(async (m) => {
            try {
                const wrote = await putIfSame(m.rec, m.was);
                const back = await getRec(m.key);
                if (!wrote) { // 다른 창이 먼저 옮겼다 → 새 칸 것이 기준
                    mem.delete(m.key);
                    recs.set(m.key, back);
                    return;
                }
                if (back.raw !== ls().getItem(m.key)) throw new Error('다시 읽은 글자가 다름');
                mem.set(m.key, { raw: back.raw, rev: back.rev, src: back.src });
                report.copied++;
            } catch (e) {
                console.warn(`[${tag}] 못 옮김(옛 칸 것을 계속 쓴다):`, m.key, e);
                report.failed.push(m.key);
            }
        }));
        for (const { key, old } of asking) {
            // 못 남겨도 옛 칸에 그대로 있다 → 다음에 켤 때 다시 한다
            try {
                if (merge) recs.set(key, await mergeOld(key, old)); else recs.get(key).src = await setAside(key, old);
            } catch (e) { console.warn(`[${tag}] 따로 고친 글을 못 남김:`, e); }
        }
        try { await loadKept(); } catch (e) { console.warn(`[${tag}] 따로 고친 글을 못 읽음:`, e); }
        for (const [key, r] of recs) if (!r.del) mem.set(key, { raw: r.raw, rev: r.rev, src: r.src });
        report.matched = oldKeys.filter(k => mem.get(k)?.raw === ls().getItem(k)).length;
        report.total = mem.size;

        if (merge) return;
        // 없어진 것을 적어 둔 뒤에만 목록을 새로 쓴다 — 못 적었으면 다음에 켤 때 다시 알아본다
        if (lost && !saveLost(lost)) return;
        const now = readJson(LIST) || {}; // 그사이 다른 창이 더한 것은 남긴다
        for (const id of [...(lost?.gone || []), ...(lost?.back || [])]) delete now[id];
        for (const [key, r] of mem) if (r.rev > 0) now[idOf(key)] = Math.max(now[idOf(key)] || 0, recs.get(key)?.edited ? savedAtOf(r.raw) : 0);
        writeJson(LIST, now);
    };

    // 다른 창이 저장·삭제한 대본을 이 창의 메모리에도 반영한다
    const onOther = async ({ data: key }) => {
        try {
            const rec = await getRec(key);
            if (!rec || pending.has(key) || rec.rev < (mem.get(key)?.rev ?? 0)) return;
            lastRev = Math.max(lastRev, rec.rev);
            if (rec.del) mem.delete(key); else mem.set(key, { raw: rec.raw, rev: rec.rev, src: rec.src });
            await loadKept();
            listeners.forEach(fn => fn());
        } catch (e) { console.warn(`[${tag}] 다른 창의 변경을 못 읽음:`, e); }
    };

    // 앱이 숨거나 닫힐 때 아직 새 칸에 안 적힌 대본은 쪽지로 남긴다
    const holdPending = () => { for (const [key, p] of pending) if (notes.get(key) !== p.rev) writeNote(key, p); };

    const init = async () => {
        const t0 = Date.now();
        let usedBefore = false;
        try { usedBefore = !!ls().getItem(kind.flag); } catch { /* 저장소 접근 불가 */ }
        try {
            db = await openDb();
            await withTimeout(load(usedBefore), loadMs, '대본 불러오기');
            mode = 'idb';
            try { bc = channel(); if (bc) bc.onmessage = onOther; } catch { bc = null; }
            try { ls().setItem(kind.flag, '1'); } catch { /* 표시일 뿐 */ }
            if (typeof window !== 'undefined' && window.addEventListener) {
                window.addEventListener('pagehide', holdPending);
                document.addEventListener('visibilitychange', () => { if (document.hidden) holdPending(); });
            }
        } catch (e) {
            console.warn(`[${tag}] 새 칸을 못 써서 옛 칸을 쓴다:`, e);
            mode = 'ls';
            mem.clear();
            db?.close();
            db = null;
            report.lost = usedBefore; // 새 칸에 대본이 있는데 못 여는 것일 수 있다 → 화면에 알린다
        }
        report = { ...report, mode, ms: Date.now() - t0 };
        console.info(`[${tag}]`, JSON.stringify({ ...report, failed: report.failed.length, unreadable: report.unreadable.length, asides: kept.filter(k => !k.done).length }));
        return report;
    };

    return {
        init,
        report: () => report,
        // 켠 직후 사용자에게 알릴 것(없으면 null)
        notice: () => {
            if (report.lost) return '대본 저장 칸을 열지 못해 예전에 저장된 대본만 보여요. 앱을 완전히 껐다가 다시 켜 주세요.';
            if (report.unreadable.length) return `대본 ${report.unreadable.length}개를 읽지 못했어요. 앱을 완전히 껐다가 다시 켜 주세요.`;
            return null;
        },
        // 새 칸이 비워져 없어진 대본(없으면 null). gone = 이제 없는 것, back = 옮길 때의 예전 글로 보이는 것(파일 이름), left = 지금 보이는 대본 수
        // 사용자가 안내를 닫을 때까지 켤 때마다 알린다. 그사이 다시 만들었거나 지운 대본은 뺀다
        lost: () => {
            if (mode === 'ls') return null;
            const r = readJson(LOST) || lostNow;
            if (!r) return null;
            const name = (id) => id.replace(/_\d+$/, '');
            const gone = r.gone.filter(id => !mem.has(SCRIPT_PREFIX + id)).map(name);
            const back = r.back.filter(id => mem.has(SCRIPT_PREFIX + id)).map(name);
            if (!gone.length && !back.length && r.gone.length + r.back.length) return null;
            return { gone, back, left: mem.size };
        },
        closeLost: () => { lostNow = null; try { ls().removeItem(LOST); } catch { /* 다음에 켤 때 다시 보인다 */ } },
        // 따로 고친 글 [{ id, key, raw, at, done }]. done = 이미 고름. 지금 글과 같거나 대본을 지웠으면 뺀다
        asides: () => kept.filter(k => mem.has(k.key) && !sameLines(k.raw, mem.get(k.key).raw)),
        pickAside,
        read: (key) => (mode === 'ls' ? ls().getItem(key) : (mem.get(key)?.raw ?? null)),
        keys: () => (mode === 'ls' ? lsKeys(PREFIX) : [...mem.keys()].sort()),
        // 예전 방식(ls)이면 저장 실패를 그 자리에서 던지고 null을 돌려준다. 새 칸이면 다 적힌 뒤의 결과를 약속(Promise)으로 준다.
        write: (key, raw) => {
            if (mode === 'ls') { ls().setItem(key, raw); return null; }
            const rev = nextRev();
            // 휴지통: 지금 옛 칸이 비었으면 '여기까지 봤다'고 적는다 — 방금 비운 것이 옛 칸에서 되살아나도 합치지 않게
            const src = mem.get(key)?.src ?? (merge && ls().getItem(key) == null ? String(Date.now()) : null);
            mem.set(key, { raw, rev, src });
            const done = commit({ key, raw, rev, edited: true, src, del: false, at: Date.now() });
            saving.set(key, done);
            return done;
        },
        // 사용자가 지운 대본: 두 칸에서 모두 지우고, 새 칸에는 '지웠음'을 남긴다(옛 칸이 덜 지워져도 되살아나지 않게)
        remove: (key) => {
            listScript(key, null);
            if (mode === 'ls') {
                ls().removeItem(key);
                if (report.lost) writeNote(key, { rev: nextRev(), del: true }); // 지금 못 여는 새 칸에 남은 것도 다음에 켤 때 지운다
                return Promise.resolve({ ok: true });
            }
            const rev = nextRev();
            let src = mem.get(key)?.src ?? null;
            try {
                const old = ls().getItem(key);
                if (old != null) { src = stamp(old); ls().removeItem(key); }
            } catch { /* 지운 표시가 대신 막는다 */ }
            mem.delete(key);
            dropAsks(key);
            return commit({ key, raw: null, rev, edited: true, src, del: true, at: Date.now() });
        },
        // 아직 적히는 중인 대본이 다 적힐 때까지(새로고침 직전). 오래 걸리면 쪽지를 남기고 넘어간다
        flush: async (ms = 3000) => {
            const until = Date.now() + ms;
            while (pending.size > 0 && Date.now() < until) await new Promise(r => setTimeout(r, 20));
            holdPending();
        },
        // 그 대본의 마지막 저장이 끝난 결과. 기다리는 사이 또 저장하면(표시만 바꾼 저장도) 그쪽까지 기다린다
        saved: async (key) => {
            for (;;) {
                const last = saving.get(key), r = await last;
                if (saving.get(key) === last) return r || { ok: true };
            }
        },
        onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
        close: () => { bc?.close(); db?.close(); db = null; },
    };
}

const store = createScriptStore();
export const initScriptStore = store.init;
export const scriptStoreNotice = store.notice;
export const readScript = store.read;
export const scriptKeys = store.keys;
export const writeScript = store.write;
export const scriptSaved = store.saved;
export const removeScript = store.remove;
export const lostScripts = store.lost;
export const closeLostScripts = store.closeLost;
export const scriptAsides = store.asides;
export const pickScriptAside = store.pickAside;
export const flushScripts = store.flush;
export const onScriptsChanged = store.onChange;

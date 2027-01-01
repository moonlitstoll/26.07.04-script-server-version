// 대본 저장 칸. 대본(gemini_analysis_{이름}_{크기})을 읽고 쓰고 세고 지우는 일은 모두 여기를 거친다.
//
// 예전엔 localStorage(약 5MB, 대본 24개면 거의 참)에 넣었다. 지금은 IndexedDB(기기 남은 공간만큼)에 넣는다.
// 앱 곳곳이 대본을 기다림 없이 읽으므로, 켤 때 한 번 메모리에 올려 두고 읽기는 메모리에서, 쓰기는 메모리+IndexedDB에 한다.
//
// [영상 DB와 따로 두는 까닭] 영상이 든 MediaSmartAnalyzerDB의 버전을 올리면, 옛 판으로 되돌렸을 때(또는 저장돼 있던 옛 화면이
//   열렸을 때) 옛 코드가 VersionError로 영상을 하나도 못 연다. '영상 캐시 비우기'와도 섞이지 않게 DB를 새로 만든다.
// [옛 칸] localStorage의 대본은 옮긴 뒤에도 그대로 둔다(사용자가 그 대본을 지울 때만 같이 지운다). 옛 판으로 되돌리면 옮길 때의 대본이 보인다.
// [새 칸을 못 쓸 때] init이 mode 'ls'로 끝나고, 예전과 똑같이 localStorage를 바로 읽고 쓴다.
// 자세한 경위는 docs/작업기록.md 「대본 저장 칸 (2027-01)」.

export const SCRIPT_PREFIX = 'gemini_analysis_';
const DB_NAME = 'MediaSmartScriptsDB';
const STORE = 'scripts'; // { key, raw, rev, edited, src, del, at }
const KEPT = 'kept';     // 두 칸에서 모두 고친 대본 중 안 쓰기로 한 쪽(지우지 않고 남긴다)
// 급할 때 적어 두는 쪽지: 새 칸에 다 못 적었는데 앱이 숨거나, 새 칸 쓰기가 실패했을 때. 다음에 켤 때 새 칸에 옮겨 적는다.
// 접두사가 대본 키와 달라야 한다 — 옛 판이 대본으로 세지 않게.
const NOTE_PREFIX = 'miniapp_script_wip_';
const MOVED_FLAG = 'miniapp_script_store'; // 새 칸을 써 본 적이 있는 기기인가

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
//  'both'  두 칸에서 모두 고쳤고 옛 칸이 더 최근 — 옛 칸 것을 쓰되 새 칸 것은 KEPT에 남긴다
export function decideScript(old, rec) {
    if (!rec) return 'copy';
    if (old == null) return rec.del ? 'gone' : 'keep';
    if (rec.del) return rec.src !== fingerprint(old) && savedAtOf(old) > rec.at ? 'copy' : 'gone';
    if (!rec.edited) return rec.raw === old || metaOfRaw(old) === null ? 'keep' : 'copy';
    // 새 칸에서 고친 대본: 옛 칸이 옮길 때 그대로면 절대 덮지 않는다. 그 뒤에 옛 판이 저장한 것만 시각을 견준다
    if (rec.src === fingerprint(old)) return 'keep';
    return savedAtOf(old) > savedAtOf(rec.raw) ? 'both' : 'keep';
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
    idb = () => globalThis.indexedDB,
    ls = () => globalThis.localStorage,
    channel = () => (typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('miniapp_scripts')),
    openMs = 5000, loadMs = 30000, writeMs = 15000,
} = {}) {
    let mode = 'ls';         // 'idb'로 바뀌기 전에는 예전 그대로(시험·새 칸을 못 쓰는 기기)
    let db = null;
    let bc = null;
    let lastRev = 0;
    const mem = new Map();     // key → { raw, rev, src } — 지금 대본(지운 것은 없음)
    const pending = new Map(); // key → { rev, raw, del } — 아직 새 칸에 안 적힌 것
    const notes = new Map();   // key → rev — localStorage에 적어 둔 쪽지
    const listeners = new Set();
    let report = { mode, total: 0, copied: 0, matched: 0, failed: [], unreadable: [], both: [] };

    const nextRev = () => (lastRev = Math.max(Date.now(), lastRev + 1));
    const lsKeys = (prefix) => Object.keys(ls()).filter(k => k.startsWith(prefix));

    // ── 쪽지 ──
    const writeNote = (key, { rev, raw, del }) => {
        try {
            ls().setItem(NOTE_PREFIX + key, `${JSON.stringify({ rev, del: !!del })}\n${raw ?? ''}`);
            notes.set(key, rev);
            return true;
        } catch { return false; }
    };
    const readNote = (key) => {
        try {
            const s = ls().getItem(NOTE_PREFIX + key);
            const cut = s.indexOf('\n');
            const { rev, del } = JSON.parse(s.slice(0, cut));
            return { rev, del, raw: del ? null : s.slice(cut + 1) };
        } catch { return null; }
    };
    const dropNote = (key) => {
        notes.delete(key);
        try { ls().removeItem(NOTE_PREFIX + key); } catch { /* 다음에 켤 때 rev를 보고 버린다 */ }
    };

    // ── 새 칸 ──
    const openDb = () => withTimeout(new Promise((resolve, reject) => {
        const req = idb().open(DB_NAME, 1);
        req.onupgradeneeded = () => {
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
            bc?.postMessage(key);
            return { ok: true };
        }
        console.warn('[대본 저장] 새 칸에 못 적음:', err);
        if (writeNote(key, rec)) return { ok: true, held: true };
        // 쪽지 자리도 없으면 예전처럼 옛 칸의 그 대본 자리에 덮어쓴다(다음에 켤 때 더 최근이라 이쪽을 쓴다)
        if (!del) try { ls().setItem(key, raw); return { ok: true, held: true }; } catch { /* 둘 다 꽉 참 */ }
        return { ok: false, reason: isQuotaError(err) ? 'quota' : 'error', message: err?.message || String(err) };
    };

    // 켤 때만 쓰는 쓰기: 정한 뒤로 그 대본이 바뀌었으면(다른 창이 먼저 옮기고 고침) 건드리지 않고 false
    const putIfSame = async (rec, was, keepRaw) => {
        // 그대로 복사하는 것은 디스크 확인을 기다리지 않는다 — 옛 칸이 남아 있고, 켤 때마다 다시 견준다
        const tx = db.transaction([STORE, KEPT], 'readwrite', { durability: rec.edited || keepRaw ? 'strict' : 'relaxed' });
        const done = txDone(tx);
        done.catch(() => {});
        const store = tx.objectStore(STORE);
        const cur = await reqDone(store.get(rec.key));
        const same = (cur?.rev ?? 0) === (was?.rev ?? 0);
        if (same) {
            store.put(rec);
            if (keepRaw) tx.objectStore(KEPT).add({ key: rec.key, raw: keepRaw, at: Date.now() });
        }
        await done;
        return same;
    };
    const getRec = (key) => reqDone(db.transaction(STORE).objectStore(STORE).get(key));

    const load = async () => {
        const keys = await reqDone(db.transaction(STORE).objectStore(STORE).getAllKeys());
        const recs = new Map();
        const store = db.transaction(STORE).objectStore(STORE);
        const got = await Promise.allSettled(keys.map(k => reqDone(store.get(k))));
        got.forEach((r, i) => {
            if (r.status === 'fulfilled' && r.value) { recs.set(keys[i], r.value); lastRev = Math.max(lastRev, r.value.rev); }
            else if (r.status === 'rejected') report.unreadable.push(keys[i]);
        });

        // 쪽지 먼저: 새 칸보다 나중 것만 적용한다
        for (const k of lsKeys(NOTE_PREFIX)) {
            const key = k.slice(NOTE_PREFIX.length);
            const note = readNote(key);
            const was = recs.get(key);
            if (!note || note.rev <= (was?.rev ?? 0)) { dropNote(key); continue; }
            lastRev = Math.max(lastRev, note.rev);
            const old = ls().getItem(key);
            const rec = { key, raw: note.raw, del: note.del, rev: note.rev, edited: true, src: was?.src ?? (note.del || old == null ? null : fingerprint(old)), at: note.rev };
            recs.set(key, rec);
            notes.set(key, note.rev);
            try { await putIfSame(rec, was); dropNote(key); } catch (e) { console.warn('[대본 저장] 쪽지를 새 칸에 못 옮김(쪽지는 그대로 둠):', e); }
        }

        // 옛 칸 → 새 칸. 적고, 다시 읽어 글자까지 견주고, 맞은 것만 새 칸 것을 쓴다
        const oldKeys = lsKeys(SCRIPT_PREFIX);
        const moving = [];
        for (const key of oldKeys) {
            const old = ls().getItem(key);
            if (report.unreadable.includes(key)) { mem.set(key, { raw: old, rev: 0, src: fingerprint(old) }); continue; }
            const was = recs.get(key);
            const act = decideScript(old, was);
            if (act !== 'copy' && act !== 'both') continue;
            const src = fingerprint(old);
            mem.set(key, { raw: old, rev: 0, src }); // 확인될 때까지는 옛 칸 것을 쓴다
            recs.delete(key);
            if (act === 'both') report.both.push(key);
            moving.push({ key, was, keepRaw: act === 'both' ? was.raw : null, rec: { key, raw: old, rev: nextRev(), edited: false, src, del: false, at: Date.now() } });
        }
        await Promise.all(moving.map(async (m) => {
            try {
                const wrote = await putIfSame(m.rec, m.was, m.keepRaw);
                const back = await getRec(m.key);
                if (!wrote) { // 다른 창이 먼저 옮겼다 → 새 칸 것이 기준
                    if (back.del) mem.delete(m.key); else mem.set(m.key, back);
                    return;
                }
                if (back.raw !== ls().getItem(m.key)) throw new Error('다시 읽은 글자가 다름');
                mem.set(m.key, { raw: back.raw, rev: back.rev, src: back.src });
                report.copied++;
            } catch (e) {
                console.warn('[대본 저장] 못 옮김(옛 칸 것을 계속 쓴다):', m.key, e);
                report.failed.push(m.key);
            }
        }));
        for (const [key, r] of recs) if (!r.del) mem.set(key, { raw: r.raw, rev: r.rev, src: r.src });
        report.matched = oldKeys.filter(k => mem.get(k)?.raw === ls().getItem(k)).length;
        report.total = mem.size;
    };

    // 다른 창이 저장·삭제한 대본을 이 창의 메모리에도 반영한다
    const onOther = async ({ data: key }) => {
        try {
            const rec = await getRec(key);
            if (!rec || pending.has(key) || rec.rev < (mem.get(key)?.rev ?? 0)) return;
            lastRev = Math.max(lastRev, rec.rev);
            if (rec.del) mem.delete(key); else mem.set(key, { raw: rec.raw, rev: rec.rev, src: rec.src });
            listeners.forEach(fn => fn());
        } catch (e) { console.warn('[대본 저장] 다른 창의 변경을 못 읽음:', e); }
    };

    // 앱이 숨거나 닫힐 때 아직 새 칸에 안 적힌 대본은 쪽지로 남긴다
    const holdPending = () => { for (const [key, p] of pending) if (notes.get(key) !== p.rev) writeNote(key, p); };

    const init = async () => {
        const t0 = Date.now();
        let usedBefore = false;
        try { usedBefore = !!ls().getItem(MOVED_FLAG); } catch { /* 저장소 접근 불가 */ }
        try {
            db = await openDb();
            await withTimeout(load(), loadMs, '대본 불러오기');
            mode = 'idb';
            try { bc = channel(); if (bc) bc.onmessage = onOther; } catch { bc = null; }
            try { ls().setItem(MOVED_FLAG, '1'); } catch { /* 표시일 뿐 */ }
            if (typeof window !== 'undefined' && window.addEventListener) {
                window.addEventListener('pagehide', holdPending);
                document.addEventListener('visibilitychange', () => { if (document.hidden) holdPending(); });
            }
        } catch (e) {
            console.warn('[대본 저장] 새 칸을 못 써서 옛 칸을 쓴다:', e);
            mode = 'ls';
            mem.clear();
            db?.close();
            db = null;
            report.lost = usedBefore; // 새 칸에 대본이 있는데 못 여는 것일 수 있다 → 화면에 알린다
        }
        report = { ...report, mode, ms: Date.now() - t0 };
        console.info('[대본 저장]', JSON.stringify({ ...report, failed: report.failed.length, unreadable: report.unreadable.length, both: report.both.length }));
        return report;
    };

    return {
        init,
        report: () => report,
        // 켠 직후 사용자에게 알릴 것(없으면 null)
        notice: () => {
            if (report.lost) return '대본 저장 칸을 열지 못해 예전에 저장된 대본만 보여요. 앱을 완전히 껐다가 다시 켜 주세요.';
            if (report.unreadable.length) return `대본 ${report.unreadable.length}개를 읽지 못했어요. 앱을 완전히 껐다가 다시 켜 주세요.`;
            if (report.both.length) return `두 곳에서 따로 고친 대본 ${report.both.length}개는 더 최근에 고친 쪽을 열어요.`;
            return null;
        },
        read: (key) => (mode === 'ls' ? ls().getItem(key) : (mem.get(key)?.raw ?? null)),
        keys: () => (mode === 'ls' ? lsKeys(SCRIPT_PREFIX) : [...mem.keys()].sort()),
        // 예전 방식(ls)이면 저장 실패를 그 자리에서 던지고 null을 돌려준다. 새 칸이면 다 적힌 뒤의 결과를 약속(Promise)으로 준다.
        write: (key, raw) => {
            if (mode === 'ls') { ls().setItem(key, raw); return null; }
            const rev = nextRev();
            const src = mem.get(key)?.src ?? null;
            mem.set(key, { raw, rev, src });
            return commit({ key, raw, rev, edited: true, src, del: false, at: Date.now() });
        },
        // 사용자가 지운 대본: 두 칸에서 모두 지우고, 새 칸에는 '지웠음'을 남긴다(옛 칸이 덜 지워져도 되살아나지 않게)
        remove: (key) => {
            if (mode === 'ls') {
                ls().removeItem(key);
                if (report.lost) writeNote(key, { rev: nextRev(), del: true }); // 지금 못 여는 새 칸에 남은 것도 다음에 켤 때 지운다
                return Promise.resolve({ ok: true });
            }
            const rev = nextRev();
            let src = mem.get(key)?.src ?? null;
            try {
                const old = ls().getItem(key);
                if (old != null) { src = fingerprint(old); ls().removeItem(key); }
            } catch { /* 지운 표시가 대신 막는다 */ }
            mem.delete(key);
            return commit({ key, raw: null, rev, edited: true, src, del: true, at: Date.now() });
        },
        // 아직 적히는 중인 대본이 다 적힐 때까지(새로고침 직전). 오래 걸리면 쪽지를 남기고 넘어간다
        flush: async (ms = 3000) => {
            const until = Date.now() + ms;
            while (pending.size > 0 && Date.now() < until) await new Promise(r => setTimeout(r, 20));
            holdPending();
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
export const removeScript = store.remove;
export const flushScripts = store.flush;
export const onScriptsChanged = store.onChange;

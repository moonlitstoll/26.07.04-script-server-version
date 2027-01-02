import { useState, useEffect, useCallback, useRef } from 'react';
import { mediaStore } from '../utils/MediaStore';
import { getMediaDuration, sanitizeData, graftSpeechEnds, durationMatters } from '../utils/mediaUtils';
import { parseCacheEntry } from '../utils/cacheUtils';
import { SCRIPT_PREFIX as CACHE_PREFIX, scriptKeys, removeScript, onScriptsChanged } from '../utils/scriptStore';
import { clearTrash, clearTrashById } from '../utils/trashUtils';
import { settlePrev } from '../utils/liveMerge';
import { touchRecent, forgetRecent } from '../utils/recentOpen';
import { listItems as cloudListItems, fetchData as cloudFetchData, deleteItem as cloudDeleteItem, uploadMedia as cloudUploadMedia, saveMeta as cloudSaveMeta, CLOUD_ENABLED } from '../services/cloudSync';

const DELETE_FAILED = '대본을 지우지 못했어요. 앱을 껐다가 켠 뒤 다시 지워 주세요.';
const TRASH_LEFT = '대본은 지웠는데 지운 문장 휴지통이 남았어요. 같은 영상을 다시 받아쓰면 휴지통에 옛 문장이 보일 수 있어요.';

// Content-Length 기반으로 진행률을 보고하며 Blob 다운로드.
// 길이를 모르거나 스트림을 못 읽으면 onProgress(null)로 폴백하고 통째로 받는다.
async function fetchBlobWithProgress(url, onProgress) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`media ${res.status}`);
    const total = Number(res.headers.get('Content-Length')) || 0;
    if (!res.body || !total) {
        if (onProgress) onProgress(null);
        return await res.blob();
    }
    const reader = res.body.getReader();
    const chunks = [];
    let received = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.length;
        if (onProgress) onProgress(Math.min(100, Math.round((received / total) * 100)));
    }
    const type = res.headers.get('Content-Type') || 'application/octet-stream';
    return new Blob(chunks, { type });
}

export const useMediaCache = ({
    files,
    setFiles,
    setActiveFileId,
    setShowSettings,
    setShowCacheHistory,
    setIsSwitchingFile,
    resetPlayerState,
    runStage2,
    apiKey,
    stage2Model,
    stage2AbortRef,
    stage2ActiveRef, // Map<fileId, 실행중 개수> — 분석 중인 대본을 다시 열 때 재시작 방지
    autoSpeechEnds,  // 분석이 끝난 대본을 열 때 대사 끝을 한 번도 안 찾았으면 찾기(useMediaAnalysis)
    resumeRelisten,  // 빈 곳을 다시 듣다 꺼진 대본이면 남은 곳만 이어 듣는다(useMediaAnalysis). 시작했으면 true
    stage1RunningId, // (`이름_크기`) → 지금 첫 받아쓰기·빈 곳 다시 듣기가 도는 항목 번호
    filesRef,        // 최신 files 사본(App 소유). setFiles 업데이터 실행 타이밍에 의존하지 않기 위함
    showConfirm,
    showToast,
    onPurge // (`이름_크기`) — 대본을 이 기기에서 지웠을 때(저장 실패 기록·대사 끝 찾은 기억 정리용)
}) => {
    const [cacheKeys, setCacheKeys] = useState([]);
    const [cloudItems, setCloudItems] = useState([]);
    // 진단: 클라우드 조회 상태 (로딩/개수/오류) — 조용한 catch로 안 보이던 문제를 화면에 노출
    const [cloudStatus, setCloudStatus] = useState(null);
    // 클라우드 영상 다운로드 진행률: null(비활성) | { percent: number|null }
    const [cloudDownload, setCloudDownload] = useState(null);
    // 로컬에 영상이 저장된 항목 id 집합 ("{name}_{size}") — 초록 테두리/로컬 삭제 표시용
    const [localVideoIds, setLocalVideoIds] = useState(() => new Set());

    const cacheKeysRef = useRef([]);              // retry에서 최신 로컬 키 참조
    const attemptedUploadsRef = useRef(new Set()); // 세션 내 재업로드 시도한 id (중복 방지)
    const retryingRef = useRef(false);             // 재업로드 동시 실행 방지

    const refreshCacheKeys = useCallback(() => {
        setCacheKeys(scriptKeys());
    }, []);

    // 로컬에 저장된 영상 id 집합 갱신 (삭제/다운로드 후 호출)
    const refreshLocalVideos = useCallback(async () => {
        try {
            const entries = await mediaStore.listEntries();
            setLocalVideoIds(new Set(entries.map(e => e.id)));
        } catch (e) { console.warn('[Cache] 로컬 목록 조회 실패:', e); }
    }, []);

    // 미업로드(로컬에만 있는) 항목을 온라인일 때 클라우드로 자동 재업로드.
    // cloudList: 방금 조회한 클라우드 목록(어떤 게 이미 서버에 있는지 판단).
    const retryPendingUploads = useCallback(async (cloudList) => {
        // [클라우드 OFF] 목록이 빈 배열이면 '전부 미업로드'로 오판해 저장된 영상 전체를
        // IndexedDB에서 읽어들이는 풀스캔이 돈다(모바일에서 프리징 위험) → 아예 진입 금지.
        if (!CLOUD_ENABLED) return;
        if (retryingRef.current || !navigator.onLine) return;
        // [안전장치] 목록을 일부만 받았으면(meta 읽기 실패) 아무것도 올리지 않는다.
        // 빠진 항목을 '미업로드'로 오판하면 이 기기의 옛 로컬 대본이 다른 기기가 올린
        // 최신 대본(분석·speechEnd 포함)을 통째로 덮어쓴다.
        if (cloudList && cloudList.partial) {
            console.warn('[Sync] 클라우드 목록이 불완전 → 자동 재업로드 보류');
            return;
        }
        const cloudIds = new Set((cloudList || []).map(it => `${it.name}_${it.size}`));
        const pending = cacheKeysRef.current.filter(k => {
            const id = k.replace(CACHE_PREFIX, '');
            return !cloudIds.has(id) && !attemptedUploadsRef.current.has(id);
        });
        if (pending.length === 0) return;

        retryingRef.current = true;
        try {
            for (const key of pending) {
                const id = key.replace(CACHE_PREFIX, '');
                attemptedUploadsRef.current.add(id); // 세션 내 1회만 시도 (성공/실패 무관 표시 후, 실패 시 아래서 해제)
                const entry = parseCacheEntry(key);
                const metadata = entry?.metadata;
                if (!entry || !metadata?.name) continue;
                try {
                    const blob = await mediaStore.getFileFlexible(metadata.name, metadata.size);
                    let mediaUrl = null;
                    let dur = metadata.duration || 0;
                    if (blob) {
                        if (!dur) { try { dur = await getMediaDuration(blob); } catch { /* noop */ } }
                        const file = new File([blob], metadata.name, { type: metadata.type || blob.type || 'application/octet-stream' });
                        try { mediaUrl = await cloudUploadMedia(file); } catch (e) { console.warn('[Sync] 영상 업로드 실패:', e); }
                    }
                    await cloudSaveMeta(
                        { name: metadata.name, size: metadata.size, type: metadata.type || '' },
                        entry.rawData,
                        metadata.status || 'extracted',
                        mediaUrl,
                        dur
                    );
                    console.log('[Sync] 미업로드 항목 재업로드 완료:', metadata.name);
                } catch (e) {
                    console.warn('[Sync] 재업로드 실패 (다음 기회에 재시도):', e);
                    attemptedUploadsRef.current.delete(id); // 실패분은 다시 시도 가능하도록 해제
                }
            }
        } finally {
            retryingRef.current = false;
        }
    }, []);

    // 클라우드(다른 기기) 보관함 목록 새로고침 — best-effort. 조회 후 미업로드분 자동 재업로드.
    const refreshCloud = useCallback(async () => {
        setCloudStatus({ loading: true, count: null, error: null });
        try {
            const items = await cloudListItems();
            setCloudItems(items);
            setCloudStatus({ loading: false, count: items.length, error: null });
            retryPendingUploads(items);
        } catch (e) {
            console.warn('[Cloud] 목록 조회 실패:', e);
            setCloudStatus({ loading: false, count: null, error: e.message || String(e) });
        }
    }, [retryPendingUploads]);

    useEffect(() => {
        refreshCacheKeys();
        return onScriptsChanged(refreshCacheKeys); // 다른 창에서 저장·삭제했을 때
    }, [refreshCacheKeys]);

    // cacheKeys를 ref로 미러링 (retry가 최신값 참조)
    useEffect(() => {
        cacheKeysRef.current = cacheKeys;
    }, [cacheKeys]);

    // 온라인 복귀 시 목록 새로고침 → 미업로드분 재업로드
    useEffect(() => {
        const onOnline = () => { refreshCloud(); };
        window.addEventListener('online', onOnline);
        return () => window.removeEventListener('online', onOnline);
    }, [refreshCloud]);

    // 최초 1회 로컬 영상 목록 로드
    useEffect(() => {
        let alive = true;
        (async () => {
            try {
                const entries = await mediaStore.listEntries();
                if (alive) setLocalVideoIds(new Set(entries.map(e => e.id)));
            } catch { /* noop */ }
        })();
        return () => { alive = false; };
    }, []);

    // \ub85c\uceec(IndexedDB \uc601\uc0c1 + localStorage \ub300\ubcf8 + \uc5f4\ub824\uc788\ub294 \ud30c\uc77c) \uc81c\uac70 \u2014 \ud655\uc778\ucc3d \uc5c6\uc74c
    const purgeLocal = async ({ name, size, localKey }) => {
        if (name) {
            try { await mediaStore.deleteFile(name, size); } catch (e) { console.warn("Failed to delete media file:", e); }
        }
        let gone = null;
        if (localKey) {
            gone = removeScript(localKey); // 기다리는 것은 맨 끝에서 — 아래의 '도는 분석 멈추기'가 늦어지면 안 된다
            setCacheKeys(prev => prev.filter(k => k !== localKey));
        }
        // 그 대본의 휴지통도 같이 지운다 — 안 지우면 같은 파일로 대본을 새로 만들었을 때 옛 대본에서 지운 문장이
        // 새 대본의 휴지통에 그대로 나와, 복구하면 새 대본에 옛 문장이 섞인다.
        const trashGone = name ? clearTrash(name, size) : null; // 이것도 맨 끝에서 기다린다
        if (name && onPurge) onPurge(`${name}_${size}`);
        // \ud65c\uc131 \ud30c\uc77c\uc774\uba74 Stage 2 \uc911\ub2e8 \ubc0f \ud30c\uc77c \uc81c\uac70
        if (name) {
            // 이 함수는 IndexedDB 삭제를 await한 뒤라 바깥 files 클로저가 낡았을 수 있다 → 최신 사본에서 찾는다
            const latest = filesRef?.current || files;
            const matchingFile = latest.find(f =>
                f.file?.name === name && (size == null || f.file?.size === size)
            );
            if (matchingFile) {
                stage2AbortRef?.current?.get?.(matchingFile.id)?.abort(); // 지우는 영상의 분석만 멈춘다
                if (setFiles) {
                    // 지금 보던 영상을 지웠을 때만 다른 열린 영상(없으면 홈)으로 넘어간다.
                    // 예전엔 '보던 영상'이 아니라 목록 첫 영상과 비교해, 여러 개를 열었을 때 두 번째 이후를
                    // 지우면 화면이 지워진 영상을 계속 가리키고, 첫 영상을 지우면 보던 화면이 바뀌었다.
                    const nextId = latest.find(f => f.id !== matchingFile.id)?.id ?? null;
                    if (matchingFile.url) URL.revokeObjectURL(matchingFile.url);
                    setFiles(prev => prev.filter(f => f.id !== matchingFile.id));
                    if (setActiveFileId) setActiveFileId(cur => (cur === matchingFile.id ? nextId : cur));
                }
            }
        }
        if (name != null && size != null) {
            forgetRecent(`${name}_${size}`);
            setLocalVideoIds(prev => { const n = new Set(prev); n.delete(`${name}_${size}`); return n; });
        }
        const res = gone ? await gone : { ok: true };
        return res.ok && trashGone && !(await trashGone).ok ? { ok: false, message: TRASH_LEFT } : res;
    };

    // \ud074\ub77c\uc6b0\ub4dc(\uc11c\ubc84) \uc81c\uac70 \u2014 \ud655\uc778\ucc3d \uc5c6\uc74c
    const purgeCloud = async (item) => {
        await cloudDeleteItem({ name: item.name, size: item.size });
        setCloudItems(prev => prev.filter(i => i.folder !== item.folder));
    };

    // \uc774 \uae30\uae30(\ub85c\uceec)\uc5d0\uc11c\ub9cc \uc0ad\uc81c \u2014 \ud074\ub77c\uc6b0\ub4dc\ub294 \uc720\uc9c0
    // rec = { displayName, localKey, cloudItem }
    const deleteLocal = (rec) => {
        const { displayName, localKey, cloudItem } = rec;
        let name = cloudItem?.name ?? null;
        let size = cloudItem?.size ?? null;
        if ((name == null || size == null) && localKey) {
            const meta = parseCacheEntry(localKey)?.metadata;
            if (meta) { name = meta.name; size = meta.size; }
        }
        // 클라우드가 꺼져 있으면(CLOUD_ENABLED=false) '클라우드' 얘기를 하지 않는다 — 꺼진 지 오래인데 문구만 남아 있었다
        const message = (CLOUD_ENABLED && cloudItem)
            ? `"${displayName}"을(를) 이 기기에서 삭제할까요? (서버·다른 기기엔 남아, 다시 열면 받아옵니다)`
            : `"${displayName}"을(를) 이 기기에서 삭제할까요? 대본과 영상이 지워지고 되돌릴 수 없습니다.`;
        showConfirm({
            message,
            onConfirm: async () => {
                let res = null;
                try { res = await purgeLocal({ name, size, localKey }); } catch (e) { console.warn('[Delete] \ub85c\uceec \uc81c\uac70 \uc2e4\ud328:', e); }
                if (res && !res.ok) { showToast({ message: res.message === TRASH_LEFT ? TRASH_LEFT : DELETE_FAILED, type: 'error' }); return; }
                showToast({ message: "\uc774 \uae30\uae30\uc5d0\uc11c \uc0ad\uc81c\ud588\uc2b5\ub2c8\ub2e4", type: "success" });
            }
        });
    };

    // \uc11c\ubc84(\ud074\ub77c\uc6b0\ub4dc)\uc5d0\uc11c \uc0ad\uc81c \u2014 \ub85c\uceec \uc0ac\ubcf8\uc740 \uadf8\ub300\ub85c \ub460
    const deleteServer = (rec) => {
        const { displayName, cloudItem } = rec;
        if (!cloudItem) return;
        showConfirm({
            message: `"${displayName}"\uc744(\ub97c) \uc11c\ubc84(\ud074\ub77c\uc6b0\ub4dc)\uc5d0\uc11c \uc0ad\uc81c\ud560\uae4c\uc694? \ubaa8\ub4e0 \uae30\uae30\uc5d0\uc11c \uc0ac\ub77c\uc9c0\uba70 \ub418\ub3cc\ub9b4 \uc218 \uc5c6\uc2b5\ub2c8\ub2e4.`,
            onConfirm: async () => {
                try { await purgeCloud(cloudItem); } catch (e) { console.warn('[Delete] \uc11c\ubc84 \uc81c\uac70 \uc2e4\ud328:', e); showToast({ message: '\uc11c\ubc84 \uc0ad\uc81c \uc2e4\ud328', type: 'error' }); return; }
                showToast({ message: "\uc11c\ubc84\uc5d0\uc11c \uc0ad\uc81c\ud588\uc2b5\ub2c8\ub2e4", type: "success" });
            }
        });
    };

    // \uc774 \uae30\uae30 \uce90\uc2dc \uc77c\uad04 \ube44\uc6b0\uae30 \u2014 \ud074\ub77c\uc6b0\ub4dc\uc5d0 \uc788\ub294 \ud56d\ubaa9\ub9cc \ub85c\uceec\uc5d0\uc11c \uc81c\uac70(\ubbf8\ub3d9\uae30\ud654 \ud56d\ubaa9\uc740 \ubcf4\uc874)
    const clearLocalCache = () => {
        showConfirm({
            message: CLOUD_ENABLED
                ? "이 기기에 받아둔 영상/대본을 모두 비울까요? (클라우드에 있는 항목은 목록에 남고, 다시 열면 받아옵니다)"
                : "이 기기에 저장된 대본과 영상을 전부 지울까요? 되돌릴 수 없습니다.",
            onConfirm: async () => {
                try {
                    // 클라우드 켜짐: 서버에 있는 것만 지운다(로컬 전용은 보존). 꺼짐: 전부 — 예전엔 꺼진 상태에서
                    // cloudIds가 비어 아무것도 안 지우고 '비웠습니다'만 떴다(2차 점검 뒤 발견).
                    const cloudIds = new Set((cloudItems || []).map(it => `${it.name}_${it.size}`));
                    const all = !CLOUD_ENABLED;
                    const entries = await mediaStore.listEntries();
                    // 지운 대본의 휴지통과 '저장 안 됨' 기록도 같이 지운다 — 안 지우면 방금 지운 대본이 자동 재저장으로 되살아난다
                    const gone = [], trashGone = []; // 지운 결과
                    const forget = (id) => { trashGone.push(clearTrashById(id)); if (onPurge) onPurge(id); };
                    for (const e of entries) {
                        if (!all && !cloudIds.has(e.id)) continue;
                        try { await mediaStore.deleteFile(e.name, e.size); } catch { /* noop */ }
                        gone.push(removeScript(`${CACHE_PREFIX}${e.id}`));
                        forget(e.id);
                    }
                    if (all) {
                        // 영상 없이 대본만 있는 항목도
                        scriptKeys().forEach(k => {
                            gone.push(removeScript(k));
                            forget(k.slice(CACHE_PREFIX.length));
                        });
                    }
                    setCacheKeys(prev => all ? [] : prev.filter(k => !cloudIds.has(k.replace(CACHE_PREFIX, ''))));
                    await refreshLocalVideos();
                    if ((await Promise.all(gone)).some(r => !r.ok)) { showToast({ message: DELETE_FAILED, type: 'error' }); return; }
                    if ((await Promise.all(trashGone)).some(r => !r.ok)) { showToast({ message: TRASH_LEFT, type: 'error' }); return; }
                    showToast({ message: CLOUD_ENABLED ? "이 기기 캐시를 비웠습니다 (클라우드 유지)" : "이 기기의 대본과 영상을 전부 지웠습니다", type: "success" });
                } catch (e) {
                    console.warn('[Cache] \ub85c\uceec \uc77c\uad04 \ube44\uc6b0\uae30 \uc2e4\ud328:', e);
                }
            }
        });
    };

    // keepRecent: 반복(전체·즐겨찾기)이나 ⏮⏭으로 다음·앞 대본을 열 때는 목록 순서를 바꾸지 않는다.
    // 바꾸면 듣고 난 대본들이 거꾸로 쌓여 다음에 목록에서 고를 때 '바로 아래'가 앞 대본이 된다(utils/repeatMode).
    // seamless: 다른 대본으로 넘어가며 바로 틀 때(전체·즐겨찾기 반복의 대본 끝, ⏮⏭·잠금 화면, 길게 누르기).
    //   지금 소리를 멈추지 않은 채 새 소리 파일로 바꾼다. 예전엔 먼저 소리를 멈췄는데, 화면이 꺼져 있으면 크롬이
    //   '소리 안 나는 숨은 페이지'를 바로 얼려 아래 길이 재기(타이머)가 돌지 않았다 → 대본 끝에서 멈추고 잠금 화면
    //   ▶·⏭도 안 먹다가 화면을 켜야 넘어갔다(휴대폰 2026-12-13). 같은 까닭으로 결과가 안 바뀔 때는 길이 재기도 건너뛴다.
    const loadCache = async (key, { keepRecent = false, seamless = false } = {}) => {
        // 목록 정렬: 마지막으로 연 영상이 맨 위. 탭한 순간에 적는다 — 미디어 불러오기를 기다린 뒤에 적으면
        // 그사이 목록으로 돌아왔을 때 순서가 안 바뀐다.
        if (!keepRecent) touchRecent(key.replace(CACHE_PREFIX, ''));
        if (resetPlayerState) resetPlayerState(seamless ? { keepSound: true } : undefined);
        if (setIsSwitchingFile) setIsSwitchingFile(true);

        const cacheEntry = parseCacheEntry(key);
        if (!cacheEntry) {
            showToast({ message: "\uce90\uc2dc \ub370\uc774\ud130 \ub85c\ub4dc\uc5d0 \uc2e4\ud328\ud588\uc2b5\ub2c8\ub2e4.", type: "error" });
            if (setIsSwitchingFile) setIsSwitchingFile(false);
            return;
        }

        try {
            const { rawData, metadata } = cacheEntry;

            let matchingFile = null;
            if (metadata.size) {
                matchingFile = files.find(f => f.file.name === metadata.name && f.file.size === metadata.size);
            } else {
                matchingFile = files.find(f => f.file.name === metadata.name);
            }

            let mediaBlob = null;
            let mediaUrl = null;
            let fileForDuration = matchingFile ? matchingFile.file : null;

            // [재생 주소 항상 새로 발급] 저장소(IndexedDB) 원본이 있으면 그것으로 blob URL을 새로 만든다.
            // 이전에는 이미 열려 있던 항목의 url을 그대로 재사용했는데, 그 주소는 '업로드 때 고른 파일'을
            // 가리키는 임시 링크라 모바일에서 메모리 회수·백그라운드 복귀 후 죽는 일이 잦다.
            // 죽어도 문자열은 남아 앱은 '미디어 있음'으로 판단 → 검은 화면 + 재생 불가가 된다.
            if (metadata.name) {
                try {
                    // 정확 매칭 실패 시 이름 폴백 + 자가 치유 (온디맨드 파일 키 불일치 복구)
                    mediaBlob = await mediaStore.getFileFlexible(metadata.name, metadata.size);
                    if (mediaBlob) {
                        mediaUrl = URL.createObjectURL(mediaBlob);
                        fileForDuration = mediaBlob;
                        // 옛 주소 회수는 '지연' 실행한다. 지금 재생 중인 미디어 요소가 아직 옛 주소를
                        // 물고 있어서, 즉시 회수하면 새 src로 교체되기 전 찰나에 error가 발생해
                        // 자가 복구 로직이 헛돌 수 있다. (중복 항목을 만들지 않으므로 이 주소를
                        // 공유하는 다른 항목은 없어 지연 회수해도 안전하다)
                        const stale = matchingFile?.url;
                        if (stale && stale !== mediaUrl && stale.startsWith('blob:')) {
                            setTimeout(() => { try { URL.revokeObjectURL(stale); } catch { /* noop */ } }, 5000);
                        }
                    }
                } catch (e) {
                    console.error("Failed to load media from store:", e);
                }
            }
            // 저장소에 원본이 없을 때만 기존 주소를 폴백으로 사용 (없는 것보단 낫다)
            if (!mediaUrl && matchingFile?.url) mediaUrl = matchingFile.url;

            // [원격 폴백] 이 기기에 영상이 없으면 같은 항목의 클라우드 mediaUrl로 스트리밍한다.
            // 클라우드로 연 대본도 재분석·감지 시 로컬 캐시 행이 생기는데(persistCache),
            // 그 뒤로는 목록이 로컬 행만 보여주므로 이 폴백이 없으면 '소리 없는 대본'으로 고착된다.
            if (!mediaUrl) {
                const cloudItem = (cloudItems || []).find(it => it.name === metadata.name && String(it.size) === String(metadata.size));
                if (cloudItem?.mediaUrl) {
                    mediaUrl = cloudItem.mediaUrl;
                    console.log('[Cache Load] 로컬 영상 없음 → 클라우드 원격 스트리밍 폴백');
                }
            }

            let cacheDuration = 0;
            // 넘어가며 바로 틀 때: 길이에 따라 대본이 달라지지 않으면(거의 언제나) 길이를 재지 않는다(utils/mediaUtils.durationMatters).
            // 재생기의 길이 표시는 소리 요소가 불러온 뒤 스스로 채운다.
            const skipDuration = seamless && !durationMatters(sanitizeData(rawData, 0));
            if (fileForDuration && !skipDuration) {
                try { cacheDuration = await getMediaDuration(fileForDuration); } catch (e) { console.warn("Failed to get media duration:", e); }
            }
            // 캐시 스냅샷에 없고 화면에만 있던 감지 결과(speechEnd)를 여기서 미리 이식한다.
            // 아래 setFiles 안에서 한 번 더(더 최신 상태로) 이식하지만, 이 data는 미완료 대본의
            // Stage 2 재개(하단 runStage2)에도 그대로 넘어가므로 여기서 안 채우면 Stage 2가
            // speechEnd 없는 배열을 스냅샷으로 삼아 다시 덮어쓴다. graft는 '채우기만' 하므로
            // 두 번 적용해도 안전(멱등).
            // settlePrev: 재분석이 끝나기 전에 닫혀 비어 있는 문장은 옛 분석으로 되돌린다(utils/liveMerge)
            const data = graftSpeechEnds(settlePrev(sanitizeData(rawData, cacheDuration)), matchingFile?.data);

            // [중복 항목 방지] 같은 파일이 이미 열려 있으면 새 항목을 추가하지 않고 그 항목을 갱신한다.
            // 예전에는 열 때마다 항목이 쌓였고 그것들이 '같은 blob URL 문자열'을 공유했다 →
            // 그중 하나를 X로 닫으면 removeFile이 그 주소를 회수해 나머지까지 한꺼번에 검은 화면이 됐다.
            // 빈 곳을 다시 듣는 중에는 첫 대본이 이미 저장돼 있어 목록에서 열 수 있다 → 그 실행의 항목에 붙는다(번역·받아쓰기를 또 시작하지 않는다)
            const runningId = stage1RunningId?.(key.replace(CACHE_PREFIX, '')) || null;
            const id = runningId || (matchingFile ? matchingFile.id : ('cached-' + crypto.randomUUID()));

            const newFileEntry = {
                id,
                file: matchingFile ? matchingFile.file : { name: metadata.name, type: metadata.type || 'video/unknown', size: metadata.size },
                data,
                url: mediaUrl,
                isAnalyzing: !!runningId,
                // 같은 파일의 전사 실패 항목(오류 카드)에 저장된 대본을 열면 오류를 지운다 — 예전엔 error가 남아
                // 멀쩡한 대본 위에 "말소리를 찾지 못했어요" 카드가 덮였다(휴대폰 2026-11-22 01:17 화면)
                error: null,
                isFromCache: true,
                gapNotes: metadata.gapNotes || null, // 글이 오래 빈 곳 표시(services/gapRelisten)
                incomplete: metadata.incomplete || null // 전사를 끝까지 못 받은 지점(있으면 화면에 띠)
            };

            // 이 파일의 Stage 2가 지금 돌고 있는가. f.isAnalyzing으로는 알 수 없다 —
            // 그 값은 '전사(Stage 1) 중'만 true이고 Stage 2 시작 전에 이미 false로 내려간다.
            // 그래서 아래 '분석 중 보호' 가드가 정작 분석 구간을 못 지키고 있었다.
            const stage2Running = !!stage2ActiveRef?.current?.get(id);
            // Stage 2 재개에 넘길 배열 — 최신 사본(filesRef) 기준으로 이식한다. 바깥 클로저(matchingFile)는
            // loadCache의 await 구간(IndexedDB 조회·길이 계산) 사이에 감지가 끝났으면 구버전이라, 그걸 그대로
            // Stage 2에 넘기면 Stage 2가 speechEnd 없는 스냅샷을 기준으로 다시 덮어쓸 수 있다.
            // (예전엔 아래 업데이터 안에서 값을 꺼내고 setTimeout(0)을 기다렸다 — 업데이터가 늦게 돌면 놓쳤다)
            const latestEntry = (filesRef?.current || files).find(f => f.id === id);
            const dataForStage2 = latestEntry && !latestEntry.isAnalyzing && !stage2Running
                ? graftSpeechEnds(data, latestEntry.data)
                : data;
            if (setFiles) setFiles(prev => {
                const existing = prev.find(f => f.id === id);
                if (!existing) return [...prev, newFileEntry];
                // 전사/분석 진행 중인 항목이면 데이터는 건드리지 않고 재생 주소만 되살린다
                // (runStage2가 들고 있는 최신 진행분을 캐시 스냅샷으로 덮어쓰지 않기 위함)
                if (existing.isAnalyzing || stage2Running) return prev.map(f => (f.id === id ? { ...f, url: mediaUrl } : f));
                // [감지 결과 구제] 그 외에는 스냅샷으로 교체하되, 스냅샷에 없고 화면에만 있던
                // speechEnd를 이식한다. 감지는 isAnalyzing을 세우지 않아 위 가드에 안 걸리므로,
                // 저장 실패/저장 전 전환 시 여기서 감지 결과가 통째로 사라지던 경로였다.
                // (prev를 쓰는 이유: 바깥 files 클로저보다 항상 최신)
                const guarded = { ...newFileEntry, data: graftSpeechEnds(newFileEntry.data, existing.data) };
                return prev.map(f => (f.id === id ? { ...f, ...guarded } : f));
            });
            // 화면 사본(filesRef)은 다음 그리기 뒤에야 바뀐다. 바로 이어 도는 분석이 이 대본을 찾아 결과를 넣을 수 있게 먼저 넣어 둔다
            if (filesRef?.current && !filesRef.current.some(f => f.id === id)) filesRef.current = [...filesRef.current, newFileEntry];
            if (setActiveFileId) setActiveFileId(id);
            if (setShowSettings) setShowSettings(false);
            if (setShowCacheHistory) setShowCacheHistory(false);

            const hasPending = dataForStage2.some(d => !d.isAnalyzed);
            // [재시작 방지] 이미 이 파일의 Stage 2가 돌고 있으면 새로 시작하지 않는다.
            // 시작하면 runStage2 첫 줄의 abort가 진행 중이던 배치를 죽이고 마지막 저장 지점부터
            // 다시 돌아, 날아간 배치(동시 2~3개 × 25문장)를 중복 분석하게 된다.
            if (runningId) {
                console.log('[Cache Load] 빈 곳을 다시 듣는 중인 대본 → 그 실행에 붙음');
            } else if (stage2Running) {
                console.log('[Cache Load] 이 대본의 분석이 이미 진행 중 → Stage 2 재시작 건너뜀');
            } else if (seamless) {
                // [저절로 넘어간 대본은 재생만] 누르지 않은 대본에서 유료 요청(남은 분석·대사 끝 찾기)을 시작하지 않는다
                // (2026-12-28 사용자 결정). 남은 분석은 목록·홈에서 직접 열 때 이어진다.
            } else if (!(latestEntry && latestEntry.isAnalyzing) && resumeRelisten?.(id, newFileEntry.file, dataForStage2, metadata)) {
                console.log('[Cache Load] 빈 곳을 다시 듣던 대본 → 남은 곳만 이어서'); // 번역은 이어 듣기가 끝나면 시작한다
            } else if (hasPending && apiKey && newFileEntry.file?.name && runStage2) {
                console.log(`[Cache Load] ${dataForStage2.filter(d => !d.isAnalyzed).length} pending items detected. Resuming Stage 2...`);
                runStage2(id, newFileEntry.file, dataForStage2, apiKey, stage2Model);
            } else if (!hasPending && autoSpeechEnds && !(latestEntry && latestEntry.isAnalyzing)) {
                // 분석이 다 끝난 대본인데 대사 끝을 한 번도 안 찾았으면(분석 도중 홈으로 나갔다 다시 연 경우 등) 지금 찾는다
                autoSpeechEnds(newFileEntry.file, { fileId: id, data: dataForStage2 });
            }
            if (setIsSwitchingFile) setIsSwitchingFile(false);
        } catch (e) {
            console.error("Failed to load cache:", e);
            showToast({ message: "\uce90\uc2dc \ub370\uc774\ud130 \ub85c\ub4dc\uc5d0 \uc2e4\ud328\ud588\uc2b5\ub2c8\ub2e4.", type: "error" });
            if (setIsSwitchingFile) setIsSwitchingFile(false);
        }
    };

    // 클라우드 항목 로드 (다른 기기서 추출한 대본을 불러와 재생)
    const loadCloud = async (item) => {
        touchRecent(`${item.name}_${item.size}`); // 목록 정렬(loadCache 주석 참조)
        if (resetPlayerState) resetPlayerState();
        if (setIsSwitchingFile) setIsSwitchingFile(true);
        try {
            const rawData = await cloudFetchData(item.dataUrl);
            if (!rawData || !Array.isArray(rawData)) throw new Error('클라우드 데이터 형식 오류');

            const data = settlePrev(sanitizeData(rawData, item.duration || 0));

            // [의도적으로 로컬 캐시에 저장하지 않는다]
            // 여기서 saveCacheEntry를 호출하면 다음 방문부터 이 항목이 '로컬 행'이 되어
            // EmptyState/CacheHistoryModal이 무조건 loadCache로 라우팅한다. 그러면
            //  ① 영상 다운로드가 실패했거나 mediaUrl이 아직 없는 항목은 loadCache에 원격
            //     스트리밍 폴백이 없어 재생 불가 대본으로 고착되고,
            //  ② 다른 기기가 올린 갱신(재분석·speechEnd·문장편집)이 영원히 도달하지 못한다
            //     (savedAt 비교 로직이 없어 신선도 판단 불가).
            // 대본 신선도는 fetchData의 CDN 캐시버스트가 담당하고, 재생 성능은 아래
            // 미디어 IndexedDB 저장이 담당한다 — 이 조합이 회귀 없이 두 문제를 모두 푼다.

            // 영상: 로컬(IndexedDB) 캐시 우선 → 없으면 서버에서 통째로 받아 로컬 저장.
            // 한 번 받으면 이후엔 재다운로드 없이 로컬 재생 → seek 시 끊김 없음.
            // 다운로드 실패 시엔 기존처럼 원격 URL 스트리밍으로 폴백.
            let mediaUrl = null;
            if (item.mediaUrl && item.name) {
                try {
                    let blob = await mediaStore.getFileFlexible(item.name, item.size);
                    if (!blob) {
                        setCloudDownload({ percent: 0 });
                        const downloaded = await fetchBlobWithProgress(item.mediaUrl, (percent) => setCloudDownload({ percent }));
                        blob = new File([downloaded], item.name, { type: item.type || downloaded.type || 'video/mp4' });
                        try {
                            // item 신원(name/size)으로 저장 → 이후 loadCache가 동일 키로 찾음
                            await mediaStore.saveFile(blob, { name: item.name, size: item.size });
                            setLocalVideoIds(prev => new Set(prev).add(`${item.name}_${item.size}`));
                        } catch (e) { console.warn('[Cloud] 영상 로컬 저장 실패:', e); }
                    }
                    mediaUrl = URL.createObjectURL(blob);
                } catch (e) {
                    console.warn('[Cloud] 영상 다운로드 실패 → 원격 스트리밍 폴백:', e);
                    mediaUrl = item.mediaUrl;
                }
            }

            const id = 'cloud-' + crypto.randomUUID();
            const newFileEntry = {
                id,
                file: { name: item.name, type: item.type || 'video/unknown', size: item.size },
                data,
                url: mediaUrl,
                isAnalyzing: false,
                isFromCache: true
            };

            if (setFiles) setFiles(prev => [...prev, newFileEntry]);
            // 화면 사본(filesRef)은 다음 그리기 뒤에야 바뀐다. 바로 이어 도는 분석이 이 대본을 찾아 결과를 넣을 수 있게 먼저 넣어 둔다
            if (filesRef?.current && !filesRef.current.some(f => f.id === id)) filesRef.current = [...filesRef.current, newFileEntry];
            if (setActiveFileId) setActiveFileId(id);
            if (setShowSettings) setShowSettings(false);
            if (setShowCacheHistory) setShowCacheHistory(false);

            // 미완료 분석이 남아있으면 Stage 2 재개 (기기 간 이어서 분석)
            const hasPending = data.some(d => !d.isAnalyzed);
            if (hasPending && apiKey && runStage2) {
                console.log(`[Cloud Load] ${data.filter(d => !d.isAnalyzed).length}개 미완료 항목 → Stage 2 재개`);
                runStage2(id, newFileEntry.file, data, apiKey, stage2Model);
            } else if (autoSpeechEnds) {
                autoSpeechEnds(newFileEntry.file, { fileId: id, data });
            }
        } catch (e) {
            console.error('[Cloud] 로드 실패:', e);
            showToast({ message: '클라우드 대본 로드에 실패했습니다.', type: 'error' });
        } finally {
            setCloudDownload(null);
            if (setIsSwitchingFile) setIsSwitchingFile(false);
        }
    };

    return {
        cacheKeys,
        deleteLocal,
        deleteServer,
        clearLocalCache,
        loadCache,
        refreshCacheKeys,
        cloudItems,
        cloudStatus,
        refreshCloud,
        loadCloud,
        localVideoIds,
        cloudDownload
    };
};

import { parseTime } from './timeUtils';
import { tidyTranscriptText, stripSameParen } from './textTidy';

// 종료 시각(endSeconds) 미지정 시 기본으로 채우는 구간 길이(초)
const DEFAULT_GAP_SEC = 3.0;
// startSeconds 오름차순 정렬 비교자
const byStart = (a, b) => a.startSeconds - b.startSeconds;

/**
 * Helper: Get Media Duration
 *
 * ⚠️ 반드시 타임아웃이 있어야 한다 — 예전엔 없어서 앱 전체가 영구히 멈추는 사고가 났다.
 * 크롬은 **백그라운드 탭에서 미디어 엘리먼트의 메타데이터 로딩을 시작하지 않는다.**
 * 0.2초짜리 무음 파일조차 아무 이벤트가 오지 않았고(실측), 게다가 그렇게 걸린 로딩은
 * 탭을 다시 앞으로 가져와도 **되살아나지 않는다**(실측). onloadedmetadata도 onerror도
 * 안 오니 Promise가 영원히 안 끝나고, 호출부의 try/catch는 '거부'만 잡지 '안 끝남'은
 * 못 잡는다 → 전사/감지/재전사/대본열기가 오류 표시도 없이 스피너만 돌며 영구 정지.
 * (이 함수는 8곳에서 await되는 단일 고장점이었다.)
 *
 * 대책: 타임아웃 후 WebAudio(decodeAudioData)로 폴백한다. WebAudio는 백그라운드에서도
 * 정상 동작함을 같은 조건에서 확인했다(6ms 성공). 폴백도 실패하면 reject —
 * 호출부는 이미 전부 try/catch로 duration=0 처리를 하고 있다(0이면 보정/클램프만 생략).
 */
const durationViaWebAudio = async (file) => {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error('AudioContext 미지원');
    const ctx = new AC();
    try {
        const buf = await file.arrayBuffer();
        const decoded = await ctx.decodeAudioData(buf);
        return decoded.duration;
    } finally {
        try { ctx.close(); } catch { /* noop */ }
    }
};

export const getMediaDuration = (file, { timeoutMs } = {}) => {
    // 숨김 상태면 미디어 엘리먼트는 어차피 응답하지 않으므로 짧게 끊고 바로 폴백한다.
    const limit = timeoutMs ?? (typeof document !== 'undefined' && document.hidden ? 1500 : 8000);
    return new Promise((resolve, reject) => {
        const media = document.createElement((file.type || '').startsWith('video') ? 'video' : 'audio');
        let settled = false;
        let url = null;
        const cleanup = (delayRevoke) => {
            media.onloadedmetadata = null;
            media.onerror = null;
            if (url) {
                const u = url; url = null;
                // 진행 중인 읽기가 실패하지 않도록 성공 시엔 회수를 늦춘다(기존 동작 유지)
                if (delayRevoke) setTimeout(() => { try { URL.revokeObjectURL(u); } catch { /* noop */ } }, 5000);
                else { try { URL.revokeObjectURL(u); } catch { /* noop */ } }
            }
        };
        const timer = setTimeout(async () => {
            if (settled) return;
            console.warn(`[Duration] 미디어 엘리먼트 무응답 (${limit}ms, 탭숨김=${document.hidden}) → WebAudio로 폴백`);
            try {
                const d = await durationViaWebAudio(file);
                if (settled) return;
                settled = true; cleanup(false);
                console.log(`[Duration] WebAudio 폴백 성공: ${d.toFixed(2)}초`);
                resolve(d);
            } catch (e) {
                if (settled) return;
                settled = true; cleanup(false);
                reject(new Error(`미디어 길이를 읽지 못했습니다 (엘리먼트 무응답 + WebAudio 실패: ${e?.message || e})`));
            }
        }, limit);

        media.preload = 'metadata';
        media.onloadedmetadata = () => {
            if (settled) return;
            settled = true; clearTimeout(timer); cleanup(true);
            resolve(media.duration);
        };
        media.onerror = () => {
            if (settled) return;
            settled = true; clearTimeout(timer); cleanup(false);
            reject(new Error("Failed to load media metadata. The file may be corrupted or unsupported."));
        };
        url = URL.createObjectURL(file);
        media.src = url;
    });
};

/**
 * [대사 끝 감지 결과 구제] 캐시 스냅샷(snapshot)에 없고 메모리(memory)에만 있는
 * speechEnd/speechEndSkipped를 이식한다.
 *
 * 왜 필요한가: 완료된 대본을 다시 여는 유일한 경로가 loadCache인데, 그건 항목의 data를
 * localStorage 스냅샷으로 통째 교체한다. 감지는 isAnalyzing을 세우지 않아 loadCache의
 * '분석 중 보호' 가드에 걸리지 않으므로, 저장이 실패했거나 저장 전에 전환하면 화면에 떠
 * 있던 감지 결과가 이 교체 한 번에 소멸한다(되돌릴 방법 없음).
 *
 * 안전 규칙 — 채우기만 하고 덮어쓰지 않는다:
 *  - 스냅샷에 이미 speechEnd가 있으면 그대로 둔다 (저장된 값이 항상 우선)
 *  - seconds와 text가 **둘 다** 같을 때만 이식 (재전사로 문장이 바뀌었으면 옛 값은 무효)
 *  - 값 검증은 하지 않는다 — 이미 detect 단계에서 검증을 통과해 메모리에 들어온 값이다
 */
export const graftSpeechEnds = (snapshot, memory) => {
    if (!Array.isArray(snapshot) || !Array.isArray(memory) || memory.length === 0) return snapshot;
    const bank = new Map(); // `${seconds}|${text}` -> { speechEnd, speechEndSkipped }
    for (const m of memory) {
        if (!m || typeof m.seconds !== 'number') continue;
        const hasEnd = typeof m.speechEnd === 'number' && Number.isFinite(m.speechEnd);
        if (!hasEnd && !m.speechEndSkipped) continue;
        bank.set(`${m.seconds}|${m.text || ''}`, {
            speechEnd: hasEnd ? m.speechEnd : undefined,
            speechEndSkipped: !!m.speechEndSkipped,
        });
    }
    if (bank.size === 0) return snapshot;

    let grafted = 0;
    const out = snapshot.map(d => {
        if (!d || typeof d.seconds !== 'number') return d;
        if (typeof d.speechEnd === 'number') return d; // 저장된 값 우선 — 절대 덮어쓰지 않는다
        const hit = bank.get(`${d.seconds}|${d.text || ''}`);
        if (!hit) return d;
        if (typeof hit.speechEnd === 'number') {
            grafted++;
            const next = { ...d, speechEnd: hit.speechEnd };
            delete next.speechEndSkipped;
            return next;
        }
        if (hit.speechEndSkipped && !d.speechEndSkipped) return { ...d, speechEndSkipped: true };
        return d;
    });
    if (grafted > 0) console.log(`[SpeechEnd] 캐시 스냅샷에 없던 감지 결과 ${grafted}개를 화면 상태에서 구제했습니다.`);
    return out;
};

/**
 * sanitizeData의 결과가 영상 길이에 따라 달라질 수 있는가.
 * 길이는 '모든 시각이 영상 길이를 넘으면 HH:MM:SS를 다시 읽는' 보정에만 쓰이고, 그 보정은 시각 글자가
 * 세 칸(콜론 두 개)인 문장만 바꾼다 → 그런 문장이 하나도 없으면 길이를 몰라도 결과가 똑같다.
 * 화면이 꺼진 채 다음 대본으로 넘어갈 때(useMediaCache.loadCache의 seamless) 길이 재기를 건너뛰는 근거다 —
 * 숨은 페이지에서 길이 재기는 타이머(1.5초)와 파일 통째 디코딩을 기다려야 해서, 그사이 소리가 끊기면 크롬이 페이지를 얼린다.
 * sanitized: sanitizeData(data, 0)의 결과.
 */
export const durationMatters = (sanitized) => Array.isArray(sanitized) && sanitized.some(item => {
    const ts = String(item?.timestamp || '');
    return ts.replace(/[^\d:.]/g, '').split(':').length === 3;
});

/**
 * Helper: Sanitize & Sort Data
 * duration: 영상 총 길이(초). 0이면 보정 스킵.
 */
export const sanitizeData = (data, duration = 0) => {
    if (!Array.isArray(data)) {
        console.error("Data is not an array:", data);
        return [];
    }
    let result = data
        .filter(item => item && typeof item === 'object') // Filter null/non-objects
        .map(item => {
            // Map shortened keys back to original keys if present
            const timestamp = item.s || item.timestamp;
            const secondsValue = item.v !== undefined ? item.v : item.seconds;
            const endValue = item.e !== undefined ? item.e : item.endSeconds;
            const speaker = item.sp || item.speaker || "";
            // 받아쓰기 찌꺼기(`km(km)`, 앞의 `[화자] ||`)는 여기서 뗀다 — 열 때·저장할 때 모두 지나는 곳 (utils/textTidy.js)
            let text = tidyTranscriptText(item.o || item.text || "(No text)");
            const translation = item.t || item.translation || "";

            // MASTER SECOND ENGINE (Float Precision)
            // PRIORITIZE TIMESTAMP STRING to match user view exactly
            let startSeconds = 0;
            if (typeof timestamp === 'string' && timestamp.length > 0) {
                startSeconds = parseTime(timestamp);
            } else if (typeof secondsValue === 'number') {
                startSeconds = secondsValue;
            }
            startSeconds = isNaN(startSeconds) ? 0 : startSeconds;

            const seconds = startSeconds;
            let endSeconds = seconds + DEFAULT_GAP_SEC;
            if (typeof endValue === 'number') {
                endSeconds = endValue;
            }

            return {
                s: timestamp,
                timestamp,
                seconds,
                startSeconds, // Explicit float for sync
                endSeconds,
                speaker, // 화자 정보 포함
                o: text,
                text,
                translation,
                analysis: stripSameParen(item.a || item.analysis || ""),
                // 전사의심(규칙15) 플래그: 여기서 통과시키지 않으면 캐시 재로드 때 배지가 유실된다
                transcriptSuspect: item.transcriptSuspect || "",
                // 딱지 늘리기 검사 결과(services/suspectCheck.js) — 여기서 안 통과시키면 다시 열 때 딱지가 사라진다
                ...(item.suspectMark && typeof item.suspectMark === 'object' && typeof item.suspectMark.t === 'string'
                    ? { suspectMark: { t: item.suspectMark.t, w: Array.isArray(item.suspectMark.w) ? item.suspectMark.w.filter(x => typeof x === 'string') : [], by: Array.isArray(item.suspectMark.by) ? item.suspectMark.by.filter(x => typeof x === 'string') : [] } }
                    : {}),
                // 대사 끝 시각(감지 패스가 채움, 선택 필드) — 숫자일 때만 통과, 아니면 필드 자체를 만들지 않음
                ...(typeof item.speechEnd === 'number' && Number.isFinite(item.speechEnd) ? { speechEnd: item.speechEnd } : {}),
                // 감지를 시도했으나 모델이 끝을 판단 못 한 문장 표시 (재요청 반복 방지 — 없으면 필드 생략)
                ...(item.speechEndSkipped ? { speechEndSkipped: true } : {}),
                // 이 문장을 분석한 규칙 버전(av)과, 재분석 중 보관한 옛 분석(_prev) — 여기서 안 통과시키면 저장·다시 열기 때 사라진다
                ...(typeof item.av === 'number' ? { av: item.av } : {}),
                ...(item._prev && typeof item._prev === 'object' ? { _prev: item._prev } : {}),
                isAnalyzed: item.isAnalyzed || !!(item.a || item.analysis)
            };
        })
        .filter(item => item.text && item.text.trim() !== "")
        .sort(byStart);

    // [자동 보정] AI가 HH:MM:SS 형태로 타임스탬프를 출력하여
    // 모든 startSeconds가 영상 길이를 초과하는 경우, 3파트 타임스탬프를 재해석
    if (duration > 0 && result.length > 0) {
        const nonZeroItems = result.filter(r => r.startSeconds > 0);
        const allExceed = nonZeroItems.length > 0 && nonZeroItems.every(r => r.startSeconds > duration);

        if (allExceed) {
            console.warn(`[SanitizeData] 모든 타임스탬프(${nonZeroItems[0].startSeconds}s~)가 영상 길이(${duration}s)를 초과. 3파트 재해석 시도...`);
            result = result.map(item => {
                const ts = String(item.timestamp || '');
                const parts = ts.replace(/[^\d:.]/g, '').split(':');
                if (parts.length === 3) {
                    // "00:51:50.00" → 실제 의미: 0분 51초 50센티초 = 51.50초
                    // parts[0]=HH(무시할 분), parts[1]=실제 초, parts[2]=소수점 이하
                    const mm = parseFloat(parts[0]) || 0;
                    const ss = parseFloat(parts[1]) || 0;
                    const cc = parseFloat(parts[2]) || 0;
                    const corrected = (mm * 60) + ss + (cc / 100);

                    // 보정된 타임스탬프 문자열도 업데이트
                    const correctedMin = Math.floor(corrected / 60);
                    const correctedSec = (corrected % 60).toFixed(2).padStart(5, '0');
                    const correctedTimestamp = `${String(correctedMin).padStart(2, '0')}:${correctedSec}`;

                    return {
                        ...item,
                        seconds: corrected,
                        startSeconds: corrected,
                        endSeconds: corrected + DEFAULT_GAP_SEC,
                        timestamp: correctedTimestamp,
                        s: correctedTimestamp
                    };
                }
                return item;
            }).sort(byStart);
            console.log(`[SanitizeData] 보정 완료. 첫 번째 항목: ${result[0]?.startSeconds}s, 마지막: ${result[result.length - 1]?.startSeconds}s`);
        }
    }

    return result;
};

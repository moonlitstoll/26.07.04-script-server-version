import { readScript } from './scriptStore';

// 기록 창 배지. running = 이 영상의 전사·분석이 '지금' 돌고 있는가(App이 알려 준다 — 저장본만으로는 모른다).
// 예전엔 덜 분석된 대본이면 무조건 깜박이는 "ANALYZING"이라, 실패 문장이 남은 채 끝났거나 중간에 멈춘 영상도
// 계속 진행 중처럼 보였다(2026-10-11 점검 #13: 233/258에서 끝난 영상이 계속 깜박임). 지금은 돌고 있을 때만 깜박이고,
// 끝났는데 실패가 남았으면 '일부 실패', 멈췄으면 '멈춤'(둘 다 열면 남은 문장을 이어서 분석한다).
export function cacheStatusOf(cachedData, { running = false } = {}) {
    let statusText = "분석 전";
    let badgeColor = "bg-gray-100 text-gray-600 dark:bg-slate-700 dark:text-slate-300";
    let progressText = "";
    if (!cachedData || !Array.isArray(cachedData.data)) return { statusText, badgeColor, progressText };

    const total = cachedData.data.length;
    const analyzed = cachedData.data.filter(d => d.isAnalyzed).length;
    progressText = `${analyzed}/${total} 문장`;

    if (total > 0 && analyzed === total) {
        statusText = "완료";
        badgeColor = "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 font-black";
    } else if (running) {
        statusText = "분석 중";
        badgeColor = "bg-sky-100 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300 animate-pulse font-bold";
    } else if (cachedData.metadata?.status === 'partial') {
        statusText = "일부 실패";
        badgeColor = "bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300 font-bold";
    } else if (analyzed > 0) {
        statusText = "멈춤";
        badgeColor = "bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300 font-bold";
    } else if (cachedData.metadata?.status === 'extracted') {
        statusText = "분석 전";
        badgeColor = "bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300 font-bold";
    }
    return { statusText, badgeColor, progressText };
}

// 목록은 그릴 때마다 모든 대본의 배지를 묻는다 → 저장된 글자가 그대로면 지난번에 센 것을 다시 쓴다.
// 대본을 큰 저장 칸으로 옮겨 수십 편이 쌓일 수 있으므로, 매번 전부 풀면 목록이 느려진다.
const counted = new Map(); // 대본 키 → { raw, slim }
function slimOf(cacheKey) {
    const raw = readScript(cacheKey);
    const hit = counted.get(cacheKey);
    if (hit && hit.raw === raw) return hit.slim;
    const p = JSON.parse(raw);
    const slim = p && Array.isArray(p.data)
        ? { data: p.data.map(d => ({ isAnalyzed: d.isAnalyzed })), metadata: { status: p.metadata?.status } }
        : null;
    if (raw === null) counted.delete(cacheKey); else counted.set(cacheKey, { raw, slim });
    return slim;
}

export function getCacheStatus(cacheKey, opts) {
    try {
        return cacheStatusOf(slimOf(cacheKey), opts);
    } catch (e) {
        console.error("Error parsing history cache:", e);
        return cacheStatusOf(null);
    }
}

// 저장할 때 붙이는 상태 — 문장이 없으면 'extracted', 전부 분석됐으면 'completed', 아니면 'analyzing'.
// 위 목록 표시(getCacheStatus)와 같은 기준(문장 0개는 완료가 아님). 예전엔 호출부 9곳이 제각각 계산해
// 0개일 때 결과가 서로 달랐다(휴지통 복구는 [].every가 true라 'completed').
export function saveStatusOf(data) {
    if (!Array.isArray(data) || data.length === 0) return 'extracted';
    return data.every(d => d.isAnalyzed) ? 'completed' : 'analyzing';
}

// 클라우드 전용 항목(이 기기에 저장본 없음)의 배지 — 기록 창과 첫 화면이 같은 모양(TranscriptRow)
export function cloudStatusOf(item) {
    const done = item?.status === 'completed';
    return {
        statusText: done ? '완료' : '분석 전',
        badgeColor: done
            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 font-black'
            : 'bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300 font-bold',
        progressText: '',
    };
}

// 목록 줄 아이콘용: 파일 이름 확장자로 영상/소리 구분
export const isVideoName = (n) => /\.(mp4|mov|mkv|webm|avi|m4v)$/i.test(n || '');

export function getCacheDisplayName(cacheKey) {
    return cacheKey.replace('gemini_analysis_', '').replace(/_\d+$/, '');
}

// 검색용으로 글자를 접는다: 성조·모음 기호를 떼고(Kiểm → kiem) đ → d, 대소문자 무시.
// 휴대폰에서 베트남어 제목을 기호 없이 치면 못 찾았다(2026-12-08 점검: 'kiem chung' → 0건).
export const foldForSearch = (s) => String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .toLowerCase();

// 대본 이름이 검색어에 맞는가. 검색어가 비면 늘 맞다. 기호를 넣어 쳐도(Kiểm) 맞는다.
export const matchesSearch = (name, query) => {
    const q = foldForSearch(query).trim();
    return !q || foldForSearch(name).includes(q);
};

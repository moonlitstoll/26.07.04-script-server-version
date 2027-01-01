// 말소리가 거의 없는 영상 경고 (2026-12-13 사용자 결정 — 휴대폰 확인에서 잡음만 든 6분 파일을 받아쓰기 모델이
// 베트남어 31문장으로 지어내 '완료'로 저장했다. 31문장 전부에 '두 번 듣기' 딱지가 붙었지만 전체 경고는 없었다).
// 문장의 절반 넘게 '두 번 듣기'(suspectMark.by에 'listen') 딱지가 붙어 있으면 대본 맨 위에 경고 줄을 띄운다.
// 대본은 지우지도 바꾸지도 않는다. 저장된 대본도 열 때 같은 기준이라 그대로 보인다.
// 두 번 듣기는 1단계가 3.1 Flash Lite나 Transcribe 1일 때만 돌아(services/suspectCheck.js#listensTwice), 다른 모델로 받아쓴 대본엔 경고가 안 뜬다.
// 순수 모듈 — 테스트 대상(utils/__tests__/noiseWarning.test.js).

/** 지금 글자에 붙은 '두 번 듣기' 딱지인가(글자를 고치면 딱지와 함께 빠진다) */
export function hasListenMark(item) {
    const m = item?.suspectMark;
    return !!(m && m.t === item.text && Array.isArray(m.by) && m.by.includes('listen'));
}

/** { marked: 두 번 듣기 딱지 문장 수, total: 글자가 있는 문장 수, show: 절반 넘음 } */
export function noiseWarningOf(data) {
    const lines = (Array.isArray(data) ? data : []).filter(d => d && String(d.text || '').trim());
    const marked = lines.filter(hasListenMark).length;
    return { marked, total: lines.length, show: lines.length > 0 && marked * 2 > lines.length };
}

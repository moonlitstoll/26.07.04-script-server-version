// 전사(1단계) 실패 화면의 문구. 예전엔 SDK 원문("[GoogleGenerativeAI Error] … 400 Bad Request")을 그대로 보여 줘서
// 비개발자가 왜 실패했는지, 뭘 눌러야 하는지 알 수 없었다. 여기서 사유별 한국어 한 줄 + 맞는 버튼으로 바꾼다.
// 순수 함수 — 화면 없이 테스트한다. 원문은 '자세히'로 접어 둔다(raw).

// 호출부가 앞에 붙이는 머리말 — 사용자에겐 뜻이 없다.
const PREFIXES = [/^Analysis failed:\s*/i, /^API Error \(Stage 1\):\s*/i, /^Retry Analysis Error:\s*/i];

export function stage1FailureNotice(errorText) {
    const raw = String(errorText || '').trim();
    let msg = raw;
    for (const p of PREFIXES) msg = msg.replace(p, '');
    // 0줄일 때 gemini.js가 붙인 꼬리 "(받은 글 N자, …)" — 그 안의 숫자·낱말("540자", "500 nghìn", "offline")이
    // 아래 키·5xx·한도·인터넷 규칙에 걸리지 않게 떼어 두고 따로 본다(독립 검토 2026-11-23)
    const tail = msg.match(/\s*\(받은 글 (\d+)자, 시각 못 읽은 줄 (\d+)개[^]*$/);
    if (tail) msg = msg.slice(0, tail.index);

    // gemini.js가 이미 "[오류: 구글 서버 과부하] 설명…"처럼 한국어로 만든 것은 머리말을 제목으로 쓴다
    const bracket = msg.match(/^\[오류:\s*([^\]]+)\]\s*(.*)$/s);
    if (bracket) return { title: bracket[1].trim(), detail: bracket[2].trim(), action: 'retry', raw };

    if (/API key not valid|API_KEY_INVALID|API Key is required|Please set Gemini API Key|PERMISSION_DENIED|\b403\b|\b401\b/i.test(msg)) {
        return { title: 'API 키 문제예요', detail: '설정에서 Gemini 키가 맞는지 확인해 주세요. 키를 새로 받았으면 다시 붙여 넣으세요.', action: 'settings', raw };
    }
    if (/RECITATION|저작권/i.test(msg)) {
        return { title: '저작권 필터에 걸렸어요', detail: msg.replace(/^.*?(설정|방지|간격)/s, '$1') || '설정 > 고급 설정에서 저작권 차단 피하기를 켜고 다시 시도해 보세요.', action: 'settings', raw };
    }
    if (/\b429\b|RESOURCE_EXHAUSTED|quota/i.test(msg)) {
        return { title: '요청 한도에 걸렸어요', detail: '1분쯤 뒤에 다시 시도해 주세요. 무료 한도를 다 썼으면 내일 다시 할 수 있어요.', action: 'retry', raw };
    }
    // 구글 파일 보관함 올리기 실패 원문(gemini.js uploadToGemini). 'Upload failed (500)'이 아래 5xx 규칙에 먼저 걸리지 않게 앞에 둔다.
    // 전사 실패는 gemini.js가 [오류: 소리 올리기 실패]로 바꿔 보내 위 머리말 규칙에서 끝난다 — 이건 원문이 그대로 온 경우용
    if (/Upload start failed|Upload failed \(|File not ready: state=|업로드 URL을 받지 못했습니다/i.test(msg)) {
        return { title: '소리를 올리지 못했어요', detail: '구글 파일 보관함에 소리를 올리다 실패했어요. 인터넷 연결을 확인하고 잠시 후 다시 시도해 주세요.', action: 'retry', raw };
    }
    if (/\b503\b|UNAVAILABLE|overloaded|\b5\d\d\b/i.test(msg)) {
        return { title: '구글 서버가 붐벼요', detail: '잠시 후 다시 시도해 주세요. 대개 몇 분 안에 풀려요.', action: 'retry', raw };
    }
    // 숨긴 '긴 영상 나눠 받아쓰기'를 켜라는 말은 뺐다(2026-12-13). [설정 열기] 버튼은 그대로 둔다(사용자 결정 화면 그림대로)
    // 크기 안내는 정말 크기 오류일 때만(2026-12-13): 예전엔 'exceeds' 낱말 하나로도 떠서 다른 오류가 '너무 커요'로 보일 수 있었다.
    // ① 요청이 너무 큼 — 413 / "Request payload size exceeds the limit" / "Request Entity Too Large".
    //    앱 기준이 아니라 구글 한 요청 한도(약 20MB)라 '15분'은 근거 없는 숫자였다 → 뺌
    if (/\b413\b|request entity too large|payload (?:size )?(?:is )?too large|payload size exceeds|\b(?:file|request|audio|media) (?:is )?too large/i.test(msg)) {
        return { title: '파일이 너무 커요', detail: '구글이 한 번에 받는 크기(약 20MB)를 넘었어요. 다시 시도해 보고, 계속 안 되면 영상을 짧게 잘라서 올려 주세요.', action: 'settings', raw };
    }
    // ② 소리가 너무 김 — "input token count (N) exceeds the maximum number of tokens allowed"
    if (/token count[^.]*exceeds|exceeds the maximum number of tokens|too many tokens/i.test(msg)) {
        return { title: '영상이 너무 길어요', detail: 'AI가 한 번에 들을 수 있는 길이를 넘었어요. 영상을 몇 부분으로 잘라서 올려 주세요.', action: 'settings', raw };
    }
    if (/Failed to fetch|NetworkError|network error|ERR_INTERNET|ERR_NETWORK|offline/i.test(msg)) {
        return { title: '인터넷이 끊겼어요', detail: '연결을 확인한 뒤 다시 시도해 주세요.', action: 'retry', raw };
    }
    // AI가 대본을 보냈는데 앱이 시각 모양을 못 읽어 한 줄도 못 쓴 경우 — '말소리 없음'이라고 하면 파일 탓으로 오해한다.
    // 음악·효과음 줄처럼 읽었지만 일부러 걸러 낸 경우(시각 못 읽은 줄 0개)는 그대로 '말소리 없음'
    if (/No valid data found/i.test(msg) && tail && Number(tail[1]) >= 50 && Number(tail[2]) > 0) {
        return { title: '받은 대본을 읽지 못했어요', detail: 'AI가 대본을 보냈지만 앱이 그 모양을 읽지 못했어요. 다시 시도해 보고, 계속 안 되면 아래 자세히를 보여 주세요.', action: 'retry', raw };
    }
    if (/No valid data found|music\/noise/i.test(msg)) {
        return { title: '말소리를 찾지 못했어요', detail: '이 파일은 음악이나 소음만 있을 수 있어요. 다른 파일로 해 보세요.', action: 'retry', raw };
    }
    if (/오디오 데이터가 비어 있음|size=0B/i.test(msg)) {
        return { title: '소리를 꺼내지 못했어요', detail: '파일이 깨졌거나 소리 트랙이 없을 수 있어요. 다른 파일로 해 보세요.', action: 'retry', raw };
    }
    // 우리가 쓴 한국어 안내(중단·취소)는 그대로 제목으로
    if (/^[가-힣]/.test(msg) && msg.length <= 60) return { title: msg, detail: '', action: 'retry', raw };

    return { title: '받아쓰기에 실패했어요', detail: '잠시 후 다시 시도해 주세요. 계속 안 되면 아래 자세히를 눌러 보여 주세요.', action: 'retry', raw };
}

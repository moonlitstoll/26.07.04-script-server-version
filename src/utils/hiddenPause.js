// [화면 숨김 멈춤 되살리기] (2026-12-14, 휴대폰 실측)
// 크롬(안드로이드)은 영상 트랙이 든 파일이면 <audio>로 틀어도 페이지가 숨는 순간(홈으로 나가기·화면 끄기) 소리를 멈춘다.
// 숨김 1ms 뒤 pause가 오고, 앱 코드는 pause()를 부르지 않는다(앱 코드를 다 빼고 new Audio(mp4)만 틀어도 멈춤).
// 소리만 든 mp3는 멈추지 않는다. 숨은 상태에서 play()를 다시 불러도 크롬이 곧바로 또 멈춘다.
// 그런데 숨은 뒤에 '새로 불러온' 재생기는 숨김 알림을 받지 않아 멈추지 않는다(같은 주소를 다시 넣고 그 자리에서 틀면
// 25초 넘게 계속 재생 — 휴대폰 실측. 화면 끈 채 다음 대본으로 넘어가기가 되는 것도 같은 이유).
// 그래서 숨은 직후의 '앱이 시키지 않은 멈춤'만 골라, 같은 주소를 다시 불러와 듣던 자리부터 이어 튼다.
// 잠금 화면에서 사람이 누른 ⏸는 다시 틀면 안 된다 → 숨은 뒤 짧은 시간(REVIVE_WINDOW_MS) 안의 멈춤만 본다.
// 안 통하면(크롬이 이 빈틈을 막으면) 예전과 같다: 멈춘 채로 있고 잠금 화면 ▶로 다시 튼다.

export const REVIVE_WINDOW_MS = 1000;

// 되살릴 멈춤인가. 시각은 모두 ms.
//  hidden: 지금 페이지가 숨어 있나 / hiddenAt: 숨은 시각 / now: 멈춘 시각 / ended: 끝까지 들어서 멈춘 것인가
//  appPausedAt: 앱이 직접 pause()를 부른 마지막 시각 / revivedAt: 이번에 숨은 뒤 이미 되살린 시각(0이면 아직)
export function shouldReviveHiddenPause({ hidden, hiddenAt, now, ended, appPausedAt = 0, revivedAt = 0 }) {
    if (!hidden || !hiddenAt || ended) return false;
    if (now < hiddenAt || now - hiddenAt > REVIVE_WINDOW_MS) return false;
    if (appPausedAt && appPausedAt >= hiddenAt - REVIVE_WINDOW_MS) return false;   // 앱이 멈춘 것(대본 바꾸기 등)
    if (revivedAt && revivedAt >= hiddenAt) return false;                           // 숨을 때마다 한 번만
    return true;
}

// 같은 주소를 다시 넣어 재생기를 새로 만들고, 듣던 자리·배속 그대로 튼다. play()의 약속을 돌려준다.
export function reloadAndPlay(v) {
    const t = v.currentTime;
    const rate = v.playbackRate;
    const src = v.currentSrc || v.src;
    v.src = src;                    // 같은 값이라도 다시 넣으면 처음부터 다시 불러온다(새 재생기)
    try { v.playbackRate = rate; } catch { /* noop */ }   // 다시 불러오면 기본 배속으로 돌아간다
    try { v.currentTime = t; } catch { /* noop */ }       // 불러오기 전에 적어 두면 그 자리에서 시작한다
    return v.play();
}

// 소리 요소에 붙인다. 떼는 함수를 돌려준다.
//  getAppPausedAt: 앱이 마지막으로 pause()를 부른 시각 / onRevive(promise): 되살렸을 때(재생 상태 맞추기·기록)
export function attachHiddenPauseRevive(v, doc, { getAppPausedAt = () => 0, onRevive, now = () => Date.now() } = {}) {
    let hiddenAt = doc.hidden ? now() : 0;
    let revivedAt = 0;
    const onVis = () => { hiddenAt = doc.hidden ? now() : 0; };
    const onPause = () => {
        const t = now();
        if (!shouldReviveHiddenPause({ hidden: doc.hidden, hiddenAt, now: t, ended: v.ended, appPausedAt: getAppPausedAt(), revivedAt })) return;
        revivedAt = t;
        let p;
        try { p = reloadAndPlay(v); } catch (e) { p = Promise.reject(e); }
        if (onRevive) onRevive(p);
    };
    doc.addEventListener('visibilitychange', onVis);
    v.addEventListener('pause', onPause);
    return () => {
        doc.removeEventListener('visibilitychange', onVis);
        v.removeEventListener('pause', onPause);
    };
}

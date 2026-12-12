// 화면 켜 두기 — 받아쓰기·번역이 도는 동안만 화면이 저절로 꺼지지 않게 잡아 둔다(Screen Wake Lock).
// 화면이 꺼지면 앱이 멈춰 긴 영상이 중간에 서기 때문이다(개선안 2026-12-12).
// 브라우저는 앱이 뒤로 가면 이 잠금을 스스로 풀고 돌아와도 다시 걸어 주지 않는다 → 돌아올 때마다 다시 건다.
// 지원하지 않거나 거절하면(절전 모드 등) 아무 말 없이 넘어간다 — 작업 자체는 그대로 돈다.
// 화면 없이 시험하려고 브라우저 것(nav·doc)은 밖에서 받는다.
export function createWakeLock({ nav, doc, onChange = () => {} }) {
    let want = false;    // 지금 켜 둬야 하나
    let lock = null;     // 잡고 있는 잠금
    let asking = false;  // 요청이 답을 기다리는 중
    let again = false;   // 기다리는 사이 앱에 돌아왔다 → 답이 온 뒤 한 번 더 본다

    const drop = (l) => { try { Promise.resolve(l.release()).catch(() => {}); } catch { /* 이미 풀림 */ } };

    const acquire = async () => {
        if (!want || lock || doc.visibilityState !== 'visible' || typeof nav?.wakeLock?.request !== 'function') return;
        if (asking) { again = true; return; }
        asking = true;
        again = false;
        try {
            const got = await nav.wakeLock.request('screen');
            if (!want) {
                drop(got); // 기다리는 사이 작업이 끝났다 — 잡자마자 푼다
            } else if (!got.released) {
                lock = got;
                got.addEventListener('release', () => {
                    if (lock !== got) return;
                    lock = null;
                    onChange(false);
                });
                onChange(true);
            }
        } catch { /* 거절됨 — 조용히 넘어간다 */ } finally {
            asking = false;
        }
        if (again) { again = false; acquire(); }
    };

    return {
        set(on) {
            want = on;
            if (on) { acquire(); return; }
            if (!lock) return;
            const l = lock;
            lock = null;
            onChange(false);
            drop(l);
        },
        onVisible: acquire, // visibilitychange 때 부른다(숨겨질 때 불려도 위에서 걸러진다)
    };
}

// 받아쓰는 동안 보이는 진행 한 줄 — "12분 / 51분 · 71문장".
// 문장 수만 있으면 얼마나 남았는지 알 수 없었다(휴대폰 점검 2026-12-12). 앞 시각 = 지금까지 받은 마지막 문장의 시작.
// 1분이 안 되는 영상은 초로 적는다. 길이를 모르면(0) 문장 수만.
export function transcribeProgress(lines, durationSec) {
    const n = lines?.length || 0;
    if (n === 0) return '';
    const count = `${n}문장`;
    const total = Number(durationSec);
    if (!(total > 0)) return count;
    const at = Math.min(total, lines.reduce((m, d) => Math.max(m, Number(d?.seconds) || 0), 0));
    if (total < 60) return `${Math.floor(at)}초 / ${Math.round(total)}초 · ${count}`;
    const totalMin = Math.round(total / 60);
    return `${Math.min(totalMin, Math.floor(at / 60))}분 / ${totalMin}분 · ${count}`;
}

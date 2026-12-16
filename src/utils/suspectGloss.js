// 의심 단어 빨간 표시 (2026-12-13 '지어낸 뜻 가리기'로 시작 → 2026-12-16 사용자 결정으로 뜻은 가리지 않고 빨간색으로만 표시).
// 2026-12-16: "틀린 것 같아 보이는 것도 뜻이 안 나오게 하지 말고 분석은 똑같이, 해설에는 빨간색으로 쳐 놓고 내가 보고 골라서 재전사"
//  → 뜻 글자는 그대로 두고 단어(물결 밑줄)와 뜻을 빨간색으로 칠하기만 한다. 아래 '가린다'는 설명은 처음 만들 때의 것.
// 잘못 받아쓴 단어에도 번역이 그럴듯한 뜻을 지어 붙인다(예: 실제 'đan khăn'(목도리를 뜨다)을 'khanh'으로 받아쓰고 "칭얼거리다").
// 딱지 검사(따로 묻기, services/suspectCheck.js)가 짚은 의심 단어의 괄호 속 풀이만 "잘못 들었을 수 있어요"로 바꿔 보인다.
// 추가 요청 없음. 번역 줄(파란 칸)과 초록 글자 바로 옆 뜻은 그대로 둔다(사용자에게 보인 화면 그림대로 — 이번엔 안 건드림).
// 저장본은 바꾸지 않는다 — 화면에서만 가린다(글자가 바뀌면 딱지와 함께 가림도 풀린다).
// 순수 모듈 — 테스트 대상(utils/__tests__/suspectGloss.test.js).

export const SUSPECT_NOTE = '잘못 들었을 수 있어요';

const words = (s) => String(s || '').toLowerCase().normalize('NFC')
    .replace(/\([^()]*\)/g, ' ')                       // 숫자 병기 'ba(3)'
    .replace(/[^\p{L}\p{M}\p{N}\s'-]/gu, ' ')
    .split(/\s+/).filter(Boolean);

// a가 b 안에 이어서 들어 있나(단어 단위)
const within = (a, b) => {
    if (!a.length || a.length > b.length) return false;
    for (let i = 0; i + a.length <= b.length; i++) {
        if (a.every((w, k) => w === b[i + k])) return true;
    }
    return false;
};

/** 풀이 단어(term)가 의심 단어 중 하나와 겹치나 — 어느 쪽이 다른 쪽 안에 단어째 들어 있으면 같다고 본다 */
export function isSuspectTerm(term, suspectWords) {
    const t = words(term);
    if (!t.length) return false;
    return (suspectWords || []).some(w => {
        const s = words(w);
        return s.length > 0 && (within(t, s) || within(s, t));
    });
}

/**
 * splitGlossPairs 결과에서 의심 단어 묶음의 뜻을 바꾼다. 반환 모양은 같고, 바꾼 묶음은
 * 단어 조각 type 'suspect-word', 뜻 자리 type 'suspect-note'(글자 = 원래 뜻, 2026-12-16부터 가리지 않음)가 된다.
 * 뜻 앞 공백과 마지막 묶음의 닫는 괄호는 남긴다. 가릴 단어가 없으면 받은 배열을 그대로 돌려준다.
 */
export function maskSuspectGlosses(units, suspectWords) {
    if (!suspectWords?.length || !units?.length) return units;
    let changed = false;
    const out = units.map((u, ui) => {
        const wi = u.parts.findIndex(p => p.type === 'word');
        if (wi < 0 || !isSuspectTerm(u.parts[wi].text, suspectWords)) return u;
        const ci = u.parts.findIndex((p, k) => k > wi && p.type === 'mark' && p.text !== '+'); // 쌍점('khanh :'처럼 띄어 써도)
        if (ci < 0) return u;
        // 쌍점 뒤 ~ 더하기(또는 끝)까지가 뜻
        let end = u.parts.length;
        if (u.parts[end - 1].type === 'mark' && u.parts[end - 1].text === '+') end--;
        const meaning = u.parts.slice(ci + 1, end).map(p => p.text).join('');
        const lead = meaning.match(/^\s*/)[0];
        const tail = ui === units.length - 1 ? (meaning.match(/\s*\)\s*$/) || [''])[0] : (meaning.match(/\s*$/) || [''])[0];
        const core = meaning.slice(lead.length, meaning.length - tail.length);
        if (!core) return u;
        changed = true;
        return {
            ...u,
            parts: [
                ...u.parts.slice(0, wi),
                { type: 'suspect-word', text: u.parts[wi].text },
                ...u.parts.slice(wi + 1, ci + 1),
                ...(lead ? [{ type: 'text', text: lead }] : []),
                { type: 'suspect-note', text: core }, // 뜻은 그대로(빨간색으로만 그린다, 2026-12-16)
                ...(tail ? [{ type: 'text', text: tail }] : []),
                ...u.parts.slice(end),
            ],
        };
    });
    return changed ? out : units;
}

/**
 * 줄 끝 ⚡ 칸(〔⚡표현: 뜻〕)도 같은 방식으로 가린다 (2026-12-13 사용자 결정 — 휴대폰 확인에서
 * 괄호 풀이는 가렸는데 바로 뒤 〔⚡sờ vắng: 사라지다·행방불명〕에 지어낸 뜻이 그대로 보였다).
 * 표현이 의심 단어와 겹치면(isSuspectTerm) 표현은 'suspect-word', 뜻은 'suspect-note'로 바꾼다.
 * 반환: [{ type: 'text'|'suspect-word'|'suspect-note', text }] — 가릴 것이 없으면 null(받은 글 그대로 그리면 된다).
 * 옛 '〔⚡실제: …〕'는 표현 자리가 한글이라 걸리지 않는다.
 */
export function maskSuspectFlash(tail, suspectWords) {
    const s = String(tail || '');
    if (!suspectWords?.length || !s.includes('⚡')) return null;
    const re = /(〔⚡\s*)([^:：〕]+?)(\s*[:：])(\s*)([^〕]*?)(\s*〕)/g;
    const out = [];
    let at = 0, changed = false, m;
    while ((m = re.exec(s))) {
        if (!isSuspectTerm(m[2], suspectWords) || !m[5]) continue;
        changed = true;
        out.push({ type: 'text', text: s.slice(at, m.index) + m[1] });
        out.push({ type: 'suspect-word', text: m[2] });
        out.push({ type: 'text', text: m[3] + m[4] });
        out.push({ type: 'suspect-note', text: m[5] }); // 뜻은 그대로(빨간색으로만, 2026-12-16)
        out.push({ type: 'text', text: m[6] });
        at = m.index + m[0].length;
    }
    if (!changed) return null;
    if (at < s.length) out.push({ type: 'text', text: s.slice(at) });
    return out.filter(p => p.text);
}

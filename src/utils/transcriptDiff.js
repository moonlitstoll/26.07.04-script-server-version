// '두 번 듣기' 딱지(2026-12-13): 같은 소리를 한 번 더 받아쓴 글과 지금 대본을 단어로 맞대어, 문장마다 다르게 적힌 단어 수를 센다.
// 시험(2026-12-12, 정답 있는 527문장)과 같은 계산이다 — 시험 도구 free.py#flags를 옮겼다:
//  - 단어 정규화: 정확도 시험 vtext.py(NFC·소문자·숫자 병기 괄호 떼기·숫자를 베트남어 읽기로·철자 변형 대표형)
//  - 맞대기: 파이썬 difflib.SequenceMatcher(autojunk=False)의 맞는 덩어리 찾기를 그대로 옮김. 맞는 덩어리에 들지 못한
//    지금 대본의 단어(바뀜·빠짐) 수를 그 단어가 속한 문장에 더한다.
//  - 딱지 기준: 두 단어 이상 다를 때(한 단어 기준은 맞는 문장에 잘못 붙는 것이 31~35/335로 너무 많았다).
// 순수 모듈 — 테스트 대상(utils/__tests__/transcriptDiff.test.js).

const VARIANT_GROUPS = [
    ['nhé', 'nhá', 'nha', 'nhe'],
    ['thật', 'thực'],
    ['ok', 'okay', 'oke', 'okê', 'okey', 'ôkê', 'ôke'],
    ['ừ', 'ừm', 'ừa', 'ưm', 'um', 'hừm', 'hmm', 'ừ m'],
    ['ờ', 'ơ', 'ớ'], // 'ở'(~에 있다)는 감탄사 묶음에서 뺀다
    ['à', 'á', 'a', 'ạ̀'],
    ['không', 'ko', 'hông', 'hổng', 'khum'],
    ['rồi', 'rùi', 'òi'],
    ['nghìn', 'ngàn'],
    ['gam', 'gram', 'g'],
    ['vậy', 'vầy'],
    ['hả', 'hở'],
    ['nhỉ', 'nhể', 'nhở'],
    ['oa', 'wow', 'woa', 'wao', 'oà', 'òa'],
    ['hihi', 'hì hì', 'hí hí'],
    ['haha', 'ha ha', 'hà hà'],
    ['vâng', 'vầng'],
    ['được', 'đc'],
    ['trời', 'trờ'],
    ['ơi', 'ời'],
];
const CANON = new Map();
for (const g of VARIANT_GROUPS) for (const w of g) { const k = w.normalize('NFC'); if (!CANON.has(k)) CANON.set(k, g[0].normalize('NFC')); }
export const canon = (w) => CANON.get(w) || w;

const DIG = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
function read3(n, full) {
    const h = Math.floor(n / 100), r = n % 100, t = Math.floor(r / 10), u = r % 10;
    const out = [];
    if (h || full) out.push(DIG[h], 'trăm');
    if (t === 0) {
        if (u) { if (h || full) out.push('linh'); out.push(DIG[u]); }
    } else if (t === 1) {
        out.push('mười');
        if (u) out.push(u === 5 ? 'lăm' : DIG[u]);
    } else {
        out.push(DIG[t], 'mươi');
        if (u) out.push(u === 1 ? 'mốt' : u === 5 ? 'lăm' : u === 4 ? 'tư' : DIG[u]);
    }
    return out;
}
export function numWords(n) {
    if (n === 0) return ['không'];
    const units = ['', 'nghìn', 'triệu', 'tỷ'];
    const groups = [];
    while (n) { groups.push(n % 1000); n = Math.floor(n / 1000); }
    const parts = [];
    for (let i = groups.length - 1; i >= 0; i--) {
        const g = groups[i];
        if (g === 0) continue;
        const full = i < groups.length - 1;
        parts.push(...read3(g, full && g < 100));
        if (units[i]) parts.push(units[i]);
    }
    return parts;
}

// 파이썬 \w(유니코드 글자·숫자·밑줄) 밖의 글자 중 '-'와 "'"만 남긴다
const normToken = (w) => w.toLowerCase().normalize('NFC').replace(/※/g, '').replace(/[^\p{L}\p{M}\p{N}_\-']/gu, '').replace(/^[-'_]+|[-'_]+$/g, '');

/** 문장 → 비교용 단어 목록(숫자는 읽기로 풀고, 숫자 병기 괄호 `mười(10)`는 뗀다) */
export function tokens(text) {
    const out = [];
    for (const raw of String(text || '').replace(/\([^()]*\)/g, ' ').split(/\s+/)) {
        if (!raw) continue;
        const n = normToken(raw);
        if (!n) continue;
        // '10.000đ'·'200g'처럼 숫자에 단위가 붙은 꼴: 단위 떼고 숫자만 읽기로
        const mu = raw.toLowerCase().replace(/^[!?…,.]+|[!?…,.]+$/g, '').match(/^(\d[\d.,]*)(đ|g|k|m|%)$/);
        if (mu) {
            out.push(...numWords(parseInt(mu[1].replace(/\D/g, ''), 10)), ...({ 'đ': [], g: ['gam'], k: ['ca'], m: ['mét'], '%': ['phần', 'trăm'] })[mu[2]]);
            continue;
        }
        if (/^\d+$/.test(n) || /^\d{1,3}([.,]\d{3})+$/.test(raw.replace(/^[.,!?]+|[.,!?]+$/g, ''))) {
            const v = parseInt(n.replace(/\D/g, ''), 10);
            if (Number.isFinite(v)) { out.push(...numWords(v)); continue; }
        }
        if (n.includes('-') && !/\d/.test(n)) { out.push(...n.split('-').filter(Boolean)); continue; }
        out.push(n);
    }
    // '21.700' = 'hai mươi mốt nghìn bảy (trăm)': 말로 줄여 읽은 꼴과 같게 끝의 trăm을 뗀다
    return out.filter((w, i) => !(w === 'trăm' && i >= 2 && DIG.includes(out[i - 1]) && (out[i - 2] === 'nghìn' || out[i - 2] === 'ngàn')
        && !(i + 1 < out.length && [...DIG, 'mươi', 'mười', 'linh', 'lẻ'].includes(out[i + 1]))));
}

// 머뭇거리는 소리는 세지 않는다: Transcribe 1은 들린 대로 적고 3.1 Flash Lite는 빼고 적어, 맞게 받아쓴 문장에 표시가 붙었다(2027-01-01 84초 영상 9문장 중 4)
const EN_FILLERS = new Set(['uh', 'um', 'uhm', 'er', 'erm', 'mm', 'hmm', 'mhm', 'ah', 'eh', 'oh']);

// 영어 대본은 시험 도구 vote.py#toks(en=True)와 같은 규칙 — 줄임말(gonna·gotta)을 풀고 영문·숫자만 남긴다
export function enTokens(text) {
    const x = String(text || '').replace(/\([^()]*\)/g, ' ').toLowerCase().replace(/’/g, "'")
        .replace(/gotta/g, 'got to').replace(/gonna/g, 'going to').replace(/everything's/g, 'everything is').replace(/-/g, ' ');
    return (x.match(/[a-z0-9$%']+/g) || []).map(t => t.replace(/^'+|'+$/g, '')).filter(t => t && !EN_FILLERS.has(t));
}

// 베트남어 대본인지(2단계의 gemini.js#looksVietnamese와 같은 기준 — 베트남어 글자가 든 문장이 30% 이상)
const VI_CHARS = /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i;
export function isVietnameseScript(texts) {
    const list = (texts || []).filter(t => t && String(t).trim());
    if (list.length === 0) return true;
    return list.filter(t => VI_CHARS.test(t)).length / list.length >= 0.3;
}

/**
 * 단어로 견줄 수 있는 대본인가. 한국어·일본어처럼 로마자가 아닌 글은 enTokens가 거의 다 버려, 두 번 들어도 표시 0·채움 0·알림 0이고
 * 값만 나갔다(2027-01-01). 남는 글자가 셋에 하나도 안 되면 견주는 요청을 보내지 않는다.
 */
export function canCompare(texts) {
    const size = (t) => (t.match(/[\p{L}\p{N}]/gu) || []).length;
    const all = (texts || []).join(' ');
    const kept = (isVietnameseScript(texts) ? tokens : enTokens)(all).join('');
    return size(all) > 0 && size(kept) >= size(all) / 3;
}

/**
 * difflib.SequenceMatcher(None, a, b, autojunk=False).get_matching_blocks() 를 옮긴 것.
 * 반환: [[i, j, size], ...] (마지막 [len(a), len(b), 0] 포함)
 */
export function matchingBlocks(a, b) {
    const b2j = new Map();
    b.forEach((x, j) => { if (!b2j.has(x)) b2j.set(x, []); b2j.get(x).push(j); });
    const findLongest = (alo, ahi, blo, bhi) => {
        let besti = alo, bestj = blo, bestsize = 0;
        let j2len = new Map();
        for (let i = alo; i < ahi; i++) {
            const newj2len = new Map();
            for (const j of b2j.get(a[i]) || []) {
                if (j < blo) continue;
                if (j >= bhi) break;
                const k = (j2len.get(j - 1) || 0) + 1;
                newj2len.set(j, k);
                if (k > bestsize) { besti = i - k + 1; bestj = j - k + 1; bestsize = k; }
            }
            j2len = newj2len;
        }
        while (besti > alo && bestj > blo && a[besti - 1] === b[bestj - 1]) { besti--; bestj--; bestsize++; }
        while (besti + bestsize < ahi && bestj + bestsize < bhi && a[besti + bestsize] === b[bestj + bestsize]) bestsize++;
        return [besti, bestj, bestsize];
    };
    const queue = [[0, a.length, 0, b.length]];
    const found = [];
    while (queue.length) {
        const [alo, ahi, blo, bhi] = queue.pop();
        const [i, j, k] = findLongest(alo, ahi, blo, bhi);
        if (k) {
            found.push([i, j, k]);
            if (alo < i && blo < j) queue.push([alo, i, blo, j]);
            if (i + k < ahi && j + k < bhi) queue.push([i + k, ahi, j + k, bhi]);
        }
    }
    found.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    const merged = [];
    let [i1, j1, k1] = [0, 0, 0];
    for (const [i2, j2, k2] of found) {
        if (i1 + k1 === i2 && j1 + k1 === j2) k1 += k2;
        else { if (k1) merged.push([i1, j1, k1]); [i1, j1, k1] = [i2, j2, k2]; }
    }
    if (k1) merged.push([i1, j1, k1]);
    merged.push([a.length, b.length, 0]);
    return merged;
}

/**
 * 지금 대본 문장마다, 다시 받아쓴 글과 견줘 다르게 적힌(바뀜·빠짐) 단어 수.
 * @param {string[]} firstTexts  지금 대본 문장 글자
 * @param {string[]} secondTexts 한 번 더 받아쓴 문장 글자(문장 나눔은 달라도 된다 — 전체를 이어 붙여 견준다)
 * @returns {number[]} firstTexts와 같은 길이
 */
export function sentenceDiffCounts(firstTexts, secondTexts) {
    const tok = isVietnameseScript(firstTexts) ? tokens : enTokens;
    const A = [];
    firstTexts.forEach((t, i) => { for (const w of tok(t)) A.push([i, canon(w)]); });
    const B = [];
    for (const t of secondTexts) for (const w of tok(t)) B.push(canon(w));
    const counts = firstTexts.map(() => 0);
    const matched = new Uint8Array(A.length);
    for (const [i, , k] of matchingBlocks(A.map(x => x[1]), B)) for (let q = i; q < i + k; q++) matched[q] = 1;
    A.forEach(([line], q) => { if (!matched[q]) counts[line]++; });
    return counts;
}

export const LISTEN_MIN_WORDS = 2;
/** 두 단어 이상 다르게 적힌 문장 번호 */
export function listenFlags(firstTexts, secondTexts, minWords = LISTEN_MIN_WORDS) {
    const c = sentenceDiffCounts(firstTexts, secondTexts);
    return c.map((n, i) => (n >= minWords ? i : -1)).filter(i => i >= 0);
}

// 다시 받아쓴 글이 '끝까지 오지 않았을 때' 그 뒤 문장은 견주지 않는다.
// 실측(2026-12-16, 57분 브이로그): 두 번 듣기가 약 47분에서 끝나 그 뒤 문장 거의 전부(50~57분 81/82)에 딱지가 붙었다 —
// 견줄 글이 없으니 '다르게 적힘'으로 세어진 것이다. 다시 받아쓴 마지막 줄 시각 + 여유(LISTEN_COVER_TAIL_SEC)까지만 견준다.
export const LISTEN_COVER_TAIL_SEC = 5;
/**
 * @param {{seconds:number,text:string}[]} firstLines  지금 대본
 * @param {{seconds:number,text:string}[]} secondLines 한 번 더 받아쓴 줄
 * @returns {{flags:number[], until:number, compared:number}} flags = firstLines 번호, until = 견준 마지막 시각, compared = 견준 문장 수
 */
export function listenFlagsCovered(firstLines, secondLines, minWords = LISTEN_MIN_WORDS) {
    if (!Array.isArray(secondLines) || secondLines.length === 0) return { flags: [], until: 0, compared: 0 };
    let last = -Infinity;
    for (const d of secondLines) if (d.seconds > last) last = d.seconds;
    const until = last + LISTEN_COVER_TAIL_SEC;
    const idx = [];
    firstLines.forEach((d, i) => { if (d.seconds <= until) idx.push(i); });
    const flags = listenFlags(idx.map(i => firstLines[i].text || ''), secondLines.map(d => d.text || ''), minWords);
    return { flags: flags.map(k => idx[k]), until, compared: idx.length };
}

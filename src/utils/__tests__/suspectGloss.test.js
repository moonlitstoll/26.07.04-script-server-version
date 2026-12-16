// 지어낸 뜻 가리기 (utils/suspectGloss.js, 2026-12-13 사용자 결정). 예문은 시험 보고서(report-2.md)의 실제 문장이다.
// 2026-12-16부터 뜻은 가리지 않는다: 의심 단어와 그 뜻이 빨간 조각(suspect-word·suspect-note)으로 표시만 되고, 글자는 한 글자도 안 바뀐다.
// 번역 줄·초록 글자 옆 뜻은 그대로(소스 단정).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { splitGlossPairs } from '../analysisParser';
import { maskSuspectGlosses, isSuspectTerm, SUSPECT_NOTE } from '../suspectGloss';

const join = (units) => units.map(u => u.parts.map(p => p.text).join('') + u.after).join('');
const kinds = (units) => units.flatMap(u => u.parts.filter(p => p.type.startsWith('suspect')).map(p => `${p.type}:${p.text}`));

describe('의심 단어의 풀이만 바꾼다', () => {
    it('가운데 묶음: khanh의 "칭얼거리다"만 바뀐다', () => {
        const g = '(Con bé: 저 아이 + đang: ~하는 중 + khanh: 칭얼거리다 + này: ~네)';
        const out = maskSuspectGlosses(splitGlossPairs(g), ['khanh']);
        expect(join(out)).toBe(g);
        expect(kinds(out)).toEqual(['suspect-word:khanh', 'suspect-note:칭얼거리다']);
        expect(join(out)).not.toContain(SUSPECT_NOTE);
    });
    it('마지막 묶음: 닫는 괄호는 남는다. 두 단어짜리 의심 말도', () => {
        const g = '(Ta: 나 + sẽ: ~할 것이다 + lằng nhằng: 귀찮게 굴다←얽히다)';
        const out = maskSuspectGlosses(splitGlossPairs(g), ['lằng nhằng']);
        expect(join(out)).toBe(g);
        expect(kinds(out)).toEqual(['suspect-word:lằng nhằng', 'suspect-note:귀찮게 굴다←얽히다']);
    });
    it('첫 묶음, 대소문자·문장부호가 달라도 같은 말', () => {
        const g = '(Sơ vin: 깔끔하게 입다 + có phải: ~해야 하다 + lăn tăn: 걱정하다)';
        const out = maskSuspectGlosses(splitGlossPairs(g), ['sơ vin,']);
        expect(join(out)).toBe(g);
        expect(kinds(out)).toEqual(['suspect-word:Sơ vin', 'suspect-note:깔끔하게 입다']);
    });
    it('쌍점 앞을 띄어 써도', () => {
        const g = '(lữa : 불 + đây: 여기)';
        const out = maskSuspectGlosses(splitGlossPairs(g), ['lữa']);
        expect(join(out)).toBe(g);
        expect(kinds(out)).toEqual(['suspect-word:lữa', 'suspect-note:불']);
    });
    it('의심 단어가 풀이에 없거나 가릴 단어가 없으면 그대로(같은 배열)', () => {
        const u = splitGlossPairs('(Khổ: 힘들다 + quá: 너무)');
        expect(maskSuspectGlosses(u, ['khanh'])).toBe(u);
        expect(maskSuspectGlosses(u, [])).toBe(u);
        expect(maskSuspectGlosses(u, null)).toBe(u);
    });
});

describe('같은 말로 보는 기준(단어째)', () => {
    it('한쪽이 다른 쪽 안에 단어째 들어 있으면 같다', () => {
        expect(isSuspectTerm('khanh', ['đang khanh'])).toBe(true);
        expect(isSuspectTerm('đang khanh', ['khanh'])).toBe(true);
        expect(isSuspectTerm('như huyền', ['sông như huyền'])).toBe(true);
    });
    it('글자 일부만 겹치는 것은 다르다', () => {
        expect(isSuspectTerm('khanh', ['khăn'])).toBe(false);
        expect(isSuspectTerm('an', ['đan'])).toBe(false);
        expect(isSuspectTerm('', ['a'])).toBe(false);
    });
});

describe('화면 배선 (소스 단정)', () => {
    const item = readFileSync(fileURLToPath(new URL('../../components/TranscriptItem.jsx', import.meta.url)), 'utf8');
    const gloss = readFileSync(fileURLToPath(new URL('../../components/GlossText.jsx', import.meta.url)), 'utf8');
    it('카드는 괄호 속 풀이(GlossText)와 줄 끝 ⚡ 칸(FlashTail)에만 의심 단어를 넘긴다 — 번역 줄·초록 글자 옆 뜻은 그대로', () => {
        expect(item).toMatch(/<GlossText text=\{breakdown\}[^>]*suspectWords=\{suspectWords\}/);
        expect(item).toMatch(/<FlashTail text=\{tail\} suspectWords=\{suspectWords\}/); // ⚡ 칸도 가림(2026-12-13 사용자 결정)
        expect((item.match(/suspectWords=\{/g) || []).length).toBe(2); // 넘기는 곳은 이 둘뿐
        expect(item).toMatch(/item\.translation\?\.replace/); // 번역 줄은 받은 글 그대로
    });
    it('GlossText가 가린 조각을 그린다', () => {
        expect(gloss).toMatch(/maskSuspectGlosses\(splitGlossPairs\(text\), suspectWords\)/);
        expect(gloss).toMatch(/'suspect-note'/);
    });
});

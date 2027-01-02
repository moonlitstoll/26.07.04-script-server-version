import { describe, it, expect } from 'vitest';
import { compareScripts } from '../scriptCompare';

// 따로 고친 두 대본에서 다른 곳만 뽑는다. 여기서 빠뜨리면 사용자가 무엇이 다른지 모른 채 고른다.
const L = (sec, text, t = '', a = '') => ({ s: `00:${String(sec).padStart(2, '0')}.00`, o: text, t, a });
const raw = (data, savedAt = 1) => JSON.stringify({ data, metadata: { name: 'x', savedAt } });
const show = (lines) => lines.map(l => l.words.map(w => (w.diff ? `[${w.text}]` : w.text)).join(' '));

describe('compareScripts', () => {
    it('고친 낱말·한쪽에만 있는 문장·번역만 다른 문장을 시각순으로, 같은 문장은 빼고 준다', () => {
        const now = raw([L(1, 'Zoka mivu talen.'), L(5, 'Hanu keto velim.'), L(9, 'Gabu nolde.', '번역 하나'), L(12, 'Pari luno.')], 100);
        const kept = raw([L(1, 'Zoka mivu TALEN.'), L(5, 'Hanu keto velim.'), L(9, 'Gabu nolde.', '번역 둘'), L(12, 'Pari luno.'), L(20, 'Bexa.')], 200);
        const r = compareScripts(now, kept);
        expect(r.now).toEqual({ savedAt: 100, count: 4 });
        expect(r.kept).toEqual({ savedAt: 200, count: 5 });
        expect(r.spots.map(s => [s.at, show(s.now), show(s.kept)])).toEqual([
            [1, ['Zoka mivu [talen.]'], ['Zoka mivu [TALEN.]']],
            [9, ['Gabu nolde.'], ['Gabu nolde.']],
            [20, [], ['[Bexa.]']],
        ]);
        expect([r.spots[1].now[0].sub, r.spots[1].kept[0].sub]).toEqual(['번역 하나', '번역 둘']);
        expect(r.quiet).toBe(0);
    });

    it('글과 번역은 같고 단어 풀이만 다르면 세어서 알린다', () => {
        const r = compareScripts(raw([L(1, 'Zoka.', '조카', '**Zoka**: 하나')]), raw([L(1, 'Zoka.', '조카', '**Zoka**: 둘')]));
        expect(r).toMatchObject({ spots: [], quiet: 1 });
    });

    it('옛 형식(메타데이터 없음)도 견준다', () => {
        expect(compareScripts(JSON.stringify([L(1, 'Zoka.')]), raw([L(1, 'Zoka.')]))).toMatchObject({ now: { savedAt: 0, count: 1 }, spots: [], quiet: 0 });
    });
});

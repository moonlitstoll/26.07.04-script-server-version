// Transcribe 1을 메인으로 쓰기 전 보완(2027-01-01): 둘째 글에만 있는 말 알리기 · 다른 모델에게 한 번 · 마저 듣기. 낱말은 모두 지어낸 것이다.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { listenParts } from '../gemini';
import { missingTalk } from '../../utils/missingTalk';
import { rescuePlaces, rescueLines, rescueNote, restForPlace, replaceNote, relistenGaps, gapCost, gapNotesByIndex, visibleGapNotes } from '../gapRelisten';

const L = (seconds, text) => ({ seconds, text });
const A = [L(0, 'Âd zụru jix gerẩz wotỳ.'), L(10, 'Fĩx zứzi wỵv jợf jose.'), L(20, 'Qaw wẵrub dộj pốjy.'), L(30, 'Wûg ĭl ziwớ xafaw kĩm.')];
const LOST = 'bặq rũn tởv sẳm lốx quĩp hẹz đãk mỗf yựt nèg';           // 11단어
describe('둘째 글에만 있는 말', () => {
    it('앞뒤가 맞물린 자리의 긴 말덩이만 알린다 — 시각이 몇 분 어긋나 있어도 자리는 대본의 앞뒤 문장', () => {
        const B = [A[0], A[1], L(300, `${LOST}.`), A[2], A[3]].map((l, i) => L(l.seconds + i * 60, l.text));
        expect(missingTalk(A, B)).toEqual([{ start: 10, end: 20, words: 11 }]);
    });
    it('아홉 단어면 알리지 않는다(표시가 너무 많아진다)', () => {
        expect(missingTalk(A, [A[0], A[1], L(15, LOST.split(' ').slice(0, 9).join(' ')), A[2], A[3]])).toEqual([]);
    });
    it('맨 앞·맨 끝에 덧붙은 말, 대본 다른 곳에 이미 있는 말, 되풀이 헛말은 알리지 않는다', () => {
        expect(missingTalk(A, [L(0, LOST), ...A])).toEqual([]);
        expect(missingTalk(A, [...A, L(40, LOST)])).toEqual([]);
        const far = [...A, L(400, LOST), L(410, 'Syw jŷzi kẻb.')];
        expect(missingTalk(far, [A[0], A[1], L(15, LOST), A[2], A[3], L(400, LOST), L(410, 'Syw jŷzi kẻb.')])).toEqual([]);
        expect(missingTalk(A, [A[0], A[1], ...Array.from({ length: 6 }, (_, i) => L(12 + i, 'rũn tởv sẳm lốx.')), A[2], A[3]])).toEqual([]);
    });
    it('둘째 글이 없거나 같으면 빈 목록', () => {
        expect(missingTalk(A, [])).toEqual([]);
        expect(missingTalk(A, A)).toEqual([]);
    });
});

describe('긴 영상은 20분씩 나눠 두 번 듣기', () => {
    it('짧으면 한 번에, 길면 나누고, 남는 꼬리는 앞 조각에 붙인다', () => {
        expect(listenParts(660)).toEqual([{ start: 0, end: 660 }]);
        expect(listenParts(1450)).toEqual([{ start: 0, end: 1450 }]);
        expect(listenParts(0)).toHaveLength(1);
        const two = listenParts(7144);
        expect(two).toHaveLength(6);
        expect(two[0].end).toBeGreaterThan(two[1].start); // 경계 문장이 잘리지 않게 겹친다
        expect(two.at(-1).end).toBe(7144);
    });
});

describe('다른 모델에게 물을 곳', () => {
    const D = [L(45, 'Âd zụru jix.'), L(47, 'Fĩx zứzi wỵv.'), L(200, 'Qaw wẵrub dộj.')];
    it('빈 곳에 둘째 글이 말을 적었을 때만 — 조용하면 묻지 않는다', () => {
        expect(rescuePlaces(D, [L(14, 'Kẻb lốx quĩp hẹz.')], [], 202)).toEqual([{ start: 0, end: 45 }]);
        expect(rescuePlaces(D, [], [], 202)).toEqual([]);
        expect(rescuePlaces(D, [L(14, 'Ồ.')], [], 202)).toEqual([]); // 감탄사 하나
    });
    it('Transcribe 1이 무언가 들었지만 못 적은 곳(fail)은 둘째 글이 없어도 묻고, 아직 안 들은 곳(over)·다른 시각에 있는 곳(moved)은 묻지 않는다', () => {
        expect(rescuePlaces(D, [], [{ start: 60, end: 150, why: 'fail' }], 202)).toEqual([{ start: 60, end: 150 }]);
        for (const why of ['over', 'moved']) expect(rescuePlaces(D, [L(60, 'Kẻb lốx quĩp hẹz.')], [{ start: 48, end: 200, why }], 202)).toEqual([]);
    });
    it('2분 넘는 곳은 묻지 않고, 한 영상에 합쳐 4분까지만', () => {
        const heard = Array.from({ length: 60 }, (_, i) => L(i * 10 + 5, 'Kẻb lốx quĩp hẹz.'));
        expect(rescuePlaces([L(0, 'a'), L(150, 'b')], heard, [], 152)).toEqual([]);
        const many = [0, 100, 200, 300, 400].map(t => L(t, 'a b'));
        expect(rescuePlaces(many, heard, [], 402)).toHaveLength(2);
    });
});

describe('다른 모델의 답 거르기 — 지어낸 말이 들어가지 않는 것이 먼저', () => {
    const D = [L(45, 'Âd zụru jix gerẩz.'), L(47, 'Fĩx zứzi wỵv jose.')];
    const place = { start: 0, end: 45 };
    it('새 말만 넣고, 끝에 또 적힌 다음 문장은 뗀다', () => {
        expect(rescueLines([L(12, 'Kẻb lốx quĩp hẹz.'), L(44, 'Âd zụru jix gerẩz.')], place, D).map(l => [l.seconds, l.text])).toEqual([[12, 'Kẻb lốx quĩp hẹz.']]);
    });
    it('되풀이·이미 있는 말·대본에 없는 글자가 섞이면 통째로 버리고(null), 감탄사뿐이면 새 말 없음([])', () => {
        expect(rescueLines([L(12, 'Ồ!'), L(20, 'Ồ!')], place, D)).toEqual([]);
        expect(rescueLines([1, 5, 9].map(t => L(t, 'Kẻb lốx quĩp hẹz.')), place, D)).toBe(null);
        expect(rescueLines([L(5, 'Kẻb lốx quĩp hẹz.'), L(9, 'Fĩx zứzi wỵv jose.'), L(12, 'Rũn tởv sẳm mỗf.')], place, [D[0], L(400, 'Fĩx zứzi wỵv jose.')])).toBe(null);
        expect(rescueLines([L(5, 'Kẻb lốx quĩp hẹz.'), L(9, '다음 영상에서 만나요.')], place, D)).toBe(null);
        expect(rescueLines(null, place, D)).toBe(null);
    });
    it('앞 문장의 뒷부분을 말 한두 개 붙여 또 적은 것은 새 말이 아니다', () => {
        const song = [L(233, 'Xafaw zứq ặk jẹb dộj jóg, kĩm wûg ĭl ziwớ jûz, qaw wẵrub pốjy.'), L(280, 'Syw.')];
        expect(rescueLines([L(241, 'Ồw nèg, kĩm wûg ĭl ziwớ jûz, qaw wẵrub pốjy.')], { start: 240, end: 280 }, song)).toEqual([]);
        expect(rescueLines([L(241, 'Kĩm rũn tởv sẳm lốx, bặq quĩp pốjy.')], { start: 240, end: 280 }, song)).toHaveLength(1);
    });
    it('표시: 넣으면 지우고, 못 받거나 버렸으면 확인 못 함, 두 모델 다 말이 없다면 글 없음', () => {
        const none = [{ start: 0, end: 90, why: 'none', had: 0 }];
        const p = { start: 0, end: 90 };
        expect(rescueNote(none, p, [L(12, 'Kẻb lốx.'), L(70, 'Hẹz.')], 200)).toEqual([]);
        expect(rescueNote(none, p, null, 200)).toMatchObject([{ why: 'fail' }]);
        expect(rescueNote(none, p, [], 200)).toBe(none);
        expect(rescueNote([], place, [], 200)).toEqual([{ start: 0, end: 45, why: 'none', had: 0 }]);
    });
});

describe('마저 듣기', () => {
    const D = [L(0, 'Âd zụru.'), L(400, 'Fĩx zứzi.'), L(700, 'Qaw wẵrub.')];
    const note = { start: 402, end: 700, why: 'over', had: 0, timed: true };
    const ws = (t, text) => text.split(' ').map((w, i) => ({ w, s: t + i * 0.3, e: t + i * 0.3 + 0.25 }));
    it('누르기 전에 몇 분·약 얼마인지 안다', () => {
        expect(gapCost(note)).toEqual({ min: 5, won: 23 });
        expect(gapCost({ start: 0, end: 20 })).toEqual({ min: 1, won: 5 });
    });
    it('누른 곳만 한 번 보내고, 한도(10분)를 다시 따지지 않는다', async () => {
        const asked = [];
        const long = { start: 402, end: 1702, why: 'over', had: 0, timed: true };
        const d2 = [...D.slice(0, 2), L(1702, 'Qaw.')];
        const r = await relistenGaps(d2, { duration: 1704, rest: restForPlace(d2, long, 1704), cut: async (f, s) => { asked.push([Math.round(f), Math.round(s)]); }, send: async () => ({ words: ws(500, 'Kẻb lốx quĩp hẹz.'), finishReason: 'STOP', restarted: false }) });
        expect(asked).toEqual([[402, 1301]]);
        expect(r.addedLines.map(l => l.text)).toEqual(['Kẻb lốx quĩp hẹz.']);
        expect(r.lines.filter(l => d2.some(d => d.text === l.text))).toHaveLength(3); // 있던 문장 그대로
    });
    it('요청이 실패하면 들은 시간이 0 — 단추를 그대로 둔다', async () => {
        const r = await relistenGaps(D, { duration: 702, rest: restForPlace(D, note, 702), cut: async () => 0, send: async () => { throw new Error('500'); } });
        expect(r.listenedSec).toBe(0);
    });
    it('그 자리의 표시만 바꾼다', () => {
        const other = { start: 2, end: 400, why: 'none', had: 0 };
        expect(replaceNote([other, note], note, [{ start: 2, end: 400, why: 'none' }, { start: 500, end: 700, why: 'none' }])).toEqual([other, { start: 500, end: 700, why: 'none' }]);
    });
});

describe('표시 줄과 배선', () => {
    it("'빠진 말이 있을 수 있어요'는 그 앞뒤 문장 사이에 선다", () => {
        const data = [L(0, 'a'), L(10, 'b'), L(20, 'c')];
        const n = { start: 10, end: 20, why: 'maybe', had: 0 };
        expect([...gapNotesByIndex([n], data).keys()]).toEqual([2]);
        expect(visibleGapNotes([n], [...data, L(15, 'd')].sort((a, b) => a.seconds - b.seconds))).toEqual([]); // 그사이 채우면 사라진다
    });
    const read = (p) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
    const hook = read('src/hooks/useMediaAnalysis.js');
    it('다른 모델·빠진 말 찾기는 두 번 듣기 스위치 안에서만, 1단계가 Transcribe 1일 때만', () => {
        const check = hook.slice(hook.indexOf('const runSuspectCheck'), hook.indexOf('const runStage1 ='));
        expect(check.match(/lookForMissing\(/g)).toHaveLength(1);
        expect(check.indexOf('await lookForMissing(')).toBeGreaterThan(check.indexOf('const listen = !on.listen ||'));
        expect(check).toMatch(/if \(isWordsModel\(stage1Model\)\) await lookForMissing\(/);
        expect(hook.match(/askOtherModel\(/g)).toHaveLength(1);
    });
    it('다른 모델에는 한 곳에 요청 한 번(이어받기 없음)', () => {
        const g = read('src/services/gemini.js');
        const fn = g.slice(g.indexOf('export async function askOtherModel'), g.indexOf('* [Stage 1 — 받아쓰기 전용 모델]'));
        expect(fn).toMatch(/await transcribeStream\(/);
        expect(fn).not.toMatch(/transcribeWithResume/);
    });
    it('같은 줄을 되풀이한 답은 한 줄로 줄어 멀쩡해 보이므로 안 쓴다', () => {
        const g = read('src/services/gemini.js');
        const fn = g.slice(g.indexOf('export async function askOtherModel'), g.indexOf('* [Stage 1 — 받아쓰기 전용 모델]'));
        expect(fn).toMatch(/if \(lines\.dupDropped >= 2\) \{[^}]*\}[^}]*lines = null; \}/);
    });
    it('마저 듣기 단추는 over에만, 듣는 중에는 단추 대신 글이 보인다', () => {
        const c = read('src/components/GapNote.jsx');
        expect(c).toMatch(/note\.why === 'over' && \(busy/);
        expect(c).toMatch(/\{cost\.min\}분·약 \{cost\.won\}원/);
        expect(hook).toMatch(/if \(gapBusyRef\.current\.has\(busyKey\)\) return;/);
    });
});

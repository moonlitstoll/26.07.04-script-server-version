// '두 번 듣기' 딱지의 단어 맞대기 (utils/transcriptDiff.js). 시험(2026-12-12)의 파이썬 계산(vtext.tokens·canon,
// difflib.SequenceMatcher autojunk=False)과 같은 답을 내야 한다 — 아래 기대값은 그 파이썬 코드로 뽑은 것이다.
import { describe, it, expect } from 'vitest';
import { tokens, canon, matchingBlocks, sentenceDiffCounts, listenFlags, numWords, enTokens, isVietnameseScript, listenFlagsCovered } from '../transcriptDiff';

const ct = (t) => tokens(t).map(canon);

describe('단어 정규화 (파이썬 vtext와 같은 답)', () => {
    it('숫자 병기 괄호는 떼고, 단위 붙은 숫자는 읽기로, 철자 변형은 대표형', () => {
        expect(ct('Chị bán cho bà một(1) cân cam, 10.000đ nhé!')).toEqual(['chị', 'bán', 'cho', 'bà', 'một', 'cân', 'cam', 'mười', 'nghìn', 'nhé']);
        expect(ct('Dạ vâng ạ…')).toEqual(['dạ', 'vâng', 'ạ']);
    });
    it("'21.700'은 'hai mươi mốt nghìn bảy (trăm)'과 같게 끝 trăm을 뗀다", () => {
        expect(ct('Ok, hai mươi mốt nghìn bảy trăm.')).toEqual(['ok', 'hai', 'mươi', 'mốt', 'nghìn', 'bảy']);
        expect(ct('21.700 đồng')).toEqual(['hai', 'mươi', 'mốt', 'nghìn', 'bảy', 'đồng']);
    });
    it('붙임표 나누기·단위(g, %)·네 자리 수', () => {
        expect(ct('Wi-fi 200g 15% 2024')).toEqual(['wi', 'fi', 'hai', 'trăm', 'gam', 'mười', 'lăm', 'phần', 'trăm', 'hai', 'nghìn', 'không', 'trăm', 'hai', 'mươi', 'tư']);
        expect(numWords(105)).toEqual(['một', 'trăm', 'linh', 'năm']);
    });
    it('nhá·nha는 nhé, ko는 không으로 같은 말', () => {
        expect(ct('Không nhá')).toEqual(ct('ko nhé'));
    });
});

describe('영어 대본 (파이썬 vote.toks(en=True)와 같은 답)', () => {
    it('줄임말을 풀고 괄호·부호를 뗀다', () => {
        expect(enTokens("I’m gonna go - it's (5) Everything's fine, $20 'ok'.")).toEqual(["i'm", 'going', 'to', 'go', "it's", 'everything', 'is', 'fine', '$20', 'ok']);
    });
    it('베트남어 글자가 든 문장이 30% 미만이면 영어 규칙으로 센다', () => {
        expect(isVietnameseScript(['Hello there.', 'How are you?', 'Fine, thanks.', 'Cảm ơn'])).toBe(false); // 1/4 = 25%
        expect(isVietnameseScript(['Dạ vâng.', 'OK', 'Chị ơi'])).toBe(true);
        // 영어 규칙: gonna = going to 라서 같은 말
        expect(sentenceDiffCounts(["I'm gonna go."], ['I am going to go.'])).toEqual([1]); // i'm ↔ i am 만 다름
    });
});

describe('맞는 덩어리 찾기 (difflib.get_matching_blocks와 같은 답)', () => {
    it('보통 경우', () => {
        expect(matchingBlocks('a b c d e'.split(' '), 'a x c d y e'.split(' '))).toEqual([[0, 0, 1], [2, 2, 2], [4, 5, 1], [5, 6, 0]]);
        expect(matchingBlocks('em đi đâu đấy em đi'.split(' '), 'anh đi đâu đấy em ơi đi'.split(' '))).toEqual([[1, 1, 4], [5, 6, 1], [6, 7, 0]]);
    });
    it('가장 긴 덩어리를 먼저 잡는다 — 최장 공통 부분열(LCS)과 답이 다른 경우도 파이썬과 같다', () => {
        // LCS라면 a b c d (4) + x a b 를 더 맞출 수 있지만 difflib은 가장 긴 'abcd'(a=5)를 먼저 잡고 그 앞을 버린다
        expect(matchingBlocks([...'abxcdabcd'], [...'abcdxab'])).toEqual([[5, 0, 4], [9, 7, 0]]);
    });
    it('길이가 같은 덩어리가 여럿이면 앞의 것(같은 말이 되풀이된 문장에서 어느 쪽을 맞출지)', () => {
        expect(matchingBlocks('a b c a b'.split(' '), 'a b'.split(' '))).toEqual([[0, 0, 2], [5, 2, 0]]);
    });
});

describe('문장마다 다르게 적힌 단어 수', () => {
    // 시험 보고서의 실제 예: 앱이 적은 글 / 다시 받아쓴 글
    const first = ['Dạ vâng.', 'Sơ vin có phải lăn tăn.', 'Khổ quá.', 'Ta sẽ lằng nhằng.'];
    const second = ['Dạ vâng.', 'Sư huynh không phải lăn tăn.', 'Khổ quá.', 'Bà già lằng nhằng.'];
    it('바뀐 단어를 그 문장에 센다', () => {
        expect(sentenceDiffCounts(first, second)).toEqual([0, 3, 0, 2]);
    });
    it('두 단어 이상 다른 문장만 딱지 — 한 단어만 다르면 붙이지 않는다', () => {
        expect(listenFlags(first, second)).toEqual([1, 3]);
        expect(listenFlags(['Em uống cam đi.'], ['Em uống cam đấy.'])).toEqual([]);
        expect(listenFlags(['Em uống cam đi.'], ['Đem quả cam đấy.'])).toEqual([0]);
    });
    it('문장 나눔이 달라도(다시 받아쓴 글이 두 문장을 한 줄로) 단어가 같으면 0', () => {
        expect(sentenceDiffCounts(['Thôi không cần đâu.', 'Em đi đây.'], ['Thôi không cần đâu, em đi đây.'])).toEqual([0, 0]);
    });
    it('두 번째 글에서 통째로 빠진 문장은 빠진 단어 수만큼 센다', () => {
        expect(sentenceDiffCounts(['Rồi, xin hai nghìn.', 'Cảm ơn chị.'], ['Cảm ơn chị.'])).toEqual([4, 0]);
    });
});

describe('두 번 듣기 — 다시 받아쓴 글이 끝까지 오지 않았을 때 (2026-12-16)', () => {
    // 실측: 57분 브이로그의 두 번 듣기가 약 47분에서 끝나 50~57분 문장 81/82에 딱지가 붙었다.
    const L = (seconds, text) => ({ seconds, text });
    const first = [L(0, 'Xin chào các bạn.'), L(100, 'Hôm nay mình đi Campuchia.'), L(3000, 'Đây là Angkor Wat.'), L(3300, 'Mỗi người có một nét đẹp riêng.')];
    it('다시 받아쓴 마지막 줄 뒤(+5초 넘음) 문장은 견주지 않아 딱지가 붙지 않는다', () => {
        const second = [L(0, 'Xin chào các bạn.'), L(100, 'Hôm nay mình đi Campuchia.')];
        const r = listenFlagsCovered(first, second);
        expect(r.flags).toEqual([]);
        expect(r.compared).toBe(2);
        expect(r.until).toBe(105);
    });
    it('견준 범위 안에서 두 단어 이상 다르면 예전처럼 딱지', () => {
        const second = [L(0, 'Xin chào các bạn.'), L(100, 'Hôm qua tôi đi Campuchia.'), L(3000, 'Đây là Angkor Wat.'), L(3300, 'Mỗi người có một nét đẹp riêng.')];
        expect(listenFlagsCovered(first, second).flags).toEqual([1]);
    });
    it('예전 방식(끝 확인 없이 견줌)이면 뒤 두 문장에 딱지가 붙던 사례', () => {
        const second = [L(0, 'Xin chào các bạn.'), L(100, 'Hôm nay mình đi Campuchia.')];
        expect(listenFlags(first.map(d => d.text), second.map(d => d.text))).toEqual([2, 3]);
    });
    it('다시 받아쓴 줄이 없으면 아무것도 견주지 않는다', () => {
        expect(listenFlagsCovered(first, [])).toEqual({ flags: [], until: 0, compared: 0 });
    });
});

describe('머뭇거리는 소리 (2027-01-01)', () => {
    it('한쪽만 uh·um을 적었어도 다르게 들은 것으로 세지 않는다. 진짜 다른 단어는 센다', () => {
        const first = ['So, uh, we, um, walked home, and and uh slept.', 'The blue uh kettle sang twice.'];
        expect(listenFlags(first, ['So, we walked home, and slept.', 'The blue kettle sang twice.'])).toEqual([]);
        expect(listenFlags(first, ['So, we walked home, and slept.', 'The new cattle sang twice.'])).toEqual([1]);
    });
});

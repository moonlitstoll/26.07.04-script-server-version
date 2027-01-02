import { describe, it, expect } from 'vitest';
import { nextToast } from '../toastRule';

const undo = { message: '1개 문장 삭제됨', type: 'success', action: { label: '실행취소' } };
const lost = { message: '휴지통에 남기지 못했어요', type: 'error', action: { label: '실행취소' }, hold: true };
const full = { message: '저장 공간이 꽉 찼어요', type: 'error' };
const ok = { message: '저장했어요', type: 'success' };

describe('안내 자리는 하나', () => {
    it('휴지통에 못 남겼다는 안내는 오류 안내에도 안 덮이고, 밀린 안내는 닫힌 뒤에 보인다(가장 나중 것)', () => {
        const a = nextToast(lost, full);
        expect(a).toMatchObject(lost);
        expect(a.next).toBe(full);
        expect(nextToast(a, ok).next).toBe(ok);
    });
    it('방금 누른 단추의 답과, 단추 달린 새 안내에는 밀린다', () => {
        expect(nextToast(lost, { ...ok, answer: true })).toMatchObject({ answer: true });
        expect(nextToast(lost, undo)).toBe(undo);
    });
    it('그 밖은 전과 같다: 실행취소 안내는 보통 안내에 안 밀리고 오류에는 밀린다', () => {
        expect(nextToast(undo, ok)).toBe(undo);
        expect(nextToast(undo, full)).toBe(full);
        expect(nextToast(ok, full)).toBe(full);
        expect(nextToast(lost, null)).toBe(null);
    });
});

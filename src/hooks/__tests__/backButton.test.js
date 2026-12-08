// 휴대폰 '뒤로' 버튼이 무엇을 닫는지 (2026-12-08 점검: 무엇이 열려 있든 앱에서 나가 버렸다).
// 막이를 쌓고 빼는 부분은 브라우저 방문 기록에 기대서 여기서 못 돌린다 — 화면 시험으로 확인.
import { describe, it, expect } from 'vitest';
import { backAction, backDepth } from '../useBackButton';

describe('뒤로 버튼 — 맨 위 하나만 닫는다', () => {
    it('창·팝오버가 떠 있으면 그것부터 (고치기 중이어도, 대본을 보는 중이어도)', () => {
        expect(backAction({ layers: 1, selectMode: true, inTranscript: true })).toBe('layer');
        expect(backAction({ layers: 2, selectMode: false, inTranscript: false })).toBe('layer'); // 첫 화면의 목록 창
    });
    it('창이 없고 고치기 중이면 고치기를 끝낸다 (대본은 그대로)', () => {
        expect(backAction({ layers: 0, selectMode: true, inTranscript: true })).toBe('select');
    });
    it('대본만 보고 있으면 첫 화면으로', () => {
        expect(backAction({ layers: 0, selectMode: false, inTranscript: true })).toBe('home');
    });
    it('첫 화면에서 아무것도 없으면 막지 않는다 (앱을 나감)', () => {
        expect(backAction({ layers: 0, selectMode: false, inTranscript: false })).toBe(null);
    });
});

describe('뒤로 버튼 — 닫을 것 하나에 기록 칸 하나', () => {
    it('대본 + 고치기 + 창 2개면 4칸', () => {
        expect(backDepth({ layers: 2, selectMode: true, inTranscript: true })).toBe(4);
    });
    it('첫 화면에 아무것도 없으면 0칸 (뒤로 = 앱 나감)', () => {
        expect(backDepth({ layers: 0, selectMode: false, inTranscript: false })).toBe(0);
    });
});

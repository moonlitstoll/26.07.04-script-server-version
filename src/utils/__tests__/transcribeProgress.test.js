import { describe, it, expect } from 'vitest';
import { transcribeProgress } from '../transcribeProgress';

const L = (...secs) => secs.map(seconds => ({ seconds }));

describe('받아쓰는 동안의 진행 한 줄', () => {
    it('받은 곳 / 전체 길이 · 문장 수', () => {
        expect(transcribeProgress(L(0, 300, 735), 51 * 60 + 8)).toBe('12분 / 51분 · 3문장');
    });
    it('순서가 섞여 들어와도 가장 뒤 시각을 쓴다', () => {
        expect(transcribeProgress(L(0, 735, 300), 3060)).toBe('12분 / 51분 · 3문장');
    });
    it('1분이 안 되는 영상은 초로', () => {
        expect(transcribeProgress(L(0, 20.7), 45.2)).toBe('20초 / 45초 · 2문장');
    });
    it('받은 시각이 영상 길이를 넘거나 반올림이 어긋나도 전체보다 크게 적지 않는다', () => {
        expect(transcribeProgress(L(0, 9999), 600)).toBe('10분 / 10분 · 2문장');
        expect(transcribeProgress(L(80), 85)).toBe('1분 / 1분 · 1문장');
        expect(transcribeProgress(L(140), 145)).toBe('2분 / 2분 · 1문장');
    });
    it('길이를 모르면 문장 수만, 아직 못 받았으면 빈 글', () => {
        expect(transcribeProgress(L(0, 5), 0)).toBe('2문장');
        expect(transcribeProgress([], 600)).toBe('');
    });
});

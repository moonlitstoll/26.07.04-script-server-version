import { describe, it, expect, vi } from 'vitest';
import { sentenceCopyText, copyToClipboard } from '../copyText';

describe('복사되는 글은 문장만', () => {
    it('두 문장 카드는 한 줄로, 숫자 괄호는 그대로', () => {
        expect(sentenceCopyText({ text: 'Dạ, chị đợi em một chút.\n  Em lấy ngay ạ.', timestamp: '00:15.10', speaker: 'B' }))
            .toBe('Dạ, chị đợi em một chút. Em lấy ngay ạ.');
        expect(sentenceCopyText({ text: 'Cho chị thêm hai(2) cái khăn giấy nữa.' }))
            .toBe('Cho chị thêm hai(2) cái khăn giấy nữa.');
    });
    it('글이 없으면 빈 글', () => {
        expect(sentenceCopyText({})).toBe('');
        expect(sentenceCopyText(null)).toBe('');
    });
});

const fakeDoc = (execResult) => {
    const made = [];
    const doc = {
        body: { appendChild: (el) => made.push(el) },
        createElement: () => {
            const el = { style: {}, setAttribute() {}, select: vi.fn(), removed: false, remove() { this.removed = true; } };
            return el;
        },
        execCommand: vi.fn(() => execResult),
        made,
    };
    return doc;
};

describe('클립보드에 넣기', () => {
    it('클립보드 API가 되면 그걸 쓴다', async () => {
        const writeText = vi.fn(async () => {});
        const doc = fakeDoc(true);
        expect(await copyToClipboard('Xin chào.', { navigator: { clipboard: { writeText } }, document: doc })).toBe(true);
        expect(writeText).toHaveBeenCalledWith('Xin chào.');
        expect(doc.execCommand).not.toHaveBeenCalled();
    });
    it('API가 거절하면 숨긴 글 칸으로 한 번 더, 칸은 지운다', async () => {
        const writeText = vi.fn(async () => { throw new Error('NotAllowedError'); });
        const doc = fakeDoc(true);
        expect(await copyToClipboard('Xin chào.', { navigator: { clipboard: { writeText } }, document: doc })).toBe(true);
        expect(doc.execCommand).toHaveBeenCalledWith('copy');
        expect(doc.made[0].value).toBe('Xin chào.');
        expect(doc.made[0].removed).toBe(true);
    });
    it('둘 다 안 되면 실패를 알린다', async () => {
        expect(await copyToClipboard('Xin chào.', { navigator: {}, document: fakeDoc(false) })).toBe(false);
        expect(await copyToClipboard('Xin chào.', { navigator: {} })).toBe(false);
        expect(await copyToClipboard('', { navigator: {}, document: fakeDoc(true) })).toBe(false);
    });
});

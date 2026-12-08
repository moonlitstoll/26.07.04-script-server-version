import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';

const read = (f) => readFileSync(fileURLToPath(new URL(f, import.meta.url)), 'utf8');
const item = read('../TranscriptItem.jsx');
const app = read('../../App.jsx');

describe('문장 복사 버튼 (2026-12-08 사용자 결정)', () => {
    it('가리기·고치기 중에는 숨긴다', () => {
        expect(item).toContain('const showCopy = !drillMode && !selectMode && !!item.text;');
    });
    it('성공은 체크 1.5초, 안내 줄은 실패할 때만', () => {
        expect(item).toContain('setTimeout(() => setCopied(false), 1500)');
        expect(item).toMatch(/if \(!ok\) \{ if \(onCopyFail\) onCopyFail\(\); return; \}/);
        expect(app).toContain('onCopyFail={handleCopyFail}');
    });
    it('누르면 재생으로 넘어가지 않는다', () => {
        expect(item).toMatch(/handleCopy = async \(e\) => \{\s+e\.stopPropagation\(\);/);
    });
});

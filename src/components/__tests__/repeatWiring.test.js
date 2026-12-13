// 반복 다섯 가지의 배선(2026-12-13): 잠금 화면·길게 누르기·대본 끝이 '다른 대본으로 넘어가기'를 거치는지 소스로 지킨다.
// 재생 엔진·미디어 세션은 브라우저 의존이라 여기서 못 돌린다(브라우저 확인은 따로) — 연결이 빠지면 실패하게만 한다.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(here, '..', rel), 'utf8');
const strip = (src) => src.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const app = strip(read('../App.jsx'));
const player = strip(read('../hooks/useAudioPlayer.js'));

describe('App 배선', () => {
    it('잠금 화면 ⏮⏭은 대본 끝·처음에서 다른 대본으로 넘어가는 함수를 거친다', () => {
        expect(app).toContain('goPrevRef.current = lockPrev; goNextRef.current = lockNext;');
        expect(app).toMatch(/const lockNext = useCallback\(\(\) => \{ if \(!crossNext\(\)\) goNextGroup\(\); \}/);
        expect(app).toMatch(/const lockPrev = useCallback\(\(\) => \{ if \(!restartLineIfLong\(\) && !crossPrev\(\)\) goPrevGroup\(\); \}/);
    });
    it('소리 주소가 바뀌면 잠금 화면 단추를 다시 등록한다', () => {
        expect(app).toMatch(/set\('nexttrack', \(\) => goNextRef\.current\(\)\);[\s\S]{0,200}\}, \[mediaUrl\]\);/);
    });
    it('화면 ⏮⏭: 짧게 = 대본 끝에서 넘어가기, 길게 = 묶음 반복이 아니면 앞·다음 대본', () => {
        expect(app).toContain('handlePrev: tapPrev, handleNext: tapNext, handlePrevGroup: holdPrev, handleNextGroup: holdNext,');
        expect(app).toMatch(/const holdNext = useCallback\(\(fromArg\) => \{\s*if \(repeatModeRef\.current === 'group'\) \{ goNextGroup\(fromArg\); return; \}/);
    });
    it('다른 대본으로 넘어갈 때는 목록 순서(최근 연 순서)를 바꾸지 않고, 자리를 잡은 뒤 바로 튼다', () => {
        expect(app).toContain("loadCacheRef.current(`gemini_analysis_${target}`, { keepRecent: true, seamless: true })");
        expect(app).toContain('restoreTo(at, activeFile.data[at].seconds, { play });');
    });
    it('목록에서 고를 때 그 순간의 목록 순서를 잡아 둔다', () => {
        expect(app).toMatch(/const openTranscript = \(key\) => \{\s*playlistSnapRef\.current = scriptListNow\(\)\.order;/);
    });
});

describe('재생 엔진 배선', () => {
    it('전체·즐겨찾기에서는 브라우저 전체 반복을 끄고, 끝나면 다음 대본을 부른다', () => {
        expect(player).toContain('v.loop = !isGlobalLoopActive && !playsOnRef.current;');
        expect(player).toContain("v.addEventListener('ended', handleEnded);");
        expect(player).toMatch(/if \(playsOnRef\.current && !isGlobalLoopActiveRef\.current && onScriptEndRef\.current\) onScriptEndRef\.current\(\);/);
    });
    it('대사만 재생의 마지막 문장 되감기도 전체·즐겨찾기면 다음 대본으로', () => {
        expect(player).toMatch(/if \(target !== null && playsOnRef\.current && onScriptEndRef\.current\) \{[\s\S]{0,120}onScriptEndRef\.current\(\);/);
    });
});

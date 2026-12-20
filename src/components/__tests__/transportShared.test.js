// 아래 줄 버튼과 한 손 버튼이 '같은 부품'인지 지킨다(2026-12-08 사용자 조건: 하나를 고치면 둘 다 고쳐져야 한다).
// 화면을 띄우지 않고 소스를 본다 — 버튼 동작이 TransportButtons.jsx 밖에 다시 생기면 실패한다.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(here, '..', rel), 'utf8');
const strip = (src) => src.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const bar = strip(read('PlayerControls.jsx'));
const float = strip(read('FloatingTransport.jsx'));
const app = strip(read('../App.jsx'));
const KINDS = ['analysis', 'prev', 'play', 'next', 'loop'];

describe('버튼 다섯 개는 두 자리 모두 TransportButton', () => {
    it('아래 줄은 다섯 개를 전부 공용 부품으로 그린다', () => {
        for (const k of KINDS) expect(bar, k).toContain(`<TransportButton kind="${k}" look={BAR_LOOK} t={transport} />`);
    });
    it('한 손 버튼도 같은 부품을 같은 묶음(transport)으로 그린다', () => {
        expect(float).toContain('<TransportButton key={kind} kind={kind} look={FLOAT_LOOK} t={transport} />');
        expect(float).toContain('FLOAT_ORDER.map');
    });
    it('두 자리에는 버튼 동작이 따로 없다', () => {
        for (const src of [bar, float]) {
            for (const word of ['useHoldButton', 'toggleLoop', 'handlePrev', 'handleNext', 'onCycleAnalysis', 'setShowAnalysis', 'SkipBack', 'SkipForward', 'Repeat', 'BookOpen']) {
                expect(src, word).not.toContain(word);
            }
        }
        // 재생은 아래 줄의 소리 칸(영상 없는 파일)도 쓰므로 묶음에서 꺼내 쓰는 한 줄만 허용
        expect(bar).toContain('const { isPlaying, togglePlay } = transport;');
        expect(float).not.toContain('togglePlay');
    });
});

describe('한 손 버튼은 눌러도 진하기가 그대로다', () => {
    // 누르는 동안 진해지면 그 순간 뒤의 글자가 가려진다(2026-12-08 사용자 요청으로 뺌)
    it('진하기는 설정값 하나뿐이고 누름에 따라 바뀌지 않는다', () => {
        expect(float).toContain('opacity: clampFloatAlpha(alphaPct) / 100,');
        expect(float).not.toMatch(/opacity:[^,]*\?/);
        expect(float).not.toMatch(/onPointer(Down|Up|Cancel|Leave)/);
    });
});

describe('App은 묶음 하나를 두 자리에 넘긴다', () => {
    it('transport를 한 번 만들고 두 부품에 그대로 준다', () => {
        expect(app.match(/const transport = \{/g)).toHaveLength(1);
        expect(app).toMatch(/<PlayerControls\s+transport=\{transport\}/);
        expect(app).toMatch(/<FloatingTransport transport=\{transport\}/);
    });
    it('아래 줄에 버튼 동작을 따로 넘기지 않는다', () => {
        const tag = app.slice(app.indexOf('<PlayerControls'), app.indexOf('/>', app.indexOf('<PlayerControls')));
        for (const word of ['handlePrev', 'handleNext', 'toggleLoop', 'togglePlay', 'onCycleAnalysis', 'isPlaying']) expect(tag, word).not.toContain(word);
    });
    it('고치기(문장 선택) 중과 설정이 끔일 때는 띄우지 않는다', () => {
        expect(app).toContain('{config.floatOn && !selectMode && (');
    });
    it('설정의 좌우 자리를 떠 있는 버튼에 넘기고, 버튼은 그 값으로 자리를 잡는다', () => {
        expect(app).toMatch(/<FloatingTransport [^>]*xPct=\{config\.floatX\}/);
        expect(float).toContain('left: floatLeftCss({ xPct, size }),');
    });
    it('설정의 진하기를 떠 있는 버튼에 넘기고, 버튼은 그 값을 쓴다(고정값 아님)', () => {
        expect(app).toMatch(/<FloatingTransport [^>]*alphaPct=\{config\.floatAlpha\}/);
        expect(float).toContain('clampFloatAlpha(alphaPct) / 100');
    });
});

// 단축키가 화면 버튼과 같은 일을 하는지 (2026-12-26 사용자 보고: 반복 버튼은 다섯 가지를 도는데 Enter는 '묶음 ↔ 이 대본'만 오갔다).
// ① 훅을 React 없이 돌려 키마다 무엇을 몇 번 부르는지 본다. ② App이 버튼과 같은 함수를 넘기는지 소스로 본다
// (App 전체는 브라우저 의존이라 여기서 못 돌린다 — 실제 눌러 본 기록은 docs/작업기록.md).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const listeners = vi.hoisted(() => {
    const map = {};
    globalThis.window = { addEventListener: (type, fn) => { map[type] = fn; }, removeEventListener: () => {} };
    return map;
});
vi.mock('react', () => ({ useRef: (v) => ({ current: v }), useEffect: (fn) => { fn(); } }));

import { useKeyboardShortcuts } from '../useKeyboardShortcuts';
import { __setModality } from '../../utils/inputModality';
import { stepRate } from '../../utils/playbackRates';
import { shouldRestartLine } from '../../utils/prevRestart';

const NAMES = ['togglePlay', 'cycleRepeat', 'toggleGlobalAnalysis', 'handleRateChange', 'onToggleHelp', 'onPrev', 'onNext', 'onHoldPrev', 'onHoldNext'];
const mount = (extra = {}) => {
    const fns = Object.fromEntries(NAMES.map(n => [n, vi.fn()]));
    const video = { currentTime: 20, duration: 100 };
    // eslint-disable-next-line react-hooks/rules-of-hooks -- React 없이 훅을 직접 돌리는 시험
    useKeyboardShortcuts({
        mediaUrl: 'blob:x', activeFile: { data: [{ seconds: 0 }] }, playbackRate: 1,
        videoRef: { current: video }, lastActionTimeRef: { current: 0 }, ...fns, ...extra,
    });
    const press = (code, init = {}) => {
        const e = { code, key: code, repeat: false, target: { tagName: 'BODY', closest: () => null }, preventDefault: vi.fn(), ...init };
        listeners.keydown(e);
        return e;
    };
    // 불린 것만 { 이름: 횟수 }로
    const calls = () => Object.fromEntries(NAMES.filter(n => fns[n].mock.calls.length).map(n => [n, fns[n].mock.calls.length]));
    return { fns, video, press, calls };
};

beforeEach(() => __setModality('pointer'));

describe('키마다 맡은 일 하나만 한 번 부른다', () => {
    it.each([
        ['Space', {}, 'togglePlay'],
        ['Enter', {}, 'cycleRepeat'],
        ['KeyB', {}, 'toggleGlobalAnalysis'],
        ['ArrowLeft', {}, 'onPrev'],
        ['ArrowRight', {}, 'onNext'],
        ['ArrowLeft', { shiftKey: true }, 'onHoldPrev'],
        ['ArrowRight', { shiftKey: true }, 'onHoldNext'],
        ['BracketLeft', {}, 'handleRateChange'],
        ['BracketRight', {}, 'handleRateChange'],
        ['Slash', { key: '?', shiftKey: true }, 'onToggleHelp'],
    ])('%s %o → %s', (code, init, name) => {
        const t = mount();
        t.press(code, init);
        expect(t.calls()).toEqual({ [name]: 1 });
    });

    it('[ ]는 배속 창 −/+와 같은 값으로 바꾼다', () => {
        const t = mount({ playbackRate: 0.75 });
        t.press('BracketLeft'); t.press('BracketRight');
        expect(t.fns.handleRateChange.mock.calls).toEqual([[0.7], [0.8]]);
        expect([stepRate(0.75, -1), stepRate(0.75, 1)]).toEqual([0.7, 0.8]);
    });

    it('↑↓는 5초 뒤로·앞으로', () => {
        const t = mount();
        t.press('ArrowUp'); expect(t.video.currentTime).toBe(15);
        t.press('ArrowDown'); t.press('ArrowDown'); expect(t.video.currentTime).toBe(25);
    });
});

describe('두 번 먹지 않는다', () => {
    it('Space·Enter·B·?는 꾹 눌러도(자동 반복) 더 부르지 않는다', () => {
        const t = mount();
        for (const [code, init] of [['Space'], ['Enter'], ['KeyB'], ['Slash', { key: '?', shiftKey: true }]]) t.press(code, { ...init, repeat: true });
        expect(t.calls()).toEqual({});
    });
    it('이전·다음에는 자동 반복인지 알려 준다(대본을 연달아 넘기지 않게)', () => {
        const t = mount();
        t.press('ArrowRight'); t.press('ArrowRight', { repeat: true }); t.press('ArrowLeft', { shiftKey: true, repeat: true });
        expect(t.fns.onNext.mock.calls).toEqual([[false], [true]]);
        expect(t.fns.onHoldPrev.mock.calls).toEqual([[true]]);
    });
    it('버튼에 초점이 남아 있을 때: 마우스로 눌렀으면 단축키, Tab으로 왔으면 그 버튼에 맡긴다', () => {
        const button = { tagName: 'BUTTON', closest: () => ({}) };
        const t = mount();
        const e = t.press('Enter', { target: button });
        expect(t.calls()).toEqual({ cycleRepeat: 1 });
        expect(e.preventDefault).toHaveBeenCalled();   // 그 버튼의 click이 또 나가지 않게
        __setModality('keyboard');
        expect(t.press('Enter', { target: button }).preventDefault).not.toHaveBeenCalled();
        expect(t.press('Enter', { target: button, repeat: true }).preventDefault).toHaveBeenCalled();   // 꾹 눌러도 한 번
        t.press('Space', { target: button });
        expect(t.calls()).toEqual({ cycleRepeat: 1 });
    });
});

describe('쉬어야 할 때·한글 입력', () => {
    it('글 입력칸 안, Ctrl·Alt·Meta와 같이 누르면 아무것도 안 한다', () => {
        const t = mount();
        for (const code of ['Space', 'Enter', 'KeyB', 'ArrowRight', 'BracketRight']) {
            t.press(code, { target: { tagName: 'INPUT' } });
            for (const mod of ['ctrlKey', 'altKey', 'metaKey']) t.press(code, { [mod]: true });
        }
        expect(t.calls()).toEqual({});
    });
    it('한글 입력 상태(글자가 ㅠ·Process로 들어옴)에서도 B와 ?가 된다', () => {
        const t = mount();
        t.press('KeyB', { key: 'ㅠ' }); t.press('KeyB', { key: 'Process' });
        t.press('Slash', { key: 'Process', shiftKey: true });
        t.press('Slash', { key: 'Process' });          // Shift 없이는 ?가 아니다
        expect(t.calls()).toEqual({ toggleGlobalAnalysis: 2, onToggleHelp: 1 });
    });
});

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(here, '..', '..', rel), 'utf8').replace(/\r\n/g, '\n');
const app = read('App.jsx').replace(/^\s*\/\/.*$/gm, '');
const shortcutArgs = app.match(/useKeyboardShortcuts\(\{([\s\S]*?)\n {2}\}\);/)[1];
const transport = app.match(/const transport = \{([\s\S]*?)\n {2}\};/)[1];

describe('App 배선: 버튼과 같은 함수', () => {
    it('재생·반복은 버튼 묶음(transport)과 같은 이름을 그대로 넘긴다', () => {
        for (const name of ['togglePlay', 'cycleRepeat']) {
            expect(transport).toMatch(new RegExp(`\\b${name},`));
            expect(shortcutArgs).toMatch(new RegExp(`\\b${name},`));
        }
    });
    it('번역 보기는 눈 버튼과 같은 함수', () => {
        expect(transport).toContain('onCycleAnalysis: toggleGlobalAnalysis,');
        expect(shortcutArgs).toMatch(/\btoggleGlobalAnalysis,/);
    });
    it('←/→는 ⏮⏭ 짧게처럼 대본 처음·끝에서 넘어가고, Shift는 길게 누르기와 같은 함수를 부른다', () => {
        expect(shortcutArgs).toContain('onPrev: keyPrev, onNext: keyNext,');
        expect(shortcutArgs).toContain('onHoldPrev: keyHoldPrev, onHoldNext: keyHoldNext,');
        expect(app).toMatch(/const tapNext = [^\n]*if \(!crossNext\(fromArg\)\) goNext\(fromArg\);/);
        expect(app).toMatch(/const keyNext = [\s\S]{0,160}if \(!crossNext\(\)\) goNext\(\);/);
        expect(transport).toContain('handlePrev: tapPrev,');
        expect(app).toMatch(/const keyPrev = [^\n]*\n\s*if \(!repeat\) \{ tapPrev\(\); return; \}/);
        expect(app).toMatch(/const keyHoldNext = [^\n]*\) holdNext\(\);/);
        expect(app).toMatch(/const keyHoldPrev = [^\n]*\) holdPrev\(\);/);
    });
    it('꾹 눌러 생긴 자동 반복으로는 대본을 넘기지 않는다', () => {
        expect(app).toMatch(/const keyNext = [^\n]*\n\s*if \(repeat && crossesScripts\(\) && isLastStop\(/);
        expect(app).toMatch(/const keyPrev = [^\n]*\n[^\n]*\n\s*if \(crossesScripts\(\) && isFirstStop\([^\n]*\) return;/);
        expect(app).toMatch(/const keyHoldNext = [^\n]*if \(!repeat \|\| repeatModeRef\.current === 'group'\)/);
        expect(app).toMatch(/const keyHoldPrev = [^\n]*if \(!repeat \|\| repeatModeRef\.current === 'group'\)/);
    });
});

// App 안의 실제 함수 글을 그대로 꺼내 돌린다(사본을 따로 적지 않는다) — 한 번 누름과 꾹 누름이 2초 규칙을 다르게 쓰는지.
describe('←의 2초 규칙: 한 번 누르면 ⏮과 같고, 꾹 누르면 앞 문장으로 계속', () => {
    const body = (name) => app.match(new RegExp(`const ${name} = useCallback\\(([\\s\\S]*?), \\[[^\\]]*\\]\\);`))[1];
    const data = [0, 10, 20, 30].map(seconds => ({ seconds }));
    const run = ({ cur, now, crosses = false }) => {
        const log = [];
        const env = {
            transcriptData: data, activeIdxRef: { current: cur }, videoRef: { current: { currentTime: now } }, shouldRestartLine,
            tapSentence: (i) => { log.push(`처음 ${i}`); env.videoRef.current.currentTime = data[i].seconds; },
            goPrev: () => { const i = env.activeIdxRef.current - 1; log.push(`앞 ${i}`); env.activeIdxRef.current = i; env.videoRef.current.currentTime = data[i].seconds; },
            crossPrev: () => crosses && env.activeIdxRef.current === 0 && !!log.push('앞 대본'),
            crossesScripts: () => crosses, isFirstStop: (d, i) => i === 0, curIdxOf: () => env.activeIdxRef.current,
        };
        const make = (name) => { env[name] = new Function(...Object.keys(env), `return ${body(name)}`)(...Object.values(env)); };
        ['restartLineIfLong', 'tapPrev', 'keyPrev'].forEach(make);
        return { env, log };
    };
    it('한 번 누름은 2초 전후 모두 ⏮ 버튼과 같다(첫 문장·앞 대본 포함)', () => {
        for (const crosses of [false, true]) for (const [cur, now, want] of [[2, 21.5, '앞 1'], [2, 22.5, '처음 2'], [0, 2.5, '처음 0'], ...(crosses ? [[0, 1.5, '앞 대본']] : [])]) {
            const key = run({ cur, now, crosses }), btn = run({ cur, now, crosses });
            key.env.keyPrev(false); btn.env.tapPrev(cur);
            expect(key.log).toEqual([want]);
            expect(key.log).toEqual(btn.log);
        }
    });
    it('두 번 누르면 그 문장 처음 → 앞 문장', () => {
        const t = run({ cur: 2, now: 25 });
        t.env.keyPrev(false); t.env.keyPrev(false);
        expect(t.log).toEqual(['처음 2', '앞 1']);
    });
    it('꾹 누르는 동안은 2초 넘게 들은 자리여도 앞 문장으로 가고, 첫 문장에서 선다', () => {
        const t = run({ cur: 3, now: 35, crosses: true });
        t.env.keyPrev(false);
        for (let i = 0; i < 5; i++) { t.env.videoRef.current.currentTime += 5; t.env.keyPrev(true); }
        expect(t.log).toEqual(['처음 3', '앞 2', '앞 1', '앞 0']);
    });
});

describe('도움말', () => {
    const help = read('components/ShortcutsHelp.jsx');
    it('단축키마다 한 줄이 있고, Enter 설명이 반복 버튼 순서와 같다', () => {
        for (const keys of ["['Space']", "['Enter']", "['B']", "['←', '→']", "['Shift', '←', '→']", "['↑', '↓']", "['[', ']']", "['?']"]) expect(help).toContain(`keys: ${keys}`);
        expect(help).toContain('전체 → 즐겨찾기 → 이 대본 → 1문장 → 묶음');
        expect(help).toContain('2초 넘게 들었으면 ←는 그 문장 처음으로');
    });
});

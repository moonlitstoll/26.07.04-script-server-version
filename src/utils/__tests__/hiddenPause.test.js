import { describe, it, expect, vi } from 'vitest';
import { shouldReviveHiddenPause, reloadAndPlay, attachHiddenPauseRevive, REVIVE_WINDOW_MS } from '../hiddenPause';

// 휴대폰 실측(2026-12-14, 운영 앱 06 2026.10~2026.12.mp4, 홈 키):
//  vis:hidden 29349ms → audio pause 29352ms(앱 pause() 호출 없음) — 숨고 3ms 뒤 크롬이 멈춤.
//  같은 주소를 다시 넣고 78.49초에서 play() → 25초 동안 104.36초까지 계속 재생.
const HIDDEN_AT = 29349;
const CHROME_PAUSE_AT = 29352;

describe('shouldReviveHiddenPause', () => {
    it('숨고 3ms 뒤 앱이 시키지 않은 멈춤은 되살린다(실측 시각)', () => {
        expect(shouldReviveHiddenPause({ hidden: true, hiddenAt: HIDDEN_AT, now: CHROME_PAUSE_AT, ended: false })).toBe(true);
    });
    it('보이는 화면에서의 멈춤(⏸ 누름)은 안 건드린다', () => {
        expect(shouldReviveHiddenPause({ hidden: false, hiddenAt: 0, now: CHROME_PAUSE_AT, ended: false })).toBe(false);
    });
    it('숨고 한참 뒤 잠금 화면에서 누른 ⏸는 안 건드린다', () => {
        expect(shouldReviveHiddenPause({ hidden: true, hiddenAt: HIDDEN_AT, now: HIDDEN_AT + 5000, ended: false })).toBe(false);
        expect(shouldReviveHiddenPause({ hidden: true, hiddenAt: HIDDEN_AT, now: HIDDEN_AT + 1500, ended: false })).toBe(false);
    });
    it('끝까지 들어서 멈춘 것은 안 건드린다(다음 대본 넘어가기가 맡음)', () => {
        expect(shouldReviveHiddenPause({ hidden: true, hiddenAt: HIDDEN_AT, now: CHROME_PAUSE_AT, ended: true })).toBe(false);
    });
    it('앱이 직접 멈춘 것은 안 건드린다', () => {
        expect(shouldReviveHiddenPause({ hidden: true, hiddenAt: HIDDEN_AT, now: CHROME_PAUSE_AT, ended: false, appPausedAt: CHROME_PAUSE_AT - 1 })).toBe(false);
        // 오래전에 누른 ⏸는 상관없다
        expect(shouldReviveHiddenPause({ hidden: true, hiddenAt: HIDDEN_AT, now: CHROME_PAUSE_AT, ended: false, appPausedAt: HIDDEN_AT - 60000 })).toBe(true);
    });
    it('숨을 때마다 한 번만 되살린다', () => {
        expect(shouldReviveHiddenPause({ hidden: true, hiddenAt: HIDDEN_AT, now: CHROME_PAUSE_AT + 50, ended: false, revivedAt: CHROME_PAUSE_AT })).toBe(false);
        // 다음에 숨으면 다시
        expect(shouldReviveHiddenPause({ hidden: true, hiddenAt: 90000, now: 90002, ended: false, revivedAt: CHROME_PAUSE_AT })).toBe(true);
    });
    it('기다리는 시간은 1초', () => { expect(REVIVE_WINDOW_MS).toBe(1000); });
});

// 가짜 소리 요소: src를 넣으면 다시 불러오며 배속이 기본값으로 돌아간다(브라우저와 같게)
function fakeMedia({ src = 'blob:x/1', t = 78.49, rate = 0.7 } = {}) {
    const el = new EventTarget();
    let _src = src;
    el.loads = 0;
    el.currentTime = t;
    el.playbackRate = rate;
    el.defaultPlaybackRate = 1;
    el.ended = false;
    el.paused = false;
    Object.defineProperty(el, 'src', {
        get: () => _src,
        set: (v) => { _src = v; el.loads += 1; el.playbackRate = el.defaultPlaybackRate; el.currentTime = 0; },
    });
    Object.defineProperty(el, 'currentSrc', { get: () => _src });
    el.play = vi.fn(() => { el.paused = false; return Promise.resolve(); });
    return el;
}
function fakeDoc() {
    const d = new EventTarget();
    d.hidden = false;
    d.hide = () => { d.hidden = true; d.dispatchEvent(new Event('visibilitychange')); };
    d.show = () => { d.hidden = false; d.dispatchEvent(new Event('visibilitychange')); };
    return d;
}

describe('reloadAndPlay', () => {
    it('같은 주소를 다시 불러와 듣던 자리·배속 그대로 튼다', async () => {
        const v = fakeMedia();
        await reloadAndPlay(v);
        expect(v.loads).toBe(1);
        expect(v.src).toBe('blob:x/1');
        expect(v.currentTime).toBe(78.49);
        expect(v.playbackRate).toBe(0.7);
        expect(v.play).toHaveBeenCalledTimes(1);
    });
});

describe('attachHiddenPauseRevive — 홈으로 나간 직후 크롬이 멈춤', () => {
    const setup = (opts = {}) => {
        let clock = 0;
        const now = () => clock;
        const v = fakeMedia();
        const doc = fakeDoc();
        const onRevive = vi.fn();
        const off = attachHiddenPauseRevive(v, doc, { now, onRevive, ...opts });
        const at = (ms) => { clock = ms; };
        const chromePause = () => { v.paused = true; v.dispatchEvent(new Event('pause')); };
        return { v, doc, onRevive, off, at, chromePause };
    };

    it('숨고 3ms 뒤 멈추면 다시 불러와 튼다', () => {
        const { v, doc, onRevive, at, chromePause } = setup();
        at(HIDDEN_AT); doc.hide();
        at(CHROME_PAUSE_AT); chromePause();
        expect(v.loads).toBe(1);
        expect(v.play).toHaveBeenCalledTimes(1);
        expect(v.currentTime).toBe(78.49);
        expect(onRevive).toHaveBeenCalledTimes(1);
    });
    it('보이는 화면에서 멈추면 그대로', () => {
        const { v, chromePause, at } = setup();
        at(5000); chromePause();
        expect(v.play).not.toHaveBeenCalled();
    });
    it('숨고 5초 뒤 잠금 화면 ⏸는 그대로', () => {
        const { v, doc, at, chromePause } = setup();
        at(HIDDEN_AT); doc.hide();
        at(HIDDEN_AT + 5000); chromePause();
        expect(v.play).not.toHaveBeenCalled();
    });
    it('되살린 뒤 또 멈추면 더는 안 한다(되풀이 방지), 다시 보였다 숨으면 또 한다', () => {
        const { v, doc, at, chromePause } = setup();
        at(HIDDEN_AT); doc.hide();
        at(CHROME_PAUSE_AT); chromePause();
        at(CHROME_PAUSE_AT + 100); chromePause();
        expect(v.play).toHaveBeenCalledTimes(1);
        at(60000); doc.show();
        at(70000); doc.hide();
        at(70002); chromePause();
        expect(v.play).toHaveBeenCalledTimes(2);
    });
    it('앱이 숨은 상태에서 직접 멈춘 것은 그대로', () => {
        let appPausedAt = 0;
        const { v, doc, at, chromePause } = setup({ getAppPausedAt: () => appPausedAt });
        at(HIDDEN_AT); doc.hide();
        appPausedAt = CHROME_PAUSE_AT; at(CHROME_PAUSE_AT); chromePause();
        expect(v.play).not.toHaveBeenCalled();
    });
    it('떼면 반응하지 않는다', () => {
        const { v, doc, off, at, chromePause } = setup();
        off();
        at(HIDDEN_AT); doc.hide();
        at(CHROME_PAUSE_AT); chromePause();
        expect(v.play).not.toHaveBeenCalled();
    });
});

// 배선 확인(훅은 브라우저 의존이라 소스를 본다): 소리 요소에 붙이고, 앱이 pause()를 부르는 두 곳은 시각을 적는다
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
describe('useAudioPlayer 배선', () => {
    const src = readFileSync(fileURLToPath(new URL('../../hooks/useAudioPlayer.js', import.meta.url)), 'utf8');
    it('소리 요소(videoNode)에 attachHiddenPauseRevive를 붙인다', () => {
        expect(src).toMatch(/attachHiddenPauseRevive\(videoNode, document,/);
        expect(src).toMatch(/getAppPausedAt: \(\) => appPausedAtRef\.current/);
    });
    it('앱이 pause()를 부르기 직전마다 시각을 적는다', () => {
        const pauses = src.match(/\.pause\(\);/g) || [];
        const stamped = src.match(/appPausedAtRef\.current = Date\.now\(\);\s*\n\s*(?:v|videoRef\.current)\.pause\(\);/g) || [];
        expect(pauses.length).toBeGreaterThan(0);
        expect(stamped.length).toBe(pauses.length);
    });
});

// 첫 화면의 저장 칸 안내와 '어느 글로 할까요?' 창이 무엇을 말하는지. 누르는 것은 브라우저에서 확인했다.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import ScriptNotices from '../ScriptNotices';
import { ScriptPickDialog } from '../SentenceEditDialogs';

const text = (el) => renderToStaticMarkup(el).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const raw = (lines, savedAt) => JSON.stringify({ data: lines.map((o, i) => ({ s: `00:0${i + 1}.00`, o })), metadata: { savedAt } });

describe('첫 화면 안내', () => {
    it('알릴 것이 없으면 아무것도 그리지 않는다', () => {
        expect(renderToStaticMarkup(<ScriptNotices lost={null} asks={[]} />)).toBe('');
    });
    it('없어진 대본과 예전 글로 돌아간 대본을 이름으로 말하고 닫을 수 있다', () => {
        const t = text(<ScriptNotices lost={{ gone: ['Zoka.mp4'], back: ['Hanu.mp4'], left: 3 }} asks={[]} />);
        expect(t).toMatch(/비워져 예전 것만 보여요.*없어진 대본 1개.*Zoka .*돌아간 대본 1개.*Hanu .*닫기/);
        expect(text(<ScriptNotices lost={{ gone: ['Zoka.mp4'], back: [], left: 0 }} asks={[]} />)).not.toMatch(/예전/);
    });
    it('따로 고친 대본은 글 수가 아니라 대본 수로 세어 묻는다', () => {
        const a = (id, key) => ({ id, key, raw: '', done: false });
        const t = text(<ScriptNotices lost={null} asks={[a(1, 'gemini_analysis_Zoka.mp4_1'), a(2, 'gemini_analysis_Zoka.mp4_1')]} />);
        expect(t).toMatch(/대본이 1개 있어요.*Zoka .*나중에 .*고르기/);
    });
});

describe('어느 글로 할까요?', () => {
    it('다른 곳이 많으면 앞의 것만 보이고 몇 곳이 더 있는지 말한다', () => {
        const many = (w) => raw(Array.from({ length: 24 }, (_, i) => (i % 2 ? `same ${i}` : `${w} ${i}`)), 1);
        const t = text(<ScriptPickDialog name="x" nowRaw={many('zoka')} keptRaw={many('hanu')} asked onDone={() => {}} />);
        expect(t.match(/이 글|지금 글 zoka/g)).toHaveLength(10);
        expect(t).toMatch(/다른 곳 2곳 더 보기/);
        expect(t).toMatch(/고르지 않은 글도 지우지 않고 남겨 둬요/);
    });
});

describe('배선 (소스 단정)', () => {
    const app = readFileSync('src/App.jsx', 'utf8');
    it('고르지 않고 닫으면 저장 칸을 건드리지 않고, 받아쓰는 중인 대본은 나중에 고르게 한다', () => {
        const fn = app.slice(app.indexOf('const finishPick'), app.indexOf('pickScriptAside(pickNow.id'));
        expect(fn).toMatch(/if \(!choice\) \{ setScriptPick\(null\); return; \}/);
        expect(fn).toMatch(/stage1RunningId\(id\) \|\| unsavedKeys\.has\(id\)/);
    });
    it('고르는 창이 떠 있는 동안 안내가 창의 글을 가리지 않는다', () => {
        expect(app).toContain('{toastState && !gapPick && !pickNow && (');
    });
});

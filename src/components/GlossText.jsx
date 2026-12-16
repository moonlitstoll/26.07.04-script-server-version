import { Fragment } from 'react';
import { splitGlossPairs } from '../utils/analysisParser';
import { maskSuspectGlosses, maskSuspectFlash } from '../utils/suspectGloss';

// 괄호 안 단어 풀이 "(Và: 그리고 + đây: 여기)" 표시 — 대본 카드와 가리기 학습이 같이 쓴다(2026-11-17).
//  - 원어 단어만 하늘색: 풀이의 한글이 위쪽 한글 뜻과 같은 밝기라 어디가 풀이인지 안 갈렸다.
//  - 쌍점·더하기 기호는 한 단계 흐리게: 단어와 뜻이 더 도드라진다.
//  - "단어: 뜻 +" 한 쌍을 inline-block 으로 묶어 줄 끝에서 안 갈라지게 하는 것도 해 봤지만
//    오른쪽 끝이 들쭉날쭉해져 사용자가 뺐다(2026-11-18). 다시 넣지 말 것. 줄바꿈은 보통 글처럼 흐른다.
// 글자색·크기·굵기는 감싸는 쪽이 정한다. renderText 는 글자 조각을 그리는 함수(대본 카드는 **굵게** 처리를 넘긴다).
const WORD = 'text-sky-700 dark:text-sky-300';
const MARK = 'text-slate-400 dark:text-slate-500';
// 잘못 받아쓴 것 같은 단어(딱지 검사가 짚은 것): 단어는 빨간 글자 + 물결 밑줄, 뜻은 가리지 않고 빨간 글자로 (utils/suspectGloss.js).
// 2026-12-13엔 뜻 자리를 "잘못 들었을 수 있어요"로 가렸는데, 2026-12-16 사용자가 뜻은 그대로 보이고 빨간색으로만 표시하게 바꿈.
const SUSPECT_WORD = 'text-rose-600 dark:text-rose-300 underline decoration-wavy decoration-rose-500 dark:decoration-rose-400 decoration-[1.5px] underline-offset-4';
const SUSPECT_NOTE = 'text-rose-600 dark:text-rose-300';

export default function GlossText({ text, keyPrefix = 'g', renderText = (t) => t, suspectWords = null }) {
    return maskSuspectGlosses(splitGlossPairs(text), suspectWords).map((u, i) => (
        <Fragment key={`${keyPrefix}-${i}`}>
            {u.parts.map((p, j) => {
                const key = `${keyPrefix}-${i}-${j}`;
                if (p.type === 'word') return <span key={key} className={WORD}>{p.text}</span>;
                if (p.type === 'suspect-word') return <span key={key} className={SUSPECT_WORD}>{p.text}</span>;
                if (p.type === 'suspect-note') return <span key={key} className={SUSPECT_NOTE}>{p.text}</span>;
                if (p.type === 'mark') return <span key={key} className={MARK}>{p.text}</span>;
                return <Fragment key={key}>{renderText(p.text, key)}</Fragment>;
            })}
            {u.after}
        </Fragment>
    ));
}

// 줄 끝 ⚡ 칸(〔⚡표현: 뜻〕) — 의심 단어가 여기 나오면 표현과 뜻을 같은 빨간 글로 칠한다(2026-12-13, 12-16부터 뜻은 가리지 않음).
// 가릴 것이 없으면 받은 글 그대로.
export function FlashTail({ text, suspectWords = null }) {
    const parts = maskSuspectFlash(text, suspectWords);
    if (!parts) return text || null;
    return parts.map((p, i) => {
        if (p.type === 'suspect-word') return <span key={i} className={SUSPECT_WORD}>{p.text}</span>;
        if (p.type === 'suspect-note') return <span key={i} className={SUSPECT_NOTE}>{p.text}</span>;
        return <Fragment key={i}>{p.text}</Fragment>;
    });
}

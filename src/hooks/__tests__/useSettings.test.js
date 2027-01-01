// 설정 저장값 파싱 규칙 검증 (loadFromStorage).
//
// 이 파일이 지키는 것: 저장소가 비었거나 오염됐을 때도 앱이 정상 기본값으로 뜬다는 것.
// 설정은 앱 시작 시 단 한 번 읽히므로, 여기서 잘못된 값이 새어 나가면
// 재생 엔진·출제 로직이 이상한 값을 들고 조용히 오동작한다.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { loadFromStorage, migrateModelChoices, MODEL_MIGRATION_KEY, STAGE1_MIGRATION_KEY } from '../useSettings';
import { SPEECH_TAIL_PAD, TAIL_PAD_MIN, TAIL_PAD_MAX } from '../../utils/speechSegments';
import { MODEL_IDS, modelIdsForStage } from '../../constants/models';

// node 환경에는 localStorage가 없으므로 최소 스텁을 깐다.
const store = new Map();
beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
        clear: () => store.clear(),
    });
    // 한 번만 옮기기 둘(2026-12-10, 2027-01-01)은 아래 따로 시험한다. 나머지 시험은 이미 옮긴 기기(표시 키 있음)로 본다 —
    // 안 그러면 첫 loadFromStorage가 저장된 모델 선택을 지워, '골라 둔 모델 유지' 시험이 기본값 우연 일치로 통과한다.
    store.set(MODEL_MIGRATION_KEY, '1');
    store.set(STAGE1_MIGRATION_KEY, '1');
});

describe('저장값이 없을 때 — 기본값', () => {
    it('가리기 난이도는 초급', () => {
        expect(loadFromStorage().difficulty).toBe('easy');
    });

    it('번역/분석은 보이는 상태로 시작한다', () => {
        // 기본값이 true라 `=== 'true'` 패턴을 쓰면 키가 없을 때 false로 뒤집힌다.
        expect(loadFromStorage().showAnalysis).toBe(true);
    });

    it('두 번 듣기·의심 문장 묻기는 켜진 채로 시작한다(예전부터 쓰던 기기에는 저장된 값이 없다)', () => {
        store.set('miniapp_gemini_key', 'k');
        expect(loadFromStorage()).toMatchObject({ listenTwiceEnabled: true, askSuspectsEnabled: true });
        store.set('miniapp_listen_twice', 'false');
        expect(loadFromStorage()).toMatchObject({ listenTwiceEnabled: false, askSuspectsEnabled: true });
        store.set('miniapp_ask_suspects', 'false');
        store.set('miniapp_listen_twice', 'true');
        expect(loadFromStorage()).toMatchObject({ listenTwiceEnabled: true, askSuspectsEnabled: false });
    });

    it('빈칸 섞기 회차는 0', () => {
        expect(loadFromStorage().drillRound).toBe(0);
    });

    it('대사 꼬리 여유는 speechSegments의 기본 상수를 따른다', () => {
        expect(loadFromStorage().speechTailPad).toBe(SPEECH_TAIL_PAD);
    });
});

describe('저장값이 있을 때 — 그대로 복원', () => {
    it('마지막에 고른 난이도로 시작한다', () => {
        for (const d of ['easy', 'mid', 'hard', 'full']) {
            store.set('miniapp_drill_difficulty', d);
            expect(loadFromStorage().difficulty).toBe(d);
        }
    });

    it('분석을 꺼둔 채로 종료하면 꺼진 채로 열린다', () => {
        store.set('miniapp_show_analysis', 'false');
        expect(loadFromStorage().showAnalysis).toBe(false);
        store.set('miniapp_show_analysis', 'true');
        expect(loadFromStorage().showAnalysis).toBe(true);
    });

    it('괄호 풀이는 접힌 채 시작하고, 펼쳐 둔 채 종료하면 펼친 채로 열린다', () => {
        expect(loadFromStorage().showBreakdown).toBe(false);
        store.set('miniapp_show_breakdown', 'true');
        expect(loadFromStorage().showBreakdown).toBe(true);
        store.set('miniapp_show_breakdown', 'false');
        expect(loadFromStorage().showBreakdown).toBe(false);
    });

    it('빈칸 회차가 유지된다 (새로고침해도 보던 문제가 그대로)', () => {
        store.set('miniapp_drill_round', '7');
        expect(loadFromStorage().drillRound).toBe(7);
    });

    it('꼬리 여유가 유지된다', () => {
        store.set('miniapp_speech_tail_pad', '0.7');
        expect(loadFromStorage().speechTailPad).toBeCloseTo(0.7, 9);
    });
});

describe('저장값이 오염됐을 때 — 조용히 안전값으로', () => {
    it("옛 '회상'은 전체로 옮긴다", () => {
        store.set('miniapp_drill_difficulty', 'recall');
        expect(loadFromStorage().difficulty).toBe('full');
    });

    it('옛 번역 보기 저장값은 더 읽지 않고, 일반 화면의 눈 상태에도 영향이 없다', () => {
        store.set('miniapp_drill_translation', 'true');
        store.set('miniapp_drill_difficulty', 'easy');
        const c = loadFromStorage();
        expect(c).not.toHaveProperty('showDrillTranslation');
        expect(c.difficulty).toBe('easy');
        expect(c.showAnalysis).toBe(true);
    });

    it('모르는 난이도는 기본값으로 되돌린다 (buildCloze가 깨지지 않게)', () => {
        for (const bad of ['expert', '', 'EASY', 'null', '3']) {
            store.set('miniapp_drill_difficulty', bad);
            expect(loadFromStorage().difficulty, `입력=${JSON.stringify(bad)}`).toBe('easy');
        }
    });

    it('분석 표시에 이상한 문자열이 오면 false로 본다 (true만 참)', () => {
        store.set('miniapp_show_analysis', 'yes');
        expect(loadFromStorage().showAnalysis).toBe(false);
    });

    it('회차가 음수/문자열/NaN이면 0으로', () => {
        for (const bad of ['-3', 'abc', '', 'NaN']) {
            store.set('miniapp_drill_round', bad);
            expect(loadFromStorage().drillRound, `입력=${JSON.stringify(bad)}`).toBe(0);
        }
    });

    it('꼬리 여유는 허용 범위로 강제된다', () => {
        store.set('miniapp_speech_tail_pad', '999');
        expect(loadFromStorage().speechTailPad).toBe(TAIL_PAD_MAX);
        store.set('miniapp_speech_tail_pad', '0');
        expect(loadFromStorage().speechTailPad).toBe(TAIL_PAD_MIN);
        store.set('miniapp_speech_tail_pad', 'abc');
        expect(loadFromStorage().speechTailPad).toBe(SPEECH_TAIL_PAD);
    });
});

describe('모델 선택 — 목록에서 빠진 모델이 남지 않게', () => {
    const STAGES = [
        ['stage1Model', 'miniapp_stage1_model', 'stage1'],
        ['stage2Model', 'miniapp_stage2_model', 'stage2'],
        ['stage3Model', 'miniapp_stage3_model', 'stage3'],
    ];

    // 기본값 자체가 목록 밖이면, 아래 '빠진 모델 → 기본값' 폴백이 목록 밖 값을 돌려준다.
    // (2026-09: 3.6 Flash를 목록에서 빼면서 기본값이 3.6을 가리키던 상태를 같이 고쳐야 했다)
    it('단계별 기본 모델은 모두 목록에 있다', () => {
        const cfg = loadFromStorage();
        for (const [field] of STAGES) expect(MODEL_IDS, field).toContain(cfg[field]);
    });

    it('서비스 종료·목록 제외된 모델이 저장돼 있으면 목록 안의 기본값으로', () => {
        for (const removed of ['gemini-2-flash', 'gemini-3.5-flash', 'gemini-3.6-flash', 'gemini-3.8-flash', '']) {
            for (const [field, key] of STAGES) {
                store.set(key, removed);
                expect(MODEL_IDS, `${field}=${JSON.stringify(removed)}`).toContain(loadFromStorage()[field]);
            }
        }
    });

    it('그 단계 목록에 있는 모델을 골라 두면 그대로 유지된다', () => {
        for (const [field, key, stage] of STAGES) {
            for (const id of modelIdsForStage(stage)) {
                store.set(key, id);
                expect(loadFromStorage()[field]).toBe(id);
            }
        }
    });

    // Claude는 소리를 못 받아 2단계(분석)에만 있다. 1·3단계에 Claude가 저장돼 있으면(옛 저장값·조작) 기본 Gemini로 —
    // 안 그러면 전사가 Claude ID를 들고 구글에 가서 404가 난다.
    it('Claude는 2단계에만 유지되고 1·3단계에선 기본값으로 돌아간다', () => {
        store.set('miniapp_stage2_model', 'claude-sonnet-5-5');
        expect(loadFromStorage().stage2Model).toBe('claude-sonnet-5-5');
        for (const key of ['miniapp_stage1_model', 'miniapp_stage3_model']) {
            store.set(key, 'claude-sonnet-5-5');
        }
        const cfg = loadFromStorage();
        expect(cfg.stage1Model).toBe('gemini-transcribe-1');
        expect(cfg.stage3Model).toBe('gemini-4-hydrogen');
        expect(MODEL_IDS).toContain('claude-sonnet-5-5'); // 전체 목록엔 있어야 설정창이 이름을 그린다
    });
    // 2026-12-11 하루 동안 3단계에서 고를 수 있었던 Transcribe 1 — 그 선택이 저장된 기기는 3단계 기본값으로 돌아간다.
    it('3단계에 저장된 Transcribe 1은 기본값으로, 1단계에 저장된 것은 그대로', () => {
        store.set('miniapp_stage1_model', 'gemini-transcribe-1');
        store.set('miniapp_stage3_model', 'gemini-transcribe-1');
        const cfg = loadFromStorage();
        expect(cfg.stage1Model).toBe('gemini-transcribe-1');
        expect(cfg.stage3Model).toBe('gemini-4-hydrogen');
    });
});

// 2026-12-10 목록 정리: 저장된 모델 선택(특히 목록에 남은 Sonnet 5.5)을 한 번만 새 기본값으로 옮긴다.
describe('모델 선택 한 번만 옮기기 (2026-12-10)', () => {
    it('예전 기기: 2단계 Sonnet 5.5 등 저장된 선택이 새 기본값으로 바뀐다', () => {
        store.delete(MODEL_MIGRATION_KEY);
        store.set('miniapp_stage1_model', 'gemini-4-hydrogen');
        store.set('miniapp_stage2_model', 'claude-sonnet-5-5');
        store.set('miniapp_stage3_model', 'gemini-3.1-flash-lite');
        const cfg = loadFromStorage();
        expect([cfg.stage1Model, cfg.stage2Model, cfg.stage3Model]).toEqual(['gemini-transcribe-1', 'gemini-3.1-flash-lite', 'gemini-4-hydrogen']);
        expect(store.get(MODEL_MIGRATION_KEY)).toBe('1');
    });

    it('옮긴 뒤 사용자가 고른 모델은 다음에 열어도 그대로다 (다시 지우지 않음)', () => {
        store.delete(MODEL_MIGRATION_KEY);
        loadFromStorage(); // 첫 실행에서 옮김
        store.set('miniapp_stage2_model', 'claude-sonnet-5-5');
        store.set('miniapp_stage3_model', 'gemini-3.1-flash-lite');
        const cfg = loadFromStorage();
        expect(cfg.stage2Model).toBe('claude-sonnet-5-5');
        expect(cfg.stage3Model).toBe('gemini-3.1-flash-lite');
    });

    it('모델 말고 다른 설정(키·난이도)은 건드리지 않는다', () => {
        store.delete(MODEL_MIGRATION_KEY);
        store.set('miniapp_gemini_key', 'AIza-xyz');
        store.set('miniapp_drill_difficulty', 'hard');
        const cfg = loadFromStorage();
        expect(cfg.apiKey).toBe('AIza-xyz');
        expect(cfg.difficulty).toBe('hard');
    });

    it('저장소가 막힌 환경에서도 앱이 뜬다 (옮기기 실패는 조용히 넘어감)', () => {
        vi.stubGlobal('localStorage', {
            getItem: () => null,
            setItem: () => { throw new Error('blocked'); },
            removeItem: () => { throw new Error('blocked'); },
        });
        expect(migrateModelChoices()).toBe(false);
        expect(loadFromStorage().stage2Model).toBe('gemini-3.1-flash-lite');
    });
});

// 2027-01-01 1단계 기본값을 Transcribe 1로 바꿈: 옛 기본값(3.1 Flash Lite)이 저장된 기기만 한 번 옮긴다.
describe('1단계 기본 모델 한 번만 옮기기 (2027-01-01)', () => {
    const models = () => { const c = loadFromStorage(); return [c.stage1Model, c.stage2Model, c.stage3Model]; };
    // 12월에 이미 옮긴 기기(휴대폰)에서 시작한다
    beforeEach(() => store.delete(STAGE1_MIGRATION_KEY));

    it('새 기기: 1단계 Transcribe 1, 2단계 3.1 Flash Lite, 3단계 4 Hydrogen', () => {
        store.clear();
        expect(models()).toEqual(['gemini-transcribe-1', 'gemini-3.1-flash-lite', 'gemini-4-hydrogen']);
    });

    it('1단계에 3.1 Flash Lite가 저장된 기기는 Transcribe 1로 옮긴다', () => {
        store.set('miniapp_stage1_model', 'gemini-3.1-flash-lite');
        expect(loadFromStorage().stage1Model).toBe('gemini-transcribe-1');
    });

    it('옮긴 뒤 3.1 Flash Lite를 다시 고르면 몇 번을 열어도 남는다 (새 기기에서 고른 것도)', () => {
        for (const first of ['gemini-3.1-flash-lite', null]) {
            store.clear();
            if (first) store.set('miniapp_stage1_model', first);
            loadFromStorage();
            store.set('miniapp_stage1_model', 'gemini-3.1-flash-lite');
            loadFromStorage();
            expect(loadFromStorage().stage1Model, String(first)).toBe('gemini-3.1-flash-lite');
        }
    });

    it('1단계에 다른 모델을 고른 기기는 그대로다', () => {
        store.set('miniapp_stage1_model', 'gemini-4-hydrogen');
        expect(loadFromStorage().stage1Model).toBe('gemini-4-hydrogen');
        expect(store.get('miniapp_stage1_model')).toBe('gemini-4-hydrogen');
    });

    it('2·3단계에 고른 모델과 다른 설정은 3.1 Flash Lite라도 건드리지 않는다', () => {
        const rest = {
            miniapp_stage2_model: 'claude-sonnet-5-5', miniapp_stage3_model: 'gemini-3.1-flash-lite',
            miniapp_gemini_key: 'AIza-xyz', miniapp_listen_twice: 'false', miniapp_drill_difficulty: 'hard',
        };
        store.set('miniapp_stage1_model', 'gemini-3.1-flash-lite');
        for (const [k, v] of Object.entries(rest)) store.set(k, v);
        expect(models()).toEqual(['gemini-transcribe-1', 'claude-sonnet-5-5', 'gemini-3.1-flash-lite']);
        for (const [k, v] of Object.entries(rest)) expect(store.get(k), k).toBe(v);
        store.set('miniapp_stage2_model', 'gemini-3.1-flash-lite');
        store.delete(STAGE1_MIGRATION_KEY);
        loadFromStorage();
        expect(store.get('miniapp_stage2_model')).toBe('gemini-3.1-flash-lite');
    });

    it('저장소가 꽉 찬 기기에서도 한 번만 옮긴다 (지운 자리에 표시가 들어간다)', () => {
        store.set('miniapp_stage1_model', 'gemini-3.1-flash-lite');
        const size = () => [...store].reduce((n, [k, v]) => n + k.length + v.length, 0);
        const limit = size();
        localStorage.setItem = (k, v) => {
            if (size() + k.length + String(v).length > limit) throw new Error('QuotaExceededError');
            store.set(k, String(v));
        };
        expect(loadFromStorage().stage1Model).toBe('gemini-transcribe-1');
        expect(store.has(STAGE1_MIGRATION_KEY)).toBe(true);
    });

    it('저장소가 막힌 환경에서도 앱이 뜬다', () => {
        vi.stubGlobal('localStorage', {
            getItem: () => null,
            setItem: () => { throw new Error('blocked'); },
            removeItem: () => { throw new Error('blocked'); },
        });
        expect(loadFromStorage().stage1Model).toBe('gemini-transcribe-1');
    });
});

describe('Claude 키', () => {
    it('없으면 빈 문자열, 저장돼 있으면 그대로 (Gemini 키와 별개 칸)', () => {
        expect(loadFromStorage().claudeApiKey).toBe('');
        store.set('miniapp_claude_key', 'sk-ant-abc');
        store.set('miniapp_gemini_key', 'AIza-xyz');
        const cfg = loadFromStorage();
        expect(cfg.claudeApiKey).toBe('sk-ant-abc');
        expect(cfg.apiKey).toBe('AIza-xyz');
    });
});

describe('화면 테마', () => {
    it('없으면 system(기기 설정 따라감)', () => {
        expect(loadFromStorage().theme).toBe('system');
    });
    it('고른 값은 그대로 유지된다', () => {
        for (const v of ['light', 'dark', 'system']) {
            store.set('miniapp_theme', v);
            expect(loadFromStorage().theme).toBe(v);
        }
    });
    it('오염값은 system으로 (index.html 인라인 스크립트와 같은 규칙)', () => {
        for (const bad of ['auto', 'DARK', '', 'true']) {
            store.set('miniapp_theme', bad);
            expect(loadFromStorage().theme, `입력=${JSON.stringify(bad)}`).toBe('system');
        }
    });
});

describe('유지하지 않기로 한 것들은 config에 없다', () => {
    // 이것들은 저장하면 앱이 이상한 화면으로 시작한다(파괴적 모드 진입 등).
    // 실수로 추가되는 것을 막기 위해 명시적으로 단정한다 — 근거는 CLAUDE.md 참고.
    it('선택 모드 / 모달 열림 / 가리기 on-off 는 설정이 아니다', () => {
        const cfg = loadFromStorage();
        for (const k of ['selectMode', 'showTrash', 'showSettings', 'drillMode', 'searchQuery']) {
            expect(cfg, `${k}가 config에 들어옴`).not.toHaveProperty(k);
        }
    });
});

describe('한 손 버튼', () => {
    it('없으면 끔, 높이 60% (PC에서는 필요 없어 처음엔 꺼 둔다)', () => {
        const cfg = loadFromStorage();
        expect(cfg.floatOn).toBe(false);
        expect(cfg.floatX).toBe(100);
        expect(cfg.floatTop).toBe(60);
    });
    it('예전에 왼쪽·오른쪽을 골랐던 기기는 켠 채로 같은 자리에서 시작한다', () => {
        store.set('miniapp_float_side', 'right');
        expect(loadFromStorage()).toMatchObject({ floatOn: true, floatX: 100 });
        store.set('miniapp_float_side', 'left');
        expect(loadFromStorage()).toMatchObject({ floatOn: true, floatX: 0 });
        store.set('miniapp_float_on', 'false');
        store.set('miniapp_float_x', '70');
        expect(loadFromStorage()).toMatchObject({ floatOn: false, floatX: 70 });
    });
    it('고른 자리와 높이는 그대로 유지된다', () => {
        store.set('miniapp_float_on', 'true');
        store.set('miniapp_float_x', '84');
        store.set('miniapp_float_top', '45');
        const cfg = loadFromStorage();
        expect(cfg.floatOn).toBe(true);
        expect(cfg.floatX).toBe(84);
        expect(cfg.floatTop).toBe(45);
    });
    it('오염값은 끔·범위 안으로 (버튼이 화면 밖으로 나가지 않게)', () => {
        store.set('miniapp_float_side', 'middle');
        store.set('miniapp_float_x', '900');
        store.set('miniapp_float_top', '300');
        const cfg = loadFromStorage();
        expect(cfg.floatOn).toBe(false);
        expect(cfg.floatX).toBe(100);
        expect(cfg.floatTop).toBe(90);
        store.set('miniapp_float_top', 'abc');
        expect(loadFromStorage().floatTop).toBe(60);
    });
    it('진하기: 없으면 20%, 고른 값 유지, 오염값은 범위 안으로', () => {
        expect(loadFromStorage().floatAlpha).toBe(20);
        store.set('miniapp_float_alpha', '40');
        expect(loadFromStorage().floatAlpha).toBe(40);
        store.set('miniapp_float_alpha', '0');
        expect(loadFromStorage().floatAlpha).toBe(1);
        store.set('miniapp_float_alpha', '95');
        expect(loadFromStorage().floatAlpha).toBe(60);
        store.set('miniapp_float_alpha', 'abc');
        expect(loadFromStorage().floatAlpha).toBe(20);
    });
});

// 반복 다섯 가지(2026-12-13): 예전 '반복 켜짐/꺼짐 + 묶음 수'를 처음 읽을 때 옮긴다(utils/repeatMode.readRepeatMode).
describe('반복 방식 — 예전 값 옮기기', () => {
    it('아무 값도 없으면 이 대본', () => {
        expect(loadFromStorage().repeatMode).toBe('script');
    });
    it('예전 반복 꺼짐 → 이 대본(묶음 수는 그대로 기억)', () => {
        store.set('miniapp_loop_active', 'false');
        store.set('miniapp_loop_group_size', '5');
        const c = loadFromStorage();
        expect(c.repeatMode).toBe('script');
        expect(c.loopGroupSize).toBe(5);
    });
    it('예전 반복 켜짐 + 1문장 → 한 문장, + 3문장 → 묶음', () => {
        store.set('miniapp_loop_active', 'true');
        expect(loadFromStorage().repeatMode).toBe('line');
        store.set('miniapp_loop_group_size', '3');
        expect(loadFromStorage().repeatMode).toBe('group');
    });
    it('새 값이 저장돼 있으면 예전 값보다 먼저', () => {
        store.set('miniapp_loop_active', 'true');
        store.set('miniapp_repeat_mode', 'fav');
        expect(loadFromStorage().repeatMode).toBe('fav');
    });
    it('깨진 새 값은 예전 값으로 다시 옮긴다', () => {
        store.set('miniapp_loop_active', 'false');
        store.set('miniapp_repeat_mode', 'shuffle');
        expect(loadFromStorage().repeatMode).toBe('script');
    });
});

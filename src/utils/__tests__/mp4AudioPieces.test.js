import { describe, it, expect, afterEach, vi } from 'vitest';
import { readMp4AacTrack, extractAudioWavInPieces } from '../mp4AudioPieces';

// ── 시험용 MP4 만들기: 상자 구조만 진짜와 같고, 프레임 내용은 '프레임 번호'를 적은 가짜 바이트 ──
const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n) => [(n >>> 8) & 255, n & 255];
const str = (s) => [...s].map(c => c.charCodeAt(0));
const box = (type, ...parts) => { const body = parts.flat(); return [...u32(8 + body.length), ...str(type), ...body]; };
const full = (type, ver, ...parts) => box(type, [ver, 0, 0, 0], ...parts);

const SR_INDEX = { 48000: 3, 44100: 4 };

/**
 * @param {object} o
 * @param {number} o.sampleRate 원래 표본율
 * @param {number} o.frames 프레임 수
 * @param {number} [o.priming] 편집 목록의 앞 건너뛰기(표본)
 * @param {number} [o.lastDelta] 마지막 프레임 길이(표본, 기본 1024)
 * @param {number} [o.aot] 2 = AAC-LC
 * @param {number} [o.perChunk] 덩어리당 프레임 수
 * @param {number} [o.gap] 덩어리 사이에 끼울 다른 데이터(영상 흉내) 바이트
 */
function makeMp4({ sampleRate, frames, priming = 0, lastDelta = 1024, aot = 2, perChunk = 7, gap = 50 }) {
    const frameBytes = (i) => [0xA0, ...u32(i), 0xA1]; // 6바이트, 안에 프레임 번호
    // mdat: 덩어리마다 [다른 데이터 gap바이트][프레임 perChunk개]
    const mdatBody = [];
    const chunkRel = [];
    for (let i = 0; i < frames; i += perChunk) {
        for (let g = 0; g < gap; g++) mdatBody.push(0xEE);
        chunkRel.push(mdatBody.length);
        for (let k = i; k < Math.min(frames, i + perChunk); k++) mdatBody.push(...frameBytes(k));
    }
    const asc = [(aot << 3) | (SR_INDEX[sampleRate] >> 1), ((SR_INDEX[sampleRate] & 1) << 7) | (2 << 3)];
    const esds = full('esds', 0,
        [0x03, 0x80, 0x80, 0x80, 0x22, 0x00, 0x01, 0x00],
        [0x04, 0x80, 0x80, 0x80, 0x14, 0x40, 0x15, 0, 0, 0, ...u32(128000), ...u32(128000)],
        [0x05, 0x80, 0x80, 0x80, 0x02, ...asc],
        [0x06, 0x80, 0x80, 0x80, 0x01, 0x02]);
    const mp4a = box('mp4a', [0, 0, 0, 0, 0, 0, 0, 1], [0, 0, 0, 0, 0, 0, 0, 0], u16(2), u16(16), [0, 0, 0, 0], u32(sampleRate * 65536), esds);
    const stts = lastDelta === 1024
        ? full('stts', 0, u32(1), u32(frames), u32(1024))
        : full('stts', 0, u32(2), u32(frames - 1), u32(1024), u32(1), u32(lastDelta));
    const stbl = (mdatStart) => box('stbl',
        full('stsd', 0, u32(1), mp4a),
        stts,
        full('stsc', 0, u32(1), u32(1), u32(perChunk), u32(1)),
        full('stsz', 0, u32(0), u32(frames), ...Array.from({ length: frames }, () => u32(6))),
        full('stco', 0, u32(chunkRel.length), ...chunkRel.map(r => u32(mdatStart + r))));
    const edts = priming ? box('edts', full('elst', 0, u32(1), u32(0), u32(priming), u16(1), u16(0))) : [];
    const moov = (mdatStart) => box('moov',
        box('trak',
            edts,
            box('mdia',
                full('mdhd', 0, u32(0), u32(0), u32(sampleRate), u32(frames * 1024), [0, 0, 0, 0]),
                full('hdlr', 0, u32(0), str('soun'), u32(0), u32(0), u32(0), [0]),
                box('minf', stbl(mdatStart)))));
    const ftyp = box('ftyp', str('isom'), u32(0));
    // moov 크기는 mdatStart와 무관하므로 두 번 만들어 위치를 맞춘다
    const mdatStart = ftyp.length + moov(0).length + 8;
    const bytes = [...ftyp, ...moov(mdatStart), ...box('mdat', mdatBody)];
    return new Blob([new Uint8Array(bytes)]);
}

// ── 가짜 브라우저 소리 풀기: ADTS를 프레임별로 읽어 검사하고, '원래 표본 번호'를 값으로 담은 소리를 돌려준다 ──
// 결과 값 = ((원래 표본 번호) mod 30000) / 32768 → 결과 WAV에서 어느 원래 표본이 놓였는지 거꾸로 읽을 수 있다.
function installFakeAudio({ sampleRate }) {
    const calls = [];
    class FakeCtx {
        constructor({ sampleRate: rate }) { this.sampleRate = rate; }
        async close() { }
        async decodeAudioData(buf) {
            const b = new Uint8Array(buf);
            const frames = [];
            let p = 0;
            while (p < b.length) {
                expect(b[p]).toBe(0xff);
                expect(b[p + 1]).toBe(0xf1);
                const len = ((b[p + 3] & 3) << 11) | (b[p + 4] << 3) | (b[p + 5] >> 5);
                expect(b[p + 7]).toBe(0xA0);
                const idx = (b[p + 8] << 24) | (b[p + 9] << 16) | (b[p + 10] << 8) | b[p + 11];
                frames.push(idx);
                p += len;
            }
            for (let i = 1; i < frames.length; i++) expect(frames[i]).toBe(frames[i - 1] + 1); // 빠짐·순서 바뀜 없음
            calls.push({ first: frames[0], count: frames.length });
            const step = sampleRate / this.sampleRate; // 결과 표본 하나 = 원래 표본 step개
            const n = Math.round(frames.length * 1024 / step);
            const ch = new Float32Array(n);
            for (let j = 0; j < n; j++) ch[j] = ((Math.round(frames[0] * 1024 + j * step)) % 30000) / 32768;
            return { sampleRate: this.sampleRate, numberOfChannels: 2, length: n, duration: n / this.sampleRate, getChannelData: () => ch };
        }
    }
    vi.stubGlobal('window', { AudioContext: FakeCtx });
    return calls;
}

async function wavSamples(blob) {
    return new Int16Array(await blob.arrayBuffer(), 44);
}
// 결과 표본 값 → 원래 표본 번호(mod 30000). 16비트로 바꿀 때 버림 때문에 1 작게 나올 수 있다.
const srcOf = (v) => Math.round((v / 0x7fff) * 32768);
const near = (got, want) => Math.abs(((got - want) % 30000 + 45000) % 30000 - 15000);

afterEach(() => { vi.unstubAllGlobals(); });

describe('MP4 소리 트랙 읽기', () => {
    it('AAC-LC 트랙의 표본율·프레임 위치·앞 빈 표본·길이를 읽는다', async () => {
        const t = await readMp4AacTrack(makeMp4({ sampleRate: 44100, frames: 100, priming: 1024, lastDelta: 600 }));
        expect(t.sampleRate).toBe(44100);
        expect(t.channels).toBe(2);
        expect(t.sizes.length).toBe(100);
        expect(t.primingSamples).toBe(1024);
        expect(t.totalSamples).toBe(99 * 1024 + 600);
        expect(t.durationSec).toBeCloseTo((99 * 1024 + 600 - 1024) / 44100, 6);
    });

    it('AAC-LC가 아니면(HE-AAC 등) 읽지 않는다 → 예전 방식으로 간다', async () => {
        expect(await readMp4AacTrack(makeMp4({ sampleRate: 44100, frames: 20, aot: 5 }))).toBeNull();
    });

    it('MP4가 아니면 null', async () => {
        expect(await readMp4AacTrack(new Blob([new Uint8Array(100)]))).toBeNull();
    });
});

// 큰 가짜 소리를 만들어 푸는 시험이라 전체 시험을 한꺼번에 돌릴 때(PC가 바쁠 때) 5초 기본 제한을 넘긴 적이 있다(2026-12-16)
describe('조각씩 풀어 이어 붙이기', { timeout: 30000 }, () => {
    it('48kHz: 조각이 여러 개여도 모든 결과 표본이 제자리의 원래 표본이다(이음매 빠짐·겹침 없음)', async () => {
        const calls = installFakeAudio({ sampleRate: 48000 });
        const frames = 300;
        const wav = await extractAudioWavInPieces(makeMp4({ sampleRate: 48000, frames }), { pieceSec: 1 });
        const s = await wavSamples(wav);
        expect(s.length).toBe(Math.round(frames * 1024 / 3));
        expect(calls.length).toBe(Math.ceil(frames / Math.round(48000 / 1024)));
        for (let o = 0; o < s.length; o++) expect(near(srcOf(s[o]), o * 3)).toBeLessThanOrEqual(1); // 한 칸 밀리면 3 차이
    });

    it('앞 빈 표본(1024)이 있으면 그만큼 빼고 시작하고, 첫 조각 뒤로는 격자가 정확히 맞는다', async () => {
        installFakeAudio({ sampleRate: 44100 });
        const frames = 400;
        const wav = await extractAudioWavInPieces(makeMp4({ sampleRate: 44100, frames, priming: 1024 }), { pieceSec: 2 });
        const s = await wavSamples(wav);
        const ratio = 16000 / 44100;
        expect(s.length).toBe(Math.round((frames * 1024 - 1024) * ratio));
        const firstPieceEnd = Math.round((Math.round(2 * 44100 / 1024) * 1024 - 1024) * ratio);
        for (let o = 0; o < s.length; o++) {
            const want = 1024 + o / ratio;
            const got = srcOf(s[o]);
            // 첫 조각은 결과 표본 반 칸 안쪽, 그 뒤는 같은 격자(버림 1 + 반올림 0.5). 한 칸 밀리면 2.76 차이.
            const tol = o < firstPieceEnd ? 3 : 1.6;
            expect(near(got, want)).toBeLessThanOrEqual(tol);
        }
    });

    it('마지막 프레임이 짧게 적혀 있으면 결과도 그 길이에서 끝난다', async () => {
        installFakeAudio({ sampleRate: 48000 });
        const wav = await extractAudioWavInPieces(makeMp4({ sampleRate: 48000, frames: 90, lastDelta: 300 }), { pieceSec: 1 });
        const s = await wavSamples(wav);
        expect(s.length).toBe(Math.round((89 * 1024 + 300) / 3));
    });

    it('조각마다 앞뒤로 몇 프레임 더 붙여 푼다(첫 프레임이 온전하도록)', async () => {
        const calls = installFakeAudio({ sampleRate: 48000 });
        await extractAudioWavInPieces(makeMp4({ sampleRate: 48000, frames: 200 }), { pieceSec: 1 });
        const per = Math.round(48000 / 1024);
        expect(calls[0].first).toBe(0);
        for (let i = 1; i < calls.length; i++) {
            expect(calls[i].first).toBeLessThanOrEqual(i * per - 4);
            expect(calls[i].first).toBeGreaterThan(i * per - 4 - 3);
        }
        for (let i = 0; i < calls.length; i++) {
            expect(calls[i].first + calls[i].count).toBe(Math.min(200, (i + 1) * per + 4)); // 뒤로도 4프레임 더
        }
    });
});

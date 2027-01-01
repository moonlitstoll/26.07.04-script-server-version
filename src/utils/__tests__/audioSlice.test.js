// 긴 소리에서 짧은 조각 자르기(2027-01-01): 필요한 바이트만 읽는다 · 동시에 잘라도 임시 파일 이름이 안 겹친다
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Buffer } from 'node:buffer';

// 가짜 FFmpeg: 파일 이름이 겹치거나(덮어씀) 없는 파일을 읽으면 센다
const ff = vi.hoisted(() => ({ files: new Map(), clash: 0, running: 0, most: 0, names: [] }));
vi.mock('@ffmpeg/util', () => ({ fetchFile: async (b) => new Uint8Array(await b.arrayBuffer()), toBlobURL: async () => 'blob:x' }));
vi.mock('@ffmpeg/ffmpeg', () => ({
    FFmpeg: class {
        loaded = true;
        on() {} off() {}
        async load() {}
        async writeFile(name, data) {
            if (ff.files.has(name)) ff.clash++;
            ff.names.push(name);
            ff.files.set(name, data);
            ff.running++; ff.most = Math.max(ff.most, ff.running);
            await new Promise(r => setTimeout(r, 5));
        }
        async exec(args) {
            await new Promise(r => setTimeout(r, 5));
            const src = ff.files.get(args[args.indexOf('-i') + 1]);
            if (!src) return 1;
            ff.files.set(args.at(-1), new Uint8Array([...src.slice(0, 4), ...new Uint8Array(200)]));
            return 0;
        }
        async readFile(name) { if (!ff.files.has(name)) throw new Error(`없는 파일 ${name}`); return ff.files.get(name); }
        async deleteFile(name) { if (name.startsWith('seg_in')) ff.running--; ff.files.delete(name); }
    },
}));
const { extractSegmentWav } = await import('../audioExtractor');

const RATE = 16000;
// 소리 값 = 몇 번째 표본인지(자른 자리가 맞는지 바이트로 안다). extra = fmt와 data 사이에 끼우는 청크 [이름, 길이]
function wav(sec, { channels = 1, extra = [], claim = null, tail = 0, tag = 1 } = {}) {
    const body = Math.round(sec * RATE) * 2 * channels;
    const mid = extra.reduce((n, [, len]) => n + 8 + len + (len % 2), 0);
    const buf = new ArrayBuffer(44 + mid + body + tail);
    const v = new DataView(buf);
    const ws = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    ws(0, 'RIFF'); v.setUint32(4, buf.byteLength - 8, true); ws(8, 'WAVEfmt '); v.setUint32(16, 16, true);
    v.setUint16(20, tag, true); v.setUint16(22, channels, true); v.setUint32(24, RATE, true);
    v.setUint32(28, RATE * 2 * channels, true); v.setUint16(32, 2 * channels, true); v.setUint16(34, 16, true);
    let o = 36;
    for (const [id, len] of extra) { ws(o, id); v.setUint32(o + 4, len, true); o += 8 + len + (len % 2); }
    ws(o, 'data'); v.setUint32(o + 4, claim ?? body, true);
    for (let i = 0; i < body / 2; i++) v.setInt16(o + 8 + i * 2, (i % 30011) - 15000, true);
    return { buf, pcm: o + 8, body, frame: 2 * channels };
}
// 읽은 바이트를 세는 Blob
class Counted extends Blob {
    read = 0;
    async arrayBuffer() { this.read += this.size; return super.arrayBuffer(); }
    slice(...a) {
        const s = super.slice(...a), all = s.arrayBuffer.bind(s);
        s.arrayBuffer = () => { this.read += s.size; return all(); };
        return s;
    }
}
const bytes = async (b) => new Uint8Array(await b.arrayBuffer());

describe('필요한 바이트만 읽는다', () => {
    it('10분 소리에서 5초 조각 3개·8개를 함께 잘라도 머리글만 읽는다', async () => {
        const w = wav(600);
        for (const n of [3, 8]) {
            const blob = new Counted([w.buf], { type: 'audio/wav' });
            const got = await Promise.all(Array.from({ length: n }, (_, k) => extractSegmentWav(blob, 60 * k + 7, 5)));
            expect(blob.read).toBeLessThan(n * 10000); // 예전: 조각마다 19,200,044바이트
            for (let k = 0; k < n; k++) {
                const at = w.pcm + (60 * k + 7) * RATE * 2;
                expect(got[k].size).toBe(44 + 160000);
                expect(Buffer.compare(await bytes(got[k].slice(44)), new Uint8Array(w.buf, at, 160000))).toBe(0);
            }
        }
    });
    it('머리글이 긴 WAV(제목·사진이 든 것)도 읽는다', async () => {
        for (const extra of [[['LIST', 26]], [['LIST', 27]], [['LIST', 4040]], [['LIST', 300001], ['JUNK', 5]]]) {
            const w = wav(4, { extra, channels: 2 });
            const blob = new Counted([w.buf]);
            const clip = await extractSegmentWav(blob, 1, 2);
            expect(Buffer.compare(await bytes(clip.slice(44)), new Uint8Array(w.buf, w.pcm + RATE * w.frame, 2 * RATE * w.frame))).toBe(0);
            expect(new DataView(await clip.arrayBuffer()).getUint16(22, true)).toBe(2);
            expect(blob.read).toBeLessThan(20000);
        }
    });
    it('길이를 거짓으로 적은 머리글·끝을 넘는 구간은 있는 소리까지만, 뒤에 붙은 다른 자료는 소리로 넣지 않는다', async () => {
        const lie = wav(3, { claim: 0xffffffff });
        expect((await extractSegmentWav(new Blob([lie.buf]), 2, 60)).size).toBe(44 + 32000);
        const tail = wav(3, { tail: 5000 });
        expect((await extractSegmentWav(new Blob([tail.buf]), 2, 60)).size).toBe(44 + 32000);
    });
});

describe('WAV가 아닌 소리는 FFmpeg로', () => {
    beforeEach(() => { Object.assign(ff, { clash: 0, running: 0, most: 0, names: [] }); ff.files.clear(); });
    it('같은 순간에 잘라도 이름이 안 겹치고, 저마다 제 소리를 받고, 한 번에 하나씩만 메모리에 올린다', async () => {
        const now = vi.spyOn(Date, 'now').mockReturnValue(1000);
        try {
            const src = [1, 2, 3, 4].map(n => new Blob([new Uint8Array(100).fill(n)]));
            const got = await Promise.all(src.map((b) => extractSegmentWav(b, 1, 2)));
            expect(ff.clash).toBe(0);
            expect(new Set(ff.names).size).toBe(4);
            expect(await Promise.all(got.map(async b => (await bytes(b))[0]))).toEqual([1, 2, 3, 4]);
            expect(ff.most).toBe(1);
        } finally { now.mockRestore(); }
    });
    it('하나가 실패해도 다음 것은 자른다', async () => {
        const bad = { size: 100, type: '', slice: () => new Blob([]), arrayBuffer: async () => { throw new Error('못 읽음'); } };
        const [a, b] = await Promise.allSettled([extractSegmentWav(bad, 0, 1), extractSegmentWav(new Blob([new Uint8Array(100).fill(7)]), 0, 1)]);
        expect([a.status, b.status]).toEqual(['rejected', 'fulfilled']);
    });
});

// 긴 영상의 소리를 조각(기본 20분)씩 풀어 16kHz 모노 WAV 하나로 이어 붙인다.
//
// 왜: extractAudioWav는 파일 전체를 decodeAudioData로 한 번에 풀어서, 2시간 넘는 영상은
// 메모리를 2GB 넘게 써 휴대폰 크롬이 멈췄다(2026-12-16, 2시간 12분 영상). 여기서는
// MP4 안의 AAC 소리 프레임 위치만 읽고(영상 데이터는 읽지 않음), 조각마다 그 프레임만
// ADTS로 감싸 decodeAudioData에 넘긴다. 한 번에 메모리에 있는 건 결과 WAV + 조각 하나뿐이다.
//
// 이어 붙인 자리: 조각을 풀 때 앞뒤로 몇 프레임을 더 붙여 풀고(AAC는 앞 프레임과 겹쳐야 소리가
// 온전하다), 그 여분은 버린다. 조각마다 결과 위치는 '프레임 번호 × 1024 × 16000 / 원래 표본율'을
// 반올림해 정하므로 조각을 몇 개로 나눠도 시각이 밀리지 않는다(오차 1표본 = 0.06ms 미만).
//
// MP4 + AAC-LC가 아니거나 구조가 낯설면 null을 돌려준다 → 부르는 쪽이 예전 방식으로 간다.

const FRAME = 1024;            // AAC 한 프레임의 표본 수
const MIN_ROLL = 4;            // 조각 앞뒤에 더 붙여 풀고 버리는 최소 프레임 수
const READ_GAP = 1 << 20;      // 프레임 사이 빈틈이 이보다 작으면 한 번에 읽는다(1MB)

const SAMPLE_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

async function readBytes(file, start, end) {
    return new Uint8Array(await file.slice(start, end).arrayBuffer());
}

// 파일 맨 위 상자들 중 moov를 찾아 통째로 읽는다(보통 수 MB).
async function readMoov(file) {
    let off = 0;
    const size = file.size;
    while (off + 8 <= size) {
        const h = await readBytes(file, off, Math.min(size, off + 16));
        const dv = new DataView(h.buffer);
        let boxSize = dv.getUint32(0);
        const type = String.fromCharCode(h[4], h[5], h[6], h[7]);
        let header = 8;
        if (boxSize === 1) { boxSize = Number(dv.getBigUint64(8)); header = 16; }
        else if (boxSize === 0) boxSize = size - off;
        if (boxSize < header) return null;
        if (type === 'moov') {
            if (boxSize > 200 * 1024 * 1024) return null;
            return readBytes(file, off, off + boxSize);
        }
        if (type === 'moof') return null; // 조각난 MP4(fMP4)는 지원 안 함
        off += boxSize;
    }
    return null;
}

// buf[start, end) 안의 자식 상자들
function children(buf, start, end) {
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const out = [];
    let off = start;
    while (off + 8 <= end) {
        let size = dv.getUint32(off);
        const type = String.fromCharCode(buf[off + 4], buf[off + 5], buf[off + 6], buf[off + 7]);
        let header = 8;
        if (size === 1) { size = Number(dv.getBigUint64(off + 8)); header = 16; }
        else if (size === 0) size = end - off;
        if (size < header || off + size > end) break;
        out.push({ type, start: off, body: off + header, end: off + size });
        off += size;
    }
    return out;
}
const child = (buf, box, type) => children(buf, box.body, box.end).find(b => b.type === type) || null;
const path = (buf, box, types) => types.reduce((b, t) => (b ? child(buf, b, t) : null), box);

// esds 안에서 DecoderSpecificInfo(AudioSpecificConfig)를 찾는다
function findAsc(buf, start, end) {
    let p = start + 4; // version/flags
    const readLen = () => { let len = 0; for (let i = 0; i < 4; i++) { const b = buf[p++]; len = (len << 7) | (b & 0x7f); if (!(b & 0x80)) break; } return len; };
    while (p < end) {
        const tag = buf[p++];
        const len = readLen();
        if (tag === 0x03) { p += 2; const flags = buf[p++]; if (flags & 0x80) p += 2; if (flags & 0x40) p += 1 + buf[p]; if (flags & 0x20) p += 2; continue; }
        if (tag === 0x04) { p += 13; continue; }
        if (tag === 0x05) return buf.subarray(p, p + len);
        p += len;
    }
    return null;
}

/**
 * MP4 파일에서 AAC 소리 트랙 정보를 읽는다. 지원하지 않는 파일이면 null.
 * @returns {Promise<null|{sampleRate:number, channels:number, aot:number, srIndex:number, offsets:Float64Array, sizes:Uint32Array, primingSamples:number, totalSamples:number, durationSec:number}>}
 */
export async function readMp4AacTrack(file) {
    const moov = await readMoov(file);
    if (!moov) return null;
    const dv = new DataView(moov.buffer, moov.byteOffset, moov.byteLength);
    const root = { body: 8, end: moov.byteLength };
    for (const trak of children(moov, root.body, root.end).filter(b => b.type === 'trak')) {
        const mdia = child(moov, trak, 'mdia');
        const hdlr = mdia && child(moov, mdia, 'hdlr');
        if (!hdlr) continue;
        const handler = String.fromCharCode(...moov.subarray(hdlr.body + 8, hdlr.body + 12));
        if (handler !== 'soun') continue;

        const mdhd = child(moov, mdia, 'mdhd');
        const v = moov[mdhd.body];
        const timescale = dv.getUint32(mdhd.body + (v === 1 ? 20 : 12));
        const stbl = path(moov, mdia, ['minf', 'stbl']);
        if (!stbl) return null;

        // stsd → mp4a → esds
        const stsd = child(moov, stbl, 'stsd');
        const entry = children(moov, stsd.body + 8, stsd.end)[0];
        if (!entry || entry.type !== 'mp4a') return null;
        const esds = children(moov, entry.body + 28, entry.end).find(b => b.type === 'esds');
        if (!esds) return null;
        const asc = findAsc(moov, esds.body, esds.end);
        if (!asc || asc.length < 2) return null;
        const aot = asc[0] >> 3;
        const srIndex = ((asc[0] & 0x07) << 1) | (asc[1] >> 7);
        const channels = (asc[1] >> 3) & 0x0f;
        if (aot !== 2 || srIndex > 12 || channels < 1 || channels > 2) return null; // AAC-LC 모노/스테레오만
        const sampleRate = SAMPLE_RATES[srIndex];

        // 프레임 크기
        const stsz = child(moov, stbl, 'stsz');
        const fixed = dv.getUint32(stsz.body + 4);
        const count = dv.getUint32(stsz.body + 8);
        const sizes = new Uint32Array(count);
        for (let i = 0; i < count; i++) sizes[i] = fixed || dv.getUint32(stsz.body + 12 + i * 4);

        // 프레임 길이가 모두 1024인지(stts)
        const stts = child(moov, stbl, 'stts');
        const nStts = dv.getUint32(stts.body + 4);
        let mediaTicks = 0; // 소리 트랙 전체 길이(트랙 시간 단위) — 마지막 프레임이 짧게 적힌 만큼 끝을 자른다
        for (let i = 0; i < nStts; i++) {
            const n = dv.getUint32(stts.body + 8 + i * 8);
            const delta = dv.getUint32(stts.body + 12 + i * 8);
            mediaTicks += n * delta;
            // 마지막 한 프레임은 짧게 적혀 있을 수 있다(끝 자르기)
            if (delta * sampleRate !== FRAME * timescale && !(i === nStts - 1 && n === 1)) return null;
        }

        // 덩어리 위치(stco/co64) + 덩어리당 프레임 수(stsc) → 프레임마다 파일 위치
        const stco = child(moov, stbl, 'stco') || child(moov, stbl, 'co64');
        const big = stco.type === 'co64';
        const nChunks = dv.getUint32(stco.body + 4);
        const chunkOff = (i) => big ? Number(dv.getBigUint64(stco.body + 8 + i * 8)) : dv.getUint32(stco.body + 8 + i * 4);
        const stsc = child(moov, stbl, 'stsc');
        const nStsc = dv.getUint32(stsc.body + 4);
        const runs = [];
        for (let i = 0; i < nStsc; i++) {
            const b = stsc.body + 8 + i * 12;
            runs.push({ first: dv.getUint32(b) - 1, per: dv.getUint32(b + 4) });
        }
        const offsets = new Float64Array(count);
        let s = 0;
        for (let r = 0; r < runs.length; r++) {
            const last = r + 1 < runs.length ? runs[r + 1].first : nChunks;
            for (let c = runs[r].first; c < last && s < count; c++) {
                let o = chunkOff(c);
                for (let k = 0; k < runs[r].per && s < count; k++) { offsets[s] = o; o += sizes[s]; s++; }
            }
        }
        if (s !== count) return null;

        // 편집 목록(elst)의 앞 건너뛰기 = 인코더가 앞에 넣은 빈 표본(priming)
        let primingSamples = 0;
        const elst = path(moov, trak, ['edts', 'elst']);
        if (elst) {
            const ev = moov[elst.body];
            const n = dv.getUint32(elst.body + 4);
            for (let i = 0; i < n; i++) {
                const b = elst.body + 8 + i * (ev === 1 ? 20 : 12);
                const mediaTime = ev === 1 ? Number(dv.getBigInt64(b + 8)) : dv.getInt32(b + 4);
                if (mediaTime >= 0) { primingSamples = Math.round(mediaTime * sampleRate / timescale); break; }
            }
        }
        const totalSamples = Math.min(count * FRAME, Math.round(mediaTicks * sampleRate / timescale));
        return { sampleRate, channels, aot, srIndex, offsets, sizes, primingSamples, totalSamples, durationSec: (totalSamples - primingSamples) / sampleRate };
    }
    return null;
}

// 프레임 [a, b)를 ADTS 스트림 하나로 만든다(파일에서 필요한 곳만 읽음)
async function buildAdts(file, track, a, b) {
    const { offsets, sizes, aot, srIndex, channels } = track;
    let total = 0;
    for (let i = a; i < b; i++) total += sizes[i] + 7;
    const out = new Uint8Array(total);
    let w = 0;
    let i = a;
    while (i < b) {
        // 붙어 있거나 빈틈이 작은 프레임들을 한 번에 읽는다
        let j = i + 1;
        while (j < b && offsets[j] >= offsets[j - 1] && offsets[j] - (offsets[j - 1] + sizes[j - 1]) < READ_GAP && offsets[j] + sizes[j] - offsets[i] < 32 * 1024 * 1024) j++;
        const base = offsets[i];
        const bytes = await readBytes(file, base, offsets[j - 1] + sizes[j - 1]);
        for (let k = i; k < j; k++) {
            const len = sizes[k] + 7;
            out[w] = 0xff;
            out[w + 1] = 0xf1;
            out[w + 2] = ((aot - 1) << 6) | (srIndex << 2) | (channels >> 2);
            out[w + 3] = ((channels & 3) << 6) | (len >> 11);
            out[w + 4] = (len >> 3) & 0xff;
            out[w + 5] = ((len & 7) << 5) | 0x1f;
            out[w + 6] = 0xfc;
            const p = offsets[k] - base;
            out.set(bytes.subarray(p, p + sizes[k]), w + 7);
            w += len;
        }
        i = j;
    }
    return out;
}

function wavHeader(view, nSamples, rate) {
    const ws = (o, s) => { for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i)); };
    ws(0, 'RIFF'); view.setUint32(4, 36 + nSamples * 2, true); ws(8, 'WAVE');
    ws(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    ws(36, 'data'); view.setUint32(40, nSamples * 2, true);
}

/**
 * MP4(AAC-LC) 소리를 조각씩 풀어 16kHz 모노 WAV로 만든다. 지원하지 않는 파일이면 null.
 * @param {File|Blob} file
 * @param {{pieceSec?: number, targetRate?: number, track?: object, onPiece?: function}} opts
 * @returns {Promise<Blob|null>}
 */
export async function extractAudioWavInPieces(file, { pieceSec = 1200, targetRate = 16000, track = null, onPiece = null } = {}) {
    const t = track || await readMp4AacTrack(file);
    if (!t) return null;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;

    const nFrames = t.sizes.length;
    const ratio = targetRate / t.sampleRate;
    // 원래 표본 위치 → 결과 위치(앞 빈 표본은 빼고). 조각을 어떻게 나눠도 같은 값이 나온다.
    const outPos = (srcSample) => Math.max(0, Math.round((srcSample - t.primingSamples) * ratio));
    const totalOut = outPos(t.totalSamples);
    const buffer = new ArrayBuffer(44 + totalOut * 2);
    const view = new DataView(buffer);
    wavHeader(view, totalOut, targetRate);
    const pcm = new Int16Array(buffer, 44, totalOut);

    // 조각을 풀기 시작하는 프레임 a는 '앞 빈 표본이 끝나는 시각'에서 결과 표본 정수 개만큼 떨어진 곳으로 고른다.
    // 브라우저는 통째로 풀 때 앞 빈 표본을 원래 표본율에서 잘라 낸 뒤 16kHz로 바꾸므로, 그 격자에 맞춰야
    // 조각마다 표본 이하(최대 0.03ms)로 어긋나지 않고 예전 방식과 같은 값이 나온다.
    // 조건: (a×1024 − 앞 빈 표본) × 16000 / 원래 표본율 이 정수. 맞는 a가 없으면(첫 조각 등) 가까운 a를 쓴다.
    const gcd = (x, y) => (y ? gcd(y, x % y) : x);
    const M = t.sampleRate / gcd(targetRate, t.sampleRate); // 44.1kHz → 441, 48kHz → 3
    const pickStart = (f0) => {
        for (let a = f0 - MIN_ROLL; a >= 0 && a > f0 - MIN_ROLL - M; a--) {
            if (((a * FRAME - t.primingSamples) % M + M) % M === 0) return a;
        }
        return Math.max(0, f0 - MIN_ROLL);
    };
    const framesPerPiece = Math.max(1, Math.round(pieceSec * t.sampleRate / FRAME));
    for (let f0 = 0, piece = 0; f0 < nFrames; f0 += framesPerPiece, piece++) {
        const f1 = Math.min(nFrames, f0 + framesPerPiece);
        const a = pickStart(f0);
        const b = Math.min(nFrames, f1 + MIN_ROLL);
        const adts = await buildAdts(file, t, a, b);

        let ctx;
        try { ctx = new AC({ sampleRate: targetRate }); } catch { ctx = null; }
        if (!ctx || ctx.sampleRate !== targetRate) { try { await ctx?.close(); } catch { /* noop */ } return null; }
        let decoded;
        try { decoded = await ctx.decodeAudioData(adts.buffer); }
        finally { try { await ctx.close(); } catch { /* noop */ } }

        // 풀린 소리의 0번 표본 = 프레임 a의 시작
        const ch0 = decoded.getChannelData(0);
        const ch1 = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : null;
        const from = outPos(f0 * FRAME);
        const to = Math.min(totalOut, outPos(f1 * FRAME));
        // 결과 위치 o는 원래 표본 o/ratio + priming → 풀린 소리 안에서는 프레임 a 시작부터 잰 위치
        const lead = (t.primingSamples - a * FRAME) * ratio;
        for (let o = from; o < to; o++) {
            const k = Math.round(o + lead);
            let s = 0;
            if (k >= 0 && k < ch0.length) s = ch1 ? (ch0[k] + ch1[k]) * 0.5 : ch0[k];
            s = Math.max(-1, Math.min(1, s));
            pcm[o] = s < 0 ? s * 0x8000 : s * 0x7fff;
        }
        onPiece && onPiece({ piece, fromSec: from / targetRate, toSec: to / targetRate, decodedSec: decoded.duration });
    }
    return new Blob([buffer], { type: 'audio/wav' });
}

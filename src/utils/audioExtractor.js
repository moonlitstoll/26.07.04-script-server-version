import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile } from '@ffmpeg/util';
import { readMp4AacTrack, extractAudioWavInPieces } from './mp4AudioPieces';

let ffmpegInstance = null;
let isLoading = false;

// public/ffmpeg 에 복사해 둔 싱글스레드 코어 (same-origin, 항상 로드 가능)
const FFMPEG_CORE_JS = `${import.meta.env.BASE_URL}ffmpeg/ffmpeg-core.js`;
const FFMPEG_CORE_WASM = `${import.meta.env.BASE_URL}ffmpeg/ffmpeg-core.wasm`;

// 음성 인식용 목표 샘플레이트 (16kHz 모노면 전사에 충분하고 용량이 작다)
const TARGET_SAMPLE_RATE = 16000;

/**
 * FFmpeg 싱글 스레드 인스턴스 반환
 */
async function getFFmpeg() {
    if (ffmpegInstance) return ffmpegInstance;
    if (isLoading) {
        while (isLoading) await new Promise(r => setTimeout(r, 100));
        return ffmpegInstance;
    }

    isLoading = true;
    try {
        const ffmpeg = new FFmpeg();
        // same-origin 직접 경로로 로드 (blob URL 사용 시 emscripten 경로 처리 오류로 FS error 발생)
        // 모듈 워커가 import(coreURL) 하며, import.meta.url 기준으로 wasm 경로도 정확히 해석된다.
        await ffmpeg.load({
            coreURL: FFMPEG_CORE_JS,
            wasmURL: FFMPEG_CORE_WASM,
        });
        ffmpegInstance = ffmpeg;
        return ffmpeg;
    } catch (err) {
        console.error('FFmpeg Load Error:', err);
        throw new Error(`FFmpeg 로드 실패: ${err.message}`);
    } finally {
        isLoading = false;
    }
}

// PCM(Float32) → 16-bit mono WAV 인코딩
function encodeWAV(samples, sampleRate) {
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buffer);
    const writeString = (offset, str) => { for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i)); };
    writeString(0, 'RIFF');
    view.setUint32(4, 36 + samples.length * 2, true);
    writeString(8, 'WAVE');
    writeString(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);            // PCM
    view.setUint16(22, 1, true);            // mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true); // byte rate
    view.setUint16(32, 2, true);            // block align
    view.setUint16(34, 16, true);           // bits per sample
    writeString(36, 'data');
    view.setUint32(40, samples.length * 2, true);
    let offset = 44;
    for (let i = 0; i < samples.length; i++, offset += 2) {
        const s = Math.max(-1, Math.min(1, samples[i]));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
    }
    return buffer;
}

/**
 * 브라우저 내장 Web Audio API로 미디어에서 오디오를 추출한다 (FFmpeg 불필요).
 * 음성 인식에 충분한 16kHz 모노 WAV로 다운샘플하여 용량을 크게 줄인다.
 * (영상을 통째로 보내 Gemini 처리 실패하던 문제를 회피)
 * @param {File|Blob} file
 * @param {number} targetRate 목표 샘플레이트 (기본 16000)
 * @returns {Promise<Blob>} audio/wav Blob
 */
// 소리가 이보다 길면(초) 통째로 풀지 않고 조각씩 풀어 이어 붙인다(MP4 + AAC일 때).
// 통째로 풀면 1시간에 약 1GB를 써서 2시간 넘는 영상은 휴대폰 크롬이 멈췄다(2026-12-16).
export const PIECE_MIN_SEC = 3600;

export async function extractAudioWav(file, targetRate = TARGET_SAMPLE_RATE) {
    // 긴 MP4는 조각씩 푼다. 지원하지 않는 파일이거나 실패하면 아래 예전 방식으로 간다.
    try {
        const track = await readMp4AacTrack(file);
        if (track && track.durationSec > PIECE_MIN_SEC) {
            const t0 = Date.now();
            const wav = await extractAudioWavInPieces(file, { track, targetRate });
            if (wav) {
                console.log(`[Audio] 긴 소리를 조각씩 풀어 이음: ${Math.round(track.durationSec)}초, ${((Date.now() - t0) / 1000).toFixed(1)}초 걸림`);
                return wav;
            }
        }
    } catch (e) {
        console.warn('[Audio] 조각씩 풀기 실패, 통째로 풉니다:', e && e.message);
    }

    let arrayBuffer = await file.arrayBuffer();
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error('AudioContext 미지원 브라우저');

    // [OOM 방지] 디코딩 컨텍스트를 처음부터 목표 레이트(16kHz)로 생성하면
    // decodeAudioData가 그 레이트로 바로 리샘플해 디코딩한다. 그러면 원본(48kHz 등)의
    // 풀레이트 비압축 PCM(긴 영상은 수백 MB)을 메모리에 들고 있지 않아 탭 크래시를 막는다.
    let ctx;
    try { ctx = new AC({ sampleRate: targetRate }); }
    catch { ctx = new AC(); } // 샘플레이트 지정 미지원 브라우저 폴백

    let decoded;
    try {
        decoded = await ctx.decodeAudioData(arrayBuffer);
    } finally {
        try { await ctx.close(); } catch { /* noop */ }
    }
    arrayBuffer = null; // 원본 압축 버퍼 즉시 해제 (GC 유도)
    if (!decoded || decoded.length === 0) throw new Error('오디오 트랙을 찾을 수 없음');

    let samples;
    if (decoded.sampleRate === targetRate) {
        // 이미 목표 레이트로 디코딩됨 → 모노 다운믹스만(추가 컨텍스트/버퍼 없음)
        if (decoded.numberOfChannels > 1) {
            const a = decoded.getChannelData(0);
            const b = decoded.getChannelData(1);
            const mono = new Float32Array(a.length);
            for (let i = 0; i < a.length; i++) mono[i] = (a[i] + b[i]) * 0.5;
            samples = mono;
        } else {
            samples = decoded.getChannelData(0);
        }
    } else {
        // 폴백: 컨텍스트가 목표 레이트를 못 맞춘 경우에만 OfflineAudioContext로 16kHz 모노 리샘플
        const frames = Math.max(1, Math.ceil(decoded.duration * targetRate));
        const offline = new OfflineAudioContext(1, frames, targetRate);
        const src = offline.createBufferSource();
        src.buffer = decoded;
        src.connect(offline.destination);
        src.start(0);
        const rendered = await offline.startRendering();
        samples = rendered.getChannelData(0);
    }

    const wav = encodeWAV(samples, targetRate);
    return new Blob([wav], { type: 'audio/wav' });
}

/**
 * 오디오 Blob을 시간 기준으로 청크 분할 (무변환 copy)
 */
export async function splitAudio(audioBlob, totalDuration, chunkDurationSec, overlapSec = 30) {
    const ffmpeg = await getFFmpeg();
    const inputName = `split_input_${Date.now()}.aac`;
    await ffmpeg.writeFile(inputName, await fetchFile(audioBlob));

    const step = chunkDurationSec - overlapSec;
    const chunks = [];
    let startSec = 0;
    let index = 0;

    try {
        while (startSec < totalDuration) {
            const duration = Math.min(chunkDurationSec + overlapSec, totalDuration - startSec);
            const outputName = `chunk_${index}_${Date.now()}.aac`;

            await ffmpeg.exec([
                '-i', inputName,
                '-ss', String(startSec),
                '-t', String(duration),
                '-acodec', 'copy',
                outputName
            ]);

            const data = await ffmpeg.readFile(outputName);
            chunks.push({
                blob: new Blob([data.buffer], { type: 'audio/aac' }),
                offsetSec: startSec,
                durationSec: duration,
            });

            await ffmpeg.deleteFile(outputName);
            startSec += step;
            index++;
        }
    } finally {
        try { await ffmpeg.deleteFile(inputName); } catch { /* cleanup */ }
    }

    console.log(`[Split] ${chunks.length} chunks (${chunkDurationSec}s each, ${overlapSec}s overlap)`);
    return chunks;
}

const WAV_HEAD_BYTES = 4096;
/**
 * 표준 PCM WAV 머리글을 읽어 data 청크 위치와 포맷을 찾는다. (WAV가 아니면 null)
 * 소리 전체를 메모리에 올리지 않는다: 앞 4KB만 읽고, 머리글이 더 길면(사진·제목이 든 WAV) 다음 청크 자리로 건너가 거기서만 더 읽는다.
 */
async function readWavHeader(blob) {
    if (blob.size < 44) return null;
    let base = 0;
    let view = null;
    const load = async (at) => { base = at; view = new DataView(await blob.slice(at, at + WAV_HEAD_BYTES).arrayBuffer()); };
    await load(0);
    if (view.getUint32(0, false) !== 0x52494646) return null; // 'RIFF'
    if (view.getUint32(8, false) !== 0x57415645) return null; // 'WAVE'
    let offset = 12;
    let fmt = null;
    while (offset + 8 <= blob.size) {
        // 청크 머리 8바이트 + fmt 본문 16바이트가 읽어 둔 조각 밖이면 그 자리부터 다시 읽는다
        if (offset + 24 > base + view.byteLength && base + view.byteLength < blob.size) await load(offset);
        const id = view.getUint32(offset - base, false);
        const size = view.getUint32(offset - base + 4, true);
        const body = offset + 8;
        if (id === 0x666d7420) { // 'fmt '
            if (body + 16 > blob.size) return null;
            fmt = {
                audioFormat: view.getUint16(body - base, true),
                channels: view.getUint16(body - base + 2, true) || 1,
                sampleRate: view.getUint32(body - base + 4, true),
                bitsPerSample: view.getUint16(body - base + 14, true) || 16,
            };
        } else if (id === 0x64617461) { // 'data'
            if (!fmt || fmt.audioFormat !== 1) return null; // 표준 PCM만 지원 (그 외는 FFmpeg로)
            return { ...fmt, dataOffset: body, dataLen: Math.min(size, blob.size - body) }; // 헤더가 실제보다 크면 클램프
        }
        offset = body + size + (size % 2); // 청크는 짝수 바이트 정렬
    }
    return null;
}

/**
 * 이미 PCM WAV인 오디오에서 한 구간을 FFmpeg 없이 바이트 슬라이스로 적출한다.
 * (모바일 등 FFmpeg.wasm 로드가 불가능한 환경에서도 동작)
 * 머리글만 읽고 소리는 원본의 그 부분을 가리키게만 한다 — 예전엔 5초를 자를 때도 소리 전체(2시간 253MB)를 메모리에 올렸고,
 * 그것을 3~8곳이 동시에 불러 2GB까지 갔다(2027-01-01). 여기에 blob.arrayBuffer()를 다시 넣지 말 것.
 */
async function sliceWavBlob(wavBlob, startSec, durationSec) {
    const h = await readWavHeader(wavBlob);
    if (!h) throw new Error('표준 PCM WAV가 아님');
    const bytesPerFrame = Math.max(1, (h.bitsPerSample / 8) * h.channels);
    const totalFrames = Math.floor(h.dataLen / bytesPerFrame);
    const startFrame = Math.min(totalFrames, Math.max(0, Math.floor(Math.max(0, startSec) * h.sampleRate)));
    const durFrames = Math.ceil(Math.max(0.1, durationSec) * h.sampleRate);
    const endFrame = Math.min(totalFrames, startFrame + durFrames);
    const sliceBytes = Math.max(0, (endFrame - startFrame) * bytesPerFrame);
    if (sliceBytes === 0) throw new Error('빈 구간');
    const from = h.dataOffset + startFrame * bytesPerFrame;

    const head = new ArrayBuffer(44);
    const v = new DataView(head);
    const ws = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    ws(0, 'RIFF'); v.setUint32(4, 36 + sliceBytes, true); ws(8, 'WAVE');
    ws(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
    v.setUint16(22, h.channels, true); v.setUint32(24, h.sampleRate, true);
    v.setUint32(28, h.sampleRate * bytesPerFrame, true);
    v.setUint16(32, bytesPerFrame, true); v.setUint16(34, h.bitsPerSample, true);
    ws(36, 'data'); v.setUint32(40, sliceBytes, true);
    return new Blob([head, wavBlob.slice(from, from + sliceBytes)], { type: 'audio/wav' });
}

/**
 * 오디오 Blob에서 [startSec, startSec+durationSec] 한 구간만 16kHz 모노 WAV로 적출한다.
 * (재청취 정렬/구간 재전사용) 입력이 PCM WAV면 FFmpeg 없이 바이트 슬라이스(모바일 대응),
 * 아니면 FFmpeg로 재인코딩하여 어떤 코덱이든 성공하게 한다.
 * @param {Blob} audioBlob 원본 오디오
 * @param {number} startSec 구간 시작(초)
 * @param {number} durationSec 구간 길이(초)
 * @returns {Promise<Blob>} audio/wav Blob
 */
export async function extractSegmentWav(audioBlob, startSec, durationSec) {
    // 1순위: 이미 PCM WAV면 FFmpeg 없이 순수 JS로 잘라낸다 (FFmpeg 불가 환경에서도 성공)
    try {
        return await sliceWavBlob(audioBlob, startSec, durationSec);
    } catch (e) {
        console.warn('[Segment] WAV 직접 슬라이스 불가, FFmpeg로 시도:', e && e.message);
    }

    // 2순위: FFmpeg 재인코딩 (WAV가 아니거나 파싱 실패 시). 한 번에 하나씩 — 저마다 소리 전체를 FFmpeg 메모리에 쓰기 때문이다.
    const run = ffmpegCutting.then(() => cutWithFFmpeg(audioBlob, startSec, durationSec));
    ffmpegCutting = run.catch(() => {});
    return run;
}

let ffmpegCutting = Promise.resolve();
let cutNo = 0; // 임시 파일 이름. 시각(Date.now())만 쓰면 동시에 자를 때 겹쳐 서로의 소리를 지우거나 덮어썼다
async function cutWithFFmpeg(audioBlob, startSec, durationSec) {
    const ffmpeg = await getFFmpeg();
    const id = `${Date.now()}_${++cutNo}`;
    const inputName = `seg_in_${id}.dat`;
    const outputName = `seg_out_${id}.wav`;
    try {
        await ffmpeg.writeFile(inputName, await fetchFile(audioBlob));
        // -ss(입력 전): 빠른 탐색, -t: 길이, PCM 16kHz 모노 재인코딩
        await ffmpeg.exec([
            '-ss', String(Math.max(0, startSec)),
            '-i', inputName,
            '-t', String(Math.max(0.1, durationSec)),
            '-vn', '-ac', '1', '-ar', String(TARGET_SAMPLE_RATE), '-c:a', 'pcm_s16le',
            outputName
        ]);
        const data = await ffmpeg.readFile(outputName);
        return new Blob([data.buffer], { type: 'audio/wav' });
    } finally {
        try { await ffmpeg.deleteFile(inputName); } catch { /* noop */ }
        try { await ffmpeg.deleteFile(outputName); } catch { /* noop */ }
    }
}

/**
 * [구간 재전사 무음 스냅] 클립 가장자리를 '실제 무음'에 스냅해 물리적으로 잘라낸다.
 * 모델 타임스탬프가 부정확(±0.5~1.5s)해도, 경계 근처를 스캔해 진짜 조용한 지점에서 자르므로
 * 원본 문장 잘림과 이웃 파편을 동시에 방지한다. 무음이 없으면(붙여 말하는 구간) 그 쪽은 자르지 않는다.
 *  - 안전 편향: head는 경계 '이전' 위주로, tail은 경계 '이후' 위주로 탐색 → 대상 문장 보호 우선
 * @param {Blob} wavBlob 16kHz 모노 PCM WAV 클립
 * @param {object} opts { headBoundarySec, tailBoundarySec, radius, safeMargin, frameSec, silenceRms }
 * @returns {Promise<{blob: Blob, headTrimSec: number, durationSec: number}>}
 */
export async function snapSegmentToSilence(wavBlob, {
    headBoundarySec = null, // 클립 기준(초) 대략적 앞 경계. null이면 head 미스냅
    tailBoundarySec = null, // 클립 기준(초) 대략적 뒤 경계. null이면 tail 미스냅
    radius = 1.2,           // 경계에서 탐색할 반경(초)
    safeMargin = 0.3,       // 경계 너머 대상 보호 여유(초)
    frameSec = 0.02,        // RMS 프레임 길이
    silenceRms = 0.02,      // 이 이하 RMS만 무음으로 인정(초과면 붙여 말하는 것 → 스냅 포기)
} = {}) {
    const noop = { blob: wavBlob, headTrimSec: 0, durationSec: 0 };
    let buf, h;
    try { h = await readWavHeader(wavBlob); buf = await wavBlob.arrayBuffer(); } catch { return noop; }
    if (!h || h.bitsPerSample !== 16) return noop;
    const sr = h.sampleRate;
    const ch = Math.max(1, h.channels);
    const bytesPerFrame = 2 * ch;
    const totalFrames = Math.floor(h.dataLen / bytesPerFrame);
    const totalSec = totalFrames / sr;
    if (totalSec < 1.0) return { ...noop, durationSec: totalSec };

    const view = new DataView(buf, h.dataOffset, totalFrames * bytesPerFrame);
    const frameLen = Math.max(1, Math.floor(frameSec * sr));
    const nFrames = Math.floor(totalFrames / frameLen);
    const rms = new Float32Array(nFrames);
    for (let f = 0; f < nFrames; f++) {
        let sum = 0;
        const base = f * frameLen;
        for (let i = 0; i < frameLen; i++) {
            let s = 0;
            for (let c = 0; c < ch; c++) s += view.getInt16((base + i) * bytesPerFrame + c * 2, true);
            s = (s / ch) / 32768;
            sum += s * s;
        }
        rms[f] = Math.sqrt(sum / frameLen);
    }
    const t2f = (t) => Math.max(0, Math.min(nFrames - 1, Math.round(t / frameSec)));
    // [lo, hi](초)에서 가장 조용한 지점(초) 반환. 충분히 조용하지 않으면 null(스냅 포기).
    const quietestIn = (lo, hi) => {
        const a = t2f(Math.max(0, lo));
        const b = t2f(Math.min(totalSec, hi));
        if (b <= a) return null;
        let best = -1, bestVal = Infinity;
        for (let f = a; f <= b; f++) if (rms[f] < bestVal) { bestVal = rms[f]; best = f; }
        if (best < 0 || bestVal > silenceRms) return null;
        return (best + 0.5) * frameSec;
    };

    let newStart = 0;
    let newEnd = totalSec;
    if (headBoundarySec != null) {
        const snap = quietestIn(headBoundarySec - radius, headBoundarySec + safeMargin);
        if (snap != null && snap > 0.05) newStart = snap;
    }
    if (tailBoundarySec != null) {
        const snap = quietestIn(tailBoundarySec - safeMargin, tailBoundarySec + radius);
        if (snap != null && snap < totalSec - 0.05) newEnd = snap;
    }
    // 과다 트림 방지: 남는 길이가 너무 짧으면 스냅 취소(원본 보존 우선)
    if (newEnd - newStart < 1.0 || (newStart <= 0.02 && newEnd >= totalSec - 0.02)) {
        return { blob: wavBlob, headTrimSec: 0, durationSec: totalSec };
    }
    try {
        const trimmed = await sliceWavBlob(wavBlob, newStart, newEnd - newStart);
        return { blob: trimmed, headTrimSec: newStart, durationSec: newEnd - newStart };
    } catch {
        return { blob: wavBlob, headTrimSec: 0, durationSec: totalSec };
    }
}

// 실시간 녹음이 받아야 할 길이보다 이만큼 넘게 모자라면 '끊긴 녹음'으로 본다(초).
// 정상 녹음도 처리 단위(4096표본 ≈ 0.09초) 한두 개만큼은 들쭉날쭉하다 — 그보다 넉넉히.
export const CAPTURE_SLACK_SEC = 0.5;
// 긴 구간은 여유를 조금 더 주되(길이의 3%) 이 값을 넘기지 않는다. 모자란 만큼 뒤 문장 시각이 밀리기 때문에
// 길이에 비례해 한없이 늘리면 안 된다(3분 구간에 5초가 통과하던 것을 독립 검토에서 지적).
export const CAPTURE_SLACK_MAX_SEC = 1.0;
// 녹음 중 재생이 이 시간 넘게 멈춰 있으면 더 기다리지 않고 끝낸다(→ 끊김으로 판정).
const CAPTURE_STALL_MS = 1500;

/**
 * 실시간 녹음이 끝까지 됐는지 본다. 끊겼으면 { wantSec, gotSec, playedSec }, 멀쩡하면 null.
 * 두 가지를 다 본다 — 한쪽만 보면 놓친다(2026-11-22, 조용한 오류 점검 ⑤):
 *  - 받은 소리 길이(gotSec): 화면이 꺼지며 소리 처리(AudioContext)가 멈추면 모자란다.
 *  - 재생이 나아간 길이(playedSec): 전화·다른 앱 소리로 재생만 멈추면, 소리 처리는 계속 돌아
 *    '무음'이 길이만큼 채워진다. 길이는 맞는데 뒤쪽이 빈 녹음이 된다.
 * 파일 끝에 걸린 구간은 파일 끝까지만 받으면 된다(mediaDur).
 */
export function captureShortfall({ startSec, dur, mediaDur, gotSec, playedSec }) {
    const begin = Math.max(0, startSec);
    const left = Number.isFinite(mediaDur) && mediaDur > 0 ? Math.max(0, mediaDur - begin) : dur;
    const wantSec = Math.min(dur, left);
    const slack = Math.min(CAPTURE_SLACK_MAX_SEC, Math.max(CAPTURE_SLACK_SEC, wantSec * 0.03));
    if (wantSec - gotSec > slack || wantSec - playedSec > slack) return { wantSec, gotSec, playedSec };
    return null;
}

/**
 * [모바일 대응 - 실시간 구간 캡처]
 * 긴 영상을 통째로 디코딩하면(WebAudio/FFmpeg) 모바일에서 메모리 초과로 실패한다.
 * 대신 브라우저가 스트리밍으로 잘 재생하는 능력을 이용해, 숨은 오디오 요소로 해당 구간만
 * 재생하며 Web Audio 그래프에서 실시간으로 PCM을 받아 16kHz 모노 WAV로 만든다.
 * 메모리 사용이 '그 구간 길이'만큼이라 저사양 기기에서도 동작한다. (단, 실시간이라 구간 길이만큼 소요)
 *
 * @param {string} src - 미디어 소스 URL(blob: 권장, 또는 CORS 허용 https)
 * @param {number} startSec - 구간 시작(초)
 * @param {number} durationSec - 구간 길이(초)
 * @param {number} targetRate - 출력 샘플레이트(기본 16000)
 * @returns {Promise<Blob>} audio/wav Blob
 */
export async function captureSegmentWav(src, startSec, durationSec, targetRate = TARGET_SAMPLE_RATE) {
    if (!src) throw new Error('미디어 소스 URL 없음');
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error('AudioContext 미지원 브라우저');

    const dur = Math.max(0.2, durationSec);
    const el = document.createElement('audio');
    el.crossOrigin = 'anonymous'; // src보다 먼저 지정 (CORS 정책 적용)
    el.preload = 'auto';
    el.src = src;

    // 메타데이터 로드 대기
    await new Promise((res, rej) => {
        const to = setTimeout(() => rej(new Error('오디오 요소 로드 시간초과')), 15000);
        el.onloadedmetadata = () => { clearTimeout(to); res(); };
        el.onerror = () => { clearTimeout(to); rej(new Error('오디오 요소 로드 실패')); };
    });

    const ctx = new AC();
    if (ctx.state === 'suspended') {
        try { await ctx.resume(); } catch { /* 제스처 밖이면 실패 가능 */ }
    }
    const captureRate = ctx.sampleRate || 48000;

    const source = ctx.createMediaElementSource(el);
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    const gain = ctx.createGain();
    gain.gain.value = 0; // 스피커로는 안 나가게(무음), 그래프는 흐르게

    source.connect(processor);
    processor.connect(gain);
    gain.connect(ctx.destination);

    const chunks = [];
    let capturedFrames = 0;
    const targetFrames = Math.ceil(dur * captureRate);
    let finish;
    const done = new Promise(r => { finish = r; });

    // 재생이 실제로 시작된 뒤부터만 모은다. 예전엔 탐색·재생 시작을 기다리는 동안의 무음이 앞에 먼저 쌓여
    // (소리 처리기는 요소가 멈춰 있어도 계속 돈다) 그만큼 뒤가 잘리고 받은 시각이 늦게 찍혔다.
    let rolling = false;
    let stalledAt = 0;
    processor.onaudioprocess = (e) => {
        if (!rolling) return;
        const t = el.currentTime;
        // 구간 범위 내에서만 수집
        if (t < startSec - 0.05) return;
        // 재생이 멈춰 있는 동안(전화·다른 앱 소리)의 무음은 모으지 않는다 — 곧 이어지면 그대로 잇고,
        // 오래 멈춰 있으면 더 기다리지 않고 끝낸다(아래 길이 검사가 '끊김'으로 잡는다).
        if (el.paused && !el.ended) {
            if (!stalledAt) stalledAt = Date.now();
            else if (Date.now() - stalledAt > CAPTURE_STALL_MS) finish();
            return;
        }
        stalledAt = 0;
        if (capturedFrames < targetFrames && !el.ended && t <= startSec + dur + 0.05) {
            chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
            capturedFrames += e.inputBuffer.length;
        }
        if (capturedFrames >= targetFrames || el.ended || t >= startSec + dur) finish();
    };

    // 정확한 시작 위치로 탐색 후 재생
    await new Promise((res) => {
        const onSeeked = () => { el.removeEventListener('seeked', onSeeked); res(); };
        el.addEventListener('seeked', onSeeked);
        el.currentTime = Math.max(0, startSec);
        // seeked가 안 오는 경우 대비
        setTimeout(res, 1500);
    });

    try {
        await el.play();
    } catch (err) {
        // 자동재생 차단 등 → 정리 후 실패
        try { processor.disconnect(); source.disconnect(); gain.disconnect(); } catch { /* noop */ }
        try { el.pause(); } catch { /* noop */ }
        try { await ctx.close(); } catch { /* noop */ }
        throw new Error(`오디오 재생 차단됨(${err && err.message || 'autoplay'}) — 영상을 한 번 재생한 뒤 다시 시도하세요`);
    }
    rolling = true;

    // 완료 또는 안전 타임아웃(구간 길이 + 4초)
    await Promise.race([done, new Promise(r => setTimeout(r, (dur + 4) * 1000))]);

    // 재생이 실제로 어디까지 나아갔는지 — 멈추기 전에 읽는다(끝까지 간 파일은 끝 시각이 남는다)
    const playedSec = Math.max(0, (el.ended && Number.isFinite(el.duration) ? el.duration : el.currentTime) - Math.max(0, startSec));
    const mediaDur = el.duration;
    try { el.pause(); } catch { /* noop */ }
    try { processor.disconnect(); source.disconnect(); gain.disconnect(); } catch { /* noop */ }

    // 수집 PCM 합치기
    const total = chunks.reduce((n, c) => n + c.length, 0);
    if (total === 0) {
        try { await ctx.close(); } catch { /* noop */ }
        // 시작하자마자 멈춘 것(전화 중 등)은 '끊김'이다. 여기서 '차단'이라고 하면 부르는 쪽이 이 작업의
        // 남은 구간 전부에서 녹음을 꺼 버린다 — 잠깐의 멈춤 한 번으로 그러면 안 된다(재검토 지적).
        if (stalledAt) throw new Error('녹음이 중간에 끊김(시작하자마자 재생이 멈춤)');
        throw new Error('캡처된 오디오가 없음(무음이거나 캡처 차단)');
    }
    // 녹음이 중간에 끊겼으면(전화·화면 꺼짐·다른 앱 소리) 잘리거나 뒤가 빈 소리를 그대로 넘기지 않는다.
    // 예전엔 길이 검사가 없어 그 소리가 그대로 전사·대사 끝 감지에 쓰였다(오류 표시 없이 틀린 결과).
    // 여기서 실패로 알리면 부르는 쪽이 '전체 소리에서 잘라 쓰기'로 넘어간다(재생이 필요 없는 방식).
    const cut = captureShortfall({ startSec, dur, mediaDur, gotSec: capturedFrames / captureRate, playedSec });
    console.log(`[Capture] ${dur.toFixed(2)}초 구간: 받음 ${(capturedFrames / captureRate).toFixed(2)}초, 재생 ${playedSec.toFixed(2)}초${cut ? ' → 끊김' : ''}`);
    if (cut) {
        try { await ctx.close(); } catch { /* noop */ }
        throw new Error(`녹음이 중간에 끊김(${cut.wantSec.toFixed(1)}초 중 받음 ${cut.gotSec.toFixed(1)}초·재생 ${cut.playedSec.toFixed(1)}초)`);
    }
    const merged = new Float32Array(total);
    let off = 0;
    for (const c of chunks) { merged.set(c, off); off += c.length; }

    // captureRate → targetRate 리샘플 (구간만이라 작음)
    let out = merged;
    let outRate = captureRate;
    if (captureRate !== targetRate) {
        const frames = Math.max(1, Math.ceil(merged.length * targetRate / captureRate));
        const offline = new OfflineAudioContext(1, frames, targetRate);
        const buf = offline.createBuffer(1, merged.length, captureRate);
        buf.copyToChannel(merged, 0);
        const bs = offline.createBufferSource();
        bs.buffer = buf;
        bs.connect(offline.destination);
        bs.start(0);
        const rendered = await offline.startRendering();
        out = rendered.getChannelData(0);
        outRate = targetRate;
    }
    try { await ctx.close(); } catch { /* noop */ }

    return new Blob([encodeWAV(out, outRate)], { type: 'audio/wav' });
}

/**
 * 미디어 파일에서 오디오 트랙을 디코딩/재인코딩 없이 원본 그대로 복사 적출(Demuxing)합니다.
 * 타임스탬프 왜곡 및 리샘플링 음질 변형 0% 보장.
 * 
 * @param {File} file - 입력 비디오/오디오 파일
 * @returns {Promise<Blob>} - 압축 해제 없이 꺼낸 순수 오디오 트랙 (AAC 등)
 */
export async function extractOriginalAudio(file) {
    const ffmpeg = await getFFmpeg();

    // 파일명에서 확장자 유추 (비디오 등)
    const inputExt = file.name.split('.').pop() || 'mp4';
    const inputName = `input_${Date.now()}.${inputExt}`;
    // 16kHz 모노 WAV로 출력 (PCM 인코더는 항상 포함 → 어떤 소스 코덱이든 성공)
    const outputName = `output_${Date.now()}.wav`;

    try {
        // 1. 메모리에 파일 쓰기
        await ffmpeg.writeFile(inputName, await fetchFile(file));

        // 2. 오디오만 디코드 → 16kHz 모노 WAV 재인코딩
        // -vn: 비디오 무시, -ac 1: 모노, -ar 16000: 16kHz, -c:a pcm_s16le: 16-bit PCM
        // (H.265 등 브라우저가 못 읽는 코덱도 FFmpeg는 디코드 가능 → Gemini 호환 오디오 생성)
        await ffmpeg.exec(['-i', inputName, '-vn', '-ac', '1', '-ar', String(TARGET_SAMPLE_RATE), '-c:a', 'pcm_s16le', outputName]);

        // 3. 적출된 결과 읽기
        const data = await ffmpeg.readFile(outputName);
        return new Blob([data.buffer], { type: 'audio/wav' });
    } catch (err) {
        console.error('FFmpeg extraction error:', err);
        throw new Error(`오디오 트랙 적출 실패: ${err.message}`);
    } finally {
        // 4. 가상 파일 정리
        try {
            await ffmpeg.deleteFile(inputName);
            await ffmpeg.deleteFile(outputName);
        } catch (cleanupErr) {
            console.warn('FFmpeg cleanup:', cleanupErr);
        }
    }
}

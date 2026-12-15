/* encode.js : deterministic frame-by-frame MP4 (WebCodecs H.264 + AAC) & WebM VP8 exporter */
(function () {
  'use strict';

  class WebMMuxer {
    constructor(width, height, fps) {
      this.width = width;
      this.height = height;
      this.fps = fps || 30;
      this.frames = [];
    }
    static extractVP8(webpUint8) {
      if (
        webpUint8.length < 20 ||
        webpUint8[0] !== 0x52 || webpUint8[1] !== 0x49 || webpUint8[2] !== 0x46 || webpUint8[3] !== 0x46 ||
        webpUint8[8] !== 0x57 || webpUint8[9] !== 0x45 || webpUint8[10] !== 0x42 || webpUint8[11] !== 0x50
      ) return null;
      let offset = 12;
      while (offset + 8 <= webpUint8.length) {
        const id = String.fromCharCode(webpUint8[offset], webpUint8[offset + 1], webpUint8[offset + 2], webpUint8[offset + 3]);
        const size = (webpUint8[offset + 4]) | (webpUint8[offset + 5] << 8) | (webpUint8[offset + 6] << 16) | (webpUint8[offset + 7] << 24);
        const dataStart = offset + 8;
        if (id === 'VP8 ') return webpUint8.slice(dataStart, Math.min(dataStart + size, webpUint8.length));
        offset = dataStart + size + (size & 1);
      }
      return null;
    }
    static supportsWebP() {
      return new Promise(resolve => {
        try {
          const c = document.createElement('canvas'); c.width = 8; c.height = 8;
          const x = c.getContext('2d', { alpha: false });
          x.fillStyle = '#000'; x.fillRect(0, 0, 8, 8);
          if (typeof c.toBlob !== 'function') return resolve(false);
          c.toBlob(async blob => {
            if (!blob || blob.type !== 'image/webp') return resolve(false);
            const buf = new Uint8Array(await blob.arrayBuffer());
            resolve(WebMMuxer.extractVP8(buf) !== null);
          }, 'image/webp', 0.85);
        } catch (_) { resolve(false); }
      });
    }
    addFrame(vp8Data, timeMs) {
      this.frames.push({ data: vp8Data, timeMs: Math.max(0, Math.round(timeMs)) });
    }
    _numToBytes(num, len) {
      const out = new Uint8Array(len);
      for (let i = len - 1; i >= 0; i--) { out[i] = num & 0xff; num = Math.floor(num / 256); }
      return out;
    }
    _vintSize(size) {
      if (size < 0x7f) return new Uint8Array([size | 0x80]);
      if (size < 0x3fff) return new Uint8Array([(size >> 8) | 0x40, size & 0xff]);
      if (size < 0x1fffff) return new Uint8Array([(size >> 16) | 0x20, (size >> 8) & 0xff, size & 0xff]);
      return new Uint8Array([((size >>> 24) & 0x0f) | 0x10, (size >>> 16) & 0xff, (size >>> 8) & 0xff, size & 0xff]);
    }
    _ebml(idBytes, payload) {
      let data;
      if (payload instanceof Uint8Array) data = payload;
      else if (Array.isArray(payload)) {
        let total = 0;
        for (let i = 0; i < payload.length; i++) total += payload[i].length;
        data = new Uint8Array(total);
        let off = 0;
        for (let i = 0; i < payload.length; i++) { data.set(payload[i], off); off += payload[i].length; }
      } else if (typeof payload === 'string') data = new TextEncoder().encode(payload);
      else data = new Uint8Array(0);
      const sizeBytes = this._vintSize(data.length);
      const out = new Uint8Array(idBytes.length + sizeBytes.length + data.length);
      out.set(idBytes, 0); out.set(sizeBytes, idBytes.length); out.set(data, idBytes.length + sizeBytes.length);
      return out;
    }
    _float64(val) {
      const buf = new ArrayBuffer(8);
      new DataView(buf).setFloat64(0, val, false);
      return new Uint8Array(buf);
    }
    buildBlob() {
      if (!this.frames.length) return new Blob([], { type: 'video/webm' });
      const stepMs = Math.round(1000 / this.fps);
      const durationMs = this.frames[this.frames.length - 1].timeMs + stepMs;
      const ebmlHeader = this._ebml([0x1a, 0x45, 0xdf, 0xa3], [
        this._ebml([0x42, 0x86], new Uint8Array([1])),
        this._ebml([0x42, 0xf7], new Uint8Array([1])),
        this._ebml([0x42, 0xf2], new Uint8Array([4])),
        this._ebml([0x42, 0xf3], new Uint8Array([8])),
        this._ebml([0x42, 0x82], 'webm'),
        this._ebml([0x42, 0x87], new Uint8Array([2])),
        this._ebml([0x42, 0x85], new Uint8Array([2]))
      ]);
      const info = this._ebml([0x15, 0x49, 0xa9, 0x66], [
        this._ebml([0x2a, 0xd7, 0xb1], this._numToBytes(1000000, 4)),
        this._ebml([0x4d, 0x80], 'madeatblur'),
        this._ebml([0x57, 0x41], 'madeatblur'),
        this._ebml([0x44, 0x89], this._float64(durationMs))
      ]);
      const frameDurationNs = Math.round(1000000000 / this.fps);
      const tracks = this._ebml([0x16, 0x54, 0xae, 0x6b], [
        this._ebml([0xae], [
          this._ebml([0xd7], new Uint8Array([1])),
          this._ebml([0x73, 0xc5], new Uint8Array([1])),
          this._ebml([0x83], new Uint8Array([1])),
          this._ebml([0x9c], new Uint8Array([0])),
          this._ebml([0x23, 0xe3, 0x83], this._numToBytes(frameDurationNs, 4)),
          this._ebml([0x86], 'V_VP8'),
          this._ebml([0xe0], [
            this._ebml([0xb0], this._numToBytes(this.width, 2)),
            this._ebml([0xba], this._numToBytes(this.height, 2))
          ])
        ])
      ]);
      const clusters = [];
      let clusterTime = this.frames[0].timeMs, blocks = [];
      const flushCluster = () => {
        if (!blocks.length) return;
        clusters.push(this._ebml([0x1f, 0x43, 0xb6, 0x75], [this._ebml([0xe7], this._numToBytes(clusterTime, 4)), ...blocks]));
        blocks = [];
      };
      for (let i = 0; i < this.frames.length; i++) {
        const f = this.frames[i];
        let rel = f.timeMs - clusterTime;
        if (rel > 30000 || rel < 0) { flushCluster(); clusterTime = f.timeMs; rel = 0; }
        const sb = new Uint8Array(4 + f.data.length);
        sb[0] = 0x81; sb[1] = (rel >> 8) & 0xff; sb[2] = rel & 0xff; sb[3] = 0x80;
        sb.set(f.data, 4);
        blocks.push(this._ebml([0xa3], sb));
      }
      flushCluster();
      const segChildren = [info, tracks, ...clusters];
      let segSize = 0;
      for (let i = 0; i < segChildren.length; i++) segSize += segChildren[i].length;
      const segId = new Uint8Array([0x18, 0x53, 0x80, 0x67]);
      const segVint = new Uint8Array(8);
      let rem = segSize;
      for (let i = 7; i >= 1; i--) { segVint[i] = rem & 0xff; rem = Math.floor(rem / 256); }
      segVint[0] = 0x01 | (rem & 0x7f);
      return new Blob([ebmlHeader, segId, segVint, ...segChildren], { type: 'video/webm' });
    }
  }

  class MP4Muxer {
    constructor(width, height, fps, avcCBytes, audioCfg) {
      this.width = width;
      this.height = height;
      this.fps = fps || 30;
      this.avcC = avcCBytes;
      this.audioCfg = audioCfg || null; // { sampleRate, channels, asc }
      this.samples = [];
      this.audioSamples = [];
      this.timescale = 90000;
    }
    addSample(data, timestampUs, isKey) {
      this.samples.push({ data, timestampUs, isKey: !!isKey });
    }
    addAudioSample(data, timestampUs) {
      this.audioSamples.push({ data, timestampUs });
    }
    _u32(val) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, val >>> 0, false); return b; }
    _u16(val) { return new Uint8Array([(val >> 8) & 0xff, val & 0xff]); }
    _str(s) { const out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; }
    _concat(parts) {
      let total = 0;
      for (let i = 0; i < parts.length; i++) total += parts[i].length;
      const out = new Uint8Array(total);
      let off = 0;
      for (let i = 0; i < parts.length; i++) { out.set(parts[i], off); off += parts[i].length; }
      return out;
    }
    _box(type, ...children) {
      const body = children.length === 1 && children[0] instanceof Uint8Array ? children[0] : this._concat(children);
      const out = new Uint8Array(8 + body.length);
      new DataView(out.buffer).setUint32(0, out.length, false);
      out.set(this._str(type), 4);
      out.set(body, 8);
      return out;
    }
    _fullBox(type, version, flags, ...children) {
      const hdr = new Uint8Array([version & 0xff, (flags >> 16) & 0xff, (flags >> 8) & 0xff, flags & 0xff]);
      return this._box(type, hdr, ...children);
    }
    _matrix() {
      return this._concat([
        this._u32(0x00010000), this._u32(0), this._u32(0),
        this._u32(0), this._u32(0x00010000), this._u32(0),
        this._u32(0), this._u32(0), this._u32(0x40000000)
      ]);
    }
    _buildStts(deltas) {
      const runs = [];
      for (let i = 0; i < deltas.length; i++) {
        const d = deltas[i];
        if (runs.length && runs[runs.length - 1].delta === d) runs[runs.length - 1].count++;
        else runs.push({ count: 1, delta: d });
      }
      const parts = [this._u32(runs.length)];
      for (let i = 0; i < runs.length; i++) parts.push(this._u32(runs[i].count), this._u32(runs[i].delta));
      return this._fullBox('stts', 0, 0, ...parts);
    }
    _buildEsds(asc) {
      const dsi = new Uint8Array([0x05, asc.length, ...asc]);
      const dcdLen = 13 + dsi.length;
      const dcd = new Uint8Array([
        0x04, dcdLen,
        0x40, 0x15, 0, 0, 0,
        0, 0x01, 0xf4, 0, // 128000 maxBitrate
        0, 0x01, 0xf4, 0, // 128000 avgBitrate
        ...dsi
      ]);
      const sl = new Uint8Array([0x06, 0x01, 0x02]);
      const esLen = 3 + dcd.length + sl.length;
      const es = new Uint8Array([0x03, esLen, 0x00, 0x02, 0x00, ...dcd, ...sl]);
      return this._fullBox('esds', 0, 0, es);
    }
    buildBlob() {
      const n = this.samples.length;
      if (!n) return new Blob([], { type: 'video/mp4' });

      const defDelta = Math.max(1, Math.round(this.timescale / this.fps));
      const vDeltas = new Uint32Array(n);
      let totalDuration = 0;
      for (let i = 0; i < n; i++) {
        const d = i < n - 1
          ? Math.max(1, Math.round(((this.samples[i + 1].timestampUs - this.samples[i].timestampUs) * this.timescale) / 1000000))
          : defDelta;
        vDeltas[i] = d;
        totalDuration += d;
      }

      const keyIndices = [];
      for (let i = 0; i < n; i++) if (this.samples[i].isKey) keyIndices.push(i + 1);
      const stss = keyIndices.length ? this._fullBox('stss', 0, 0, this._u32(keyIndices.length), ...keyIndices.map(k => this._u32(k))) : null;

      const vStszParts = [this._u32(0), this._u32(n)];
      let videoDataSize = 0;
      for (let i = 0; i < n; i++) { const sz = this.samples[i].data.length; vStszParts.push(this._u32(sz)); videoDataSize += sz; }
      const vStsz = this._fullBox('stsz', 0, 0, ...vStszParts);
      const vStsc = this._fullBox('stsc', 0, 0, this._u32(1), this._u32(1), this._u32(n), this._u32(1));
      const vStts = this._buildStts(vDeltas);

      const avc1Body = this._concat([
        new Uint8Array(6), this._u16(1), new Uint8Array(16),
        this._u16(this.width), this._u16(this.height),
        this._u32(0x00480000), this._u32(0x00480000), this._u32(0), this._u16(1),
        new Uint8Array(32), this._u16(0x0018), new Uint8Array([0xff, 0xff]),
        this._box('avcC', this.avcC)
      ]);
      const vStsd = this._fullBox('stsd', 0, 0, this._u32(1), this._box('avc1', avc1Body));

      const hasAudio = this.audioCfg && this.audioSamples.length > 0;
      let aDataSize = 0, aStsz = null, aStsc = null, aStts = null, aStsd = null, aTotalSamples = 0;
      if (hasAudio) {
        const an = this.audioSamples.length;
        const aDeltas = new Uint32Array(an);
        aDeltas.fill(1024);
        aTotalSamples = an * 1024;
        aStts = this._buildStts(aDeltas);
        const aStszParts = [this._u32(0), this._u32(an)];
        for (let i = 0; i < an; i++) { const sz = this.audioSamples[i].data.length; aStszParts.push(this._u32(sz)); aDataSize += sz; }
        aStsz = this._fullBox('stsz', 0, 0, ...aStszParts);
        aStsc = this._fullBox('stsc', 0, 0, this._u32(1), this._u32(1), this._u32(an), this._u32(1));
        const mp4aBody = this._concat([
          new Uint8Array(6), this._u16(1), new Uint8Array(8),
          this._u16(this.audioCfg.channels), this._u16(16),
          this._u16(0), this._u16(0),
          this._u32((this.audioCfg.sampleRate << 16) >>> 0),
          this._buildEsds(this.audioCfg.asc)
        ]);
        aStsd = this._fullBox('stsd', 0, 0, this._u32(1), this._box('mp4a', mp4aBody));
      }

      const ftyp = this._box('ftyp', this._str('isom'), this._u32(0x200), this._str('isomiso2avc1mp41'));
      const buildMoov = (vChunkOffset, aChunkOffset) => {
        const urlBox = this._fullBox('url ', 0, 1);
        const dinf = this._box('dinf', this._fullBox('dref', 0, 0, this._u32(1), urlBox));

        const vStblCh = [vStsd, vStts];
        if (stss) vStblCh.push(stss);
        vStblCh.push(vStsc, vStsz, this._fullBox('stco', 0, 0, this._u32(1), this._u32(vChunkOffset)));
        const vMinf = this._box('minf', this._fullBox('vmhd', 0, 1, new Uint8Array(8)), dinf, this._box('stbl', ...vStblCh));
        const vMdia = this._box(
          'mdia',
          this._fullBox('mdhd', 0, 0, this._u32(0), this._u32(0), this._u32(this.timescale), this._u32(totalDuration), this._u16(0x55c4), this._u16(0)),
          this._fullBox('hdlr', 0, 0, this._u32(0), this._str('vide'), new Uint8Array(12), this._str('VideoHandler\0')),
          vMinf
        );
        const vTrak = this._box(
          'trak',
          this._fullBox('tkhd', 0, 3, this._u32(0), this._u32(0), this._u32(1), this._u32(0), this._u32(totalDuration),
            new Uint8Array(8), this._u16(0), this._u16(0), this._u16(0), this._u16(0), this._matrix(),
            this._u32((this.width << 16) >>> 0), this._u32((this.height << 16) >>> 0)),
          vMdia
        );

        const traks = [vTrak];
        if (hasAudio) {
          const aStbl = this._box('stbl', aStsd, aStts, aStsc, aStsz, this._fullBox('stco', 0, 0, this._u32(1), this._u32(aChunkOffset)));
          const aMinf = this._box('minf', this._fullBox('smhd', 0, 0, new Uint8Array(4)), dinf, aStbl);
          const aMdia = this._box(
            'mdia',
            this._fullBox('mdhd', 0, 0, this._u32(0), this._u32(0), this._u32(this.audioCfg.sampleRate), this._u32(aTotalSamples), this._u16(0x55c4), this._u16(0)),
            this._fullBox('hdlr', 0, 0, this._u32(0), this._str('soun'), new Uint8Array(12), this._str('SoundHandler\0')),
            aMinf
          );
          const aTrak = this._box(
            'trak',
            this._fullBox('tkhd', 0, 3, this._u32(0), this._u32(0), this._u32(2), this._u32(0), this._u32(totalDuration),
              new Uint8Array(8), this._u16(0), this._u16(0), this._u16(0x0100), this._u16(0), this._matrix(),
              this._u32(0), this._u32(0)),
            aMdia
          );
          traks.push(aTrak);
        }

        const mvhd = this._fullBox(
          'mvhd', 0, 0, this._u32(0), this._u32(0), this._u32(this.timescale), this._u32(totalDuration),
          this._u32(0x00010000), this._u16(0x0100), new Uint8Array(10), this._matrix(), new Uint8Array(24),
          this._u32(hasAudio ? 3 : 2)
        );
        return this._box('moov', mvhd, ...traks);
      };

      const moovDummy = buildMoov(0, 0);
      const vOffset = ftyp.length + moovDummy.length + 8;
      const aOffset = vOffset + videoDataSize;
      const moov = buildMoov(vOffset, aOffset);
      const mdatHeader = this._concat([this._u32(8 + videoDataSize + aDataSize), this._str('mdat')]);

      const parts = [ftyp, moov, mdatHeader];
      for (let i = 0; i < n; i++) parts.push(this.samples[i].data);
      if (hasAudio) for (let i = 0; i < this.audioSamples.length; i++) parts.push(this.audioSamples[i].data);
      return new Blob(parts, { type: 'video/mp4' });
    }
  }

  async function findH264Config(w, h, fps, bitrate) {
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
    const codecs = ['avc1.64002a', 'avc1.4d002a', 'avc1.4d0028', 'avc1.420028', 'avc1.42001f', 'avc1.42E01E'];
    for (const codec of codecs) {
      for (const latencyMode of ['quality', 'realtime']) {
        const cfg = { codec, width: w, height: h, bitrate, framerate: fps, latencyMode, avc: { format: 'avc' } };
        try {
          const res = await VideoEncoder.isConfigSupported(cfg);
          if (res && res.supported) return res.config || cfg;
        } catch (_) {}
      }
    }
    return null;
  }

  async function encodeAudioAAC(audioFile, durationSec, volPct) {
    if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') return null;
    const sr = 48000, ch = 2;
    let sup = null;
    try { sup = await AudioEncoder.isConfigSupported({ codec: 'mp4a.40.2', sampleRate: sr, numberOfChannels: ch, bitrate: 128000 }); } catch (_) {}
    if (!sup || !sup.supported) return null;

    const ab = await audioFile.arrayBuffer();
    const AC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const tmp = new (window.AudioContext || window.webkitAudioContext)();
    const decoded = await tmp.decodeAudioData(ab.slice(0));
    try { await tmp.close(); } catch (_) {}

    const totalSamples = Math.max(1024, Math.ceil(durationSec * sr));
    const off = new AC(ch, totalSamples, sr);
    const src = off.createBufferSource();
    src.buffer = decoded;
    const gain = off.createGain();
    const v = (volPct != null ? volPct : 80) / 100;
    gain.gain.setValueAtTime(v, 0);
    if (durationSec > 1) {
      gain.gain.setValueAtTime(v, durationSec - 1);
      gain.gain.linearRampToValueAtTime(0, durationSec);
    } else {
      gain.gain.linearRampToValueAtTime(0, durationSec);
    }
    src.connect(gain); gain.connect(off.destination);
    src.start(0);
    const rendered = await off.startRendering();

    let asc = new Uint8Array([0x11, 0x90]);
    const chunks = [];
    let encErr = null;
    const enc = new AudioEncoder({
      output: (chunk, meta) => {
        if (meta && meta.decoderConfig && meta.decoderConfig.description) {
          asc = new Uint8Array(meta.decoderConfig.description);
        }
        const b = new Uint8Array(chunk.byteLength);
        chunk.copyTo(b);
        chunks.push({ data: b, timestampUs: chunk.timestamp });
      },
      error: e => { encErr = e; }
    });
    enc.configure({ codec: 'mp4a.40.2', sampleRate: sr, numberOfChannels: ch, bitrate: 128000 });

    const c0 = rendered.getChannelData(0);
    const c1 = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : c0;
    const frameSize = 1024;
    for (let pos = 0; pos < totalSamples; pos += frameSize) {
      if (encErr) break;
      const len = Math.min(frameSize, totalSamples - pos);
      const planar = new Float32Array(frameSize * ch);
      planar.set(c0.subarray(pos, pos + len), 0);
      planar.set(c1.subarray(pos, pos + len), frameSize);
      const ad = new AudioData({
        format: 'f32-planar',
        sampleRate: sr,
        numberOfFrames: frameSize,
        numberOfChannels: ch,
        timestamp: Math.round(pos * 1000000 / sr),
        data: planar
      });
      enc.encode(ad);
      ad.close();
    }
    await enc.flush();
    enc.close();
    if (encErr) throw encErr;
    return { sampleRate: sr, channels: ch, asc, samples: chunks };
  }

  window.StudioEncode = {
    async exportVideo({ cv, duration, fps, bitrate, renderFrame, audioFile, vol, audioFallback, onProgress }) {
      const w = cv.width & ~1, h = cv.height & ~1;
      const totalFrames = Math.max(1, Math.round(duration * fps));
      const h264Cfg = await findH264Config(w, h, fps, bitrate);

      // Tier 1: WebCodecs H.264 + AAC MP4Muxer (exact FPS, exact duration, zero dropped frames)
      if (h264Cfg && (!audioFile || typeof AudioEncoder !== 'undefined')) {
        let audioRes = null;
        if (audioFile) {
          try { audioRes = await encodeAudioAAC(audioFile, duration, vol); } catch (_) { audioRes = null; }
        }
        if (!audioFile || audioRes) {
          let avcC = null, encErr = null;
          const samples = [];
          const enc = new VideoEncoder({
            output: (chunk, meta) => {
              if (!avcC && meta && meta.decoderConfig && meta.decoderConfig.description) {
                avcC = new Uint8Array(meta.decoderConfig.description);
              }
              const b = new Uint8Array(chunk.byteLength);
              chunk.copyTo(b);
              samples.push({ data: b, timestampUs: chunk.timestamp, isKey: chunk.type === 'key' });
            },
            error: e => { encErr = e; }
          });
          enc.configure(h264Cfg);

          for (let f = 0; f < totalFrames; f++) {
            if (encErr) break;
            const t = Math.min(duration, f / fps);
            renderFrame(t);
            const vf = new VideoFrame(cv, { timestamp: Math.round(f * 1000000 / fps) });
            enc.encode(vf, { keyFrame: f % Math.max(1, fps) === 0 });
            vf.close();
            if (onProgress && (f % 3 === 0 || f === totalFrames - 1)) {
              onProgress((f + 1) / totalFrames);
              await new Promise(r => setTimeout(r, 0));
            }
          }
          await enc.flush();
          enc.close();
          if (encErr) throw encErr;
          if (!avcC || !samples.length) throw new Error('Encoder produced no H.264 frames.');

          const mux = new MP4Muxer(w, h, fps, avcC, audioRes ? { sampleRate: audioRes.sampleRate, channels: audioRes.channels, asc: audioRes.asc } : null);
          for (const s of samples) mux.addSample(s.data, s.timestampUs, s.isKey);
          if (audioRes) for (const as of audioRes.samples) mux.addAudioSample(as.data, as.timestampUs);
          return { blob: mux.buildBlob(), ext: 'mp4' };
        }
      }

      // Tier 2: WebMMuxer VP8 (exact FPS, no audio)
      if (!audioFile && await WebMMuxer.supportsWebP()) {
        const mux = new WebMMuxer(w, h, fps);
        for (let f = 0; f < totalFrames; f++) {
          const t = Math.min(duration, f / fps);
          renderFrame(t);
          const blob = await new Promise(res => cv.toBlob(res, 'image/webp', 0.9));
          const vp8 = blob ? WebMMuxer.extractVP8(new Uint8Array(await blob.arrayBuffer())) : null;
          if (vp8) mux.addFrame(vp8, Math.round(f * 1000 / fps));
          if (onProgress && (f % 3 === 0 || f === totalFrames - 1)) {
            onProgress((f + 1) / totalFrames);
            await new Promise(r => setTimeout(r, 0));
          }
        }
        return { blob: mux.buildBlob(), ext: 'webm' };
      }

      // Tier 3: MediaRecorder fallback (explicit captureStream(0) + requestFrame() per tick)
      const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
      const mime = window.MediaRecorder && cv.captureStream && types.find(t => MediaRecorder.isTypeSupported(t));
      if (!mime) throw new Error('This browser cannot export video. Try the latest Chrome, Edge or Safari.');

      const hasReqFrame = typeof CanvasCaptureMediaStreamTrack !== 'undefined' && 'requestFrame' in CanvasCaptureMediaStreamTrack.prototype;
      const stream = hasReqFrame ? cv.captureStream(0) : cv.captureStream(fps);
      const vTrack = stream.getVideoTracks()[0];
      if (audioFallback) {
        const aTrack = audioFallback.startTrack();
        if (aTrack) stream.addTrack(aTrack);
      }
      const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitrate });
      const chunks = [];
      rec.ondataavailable = e => e.data.size && chunks.push(e.data);
      const stopped = new Promise(res => { rec.onstop = res; });

      renderFrame(0);
      rec.start(250);
      if (hasReqFrame && vTrack) vTrack.requestFrame();
      const ctx = cv.getContext('2d');

      const stepMs = 1000 / fps;
      const startTime = performance.now();
      for (let f = 1; f < totalFrames; f++) {
        const waitMs = startTime + f * stepMs - performance.now();
        if (waitMs > 1) await new Promise(r => setTimeout(r, waitMs));
        const t = Math.min(duration, f / fps);
        renderFrame(t);
        if (audioFallback) audioFallback.fade(t);
        // Touch 1px subtly so captureStream never skips identical static frames
        ctx.fillStyle = (f & 1) ? 'rgba(0,0,0,0.01)' : 'rgba(2,2,2,0.01)';
        ctx.fillRect(0, 0, 1, 1);
        if (hasReqFrame && vTrack) vTrack.requestFrame();
        if (onProgress) onProgress((f + 1) / totalFrames);
      }
      await new Promise(r => setTimeout(r, Math.max(120, stepMs * 2)));
      rec.stop();
      await stopped;
      if (audioFallback) audioFallback.stop();
      const ext = mime.includes('mp4') ? 'mp4' : 'webm';
      return { blob: new Blob(chunks, { type: mime.split(';')[0] }), ext };
    }
  };
})();

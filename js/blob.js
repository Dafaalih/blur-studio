/**
 * Blob Tracker Web Studio - Standalone Bundle
 * Works seamlessly both via HTTP server and direct file:// protocol
 */

(function () {
  'use strict';

  // ==========================================
  // 1. BLOB DETECTOR ENGINE
  // ==========================================
  class BlobDetector {
    constructor(options = {}) {
      this.options = Object.assign({
        colorMode: 'white',
        customColor: '#ffffff',
        threshold: 190,
        colorTolerance: 45,
        minRadius: 2,
        maxRadius: 60,
        minArea: 4,
        maxArea: 4000,
        downscaleWidth: 540,
        smoothing: 0.3,
        maxTrackDistance: 40,
        maxTrailLength: 15
      }, options);

      this.prevBlobs = [];
      this.nextBlobId = 1;
      this.offscreenCanvas = document.createElement('canvas');
      this.offscreenCtx = this.offscreenCanvas.getContext('2d', { willReadFrequently: true });

      // Reusable typed buffers to avoid per-frame GC allocation
      this._maskBuf = null;
      this._visitedBuf = null;
      this._queueBuf = null;
    }

    setOptions(newOpts) {
      Object.assign(this.options, newOpts);
    }

    resetTracking() {
      this.prevBlobs = [];
      this.nextBlobId = 1;
    }

    detect(source, renderWidth, renderHeight) {
      const srcW = source.videoWidth || source.naturalWidth || source.width;
      const srcH = source.videoHeight || source.naturalHeight || source.height;

      if (!srcW || !srcH) return [];

      // Clamp longest side so portrait videos stay as fast as landscape videos
      const maxDim = this.options.downscaleWidth;
      let detW = srcW;
      let detH = srcH;
      if (Math.max(srcW, srcH) > maxDim) {
        if (srcW >= srcH) {
          detW = maxDim;
          detH = Math.max(1, Math.round((maxDim / srcW) * srcH));
        } else {
          detH = maxDim;
          detW = Math.max(1, Math.round((maxDim / srcH) * srcW));
        }
      }

      if (this.offscreenCanvas.width !== detW || this.offscreenCanvas.height !== detH) {
        this.offscreenCanvas.width = detW;
        this.offscreenCanvas.height = detH;
      }

      try {
        this.offscreenCtx.drawImage(source, 0, 0, detW, detH);
        const imgData = this.offscreenCtx.getImageData(0, 0, detW, detH);
        const data = imgData.data;

        const scaleX = renderWidth / detW;
        const scaleY = renderHeight / detH;

        const totalPixels = detW * detH;
        if (!this._maskBuf || this._maskBuf.length !== totalPixels) {
          this._maskBuf = new Uint8Array(totalPixels);
          this._visitedBuf = new Uint8Array(totalPixels);
          this._queueBuf = new Int32Array(totalPixels);
        } else {
          this._visitedBuf.fill(0);
        }

        const mask = this._maskBuf;
        this._generateMask(data, mask, detW, detH);

        const rawBlobs = this._findBlobsFromMask(mask, detW, detH);

        const scaledBlobs = [];
        for (let i = 0; i < rawBlobs.length; i++) {
          const b = rawBlobs[i];
          const cx = b.cx * scaleX;
          const cy = b.cy * scaleY;
          const r = Math.max(b.radius * ((scaleX + scaleY) / 2), 2);
          const minX = b.minX * scaleX;
          const maxX = b.maxX * scaleX;
          const minY = b.minY * scaleY;
          const maxY = b.maxY * scaleY;
          const width = maxX - minX;
          const height = maxY - minY;

          scaledBlobs.push({
            id: 0,
            x: Math.round(cx),
            y: Math.round(cy),
            rawX: cx,
            rawY: cy,
            radius: Math.round(r),
            box: {
              x: Math.round(minX),
              y: Math.round(minY),
              width: Math.round(Math.max(width, r * 2)),
              height: Math.round(Math.max(height, r * 2))
            },
            area: b.area * scaleX * scaleY,
            trail: []
          });
        }

        const trackedBlobs = this._trackBlobs(scaledBlobs);
        this.prevBlobs = trackedBlobs;
        return trackedBlobs;
      } catch (err) {
        // Tainted canvas or drawImage error fallback
        return [];
      }
    }

    _generateMask(data, mask, w, h) {
      const mode = this.options.colorMode;
      const threshold = this.options.threshold;
      const tolerance = this.options.colorTolerance;

      let targetR = 255, targetG = 255, targetB = 255;

      if (mode === 'custom') {
        const rgb = this._hexToRgb(this.options.customColor);
        targetR = rgb.r;
        targetG = rgb.g;
        targetB = rgb.b;
      }

      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const pixelIndex = i >> 2;

        let isMatch = false;

        if (mode === 'white') {
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          if (lum >= threshold && r > 90 && g > 90 && b > 90) {
            isMatch = true;
          }
        } else if (mode === 'custom') {
          const dr = r - targetR;
          const dg = g - targetG;
          const db = b - targetB;
          const dist = Math.sqrt(dr * dr + dg * dg + db * db);
          if (dist <= tolerance * 2.5) {
            isMatch = true;
          }
        } else {
          const [hsvH, hsvS, hsvV] = this._rgbToHsv(r, g, b);
          const minVal = threshold / 255;
          const minSat = 0.25;

          if (hsvV >= minVal && hsvS >= minSat) {
            switch (mode) {
              case 'red':
                isMatch = (hsvH >= 340 || hsvH <= 18);
                break;
              case 'green':
                isMatch = (hsvH >= 75 && hsvH <= 165);
                break;
              case 'blue':
                isMatch = (hsvH >= 190 && hsvH <= 260);
                break;
              case 'yellow':
                isMatch = (hsvH >= 35 && hsvH <= 75);
                break;
              case 'cyan':
                isMatch = (hsvH >= 165 && hsvH <= 200);
                break;
              case 'purple':
                isMatch = (hsvH >= 265 && hsvH <= 335);
                break;
            }
          }
        }

        mask[pixelIndex] = isMatch ? 1 : 0;
      }
    }

    _findBlobsFromMask(mask, w, h) {
      const visited = this._visitedBuf;
      const queue = this._queueBuf;
      const blobs = [];

      const minArea = this.options.minArea;
      const maxArea = this.options.maxArea;
      const minR = this.options.minRadius;
      const maxR = this.options.maxRadius;

      for (let y = 0; y < h; y++) {
        const rowOffset = y * w;
        for (let x = 0; x < w; x++) {
          const idx = rowOffset + x;
          if (mask[idx] === 1 && visited[idx] === 0) {
            let head = 0;
            let tail = 0;
            queue[tail++] = idx;
            visited[idx] = 1;

            let count = 0;
            let sumX = 0;
            let sumY = 0;
            let minX = x;
            let maxX = x;
            let minY = y;
            let maxY = y;

            while (head < tail) {
              const currIdx = queue[head++];
              const cx = currIdx % w;
              const cy = (currIdx / w) | 0;

              count++;
              if (count <= maxArea) {
                sumX += cx;
                sumY += cy;
                if (cx < minX) minX = cx;
                if (cx > maxX) maxX = cx;
                if (cy < minY) minY = cy;
                if (cy > maxY) maxY = cy;
              }

              // Unrolled 4-directional neighbor checks (zero allocation, drains entire component)
              if (cx > 0) {
                const nIdx = currIdx - 1;
                if (mask[nIdx] === 1 && visited[nIdx] === 0) {
                  visited[nIdx] = 1;
                  queue[tail++] = nIdx;
                }
              }
              if (cx < w - 1) {
                const nIdx = currIdx + 1;
                if (mask[nIdx] === 1 && visited[nIdx] === 0) {
                  visited[nIdx] = 1;
                  queue[tail++] = nIdx;
                }
              }
              if (cy > 0) {
                const nIdx = currIdx - w;
                if (mask[nIdx] === 1 && visited[nIdx] === 0) {
                  visited[nIdx] = 1;
                  queue[tail++] = nIdx;
                }
              }
              if (cy < h - 1) {
                const nIdx = currIdx + w;
                if (mask[nIdx] === 1 && visited[nIdx] === 0) {
                  visited[nIdx] = 1;
                  queue[tail++] = nIdx;
                }
              }
            }

            if (count >= minArea && count <= maxArea) {
              const blobW = maxX - minX + 1;
              const blobH = maxY - minY + 1;
              const radius = Math.max(blobW, blobH) / 2;

              if (radius >= minR && radius <= maxR) {
                blobs.push({
                  cx: sumX / count,
                  cy: sumY / count,
                  radius: radius,
                  minX: minX,
                  maxX: maxX,
                  minY: minY,
                  maxY: maxY,
                  area: count
                });
              }
            }
          }
        }
      }

      return blobs;
    }

    _trackBlobs(currentBlobs) {
      const maxDist = this.options.maxTrackDistance;
      const maxDistSq = maxDist * maxDist;
      const smoothing = this.options.smoothing;
      const maxTrail = this.options.maxTrailLength;

      const matchedPrev = new Set();
      const result = [];

      for (const curr of currentBlobs) {
        let bestDistSq = Infinity;
        let bestPrev = null;

        for (const prev of this.prevBlobs) {
          if (matchedPrev.has(prev.id)) continue;
          const dx = curr.rawX - prev.rawX;
          const dy = curr.rawY - prev.rawY;
          const distSq = dx * dx + dy * dy;

          if (distSq < bestDistSq && distSq <= maxDistSq) {
            bestDistSq = distSq;
            bestPrev = prev;
          }
        }

        if (bestPrev) {
          matchedPrev.add(bestPrev.id);
          curr.id = bestPrev.id;

          if (smoothing > 0) {
            curr.rawX = bestPrev.rawX * smoothing + curr.rawX * (1 - smoothing);
            curr.rawY = bestPrev.rawY * smoothing + curr.rawY * (1 - smoothing);
            curr.x = Math.round(curr.rawX);
            curr.y = Math.round(curr.rawY);
          }

          const trail = (bestPrev.trail || []).slice(-maxTrail);
          trail.push({ x: curr.x, y: curr.y });
          curr.trail = trail;
        } else {
          curr.id = this.nextBlobId++;
          curr.trail = [{ x: curr.x, y: curr.y }];
        }

        result.push(curr);
      }

      return result;
    }

    _rgbToHsv(r, g, b) {
      r /= 255; g /= 255; b /= 255;
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      const d = max - min;
      let h = 0;
      const s = max === 0 ? 0 : d / max;
      const v = max;

      if (max !== min) {
        switch (max) {
          case r: h = (g - b) / d + (g < b ? 6 : 0); break;
          case g: h = (b - r) / d + 2; break;
          case b: h = (r - g) / d + 4; break;
        }
        h *= 60;
      }
      return [h, s, v];
    }

    _hexToRgb(hex) {
      hex = hex.replace('#', '');
      if (hex.length === 3) {
        hex = hex.split('').map(c => c + c).join('');
      }
      const num = parseInt(hex, 16);
      return {
        r: (num >> 16) & 255,
        g: (num >> 8) & 255,
        b: num & 255
      };
    }
  }

  // ==========================================
  // 2. BLOB VISUALIZER MODULE
  // ==========================================
  class BlobVisualizer {
    constructor(options = {}) {
      this.options = Object.assign({
        showBoxes: true,
        boxStyle: 'square',
        boxPadding: 4,
        boxColor: '#ffffff',
        boxBorderWidth: 1.5,
        showCoordinates: true,
        coordinateFormat: 'xy',
        coordColor: '#ffffff',
        coordFontSize: 11,
        coordFontFamily: 'Consolas, "Roboto Mono", monospace',
        coordOffset: 6,
        showLines: true,
        maxLineDistance: 95,
        maxConnectionsPerBlob: 3,
        lineColor: 'rgba(255, 255, 255, 0.45)',
        lineWidth: 1.0,
        lineDashed: false,
        showTrails: false,
        trailColor: 'rgba(0, 229, 255, 0.5)',
        trailWidth: 1.5,
        showWatermark: true,
        watermarkText: 'madeatblur®',
        watermarkColor: 'rgba(255, 255, 255, 0.75)',
        watermarkFontSize: 12
      }, options);
    }

    setOptions(newOpts) {
      Object.assign(this.options, newOpts);
    }

    render(ctx, blobs, width, height) {
      if (!blobs || blobs.length === 0) {
        if (this.options.showWatermark) {
          this._drawWatermark(ctx, width, height);
        }
        return;
      }

      ctx.save();

      if (this.options.showLines && blobs.length > 1) {
        this._drawConstellationLines(ctx, blobs);
      }

      if (this.options.showTrails) {
        this._drawTrails(ctx, blobs);
      }

      if (this.options.showBoxes) {
        ctx.strokeStyle = this.options.boxColor;
        ctx.lineWidth = this.options.boxBorderWidth;
        ctx.setLineDash([]);
        for (let i = 0; i < blobs.length; i++) {
          this._drawBox(ctx, blobs[i]);
        }
      }

      if (this.options.showCoordinates) {
        ctx.font = `${this.options.coordFontSize}px ${this.options.coordFontFamily}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillStyle = this.options.coordColor;
        for (let i = 0; i < blobs.length; i++) {
          this._drawCoordinates(ctx, blobs[i]);
        }
      }

      if (this.options.showWatermark) {
        this._drawWatermark(ctx, width, height);
      }

      ctx.restore();
    }

    _drawConstellationLines(ctx, blobs) {
      const maxDist = this.options.maxLineDistance;
      const maxDistSq = maxDist * maxDist;
      const maxPerBlob = this.options.maxConnectionsPerBlob;

      ctx.strokeStyle = this.options.lineColor;
      ctx.lineWidth = this.options.lineWidth;
      if (this.options.lineDashed) {
        ctx.setLineDash([4, 4]);
      } else {
        ctx.setLineDash([]);
      }

      const drawnPairs = new Set();
      ctx.beginPath();

      for (let i = 0; i < blobs.length; i++) {
        const b1 = blobs[i];
        const neighbors = [];

        for (let j = 0; j < blobs.length; j++) {
          if (i === j) continue;
          const b2 = blobs[j];
          const dx = b1.x - b2.x;
          const dy = b1.y - b2.y;
          const distSq = dx * dx + dy * dy;

          if (distSq <= maxDistSq) {
            neighbors.push({ index: j, distSq, blob: b2 });
          }
        }

        neighbors.sort((a, b) => a.distSq - b.distSq);
        const connections = Math.min(neighbors.length, maxPerBlob);

        for (let k = 0; k < connections; k++) {
          const j = neighbors[k].index;
          const pairKey = i < j ? ((i << 16) | j) : ((j << 16) | i);

          if (!drawnPairs.has(pairKey)) {
            drawnPairs.add(pairKey);
            const b2 = neighbors[k].blob;
            ctx.moveTo(b1.x, b1.y);
            ctx.lineTo(b2.x, b2.y);
          }
        }
      }

      ctx.stroke();
    }

    _drawBox(ctx, blob) {
      const pad = this.options.boxPadding;
      const size = Math.max(blob.box.width, blob.box.height) + pad * 2;
      const halfSize = size / 2;
      const x = blob.x - halfSize;
      const y = blob.y - halfSize;

      if (this.options.boxStyle === 'square') {
        ctx.strokeRect(x, y, size, size);
      } else if (this.options.boxStyle === 'corners') {
        const cornerLen = Math.max(4, size * 0.28);
        ctx.beginPath();
        ctx.moveTo(x, y + cornerLen); ctx.lineTo(x, y); ctx.lineTo(x + cornerLen, y);
        ctx.moveTo(x + size - cornerLen, y); ctx.lineTo(x + size, y); ctx.lineTo(x + size, y + cornerLen);
        ctx.moveTo(x, y + size - cornerLen); ctx.lineTo(x, y + size); ctx.lineTo(x + cornerLen, y + size);
        ctx.moveTo(x + size - cornerLen, y + size); ctx.lineTo(x + size, y + size); ctx.lineTo(x + size, y + size - cornerLen);
        ctx.stroke();
      } else if (this.options.boxStyle === 'circle') {
        ctx.beginPath();
        ctx.arc(blob.x, blob.y, halfSize, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    _drawCoordinates(ctx, blob) {
      const pad = this.options.boxPadding;
      const halfSize = (Math.max(blob.box.width, blob.box.height) + pad * 2) / 2;
      const textY = blob.y - halfSize - this.options.coordOffset;

      const text = `(${blob.x}, ${blob.y})`;
      ctx.fillText(text, blob.x, textY);
    }

    _drawTrails(ctx, blobs) {
      ctx.lineWidth = this.options.trailWidth;
      ctx.strokeStyle = this.options.trailColor;
      ctx.setLineDash([]);

      ctx.beginPath();
      for (let i = 0; i < blobs.length; i++) {
        const trail = blobs[i].trail;
        if (!trail || trail.length < 2) continue;

        ctx.moveTo(trail[0].x, trail[0].y);
        for (let j = 1; j < trail.length; j++) {
          ctx.lineTo(trail[j].x, trail[j].y);
        }
      }
      ctx.stroke();
    }

    _drawWatermark(ctx, width, height) {
      if (!this.options.watermarkText) return;

      ctx.font = `${this.options.watermarkFontSize}px ${this.options.coordFontFamily}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
      ctx.lineWidth = 2.5;
      ctx.lineJoin = 'round';
      ctx.strokeText(this.options.watermarkText, width / 2, height - 12);
      ctx.fillStyle = this.options.watermarkColor;
      ctx.fillText(this.options.watermarkText, width / 2, height - 12);
    }
  }

  // ==========================================
  // 3. WEBM VP8 MUXER + VIDEO EXPORTER MODULE
  // ==========================================
  class WebMMuxer {
    constructor(width, height, fps = 30) {
      this.width = width;
      this.height = height;
      this.fps = fps;
      this.frames = [];
    }

    static extractVP8(webpUint8) {
      if (
        webpUint8.length < 20 ||
        webpUint8[0] !== 0x52 || webpUint8[1] !== 0x49 || webpUint8[2] !== 0x46 || webpUint8[3] !== 0x46 ||
        webpUint8[8] !== 0x57 || webpUint8[9] !== 0x45 || webpUint8[10] !== 0x42 || webpUint8[11] !== 0x50
      ) {
        return null;
      }
      let offset = 12;
      while (offset + 8 <= webpUint8.length) {
        const id = String.fromCharCode(
          webpUint8[offset], webpUint8[offset + 1], webpUint8[offset + 2], webpUint8[offset + 3]
        );
        const size =
          (webpUint8[offset + 4]) |
          (webpUint8[offset + 5] << 8) |
          (webpUint8[offset + 6] << 16) |
          (webpUint8[offset + 7] << 24);
        const dataStart = offset + 8;
        if (id === 'VP8 ') {
          return webpUint8.slice(dataStart, Math.min(dataStart + size, webpUint8.length));
        }
        offset = dataStart + size + (size & 1);
      }
      return null;
    }

    static supportsWebP() {
      return new Promise((resolve) => {
        try {
          const c = document.createElement('canvas');
          c.width = 8;
          c.height = 8;
          const ctx = c.getContext('2d', { alpha: false });
          ctx.fillStyle = '#000';
          ctx.fillRect(0, 0, 8, 8);
          if (typeof c.toBlob !== 'function') {
            resolve(false);
            return;
          }
          c.toBlob(async (blob) => {
            if (!blob || blob.type !== 'image/webp') {
              resolve(false);
              return;
            }
            const buf = new Uint8Array(await blob.arrayBuffer());
            resolve(WebMMuxer.extractVP8(buf) !== null);
          }, 'image/webp', 0.85);
        } catch (_) {
          resolve(false);
        }
      });
    }

    addFrame(vp8Data, timeMs) {
      this.frames.push({ data: vp8Data, timeMs: Math.max(0, Math.round(timeMs)) });
    }

    _numToBytes(num, len) {
      const out = new Uint8Array(len);
      for (let i = len - 1; i >= 0; i--) {
        out[i] = num & 0xff;
        num = Math.floor(num / 256);
      }
      return out;
    }

    _vintSize(size) {
      if (size < 0x7f) return new Uint8Array([size | 0x80]);
      if (size < 0x3fff) return new Uint8Array([(size >> 8) | 0x40, size & 0xff]);
      if (size < 0x1fffff) return new Uint8Array([(size >> 16) | 0x20, (size >> 8) & 0xff, size & 0xff]);
      return new Uint8Array([
        ((size >>> 24) & 0x0f) | 0x10,
        (size >>> 16) & 0xff,
        (size >>> 8) & 0xff,
        size & 0xff
      ]);
    }

    _ebml(idBytes, payload) {
      let data;
      if (payload instanceof Uint8Array) {
        data = payload;
      } else if (Array.isArray(payload)) {
        let total = 0;
        for (let i = 0; i < payload.length; i++) total += payload[i].length;
        data = new Uint8Array(total);
        let off = 0;
        for (let i = 0; i < payload.length; i++) {
          data.set(payload[i], off);
          off += payload[i].length;
        }
      } else if (typeof payload === 'string') {
        data = new TextEncoder().encode(payload);
      } else {
        data = new Uint8Array(0);
      }
      const sizeBytes = this._vintSize(data.length);
      const out = new Uint8Array(idBytes.length + sizeBytes.length + data.length);
      out.set(idBytes, 0);
      out.set(sizeBytes, idBytes.length);
      out.set(data, idBytes.length + sizeBytes.length);
      return out;
    }

    _float64(val) {
      const buf = new ArrayBuffer(8);
      new DataView(buf).setFloat64(0, val, false);
      return new Uint8Array(buf);
    }

    buildBlob() {
      if (this.frames.length === 0) return new Blob([], { type: 'video/webm' });

      const lastTime = this.frames[this.frames.length - 1].timeMs;
      const avgStep = this.frames.length > 1
        ? Math.max(1, Math.round(lastTime / (this.frames.length - 1)))
        : Math.round(1000 / this.fps);
      const effectiveFps = Math.max(10, Math.min(120, Math.round(1000 / avgStep)));
      const durationMs = lastTime + avgStep;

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
        this._ebml([0x4d, 0x80], 'blobtracker'),
        this._ebml([0x57, 0x41], 'blobtracker'),
        this._ebml([0x44, 0x89], this._float64(durationMs))
      ]);

      const frameDurationNs = Math.round(1000000000 / effectiveFps);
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
      let clusterTime = this.frames[0].timeMs;
      let blocks = [];

      const flushCluster = () => {
        if (blocks.length === 0) return;
        clusters.push(
          this._ebml([0x1f, 0x43, 0xb6, 0x75], [
            this._ebml([0xe7], this._numToBytes(clusterTime, 4)),
            ...blocks
          ])
        );
        blocks = [];
      };

      for (let i = 0; i < this.frames.length; i++) {
        const f = this.frames[i];
        let rel = f.timeMs - clusterTime;
        if (rel > 30000 || rel < 0) {
          flushCluster();
          clusterTime = f.timeMs;
          rel = 0;
        }
        const sb = new Uint8Array(4 + f.data.length);
        sb[0] = 0x81;
        sb[1] = (rel >> 8) & 0xff;
        sb[2] = rel & 0xff;
        sb[3] = 0x80;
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
      for (let i = 7; i >= 1; i--) {
        segVint[i] = rem & 0xff;
        rem = Math.floor(rem / 256);
      }
      segVint[0] = 0x01 | (rem & 0x7f);

      return new Blob([ebmlHeader, segId, segVint, ...segChildren], { type: 'video/webm' });
    }
  }

  class MP4Muxer {
    constructor(width, height, avcCBytes) {
      this.width = width;
      this.height = height;
      this.avcC = avcCBytes;
      this.samples = [];
      this.timescale = 90000;
    }

    addSample(data, timestampUs, isKey) {
      this.samples.push({ data, timestampUs, isKey: !!isKey });
    }

    _u32(val) {
      const b = new Uint8Array(4);
      new DataView(b.buffer).setUint32(0, val >>> 0, false);
      return b;
    }

    _u16(val) {
      return new Uint8Array([(val >> 8) & 0xff, val & 0xff]);
    }

    _str(s) {
      const out = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
      return out;
    }

    _concat(parts) {
      let total = 0;
      for (let i = 0; i < parts.length; i++) total += parts[i].length;
      const out = new Uint8Array(total);
      let off = 0;
      for (let i = 0; i < parts.length; i++) {
        out.set(parts[i], off);
        off += parts[i].length;
      }
      return out;
    }

    _box(type, ...children) {
      const body = children.length === 1 && children[0] instanceof Uint8Array
        ? children[0]
        : this._concat(children);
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

    buildBlob() {
      const n = this.samples.length;
      if (n === 0) return new Blob([], { type: 'video/mp4' });

      const deltas = new Uint32Array(n);
      let sumKnown = 0;
      for (let i = 0; i < n - 1; i++) {
        const dtUs = Math.max(1000, this.samples[i + 1].timestampUs - this.samples[i].timestampUs);
        const ticks = Math.max(1, Math.round((dtUs * this.timescale) / 1000000));
        deltas[i] = ticks;
        sumKnown += ticks;
      }
      deltas[n - 1] = n > 1 ? Math.max(1, Math.round(sumKnown / (n - 1))) : 3000;
      const totalDuration = sumKnown + deltas[n - 1];

      const sttsRuns = [];
      for (let i = 0; i < n; i++) {
        const d = deltas[i];
        if (sttsRuns.length > 0 && sttsRuns[sttsRuns.length - 1].delta === d) {
          sttsRuns[sttsRuns.length - 1].count++;
        } else {
          sttsRuns.push({ count: 1, delta: d });
        }
      }
      const sttsParts = [this._u32(sttsRuns.length)];
      for (let i = 0; i < sttsRuns.length; i++) {
        sttsParts.push(this._u32(sttsRuns[i].count), this._u32(sttsRuns[i].delta));
      }
      const stts = this._fullBox('stts', 0, 0, ...sttsParts);

      const keyIndices = [];
      for (let i = 0; i < n; i++) {
        if (this.samples[i].isKey) keyIndices.push(i + 1);
      }
      let stss = null;
      if (keyIndices.length > 0) {
        const stssParts = [this._u32(keyIndices.length)];
        for (let i = 0; i < keyIndices.length; i++) stssParts.push(this._u32(keyIndices[i]));
        stss = this._fullBox('stss', 0, 0, ...stssParts);
      }

      const stszParts = [this._u32(0), this._u32(n)];
      let mdatDataSize = 0;
      for (let i = 0; i < n; i++) {
        const sz = this.samples[i].data.length;
        stszParts.push(this._u32(sz));
        mdatDataSize += sz;
      }
      const stsz = this._fullBox('stsz', 0, 0, ...stszParts);
      const stsc = this._fullBox('stsc', 0, 0, this._u32(1), this._u32(1), this._u32(n), this._u32(1));

      const avcCBox = this._box('avcC', this.avcC);
      const avc1Body = this._concat([
        new Uint8Array(6),
        this._u16(1),
        new Uint8Array(16),
        this._u16(this.width),
        this._u16(this.height),
        this._u32(0x00480000),
        this._u32(0x00480000),
        this._u32(0),
        this._u16(1),
        new Uint8Array(32),
        this._u16(0x0018),
        new Uint8Array([0xff, 0xff]),
        avcCBox
      ]);
      const stsd = this._fullBox('stsd', 0, 0, this._u32(1), this._box('avc1', avc1Body));
      const ftyp = this._box('ftyp', this._str('isom'), this._u32(0x200), this._str('isomiso2avc1mp41'));

      const buildMoov = (chunkOffset) => {
        const stco = this._fullBox('stco', 0, 0, this._u32(1), this._u32(chunkOffset));
        const stblChildren = [stsd, stts];
        if (stss) stblChildren.push(stss);
        stblChildren.push(stsc, stsz, stco);
        const stbl = this._box('stbl', ...stblChildren);

        const urlBox = this._fullBox('url ', 0, 1);
        const dref = this._fullBox('dref', 0, 0, this._u32(1), urlBox);
        const dinf = this._box('dinf', dref);
        const vmhd = this._fullBox('vmhd', 0, 1, new Uint8Array(8));
        const minf = this._box('minf', vmhd, dinf, stbl);

        const hdlr = this._fullBox(
          'hdlr', 0, 0,
          this._u32(0), this._str('vide'),
          new Uint8Array(12),
          this._str('VideoHandler\0')
        );
        const mdhd = this._fullBox(
          'mdhd', 0, 0,
          this._u32(0), this._u32(0),
          this._u32(this.timescale), this._u32(totalDuration),
          this._u16(0x55c4), this._u16(0)
        );
        const mdia = this._box('mdia', mdhd, hdlr, minf);

        const tkhd = this._fullBox(
          'tkhd', 0, 3,
          this._u32(0), this._u32(0),
          this._u32(1), this._u32(0),
          this._u32(totalDuration),
          new Uint8Array(8),
          this._u16(0), this._u16(0), this._u16(0), this._u16(0),
          this._matrix(),
          this._u32((this.width << 16) >>> 0),
          this._u32((this.height << 16) >>> 0)
        );
        const trak = this._box('trak', tkhd, mdia);

        const mvhd = this._fullBox(
          'mvhd', 0, 0,
          this._u32(0), this._u32(0),
          this._u32(this.timescale), this._u32(totalDuration),
          this._u32(0x00010000), this._u16(0x0100),
          new Uint8Array(10),
          this._matrix(),
          new Uint8Array(24),
          this._u32(2)
        );
        return this._box('moov', mvhd, trak);
      };

      const moovDummy = buildMoov(0);
      const mdatOffset = ftyp.length + moovDummy.length + 8;
      const moov = buildMoov(mdatOffset);

      const mdatHeader = this._concat([this._u32(8 + mdatDataSize), this._str('mdat')]);
      const parts = [ftyp, moov, mdatHeader];
      for (let i = 0; i < n; i++) parts.push(this.samples[i].data);
      return new Blob(parts, { type: 'video/mp4' });
    }
  }

  class VideoExporter {
    constructor(canvas, videoElement, detector, visualizer) {
      this.canvas = canvas;
      this.video = videoElement;
      this.detector = detector;
      this.visualizer = visualizer;
      this.isExporting = false;
      this.cancelRequested = false;
      this._recorder = null;
      this._exportVideo = null;
    }

    async _findH264Config(w, h, options) {
      if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
      const codecs = [
        'avc1.64002a',
        'avc1.4d002a',
        'avc1.4d0028',
        'avc1.420028',
        'avc1.42001f',
        'avc1.42E01E'
      ];
      for (let i = 0; i < codecs.length; i++) {
        const cfg = {
          codec: codecs[i],
          width: w,
          height: h,
          bitrate: options.bitrate || 6000000,
          framerate: options.fps || 30,
          latencyMode: 'realtime',
          avc: { format: 'avc' }
        };
        try {
          const res = await VideoEncoder.isConfigSupported(cfg);
          if (res && res.supported) return res.config || cfg;
        } catch (_) {}
      }
      return null;
    }

    _supportsMP4Recorder() {
      if (typeof MediaRecorder === 'undefined') return false;
      return (
        MediaRecorder.isTypeSupported('video/mp4;codecs=avc1.42E01E') ||
        MediaRecorder.isTypeSupported('video/mp4;codecs=avc1') ||
        MediaRecorder.isTypeSupported('video/mp4')
      );
    }

    async export(options = {}, onProgress, onComplete, onError) {
      if (this.isExporting) return;
      this.isExporting = true;
      this.cancelRequested = false;

      const src = this.video.currentSrc || this.video.src;
      const duration = this.video.duration;

      if (!src || !duration || isNaN(duration)) {
        this.isExporting = false;
        if (onError) onError(new Error('Video source or duration is invalid.'));
        return;
      }

      const wasPaused = this.video.paused;
      this.video.pause();

      const exportVideo = document.createElement('video');
      this._exportVideo = exportVideo;
      exportVideo.muted = true;
      exportVideo.playsInline = true;
      exportVideo.loop = false;
      exportVideo.preload = 'auto';
      exportVideo.src = src;

      const cleanup = () => {
        try {
          exportVideo.pause();
          exportVideo.removeAttribute('src');
          exportVideo.load();
        } catch (_) {}
        this._exportVideo = null;
        this._recorder = null;
        if (!wasPaused) {
          this.video.play().catch(() => {});
        }
      };

      try {
        await this._waitForVideoReady(exportVideo);
        if (this.cancelRequested) {
          this.isExporting = false;
          cleanup();
          return;
        }

        let w = exportVideo.videoWidth || this.canvas.width || 960;
        let h = exportVideo.videoHeight || this.canvas.height || 540;
        const maxExportDim = options.maxDim || 1920;
        if (Math.max(w, h) > maxExportDim) {
          if (w >= h) {
            h = Math.round((maxExportDim / w) * h);
            w = maxExportDim;
          } else {
            w = Math.round((maxExportDim / h) * w);
            h = maxExportDim;
          }
        }
        w = w & ~1;
        h = h & ~1;

        const exportCanvas = document.createElement('canvas');
        exportCanvas.width = w;
        exportCanvas.height = h;
        const exportCtx = exportCanvas.getContext('2d', { alpha: false });

        const hasRVFC = typeof exportVideo.requestVideoFrameCallback === 'function';
        const h264Cfg = hasRVFC ? await this._findH264Config(w, h, options) : null;
        const webpOk = hasRVFC && (await WebMMuxer.supportsWebP());

        if (h264Cfg) {
          // Tier 1: WebCodecs H.264 + MP4Muxer — exact FPS, true .mp4 (localhost/https only)
          await this._exportWithWebCodecsMP4(
            exportVideo, exportCanvas, exportCtx, w, h, duration, h264Cfg, options,
            onProgress, onComplete, cleanup
          );
        } else if (webpOk) {
          // Tier 2: WebMMuxer VP8 — exact FPS via requestVideoFrameCallback, guaranteed frame count
          // Preferred over MediaRecorder because it cannot drop frames
          await this._exportWithWebMMuxer(
            exportVideo, exportCanvas, exportCtx, w, h, duration, options,
            onProgress, onComplete, cleanup
          );
        } else if (this._supportsMP4Recorder()) {
          // Tier 3: MediaRecorder MP4 — browser-managed encoding, .mp4 container
          await this._exportWithMediaRecorder(
            exportVideo, exportCanvas, exportCtx, w, h, duration, options,
            onProgress, onComplete, cleanup, true
          );
        } else {
          // Tier 4: MediaRecorder WebM — ultimate fallback
          await this._exportWithMediaRecorder(
            exportVideo, exportCanvas, exportCtx, w, h, duration, options,
            onProgress, onComplete, cleanup, false
          );
        }
      } catch (err) {
        this.isExporting = false;
        try {
          if (this._recorder && this._recorder.state !== 'inactive') {
            this.cancelRequested = true;
            this._recorder.stop();
          }
        } catch (_) {}
        cleanup();
        if (onError) onError(err);
      }
    }

    async _exportWithWebCodecsMP4(exportVideo, exportCanvas, exportCtx, w, h, duration, h264Cfg, options, onProgress, onComplete, cleanup) {
      this.detector.resetTracking();

      let avcC = null;
      const encodedSamples = [];
      let encoderError = null;

      const encoder = new VideoEncoder({
        output: (chunk, metadata) => {
          if (!avcC && metadata && metadata.decoderConfig && metadata.decoderConfig.description) {
            const desc = metadata.decoderConfig.description;
            avcC = desc instanceof Uint8Array ? new Uint8Array(desc) : new Uint8Array(desc);
          }
          const bytes = new Uint8Array(chunk.byteLength);
          chunk.copyTo(bytes);
          encodedSamples.push({
            bytes,
            timestampUs: chunk.timestamp,
            isKey: chunk.type === 'key'
          });
        },
        error: (err) => {
          encoderError = err;
        }
      });

      encoder.configure(h264Cfg);

      let firstMediaTime = null;
      let lastMediaTime = null;
      let lastTimestampUs = -1;
      let frameIndex = 0;
      let finished = false;
      let rvfcId = null;

      // 0.5x playback keeps hardware decode + H.264 encode completely lossless of frames
      exportVideo.playbackRate = options.captureRate || 0.5;

      const captureFrame = (mediaTime) => {
        if (encoderError) return;
        if (lastMediaTime !== null && mediaTime <= lastMediaTime + 0.001) return;
        lastMediaTime = mediaTime;
        if (firstMediaTime === null) firstMediaTime = mediaTime;

        let timestampUs = Math.max(0, Math.round((mediaTime - firstMediaTime) * 1000000));
        if (frameIndex > 0 && timestampUs <= lastTimestampUs) {
          timestampUs = lastTimestampUs + 1000;
        }
        lastTimestampUs = timestampUs;

        exportCtx.drawImage(exportVideo, 0, 0, w, h);
        const blobs = this.detector.detect(exportVideo, w, h);
        this.visualizer.render(exportCtx, blobs, w, h);

        const vf = new VideoFrame(exportCanvas, { timestamp: timestampUs });
        try {
          encoder.encode(vf, { keyFrame: frameIndex % 30 === 0 });
        } finally {
          vf.close();
        }
        frameIndex++;

        const pct = Math.min(96, Math.round((mediaTime / duration) * 96));
        if (onProgress) onProgress(pct, mediaTime, duration);
      };

      const donePromise = new Promise((resolve) => {
        const finishCapture = () => {
          if (finished) return;
          finished = true;
          if (rvfcId !== null && typeof exportVideo.cancelVideoFrameCallback === 'function') {
            exportVideo.cancelVideoFrameCallback(rvfcId);
          }
          resolve();
        };

        exportVideo.addEventListener('ended', finishCapture, { once: true });

        const onFrame = (now, metadata) => {
          if (finished || this.cancelRequested || encoderError) {
            finishCapture();
            return;
          }
          rvfcId = exportVideo.requestVideoFrameCallback(onFrame);
          captureFrame(metadata.mediaTime);
        };

        rvfcId = exportVideo.requestVideoFrameCallback(onFrame);
      });

      await exportVideo.play();
      await donePromise;

      if (this.cancelRequested) {
        try { encoder.close(); } catch (_) {}
        this.isExporting = false;
        cleanup();
        return;
      }

      if (encoderError) {
        try { encoder.close(); } catch (_) {}
        throw encoderError;
      }

      if (onProgress) onProgress(98, duration, duration);
      await encoder.flush();
      encoder.close();

      if (!avcC || encodedSamples.length === 0) {
        throw new Error('MP4 encoder produced no valid H.264 frames.');
      }

      const muxer = new MP4Muxer(w, h, avcC);
      for (let i = 0; i < encodedSamples.length; i++) {
        const s = encodedSamples[i];
        muxer.addSample(s.bytes, s.timestampUs, s.isKey);
      }

      const outputBlob = muxer.buildBlob();
      const blobUrl = URL.createObjectURL(outputBlob);

      this.isExporting = false;
      cleanup();
      if (onProgress) onProgress(100, duration, duration);
      if (onComplete) {
        onComplete(blobUrl, outputBlob, 'video/mp4');
      }
    }

    async _exportWithWebMMuxer(exportVideo, exportCanvas, exportCtx, w, h, duration, options, onProgress, onComplete, cleanup) {
      this.detector.resetTracking();

      const pendingFrames = [];
      let firstMediaTime = null;
      let lastMediaTime = null;
      let finished = false;
      let rvfcId = null;

      exportVideo.playbackRate = options.captureRate || 0.5;

      const captureFrame = (mediaTime) => {
        if (lastMediaTime !== null && mediaTime <= lastMediaTime + 0.001) return;
        lastMediaTime = mediaTime;
        if (firstMediaTime === null) firstMediaTime = mediaTime;

        const timeMs = Math.max(0, Math.round((mediaTime - firstMediaTime) * 1000));
        exportCtx.drawImage(exportVideo, 0, 0, w, h);
        const blobs = this.detector.detect(exportVideo, w, h);
        this.visualizer.render(exportCtx, blobs, w, h);

        const blobPromise = new Promise((res) => exportCanvas.toBlob(res, 'image/webp', 0.88));
        pendingFrames.push({ timeMs, blobPromise });

        const pct = Math.min(96, Math.round((mediaTime / duration) * 96));
        if (onProgress) onProgress(pct, mediaTime, duration);
      };

      const donePromise = new Promise((resolve) => {
        const finishCapture = () => {
          if (finished) return;
          finished = true;
          if (rvfcId !== null && typeof exportVideo.cancelVideoFrameCallback === 'function') {
            exportVideo.cancelVideoFrameCallback(rvfcId);
          }
          resolve();
        };

        exportVideo.addEventListener('ended', finishCapture, { once: true });

        const onFrame = (now, metadata) => {
          if (finished || this.cancelRequested) {
            finishCapture();
            return;
          }
          rvfcId = exportVideo.requestVideoFrameCallback(onFrame);
          captureFrame(metadata.mediaTime);
        };

        rvfcId = exportVideo.requestVideoFrameCallback(onFrame);
      });

      await exportVideo.play();
      await donePromise;

      if (this.cancelRequested) {
        this.isExporting = false;
        cleanup();
        return;
      }

      if (onProgress) onProgress(98, duration, duration);

      const webpBlobs = await Promise.all(pendingFrames.map((f) => f.blobPromise));
      if (this.cancelRequested) {
        this.isExporting = false;
        cleanup();
        return;
      }

      const arrayBuffers = await Promise.all(webpBlobs.map((b) => b.arrayBuffer()));
      const muxer = new WebMMuxer(w, h, options.fps || 30);

      for (let i = 0; i < arrayBuffers.length; i++) {
        const vp8 = WebMMuxer.extractVP8(new Uint8Array(arrayBuffers[i]));
        if (vp8) {
          muxer.addFrame(vp8, pendingFrames[i].timeMs);
        }
      }

      const outputBlob = muxer.buildBlob();
      const blobUrl = URL.createObjectURL(outputBlob);

      this.isExporting = false;
      cleanup();
      if (onProgress) onProgress(100, duration, duration);
      if (onComplete) {
        onComplete(blobUrl, outputBlob, 'video/webm');
      }
    }

    async _exportWithMediaRecorder(exportVideo, exportCanvas, exportCtx, w, h, duration, options, onProgress, onComplete, cleanup, preferMP4 = true) {
      const mp4Candidates = [
        'video/mp4;codecs=avc1.42E01E',
        'video/mp4;codecs=avc1',
        'video/mp4'
      ];
      const webmCandidates = [
        'video/webm;codecs=h264',
        'video/webm;codecs=vp8',
        'video/webm',
        'video/webm;codecs=vp9'
      ];
      const candidates = preferMP4
        ? [...mp4Candidates, ...webmCandidates]
        : [...webmCandidates, ...mp4Candidates];

      let mimeType = 'video/webm';
      for (let i = 0; i < candidates.length; i++) {
        if (MediaRecorder.isTypeSupported(candidates[i])) {
          mimeType = candidates[i];
          break;
        }
      }

      const supportsRequestFrame =
        typeof CanvasCaptureMediaStreamTrack !== 'undefined' &&
        'requestFrame' in CanvasCaptureMediaStreamTrack.prototype;

      const stream = supportsRequestFrame
        ? exportCanvas.captureStream(0)
        : exportCanvas.captureStream(options.fps || 30);
      const videoTrack = stream.getVideoTracks()[0];

      const pushFrame = () => {
        if (supportsRequestFrame && videoTrack && typeof videoTrack.requestFrame === 'function') {
          videoTrack.requestFrame();
        }
      };

      const recordedChunks = [];
      let recorder;
      try {
        recorder = new MediaRecorder(stream, {
          mimeType: mimeType,
          videoBitsPerSecond: options.bitrate || 6000000
        });
      } catch (e) {
        recorder = new MediaRecorder(stream);
      }
      this._recorder = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) recordedChunks.push(event.data);
      };

      recorder.onstop = () => {
        const cancelled = this.cancelRequested;
        this.isExporting = false;
        cleanup();
        if (cancelled) return;

        const outputBlob = new Blob(recordedChunks, { type: recorder.mimeType || 'video/webm' });
        const blobUrl = URL.createObjectURL(outputBlob);
        if (onComplete) onComplete(blobUrl, outputBlob, recorder.mimeType);
      };

      // MediaRecorder captures the stream in real-time — keep playbackRate normal (1x)
      // so that timestamps in the recorded stream match actual video duration.
      // We use requestVideoFrameCallback to push every decoded frame to the canvas,
      // which prevents encoder skipping frames under load.
      exportVideo.playbackRate = 1.0;

      this.detector.resetTracking();
      const renderCurrentFrame = () => {
        exportCtx.drawImage(exportVideo, 0, 0, w, h);
        const blobs = this.detector.detect(exportVideo, w, h);
        this.visualizer.render(exportCtx, blobs, w, h);
        pushFrame();
      };

      renderCurrentFrame();
      recorder.start(100); // 100ms timeslice → smoother chunks, no stuttering
      pushFrame();

      let rafId = null;
      let rvfcId = null;
      let finished = false;
      const useRVFC = typeof exportVideo.requestVideoFrameCallback === 'function';

      const finishExport = () => {
        if (finished) return;
        finished = true;
        if (rafId !== null) cancelAnimationFrame(rafId);
        if (rvfcId !== null && typeof exportVideo.cancelVideoFrameCallback === 'function') {
          exportVideo.cancelVideoFrameCallback(rvfcId);
        }
        if (!this.cancelRequested) {
          renderCurrentFrame();
          if (onProgress) onProgress(100, duration, duration);
          setTimeout(() => {
            if (recorder.state !== 'inactive') recorder.stop();
          }, 90);
        } else if (recorder.state !== 'inactive') {
          recorder.stop();
        }
      };

      exportVideo.addEventListener('ended', finishExport, { once: true });

      const stepFrame = () => {
        if (finished || this.cancelRequested || exportVideo.ended || exportVideo.currentTime >= duration - 0.015) {
          finishExport();
          return;
        }
        if (useRVFC) rvfcId = exportVideo.requestVideoFrameCallback(stepFrame);
        else rafId = requestAnimationFrame(stepFrame);

        renderCurrentFrame();
        const pct = Math.min(99, Math.round((exportVideo.currentTime / duration) * 100));
        if (onProgress) onProgress(pct, exportVideo.currentTime, duration);
      };

      await exportVideo.play();
      if (useRVFC) rvfcId = exportVideo.requestVideoFrameCallback(stepFrame);
      else rafId = requestAnimationFrame(stepFrame);
    }

    cancel() {
      this.cancelRequested = true;
      if (this._exportVideo) {
        try { this._exportVideo.pause(); } catch (_) {}
      }
      if (this._recorder && this._recorder.state !== 'inactive') {
        try { this._recorder.stop(); } catch (_) {}
      }
    }

    _waitForVideoReady(video) {
      return new Promise((resolve, reject) => {
        const onReady = () => {
          video.removeEventListener('loadeddata', onReady);
          video.removeEventListener('error', onErr);
          if (video.currentTime !== 0) {
            const onSeeked = () => {
              video.removeEventListener('seeked', onSeeked);
              resolve();
            };
            video.addEventListener('seeked', onSeeked);
            video.currentTime = 0;
          } else {
            resolve();
          }
        };
        const onErr = () => {
          video.removeEventListener('loadeddata', onReady);
          video.removeEventListener('error', onErr);
          reject(new Error('Failed to load video for export.'));
        };
        if (video.readyState >= 2) {
          onReady();
        } else {
          video.addEventListener('loadeddata', onReady);
          video.addEventListener('error', onErr);
        }
      });
    }
  }

  // ==========================================
  // 4. UI CONTROLLER & APP INITIALIZATION
  // ==========================================
  function initApp() {
    const video = document.getElementById('videoElement');
    const canvas = document.getElementById('trackingCanvas');
    const ctx = canvas.getContext('2d');

    const dropZone = document.getElementById('dropZone');
    const stageEl = document.getElementById('stage');
    const dropOverlay = document.getElementById('dropOverlay');
    const fileInput = document.getElementById('fileInput');
    const pickVideo = document.getElementById('pickVideo');
    const pickVideoBar = document.getElementById('pickVideoBar');
    const tabFile = document.getElementById('tabFile');
    const tabWebcam = document.getElementById('tabWebcam');
    const sampleSelector = document.getElementById('sampleSelector');

    const playPauseBtn = document.getElementById('playPauseBtn');
    const progressBar = document.getElementById('progressBar');
    const timeDisplay = document.getElementById('timeDisplay');
    const loopToggle = document.getElementById('loopToggle');

    const blobCountBadge = document.getElementById('blobCountBadge');
    const fpsBadge = document.getElementById('fpsBadge');

    const colorModeSelect = document.getElementById('colorModeSelect');
    const customColorGroup = document.getElementById('customColorGroup');
    const customColorPicker = document.getElementById('customColorPicker');
    const customColorHex = document.getElementById('customColorHex');
    const thresholdSlider = document.getElementById('thresholdSlider');
    const thresholdVal = document.getElementById('thresholdVal');
    const minRadiusSlider = document.getElementById('minRadiusSlider');
    const minRadiusVal = document.getElementById('minRadiusVal');
    const maxRadiusSlider = document.getElementById('maxRadiusSlider');
    const maxRadiusVal = document.getElementById('maxRadiusVal');

    const showBoxesCheckbox = document.getElementById('showBoxesCheckbox');
    const boxStyleGroup = document.getElementById('boxStyleGroup');
    const boxColorPicker = document.getElementById('boxColorPicker');
    const boxColorHex = document.getElementById('boxColorHex');
    const showCoordsCheckbox = document.getElementById('showCoordsCheckbox');
    const coordColorPicker = document.getElementById('coordColorPicker');
    const coordColorHex = document.getElementById('coordColorHex');
    const showLinesCheckbox = document.getElementById('showLinesCheckbox');
    const maxDistanceSlider = document.getElementById('maxDistanceSlider');
    const maxDistanceVal = document.getElementById('maxDistanceVal');
    const maxConnectionsSlider = document.getElementById('maxConnectionsSlider');
    const maxConnectionsVal = document.getElementById('maxConnectionsVal');
    const lineColorPicker = document.getElementById('lineColorPicker');
    const lineColorHex = document.getElementById('lineColorHex');
    const showTrailsCheckbox = document.getElementById('showTrailsCheckbox');
    const watermarkInput = document.getElementById('watermarkInput');

    const exportBtn = document.getElementById('exportBtn');
    const exportModal = document.getElementById('exportModal');
    const exportProgressBar = document.getElementById('exportProgressBar');
    const exportPercent = document.getElementById('exportPercent');
    const exportStatus = document.getElementById('exportStatus');
    const cancelExportBtn = document.getElementById('cancelExportBtn');

    const resultModal = document.getElementById('resultModal');
    const resultVideo = document.getElementById('resultVideo');
    const downloadResultBtn = document.getElementById('downloadResultBtn');
    const closeResultBtn = document.getElementById('closeResultBtn');

    let isWebcamActive = false;
    let webcamStream = null;
    let animationFrameId = null;
    let lastFrameTime = performance.now();
    let frameCount = 0;
    let currentBoxStyle = 'square';

    const detector = new BlobDetector({
      colorMode: colorModeSelect.value,
      threshold: parseInt(thresholdSlider.value, 10),
      minRadius: parseInt(minRadiusSlider.value, 10),
      maxRadius: parseInt(maxRadiusSlider.value, 10),
      customColor: customColorPicker.value
    });

    const visualizer = new BlobVisualizer({
      showBoxes: showBoxesCheckbox.checked,
      boxStyle: currentBoxStyle,
      boxColor: boxColorPicker.value,
      showCoordinates: showCoordsCheckbox.checked,
      coordColor: coordColorPicker.value,
      showLines: showLinesCheckbox.checked,
      maxLineDistance: parseInt(maxDistanceSlider.value, 10),
      maxConnectionsPerBlob: parseInt(maxConnectionsSlider.value, 10),
      lineColor: lineColorPicker.value,
      showTrails: showTrailsCheckbox.checked,
      watermarkText: watermarkInput.value
    });

    const exporter = new VideoExporter(canvas, video, detector, visualizer);

    function syncCanvasSize() {
      const w = video.videoWidth || 960;
      const h = video.videoHeight || 540;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    }

    function renderLoop() {
      if (!exporter.isExporting) {
        if (!video.paused && !video.ended && video.readyState >= 2) {
          syncCanvasSize();
          ctx.clearRect(0, 0, canvas.width, canvas.height);

          const blobs = detector.detect(video, canvas.width, canvas.height);
          visualizer.render(ctx, blobs, canvas.width, canvas.height);
          blobCountBadge.textContent = `${blobs.length} blobs`;

          if (!isWebcamActive && video.duration) {
            progressBar.value = (video.currentTime / video.duration) * 100;
            updateTimeDisplay();
          }

          frameCount++;
          const now = performance.now();
          if (now - lastFrameTime >= 1000) {
            const fps = Math.round((frameCount * 1000) / (now - lastFrameTime));
            fpsBadge.textContent = `${fps} fps`;
            frameCount = 0;
            lastFrameTime = now;
          }
        } else if (video.paused && video.readyState >= 2) {
          syncCanvasSize();
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          const blobs = detector.detect(video, canvas.width, canvas.height);
          visualizer.render(ctx, blobs, canvas.width, canvas.height);
          blobCountBadge.textContent = `${blobs.length} blobs`;
        }
      }

      requestAnimationFrame(renderLoop);
    }

    function updateTimeDisplay() {
      if (timeDisplay) timeDisplay.textContent = `${formatTime(video.currentTime)} / ${formatTime(video.duration || 0)}`;
    }

    function formatTime(seconds) {
      if (isNaN(seconds)) return '0:00';
      const mins = Math.floor(seconds / 60);
      const secs = Math.floor(seconds % 60);
      return `${mins}:${secs.toString().padStart(2, '0')}`;
    }

    function loadVideoSource(url) {
      stopWebcam();
      video.srcObject = null;
      video.removeAttribute('crossorigin');
      video.src = url;
      video.load();
      detector.resetTracking();

      video.onloadedmetadata = () => {
        if (dropOverlay) dropOverlay.hidden = true;
        syncCanvasSize();
        updateTimeDisplay();
        playPauseBtn.disabled = false;
        exportBtn.disabled = false;
        video.play().catch(() => {});
        updatePlayPauseIcons();
      };
    }

    function stopWebcam() {
      if (webcamStream) {
        webcamStream.getTracks().forEach(t => t.stop());
        webcamStream = null;
      }
      isWebcamActive = false;
      video.srcObject = null;
      if (tabWebcam) tabWebcam.setAttribute('aria-pressed', 'false');
      if (tabFile) tabFile.setAttribute('aria-pressed', 'true');
    }

    async function startWebcam() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        alert(
          'Webcam requires HTTPS or localhost.\n' +
          'Open via https:// or a local server so browser camera access works.'
        );
        return;
      }
      try {
        stopWebcam();
        webcamStream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false
        });
        isWebcamActive = true;
        if (dropOverlay) dropOverlay.hidden = true;
        video.srcObject = webcamStream;
        video.play().catch(() => {});

        if (tabWebcam) tabWebcam.setAttribute('aria-pressed', 'true');
        if (tabFile) tabFile.setAttribute('aria-pressed', 'false');
        playPauseBtn.disabled = true;
        exportBtn.disabled = true;
        if (timeDisplay) timeDisplay.textContent = 'LIVE CAMERA';
      } catch (err) {
        alert('Unable to access webcam: ' + err.message);
      }
    }

    // Helper to update hex display beside a color picker
    function syncHex(picker, hexEl) {
      if (hexEl) hexEl.textContent = picker.value;
    }

    // ---- Wire Events ----

    // Tab: File
    if (tabFile) {
      tabFile.onclick = () => {
        if (isWebcamActive) {
          stopWebcam();
          loadVideoSource(sampleSelector.value || 'assets/sample_lights.mp4');
        } else {
          fileInput.click();
        }
      };
    }

    // Tab: Webcam
    if (tabWebcam) {
      tabWebcam.onclick = () => {
        if (isWebcamActive) {
          stopWebcam();
          loadVideoSource(sampleSelector.value || 'assets/sample_lights.mp4');
        } else {
          startWebcam();
        }
      };
    }

    // File Input Change
    fileInput.onchange = (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) {
        const url = URL.createObjectURL(file);
        loadVideoSource(url);
      }
      fileInput.value = '';
    };

    // Pick Video Buttons
    if (pickVideo) pickVideo.onclick = (e) => { e.stopPropagation(); fileInput.click(); };
    if (pickVideoBar) pickVideoBar.onclick = () => fileInput.click();

    // Drag & Drop / Click on Stage
    dropZone.onclick = (e) => {
      if (isWebcamActive) return;
      if (e.target === dropZone || (dropOverlay && !dropOverlay.hidden && dropOverlay.contains(e.target))) {
        fileInput.click();
      }
    };

    ['dragenter', 'dragover'].forEach(ev => {
      dropZone.addEventListener(ev, (e) => {
        e.preventDefault(); e.stopPropagation();
        dropZone.classList.add('dragover');
        if (stageEl) stageEl.classList.add('dragover');
      });
    });
    ['dragleave', 'drop'].forEach(ev => {
      dropZone.addEventListener(ev, (e) => {
        e.preventDefault(); e.stopPropagation();
        dropZone.classList.remove('dragover');
        if (stageEl) stageEl.classList.remove('dragover');
      });
    });
    dropZone.addEventListener('drop', (e) => {
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file && (file.type.startsWith('video/') || file.name.match(/\.(mp4|webm|mov|avi|mkv)$/i))) {
        loadVideoSource(URL.createObjectURL(file));
      }
    });

    // Sample Selector
    sampleSelector.onchange = (e) => {
      if (e.target.value) loadVideoSource(e.target.value);
    };

    // Play / Pause icons
    function updatePlayPauseIcons() {
      if (!playPauseBtn) return;
      playPauseBtn.textContent = video.paused ? '▶' : '❚❚';
      playPauseBtn.setAttribute('aria-label', video.paused ? 'Play' : 'Pause');
    }

    if (playPauseBtn) {
      playPauseBtn.onclick = () => {
        if (video.paused) video.play().catch(() => {});
        else video.pause();
        updatePlayPauseIcons();
      };
    }

    addEventListener('keydown', (e) => {
      if (e.code === 'Space' && !/INPUT|TEXTAREA|BUTTON|SELECT|LABEL/.test(e.target.tagName) && !isWebcamActive) {
        e.preventDefault();
        if (playPauseBtn && !playPauseBtn.disabled) playPauseBtn.click();
      }
    });

    video.addEventListener('play', updatePlayPauseIcons);
    video.addEventListener('pause', updatePlayPauseIcons);

    // Timeline Scrubber
    if (progressBar) {
      progressBar.oninput = (e) => {
        if (video.duration) {
          video.currentTime = (e.target.value / 100) * video.duration;
          updateTimeDisplay();
        }
      };
    }

    if (loopToggle) loopToggle.onchange = (e) => { video.loop = e.target.checked; };

    // --- Detection Controls ---
    colorModeSelect.onchange = (e) => {
      const mode = e.target.value;
      detector.setOptions({ colorMode: mode });
      customColorGroup.style.display = mode === 'custom' ? 'flex' : 'none';

      const colorMap = {
        white: '#ffffff', red: '#ff3366', green: '#00ff88',
        blue: '#00ccff', yellow: '#ffee00', cyan: '#00ffff',
        purple: '#dd33ff', custom: customColorPicker.value
      };
      const c = colorMap[mode];
      if (c) {
        [boxColorPicker, coordColorPicker, lineColorPicker].forEach(p => { if (p) p.value = c; });
        syncHex(boxColorPicker, boxColorHex);
        syncHex(coordColorPicker, coordColorHex);
        syncHex(lineColorPicker, lineColorHex);
        visualizer.setOptions({ boxColor: c, coordColor: c, lineColor: c });
      }
    };

    customColorPicker.oninput = (e) => {
      const c = e.target.value;
      syncHex(customColorPicker, customColorHex);
      detector.setOptions({ customColor: c });
      [boxColorPicker, coordColorPicker, lineColorPicker].forEach(p => { if (p) p.value = c; });
      syncHex(boxColorPicker, boxColorHex);
      syncHex(coordColorPicker, coordColorHex);
      syncHex(lineColorPicker, lineColorHex);
      visualizer.setOptions({ boxColor: c, coordColor: c, lineColor: c });
    };

    thresholdSlider.oninput = (e) => {
      thresholdVal.textContent = e.target.value;
      detector.setOptions({ threshold: parseInt(e.target.value, 10) });
    };

    minRadiusSlider.oninput = (e) => {
      minRadiusVal.textContent = `${e.target.value}px`;
      detector.setOptions({ minRadius: parseInt(e.target.value, 10) });
    };

    maxRadiusSlider.oninput = (e) => {
      maxRadiusVal.textContent = `${e.target.value}px`;
      detector.setOptions({ maxRadius: parseInt(e.target.value, 10) });
    };

    // --- Overlay Controls ---
    showBoxesCheckbox.onchange = (e) => visualizer.setOptions({ showBoxes: e.target.checked });

    // Segmented box style buttons
    if (boxStyleGroup) {
      boxStyleGroup.querySelectorAll('button').forEach(btn => {
        btn.onclick = () => {
          boxStyleGroup.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', 'false'));
          btn.setAttribute('aria-pressed', 'true');
          currentBoxStyle = btn.dataset.val;
          visualizer.setOptions({ boxStyle: currentBoxStyle });
        };
      });
    }

    boxColorPicker.oninput = (e) => {
      syncHex(boxColorPicker, boxColorHex);
      visualizer.setOptions({ boxColor: e.target.value });
    };

    showCoordsCheckbox.onchange = (e) => visualizer.setOptions({ showCoordinates: e.target.checked });

    coordColorPicker.oninput = (e) => {
      syncHex(coordColorPicker, coordColorHex);
      visualizer.setOptions({ coordColor: e.target.value });
    };

    showLinesCheckbox.onchange = (e) => visualizer.setOptions({ showLines: e.target.checked });

    maxDistanceSlider.oninput = (e) => {
      maxDistanceVal.textContent = `${e.target.value}px`;
      visualizer.setOptions({ maxLineDistance: parseInt(e.target.value, 10) });
    };

    maxConnectionsSlider.oninput = (e) => {
      maxConnectionsVal.textContent = e.target.value;
      visualizer.setOptions({ maxConnectionsPerBlob: parseInt(e.target.value, 10) });
    };

    lineColorPicker.oninput = (e) => {
      syncHex(lineColorPicker, lineColorHex);
      visualizer.setOptions({ lineColor: e.target.value });
    };

    showTrailsCheckbox.onchange = (e) => visualizer.setOptions({ showTrails: e.target.checked });
    watermarkInput.oninput = (e) => visualizer.setOptions({ watermarkText: e.target.value });

    // --- Export ---
    if (exportBtn) {
      exportBtn.onclick = () => {
        exportModal.classList.add('active');
        exportProgressBar.style.width = '0%';
        exportPercent.textContent = '0%';
        exportStatus.textContent = 'Preparing…';

        exporter.export(
          { fps: 30 },
          (pct, curTime, totalDur) => {
            exportProgressBar.style.width = `${pct}%`;
            exportPercent.textContent = `${pct}%`;
            exportStatus.textContent = `Rendering ${formatTime(curTime)} / ${formatTime(totalDur)}`;
          },
          (blobUrl, blob, mimeType) => {
            exportModal.classList.remove('active');
            resultVideo.src = blobUrl;
            resultVideo.load();
            resultModal.classList.add('active');

            const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
            downloadResultBtn.textContent = `Save video (.${ext})`;
            downloadResultBtn.onclick = () => {
              const a = document.createElement('a');
              a.href = blobUrl;
              a.download = `blob_tracked_${Date.now()}.${ext}`;
              document.body.appendChild(a);
              a.click();
              document.body.removeChild(a);
            };
          },
          (err) => {
            exportModal.classList.remove('active');
            alert('Export error: ' + err.message);
          }
        );
      };
    }

    cancelExportBtn.onclick = () => {
      exporter.cancel();
      exportModal.classList.remove('active');
    };

    closeResultBtn.onclick = () => {
      resultVideo.pause();
      resultModal.classList.remove('active');
    };

    // Initial load
    loadVideoSource('assets/sample_lights.mp4');
    renderLoop();
  }

  // Auto initialize on DOM ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }
})();

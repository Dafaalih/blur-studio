/* engine.js : inti render. Menggambar satu frame untuk waktu t (detik). */
(function () {
  const S = GV.state, { clamp, rnd } = GV;
  const cv = GV.$('#cv'), ctx = cv.getContext('2d');
  GV.cv = cv; GV.ctx = ctx;

  /* 2D smooth value noise untuk pola klaster organik */
  function noise2(seed, x, y) {
    const xi = Math.floor(x), yi = Math.floor(y);
    const fx = x - xi, fy = y - yi;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const v = (ix, iy) => rnd(seed + ix * 104729 + iy * 1299721);
    const a = v(xi, yi), b = v(xi + 1, yi), c = v(xi, yi + 1), d = v(xi + 1, yi + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  }

  /* rencanakan step (0..K-1) tiap sel untuk transisi i, di-cache agar konsisten & cepat */
  let planCache = {};
  function getPlan(i, cols, rows, st) {
    const key = [i, cols, rows, st].join('|');
    if (planCache[key]) return planCache[key];

    const N = cols * rows;
    const scores = new Float32Array(N);
    const seed = i * 7919 + 17;
    const dir = Math.floor(rnd(i * 17 + 3) * 4);
    const patchMode = rnd(i * 71 + 5) < 0.55;
    const pc = 0.25 + 0.5 * rnd(i * 83 + 1), pr = 0.25 + 0.5 * rnd(i * 89 + 2);
    const pw = 0.16 + 0.16 * rnd(i * 97 + 3), ph = 0.18 + 0.18 * rnd(i * 101 + 4);

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        const j = rnd(i * 7919 + c * 104729 + r * 1299721 + 1);
        const cl = 0.7 * noise2(seed + 131, c / 3.2, r / 3.2) + 0.3 * noise2(seed + 257, c / 1.5, r / 1.5);
        let s;
        if (st === 'sweep') {
          const d = dir === 0 ? 1 - r / rows
                  : dir === 1 ? r / rows
                  : dir === 2 ? (c / cols + r / rows) / 2
                  : (c / cols + (1 - r / rows)) / 2;
          s = 0.78 * d + 0.16 * cl + 0.06 * j;
        } else if (st === 'center') {
          const rad = Math.hypot((c + .5) / cols - .5, (r + .5) / rows - .5) / .72;
          s = 0.78 * rad + 0.16 * cl + 0.06 * j;
        } else if (st === 'outer') {
          const rad = 1 - Math.hypot((c + .5) / cols - .5, (r + .5) / rows - .5) / .72;
          s = 0.78 * rad + 0.16 * cl + 0.06 * j;
        } else if (st === 'columns') {
          if (patchMode) {
            const inRect = Math.abs((c + .5) / cols - pc) < pw && Math.abs((r + .5) / rows - pr) < ph;
            s = inRect ? 0.2 * j : 0.35 + 0.5 * cl + 0.15 * j;
          } else {
            s = 0.76 * (c / cols) + 0.18 * cl + 0.06 * j;
          }
        } else {
          s = 0.88 * cl + 0.12 * j;
        }
        scores[idx] = s;
      }
    }

    const order = Array.from({ length: N }, (_, k) => k);
    order.sort((a, b) => scores[a] - scores[b]);

    const K = (st === 'random' || rnd(i * 41 + 9) < 0.25) ? 4 : 3;
    const cuts = K === 4
      ? [0.22 + 0.12 * rnd(i * 19 + 3), 0.52 + 0.12 * rnd(i * 23 + 5), 0.86 + 0.08 * rnd(i * 29 + 7)]
      : [0.18 + 0.22 * rnd(i * 19 + 3), 0.85 + 0.09 * rnd(i * 23 + 7)];

    const steps = new Uint8Array(N);
    for (let rank = 0; rank < N; rank++) {
      const f = rank / Math.max(1, N - 1);
      let step = K - 1;
      for (let s = 0; s < cuts.length; s++) {
        if (f <= cuts[s]) { step = s; break; }
      }
      steps[order[rank]] = step;
    }

    if (Object.keys(planCache).length > 120) planCache = {};
    return (planCache[key] = { K, steps });
  }

  /* Hitung posisi foto di canvas.
     fit  : foto utuh di tengah, sisanya bar hitam (seperti video referensi)
     fill : foto di-crop sampai memenuhi frame
     z    : zoom (>=1) untuk efek slow zoom, selalu dari tengah foto */
  function place(im, W, H, z) {
    const iw = im.width, ih = im.height;
    if (S.fit === 'fill') {
      const r = W / H, ir = iw / ih;
      let sw, sh;
      if (ir > r) { sh = ih; sw = sh * r; } else { sw = iw; sh = sw / r; }
      sw /= z; sh /= z;
      return { sx: (iw - sw) / 2, sy: (ih - sh) / 2, sw, sh, dx: 0, dy: 0, dw: W, dh: H };
    }
    const k = Math.min(W / iw, H / ih);
    const dw = Math.round(iw * k), dh = Math.round(ih * k);
    const sw = iw / z, sh = ih / z;
    return { sx: (iw - sw) / 2, sy: (ih - sh) / 2, sw, sh, dx: Math.round((W - dw) / 2), dy: Math.round((H - dh) / 2), dw, dh };
  }
  const drawPlaced = (src, R) => ctx.drawImage(src, R.sx, R.sy, R.sw, R.sh, R.dx, R.dy, R.dw, R.dh);

  GV.list = () => S.photos;
  GV.total = () => {
    const n = GV.list().length, L = S.hold + S.trans;
    return n ? (n - 1) * L + S.hold : 0;
  };

  /* efek pasca-proses: grain 256x256 berulang + canvas blur ringan untuk dreamy */
  let grainPat = null, bloomA = null, bloomB = null;
  function getGrain() {
    if (grainPat) return grainPat;
    const c = document.createElement('canvas'); c.width = 256; c.height = 256;
    const x = c.getContext('2d'), img = x.createImageData(256, 256), d = img.data;
    for (let k = 0; k < 256 * 256; k++) {
      const n = (rnd(k * 97 + 13) - .5) * 96 + (rnd(((k >> 1) * 53 + 7)) - .5) * 28;
      const v = clamp(Math.round(128 + n), 0, 255);
      const o = k * 4;
      d[o] = d[o + 1] = d[o + 2] = v; d[o + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    return (grainPat = ctx.createPattern(c, 'repeat'));
  }

  function applyToneEffects(W, H, RA, RB) {
    if (!S.fxMono && !S.fxWarm && !S.fxFade && !S.fxDreamy && !S.fxVig) return;
    const amt = S.fxAmt / 100;
    const ux0 = RB ? Math.min(RA.dx, RB.dx) : RA.dx;
    const uy0 = RB ? Math.min(RA.dy, RB.dy) : RA.dy;
    const ux1 = RB ? Math.max(RA.dx + RA.dw, RB.dx + RB.dw) : RA.dx + RA.dw;
    const uy1 = RB ? Math.max(RA.dy + RA.dh, RB.dy + RB.dh) : RA.dy + RA.dh;
    const uw = ux1 - ux0, uh = uy1 - uy0;

    ctx.save();
    ctx.beginPath();
    ctx.rect(RA.dx, RA.dy, RA.dw, RA.dh);
    if (RB) ctx.rect(RB.dx, RB.dy, RB.dw, RB.dh);
    ctx.clip();

    if (S.fxDreamy) {
      if (!bloomA) { bloomA = document.createElement('canvas'); bloomB = document.createElement('canvas'); }
      const bw = Math.min(220, Math.max(96, Math.round(W / 6)));
      const bh = Math.max(54, Math.round(bw * H / W));
      if (bloomA.width !== bw || bloomA.height !== bh) {
        bloomA.width = bw; bloomA.height = bh;
        bloomB.width = Math.max(48, Math.round(bw / 2)); bloomB.height = Math.max(27, Math.round(bh / 2));
      }
      const ax = bloomA.getContext('2d'), bx = bloomB.getContext('2d');
      ax.clearRect(0, 0, bw, bh);
      if ('filter' in ax) {
        ax.filter = 'blur(6px) brightness(1.08) saturate(1.12)';
        ax.drawImage(cv, 0, 0, bw, bh);
        ax.filter = 'none';
      } else {
        bx.drawImage(cv, 0, 0, bloomB.width, bloomB.height);
        ax.drawImage(bloomB, 0, 0, bw, bh);
      }
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = .42 * amt;
      ctx.drawImage(bloomA, 0, 0, W, H);
      ctx.globalAlpha = 1;
    }

    if (S.fxWarm) {
      ctx.globalCompositeOperation = 'soft-light';
      ctx.fillStyle = `rgba(255,176,90,${.44 * amt})`;
      ctx.fillRect(ux0, uy0, uw, uh);
      ctx.globalCompositeOperation = 'screen';
      ctx.fillStyle = `rgba(48,22,4,${.24 * amt})`;
      ctx.fillRect(ux0, uy0, uw, uh);
    }

    if (S.fxFade) {
      ctx.globalCompositeOperation = 'lighten';
      ctx.fillStyle = `rgba(34,32,38,${.85 * amt})`;
      ctx.fillRect(ux0, uy0, uw, uh);
      ctx.globalCompositeOperation = 'screen';
      ctx.fillStyle = `rgba(245,242,235,${.08 * amt})`;
      ctx.fillRect(ux0, uy0, uw, uh);
    }

    if (S.fxMono) {
      ctx.globalCompositeOperation = 'saturation';
      ctx.fillStyle = '#000';
      ctx.fillRect(ux0, uy0, uw, uh);
    }

    if (S.fxVig) {
      ctx.globalCompositeOperation = 'source-over';
      const cx = ux0 + uw / 2, cy = uy0 + uh / 2;
      const g = ctx.createRadialGradient(cx, cy, Math.min(uw, uh) * .28, cx, cy, Math.hypot(uw, uh) * .54);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, `rgba(0,0,0,${.74 * amt})`);
      ctx.fillStyle = g;
      ctx.fillRect(ux0, uy0, uw, uh);
    }

    ctx.restore();
  }

  function applyGrain(t, RA, RB) {
    if (!S.fxGrain) return;
    const amt = S.fxAmt / 100;
    const gf = Math.floor(t * 24);
    const ox = Math.floor(rnd(gf * 37 + 1) * 256), oy = Math.floor(rnd(gf * 53 + 2) * 256);
    const ux0 = RB ? Math.min(RA.dx, RB.dx) : RA.dx;
    const uy0 = RB ? Math.min(RA.dy, RB.dy) : RA.dy;
    const ux1 = RB ? Math.max(RA.dx + RA.dw, RB.dx + RB.dw) : RA.dx + RA.dw;
    const uy1 = RB ? Math.max(RA.dy + RA.dh, RB.dy + RB.dh) : RA.dy + RA.dh;
    ctx.save();
    ctx.beginPath();
    ctx.rect(RA.dx, RA.dy, RA.dw, RA.dh);
    if (RB) ctx.rect(RB.dx, RB.dy, RB.dw, RB.dh);
    ctx.clip();
    ctx.globalCompositeOperation = 'overlay';
    ctx.globalAlpha = .55 * amt;
    ctx.translate(ox, oy);
    ctx.fillStyle = getGrain();
    ctx.fillRect(ux0 - ox, uy0 - oy, ux1 - ux0 + 256, uy1 - uy0 + 256);
    ctx.restore();
  }

  /* gambar bagian sel dari foto src sesuai penempatan R, dengan opsional geser horizontal */
  function drawCellImg(src, R, x0, y0, x1, y1, dxShift = 0) {
    const rdx = R.dx + dxShift;
    const a = Math.max(x0, rdx), b = Math.max(y0, R.dy), c = Math.min(x1, rdx + R.dw), d = Math.min(y1, R.dy + R.dh);
    const has = c > a && d > b;
    if (!has || a > x0 || b > y0 || c < x1 || d < y1) {
      ctx.fillStyle = '#000';
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    }
    if (!has) return;
    const fx = R.sw / R.dw, fy = R.sh / R.dh;
    ctx.drawImage(src, R.sx + (a - rdx) * fx, R.sy + (b - R.dy) * fy, (c - a) * fx, (d - b) * fy, a, b, c - a, d - b);
  }

  /* gambar efek shutter scanline horizontal saat sel berpindah dari A ke B (u: 0..1) */
  function drawShutterCell(A, RA, B, RB, x0, y0, x1, y1, u, tc, r, i, s, W) {
    const cw = x1 - x0, ch = y1 - y0;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y0, cw, ch);
    ctx.clip();

    if (u < 0.45) {
      const k = u / 0.45;
      const shift = (rnd(i * 43 + r * 19 + s * 7) - .5) * 10;
      drawCellImg(A.src, RA, x0, y0, x1, y1, 0);
      ctx.globalAlpha = .35;
      drawCellImg(A.src, RA, x0, y0, x1, y1, shift);
      ctx.globalAlpha = 1;
      ctx.fillStyle = `rgba(0,0,0,${.18 + .18 * k})`;
      ctx.fillRect(x0, y0, cw, ch);
      const bh = ch * (.22 + .24 * k);
      const by = y0 + ch * .48;
      ctx.fillStyle = tc || 'rgba(0,0,0,.62)';
      ctx.fillRect(x0, by, cw, bh);
    } else {
      const v = (u - 0.45) / 0.55;
      const smear = (rnd(i * 61 + r * 23 + s * 11) - .5) * 14;
      drawCellImg(A.src, RA, x0, y0, x1, y1, -smear);
      ctx.globalAlpha = .45;
      drawCellImg(A.src, RA, x0, y0, x1, y1, smear);
      ctx.globalAlpha = 1;
      ctx.fillStyle = 'rgba(0,0,0,.52)';
      ctx.fillRect(x0, y0, cw, ch);

      const bh = ch * (.28 + .72 * v);
      const by = y0 + ch * (.55 - .55 * v);
      const bShift = (rnd(i * 89 + r * 31 + s * 13) - .5) * W * .02 * (1 - v);
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, by, cw, bh);
      ctx.clip();
      if (tc && v < .65) {
        ctx.fillStyle = tc;
        ctx.fillRect(x0, by, cw, bh);
      } else {
        drawCellImg(B.src, RB, x0, y0, x1, y1, bShift);
      }
      ctx.restore();
    }
    ctx.restore();
  }

  const mixOrder = ['random', 'sweep', 'center', 'outer', 'columns'];

  GV.frame = function (t) {
    const P = GV.list(), n = P.length, W = cv.width, H = cv.height;
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
    if (!n) return;

    const L = S.hold + S.trans;
    const i = clamp(Math.floor(t / L), 0, n - 1), loc = Math.max(0, t - i * L);
    const inTrans = i < n - 1 && loc >= S.hold;
    const p = inTrans ? clamp((loc - S.hold) / S.trans) : 0;

    /* foto sekarang (dengan slow zoom opsional) */
    const A = P[i], RA = place(A.src, W, H, 1 + S.kb / 100 * clamp(loc / L));
    drawPlaced(A.src, RA);

    /* grid: sel persegi */
    const cols = S.cells, cw = W / cols, rows = Math.max(1, Math.round(H / cw)), ch = H / rows;
    const st = S.style === 'mix' ? mixOrder[i % mixOrder.length] : S.style;

    let RB = null;
    if (inTrans) {
      const B = P[i + 1], plan = getPlan(i, cols, rows, st);
      const K = plan.K;
      const shutterDur = Math.min(.085, S.trans * .18);
      const sh = shutterDur / S.trans;
      const tc = S.tint === 'lime' ? 'rgb(216,248,94)' : S.tint === 'ink' ? 'rgb(33,33,39)' : null;
      RB = place(B.src, W, H, 1);

      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const s = plan.steps[r * cols + c];
        const pStart = (s / (K - 1)) * (1 - sh);
        if (p < pStart) continue;
        const x0 = Math.floor(c * cw), x1 = Math.floor((c + 1) * cw), y0 = Math.floor(r * ch), y1 = Math.floor((r + 1) * ch);
        const pEnd = pStart + sh;
        if (p >= pEnd) {
          drawCellImg(B.src, RB, x0, y0, x1, y1, 0);
        } else {
          const u = clamp((p - pStart) / sh);
          drawShutterCell(A, RA, B, RB, x0, y0, x1, y1, u, tc, r, i, s, W);
        }
      }
    }

    applyToneEffects(W, H, RA, RB);

    /* garis grid, hanya di area foto (dan area foto berikutnya saat transisi) */
    if (S.lines) {
      const lw = Math.max(1, Math.round(Math.min(W, H) / 720));
      ctx.save();
      ctx.beginPath();
      ctx.rect(RA.dx, RA.dy, RA.dw, RA.dh);
      if (RB) ctx.rect(RB.dx, RB.dy, RB.dw, RB.dh);
      ctx.clip();
      ctx.fillStyle = GV.colors.lineRGBA[S.lc];
      for (let c = 1; c < cols; c++) ctx.fillRect(Math.round(c * cw), 0, lw, H);
      for (let r = 1; r < rows; r++) ctx.fillRect(0, Math.round(r * ch), W, lw);
      ctx.restore();
    }

    applyGrain(t, RA, RB);

    /* teks kiri / kanan */
    if (S.tl || S.tr) {
      const fs = Math.round(Math.min(W, H) * S.tsize / 100);
      const y = S.tpos === 'top' ? H * .06 + fs : S.tpos === 'mid' ? H * .5 + fs * .35 : H * .94;
      ctx.font = `500 ${fs}px "Inter",system-ui,sans-serif`;
      ctx.fillStyle = 'rgba(255,255,255,.93)';
      ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = fs * .4;
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';  ctx.fillText(S.tl, W * .06, y);
      ctx.textAlign = 'right'; ctx.fillText(S.tr, W * .94, y);
      ctx.shadowBlur = 0;
    }
  };
})();

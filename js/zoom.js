/* zoom.js : Photo Zoom® Studio — recursive photo-in-photo zoom-out engine & exporter */
(function () {
  'use strict';

  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const mm = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');

  function rnd(a) {
    a = Math.imul(a ^ (a >>> 15), a | 1);
    a ^= a + Math.imul(a ^ (a >>> 7), a | 61);
    return ((a ^ (a >>> 14)) >>> 0) / 4294967296;
  }

  const S = {
    photos: [],       // [{ src: canvas, thumb: dataURL, ix: null, iy: null }]
    sel: -1,
    aspect: '3:2',
    q: 720,
    fps: 24,
    mode: 'stepped',  // 'stepped' | 'smooth'
    steps: 7,
    hold: .25,
    trans: .85,
    inset: 24,        // % of parent dimensions
    posMode: 'auto',  // 'auto' | 'center' | 'custom'
    frame: 'shadow',  // 'shadow' | 'border' | 'none'
    fxDust: false, fxGrain: false, fxDreamy: false, fxWarm: false, fxVig: false, fxAmt: 65,
    tag: '', tsize: 3,
    vol: 80,
    t: 0, playing: false, busy: false
  };

  const AUTO_POS = [
    [.50, .72],
    [.76, .24],
    [.24, .26],
    [.50, .50],
    [.75, .74],
    [.25, .72]
  ];

  const cv = $('#cv'), ctx = cv.getContext('2d');
  window.PZ = { state: S, cv, ctx };

  function dims() {
    const [a, b] = S.aspect.split(':').map(Number), q = S.q;
    let W = q, H = q;
    if (a < b) H = q * b / a;
    else if (a > b) W = q * a / b;
    return [Math.round(W / 2) * 2, Math.round(H / 2) * 2];
  }

  function total() {
    const n = S.photos.length, L = S.hold + S.trans;
    return n ? (n - 1) * L + S.hold : 0;
  }

  function getInset(idx) {
    const s = clamp(S.inset / 100, .1, .5);
    const p = S.photos[idx];
    let ix = .5, iy = .5;
    if (S.posMode === 'custom' && p && p.ix != null && p.iy != null) {
      ix = p.ix; iy = p.iy;
    } else if (S.posMode === 'auto') {
      const a = AUTO_POS[idx % AUTO_POS.length];
      ix = a[0]; iy = a[1];
    }
    return {
      s,
      ix: clamp(ix, s / 2 + .02, 1 - s / 2 - .02),
      iy: clamp(iy, s / 2 + .02, 1 - s / 2 - .02)
    };
  }

  function drawCover(im, dx, dy, dw, dh) {
    const iw = im.width, ih = im.height;
    const r = dw / dh, ir = iw / ih;
    let sx = 0, sy = 0, sw = iw, sh = ih;
    if (ir > r) { sw = ih * r; sx = (iw - sw) / 2; }
    else { sh = iw / r; sy = (ih - sh) / 2; }
    ctx.drawImage(im, sx, sy, sw, sh, dx, dy, dw, dh);
  }

  /* Effects: Dust, Dreamy, Warm, Vignette, Grain */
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

  const dustSpecs = Array.from({ length: 85 }, (_, idx) => ({
    x: rnd(idx * 31 + 3),
    y: rnd(idx * 67 + 9),
    r: .7 + Math.pow(rnd(idx * 101 + 17), 2) * 3.4,
    a: .18 + rnd(idx * 149 + 23) * .55,
    vx: (rnd(idx * 193 + 5) - .5) * .04,
    vy: -.015 - rnd(idx * 227 + 11) * .045,
    warm: rnd(idx * 271 + 19) > .78
  }));

  function applyEffects(t, W, H) {
    const amt = S.fxAmt / 100;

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
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = .4 * amt;
      ctx.drawImage(bloomA, 0, 0, W, H);
      ctx.restore();
    }

    if (S.fxWarm) {
      ctx.save();
      ctx.globalCompositeOperation = 'soft-light';
      ctx.fillStyle = `rgba(255,176,90,${.42 * amt})`;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }

    if (S.fxDust) {
      ctx.save();
      const scale = Math.min(W, H) / 720;
      for (let i = 0; i < dustSpecs.length; i++) {
        const d = dustSpecs[i];
        const px = (((d.x + d.vx * t) % 1) + 1) % 1 * W;
        const py = (((d.y + d.vy * t) % 1) + 1) % 1 * H;
        ctx.beginPath();
        ctx.arc(px, py, d.r * scale, 0, Math.PI * 2);
        ctx.fillStyle = d.warm
          ? `rgba(255,214,155,${d.a * amt})`
          : `rgba(255,255,255,${d.a * amt})`;
        ctx.fill();
      }
      ctx.restore();
    }

    if (S.fxVig) {
      const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * .28, W / 2, H / 2, Math.hypot(W, H) * .55);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, `rgba(0,0,0,${.74 * amt})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }

    if (S.fxGrain) {
      const gf = Math.floor(t * 24);
      const ox = Math.floor(rnd(gf * 37 + 1) * 256), oy = Math.floor(rnd(gf * 53 + 2) * 256);
      ctx.save();
      ctx.globalCompositeOperation = 'overlay';
      ctx.globalAlpha = .5 * amt;
      ctx.translate(ox, oy);
      ctx.fillStyle = getGrain();
      ctx.fillRect(-ox, -oy, W + 256, H + 256);
      ctx.restore();
    }
  }

  let activeTarget = null; // { childIdx, px, py, pw, ph, cx, cy, cw, ch }
  let draggingInset = false;

  function frame(t) {
    const P = S.photos, n = P.length, W = cv.width, H = cv.height;
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
    activeTarget = null;
    if (!n) return;

    const L = S.hold + S.trans;
    const k = clamp(Math.floor(t / L), 0, n - 1);
    const loc = Math.max(0, t - k * L);
    let q = 0;
    if (k < n - 1 && loc >= S.hold) {
      const p = clamp((loc - S.hold) / S.trans);
      if (S.mode === 'stepped') {
        const st = Math.min(S.steps - 1, Math.floor(p * S.steps));
        q = (st + 1) / S.steps;
      } else {
        q = p;
      }
    }

    const ease = x => x < .5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
    const e = q * .4 + ease(q) * .6;

    let xp = 0, yp = 0, wp = W, hp = H, innerStart = k - 1;
    if (q > 0 && k < n - 1) {
      const ins = getInset(k);
      const S_next = Math.pow(1 / ins.s, 1 - e);
      wp = W * S_next;
      hp = H * S_next;
      const tA = (S_next - 1) / (1 / ins.s - 1);
      xp = -W * (ins.ix / ins.s - .5) * tA;
      yp = -H * (ins.iy / ins.s - .5) * tA;
      drawCover(P[k + 1].src, xp, yp, wp, hp);
      innerStart = k;
    } else {
      drawCover(P[k].src, 0, 0, W, H);
      innerStart = k - 1;
    }

    const minJ = Math.max(0, innerStart - 3);
    for (let j = innerStart; j >= minJ; j--) {
      const ins = getInset(j);
      const cw = wp * ins.s, ch = hp * ins.s;
      const cx = xp + wp * (ins.ix - ins.s / 2);
      const cy = yp + hp * (ins.iy - ins.s / 2);

      if (j === innerStart) {
        activeTarget = { childIdx: j, px: xp, py: yp, pw: wp, ph: hp, cx, cy, cw, ch };
      }

      ctx.save();
      if (S.frame === 'shadow') {
        ctx.shadowColor = 'rgba(0,0,0,.55)';
        ctx.shadowBlur = Math.max(4, cw * .08);
        ctx.shadowOffsetY = Math.max(2, cw * .02);
      }
      drawCover(P[j].src, cx, cy, cw, ch);
      ctx.restore();

      if (S.frame === 'border') {
        ctx.strokeStyle = 'rgba(255,255,255,.92)';
        ctx.lineWidth = Math.max(1.5, cw * .014);
        ctx.strokeRect(cx, cy, cw, ch);
      }

      xp = cx; yp = cy; wp = cw; hp = ch;
    }

    applyEffects(t, W, H);

    if (S.tag) {
      const fs = Math.round(Math.min(W, H) * S.tsize / 100);
      ctx.font = `500 ${fs}px "Inter",system-ui,sans-serif`;
      ctx.fillStyle = 'rgba(255,255,255,.88)';
      ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = fs * .4;
      ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
      ctx.fillText(S.tag, W / 2, H - Math.max(12, H * .03));
      ctx.shadowBlur = 0;
    }

    if (draggingInset && activeTarget) {
      ctx.save();
      ctx.strokeStyle = '#D8F85E';
      ctx.lineWidth = Math.max(2, W / 450);
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(activeTarget.cx, activeTarget.cy, activeTarget.cw, activeTarget.ch);
      ctx.restore();
    }
  }
  window.PZ.frame = frame;

  /* Audio soundtrack */
  const au = new Audio();
  let AC, dest, gain;
  function readyAudio() {
    if (!AC) {
      AC = new (window.AudioContext || window.webkitAudioContext)();
      dest = AC.createMediaStreamDestination();
      gain = AC.createGain();
      const src = AC.createMediaElementSource(au);
      src.connect(gain); gain.connect(dest); gain.connect(AC.destination);
    }
    if (AC.state === 'suspended') AC.resume();
  }
  const audio = {
    has: () => !!au.src,
    start(t) {
      if (!au.src) return;
      readyAudio();
      try { au.currentTime = Math.min(t, (au.duration || t + 1) - .05); } catch (_) {}
      gain.gain.value = S.vol / 100;
      au.play().catch(() => {});
    },
    fade(t) { if (au.src && gain) gain.gain.value = S.vol / 100 * clamp((total() - t) / 1); },
    pause() { au.pause(); },
    track() { readyAudio(); return dest.stream.getAudioTracks()[0] || null; }
  };

  /* Playback & timeline */
  let raf = 0, t0 = 0;
  function setT(t) {
    S.t = t; frame(t);
    const T = total();
    $('#scrub').value = T ? t / T * 1000 : 0;
    $('#time').textContent = mm(t) + ' / ' + mm(T);
  }
  function pause() {
    S.playing = false; cancelAnimationFrame(raf); audio.pause();
    $('#play').textContent = '▶'; $('#play').setAttribute('aria-label', 'Play');
  }
  function play() {
    if (S.playing || S.busy || S.photos.length < 2) return;
    if (S.t >= total() - .05) S.t = 0;
    S.playing = true;
    t0 = performance.now() - S.t * 1000;
    audio.start(S.t);
    $('#play').textContent = '❚❚'; $('#play').setAttribute('aria-label', 'Pause');
    const tick = now => {
      if (!S.playing) return;
      let t = Math.max(0, (now - t0) / 1000);
      if (t >= total()) { t = 0; t0 = now; audio.start(0); }
      setT(t); audio.fade(t);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }
  window.PZ.setT = setT;

  $('#play').onclick = () => S.playing ? pause() : play();
  $('#scrub').oninput = e => {
    const t = e.target.value / 1000 * total();
    t0 = performance.now() - t * 1000;
    setT(t);
    if (S.playing) audio.start(t);
  };
  addEventListener('keydown', e => {
    if (e.code === 'Space' && !/INPUT|TEXTAREA|BUTTON|LABEL/.test(e.target.tagName)) {
      e.preventDefault(); $('#play').click();
    }
  });
  $('#frame').onclick = () => cv.toBlob(b => b && download(b, 'photo-zoom-frame.png'), 'image/png');

  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  /* Interactive drag on canvas to place inset photo */
  function updateDragFromEvent(e) {
    if (!activeTarget) return;
    const rect = cv.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width * cv.width;
    const y = (e.clientY - rect.top) / rect.height * cv.height;
    const s = S.inset / 100;
    const p = S.photos[activeTarget.childIdx];
    if (!p) return;
    p.ix = clamp((x - activeTarget.px) / activeTarget.pw, s / 2 + .02, 1 - s / 2 - .02);
    p.iy = clamp((y - activeTarget.py) / activeTarget.ph, s / 2 + .02, 1 - s / 2 - .02);
    if (S.posMode !== 'custom') { S.posMode = 'custom'; sync(); }
    frame(S.t);
  }
  cv.addEventListener('pointerdown', e => {
    if (S.playing || S.busy || !activeTarget) return;
    draggingInset = true;
    cv.setPointerCapture(e.pointerId);
    updateDragFromEvent(e);
  });
  cv.addEventListener('pointermove', e => {
    if (!draggingInset) return;
    updateDragFromEvent(e);
  });
  const endDrag = () => {
    if (!draggingInset) return;
    draggingInset = false;
    frame(S.t);
  };
  cv.addEventListener('pointerup', endDrag);
  cv.addEventListener('pointercancel', endDrag);

  /* Photos upload & filmstrip */
  const MAX = 1800;
  async function decode(f) {
    try { return await createImageBitmap(f, { imageOrientation: 'from-image' }); }
    catch (_) {
      return new Promise((res, rej) => {
        const u = URL.createObjectURL(f), im = new Image();
        im.onload = () => { URL.revokeObjectURL(u); res(im); };
        im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('decode failed')); };
        im.src = u;
      });
    }
  }
  async function addFiles(files) {
    for (const f of files) {
      if (!f.type.startsWith('image/')) continue;
      try {
        const b = await decode(f);
        const w = b.width || b.naturalWidth, h = b.height || b.naturalHeight;
        const k = Math.min(1, MAX / Math.max(w, h));
        const c = document.createElement('canvas');
        c.width = Math.round(w * k); c.height = Math.round(h * k);
        c.getContext('2d').drawImage(b, 0, 0, c.width, c.height);
        if (b.close) b.close();
        const t = document.createElement('canvas'), tk = 160 / Math.max(c.width, c.height);
        t.width = Math.round(c.width * tk); t.height = Math.round(c.height * tk);
        t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
        S.photos.push({ src: c, thumb: t.toDataURL('image/jpeg', .7), ix: null, iy: null });
      } catch (_) {
        $('#msg').textContent = 'One photo could not be read: ' + f.name;
      }
    }
    refresh();
  }
  window.PZ.addFiles = addFiles;

  function renderFilm() {
    const box = $('#film'); box.innerHTML = '';
    S.photos.forEach((p, i) => {
      const d = document.createElement('div');
      d.className = 'th' + (S.sel === i ? ' sel' : '');
      d.draggable = true; d.tabIndex = 0;
      d.setAttribute('role', 'button');
      d.setAttribute('aria-label', 'Photo ' + (i + 1) + ', click to preview or drag to reorder');
      d.innerHTML = '<img alt=""><i>' + (i + 1) + '</i><span class="x" aria-label="Remove">×</span>';
      d.querySelector('img').src = p.thumb;

      d.querySelector('.x').onclick = e => { e.stopPropagation(); S.photos.splice(i, 1); S.sel = -1; refresh(); };
      d.onclick = () => {
        S.sel = i;
        const L = S.hold + S.trans;
        const targetT = i < S.photos.length - 1 ? (i + 1) * L : i * L;
        setT(clamp(targetT, 0, total()));
        renderFilm();
      };
      d.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); d.click(); } };
      d.ondragstart = e => { e.dataTransfer.setData('text/plain', String(i)); e.dataTransfer.effectAllowed = 'move'; };
      d.ondragover = e => { e.preventDefault(); d.classList.add('ov'); };
      d.ondragleave = () => d.classList.remove('ov');
      d.ondrop = e => {
        e.preventDefault(); e.stopPropagation();
        const from = +e.dataTransfer.getData('text/plain');
        if (isNaN(from) || from === i) return renderFilm();
        const [m] = S.photos.splice(from, 1); S.photos.splice(i, 0, m);
        S.sel = -1; refresh();
      };
      box.appendChild(d);
    });
    const add = document.createElement('button');
    add.className = 'th add'; add.textContent = '+'; add.setAttribute('aria-label', 'Add photos');
    add.onclick = () => $('#file').click();
    box.appendChild(add);
  }

  $('#shuf').onclick = () => {
    for (let i = S.photos.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [S.photos[i], S.photos[j]] = [S.photos[j], S.photos[i]];
    }
    refresh();
  };
  $('#rev').onclick = () => { S.photos.reverse(); refresh(); };

  let armed = 0;
  $('#clr').onclick = e => {
    if (!armed) {
      armed = 1; e.target.textContent = 'Sure?';
      setTimeout(() => { armed = 0; e.target.textContent = 'Clear'; }, 2200);
    } else {
      armed = 0; e.target.textContent = 'Clear';
      pause(); S.photos = []; S.sel = -1; S.t = 0; refresh();
    }
  };

  $('#resetPos').onclick = () => {
    S.photos.forEach(p => { p.ix = null; p.iy = null; });
    S.posMode = 'auto';
    sync(); refresh();
  };

  $('#pick').onclick = () => $('#file').click();
  $('#file').onchange = e => { addFiles([...e.target.files]); e.target.value = ''; };

  const stage = $('#stage');
  ['dragenter', 'dragover'].forEach(v => stage.addEventListener(v, e => { e.preventDefault(); stage.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(v => stage.addEventListener(v, () => stage.classList.remove('over')));
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop', e => {
    if (e.dataTransfer.files.length) { e.preventDefault(); addFiles([...e.dataTransfer.files]); }
  });

  $('#aud').onchange = e => {
    const f = e.target.files[0]; if (!f) return;
    if (au.src) URL.revokeObjectURL(au.src);
    au.src = URL.createObjectURL(f);
    $('#aname').textContent = f.name;
    $('#auddel').hidden = false;
    e.target.value = '';
  };
  $('#auddel').onclick = () => {
    au.pause(); URL.revokeObjectURL(au.src); au.removeAttribute('src'); au.load();
    $('#aname').textContent = 'No audio. Fades out at the end.';
    $('#auddel').hidden = true;
  };
  $('label.fb').onkeydown = e => { if (e.key === 'Enter') $('#aud').click(); };

  /* Sync UI <-> State */
  function sync() {
    $$('[data-k]').forEach(el => {
      const k = el.dataset.k;
      if (el.tagName === 'INPUT') {
        if (el.type === 'checkbox') el.checked = !!S[k];
        else if (el !== document.activeElement || el.type === 'range') el.value = S[k];
      } else {
        el.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(S[k]) === b.dataset.v));
      }
    });
    $$('[data-t]').forEach(b => b.setAttribute('aria-pressed', !!S[b.dataset.t]));
    $$('[data-o]').forEach(b => {
      b.textContent = (+S[b.dataset.o]).toFixed(+(b.dataset.d || 0)) + (b.dataset.u || '');
    });
    $('#stepsRow').style.display = S.mode === 'stepped' ? 'grid' : 'none';
  }

  function refresh() {
    const [W, H] = dims();
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const n = S.photos.length, ok = n >= 2 && !S.busy;
    $('#empty').hidden = n > 0;
    cv.style.visibility = n ? 'visible' : 'hidden';
    renderFilm();
    $('#count').textContent = n ? '— ' + n + (n === 1 ? ' photo' : ' photos') : '';
    ['#play', '#scrub', '#make'].forEach(s => $(s).disabled = !ok);
    $('#frame').disabled = !n;
    ['#shuf', '#rev', '#clr'].forEach(s => $(s).disabled = !n || S.busy);
    S.t = clamp(S.t, 0, total());
    setT(S.t);
  }

  $$('[data-k]').forEach(el => {
    const k = el.dataset.k;
    if (el.tagName === 'INPUT') {
      el.addEventListener('input', () => {
        S[k] = el.type === 'checkbox' ? el.checked : el.type === 'range' ? +el.value : el.value;
        sync(); refresh();
      });
    } else {
      el.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        S[k] = el.dataset.num != null ? +b.dataset.v : b.dataset.v;
        sync(); refresh();
      });
    }
  });
  $$('[data-t]').forEach(b => b.onclick = () => {
    S[b.dataset.t] = !S[b.dataset.t];
    sync(); refresh();
  });

  /* Export video via MediaRecorder */
  let out = null, videoURL = null;
  function setBusy(b) {
    S.busy = b;
    $('#ws').classList.toggle('busy', b);
    refresh();
  }
  async function create() {
    pause();
    $('#result').style.display = 'none';
    $('#msg').textContent = 'Preparing…';

    const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    const mime = window.MediaRecorder && cv.captureStream && types.find(t => MediaRecorder.isTypeSupported(t));
    if (!mime) { $('#msg').textContent = 'This browser can’t record video. Try the latest Chrome, Edge or Safari.'; return; }

    setBusy(true);
    const bar = $('#bar'), fill = $('#fill'), T = total();
    bar.style.display = 'block'; fill.style.width = '0';

    const stream = cv.captureStream(S.fps);
    if (audio.has()) { const tr = audio.track(); if (tr) stream.addTrack(tr); }

    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: S.q >= 1080 ? 14e6 : 8e6 });
    const chunks = [];
    let hidden = false;
    const onVis = () => { if (document.hidden) hidden = true; };
    document.addEventListener('visibilitychange', onVis);

    const finish = () => {
      document.removeEventListener('visibilitychange', onVis);
      bar.style.display = 'none';
      setBusy(false);
    };

    rec.ondataavailable = e => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      audio.pause();
      const ext = mime.includes('mp4') ? 'mp4' : 'webm';
      const blob = new Blob(chunks, { type: mime.split(';')[0] });
      out = { blob, ext };
      if (videoURL) URL.revokeObjectURL(videoURL);
      videoURL = URL.createObjectURL(blob);
      $('#vid').src = videoURL;
      $('#result').style.display = 'grid';
      $('#save').textContent = 'Save video (.' + ext + ')';
      $('#msg').textContent = 'Done. Your video is ready.';
      finish();
      $('#result').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      setT(0);
    };

    rec.start(250);
    audio.start(0);
    let s0 = null;

    const tick = now => {
      try {
        if (hidden) {
          rec.onstop = null; try { rec.stop(); } catch (_) {}
          audio.pause(); finish();
          $('#msg').textContent = 'Stopped: the tab was hidden. Keep this tab in front while the video is being created.';
          return;
        }
        if (s0 === null) s0 = now;
        const t = Math.max(0, (now - s0) / 1000);
        if (t >= T) { frame(T); fill.style.width = '100%'; setTimeout(() => rec.stop(), 250); return; }
        frame(t); audio.fade(t);
        fill.style.width = t / T * 100 + '%';
        $('#msg').textContent = 'Creating video… ' + Math.round(t / T * 100) + '% (keep this tab open)';
        requestAnimationFrame(tick);
      } catch (e) {
        console.error(e);
        rec.onstop = null; try { rec.stop(); } catch (_) {}
        audio.pause(); finish();
        $('#msg').textContent = 'Stopped: ' + (e && e.message || e);
      }
    };
    requestAnimationFrame(tick);
  }

  $('#make').onclick = () => create().catch(e => {
    console.error(e);
    $('#bar').style.display = 'none'; setBusy(false);
    $('#msg').textContent = 'Could not create the video: ' + (e && e.message || e);
  });
  $('#save').onclick = () => out && download(out.blob, 'photo-zoom.' + out.ext);

  sync();
  refresh();
})();

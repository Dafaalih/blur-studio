/* player.js : play / pause / scrub / waktu */
(function () {
  const S = GV.state, { $, mm } = GV;
  let raf = 0, t0 = 0;

  GV.setT = function (t) {
    S.t = t; GV.frame(t);
    const T = GV.total();
    $('#scrub').value = T ? t / T * 1000 : 0;
    $('#time').textContent = mm(t) + ' / ' + mm(T);
  };

  GV.play = function () {
    if (S.playing || S.busy || GV.list().length < 2) return;
    if (S.t >= GV.total() - .05) S.t = 0;
    S.playing = true;
    t0 = performance.now() - S.t * 1000;
    GV.audio.start(S.t);
    $('#play').textContent = '❚❚'; $('#play').setAttribute('aria-label', 'Pause');
    const tick = now => {
      if (!S.playing) return;
      let t = Math.max(0, (now - t0) / 1000);
      if (t >= GV.total()) { t = 0; t0 = now; GV.audio.start(0); }   // loop
      GV.setT(t); GV.audio.fade(t);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  };

  GV.pause = function () {
    S.playing = false; cancelAnimationFrame(raf); GV.audio.pause();
    $('#play').textContent = '▶'; $('#play').setAttribute('aria-label', 'Play');
  };

  $('#play').onclick = () => S.playing ? GV.pause() : GV.play();
  $('#scrub').oninput = e => {
    const t = e.target.value / 1000 * GV.total();
    t0 = performance.now() - t * 1000;
    GV.setT(t);
    if (S.playing) GV.audio.start(t);
  };
  addEventListener('keydown', e => {
    if (e.code === 'Space' && !/INPUT|TEXTAREA|BUTTON|LABEL/.test(e.target.tagName)) { e.preventDefault(); $('#play').click(); }
  });

  /* simpan frame sebagai PNG */
  $('#frame').onclick = () => GV.cv.toBlob(b => b && GV.download(b, 'grid-frame.png'), 'image/png');
})();

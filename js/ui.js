/* ui.js : sinkron kontrol <-> state, refresh tampilan, toggle efek */
(function () {
  const S = GV.state, { $, $$, clamp } = GV, cv = GV.cv;

  /* state -> tampilan kontrol */
  GV.sync = function () {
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
  };

  /* gambar ulang semua yang bergantung pada state */
  GV.refresh = function () {
    const [W, H] = GV.dims();
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const n = S.photos.length, ok = n >= 2 && !S.busy;
    $('#empty').hidden = n > 0;
    cv.style.visibility = n ? 'visible' : 'hidden';
    GV.renderFilm();
    $('#count').textContent = n ? '— ' + n + (n === 1 ? ' photo' : ' photos') : '';
    ['#play', '#scrub', '#make'].forEach(s => $(s).disabled = !ok);
    $('#frame').disabled = !n;
    ['#shuf', '#rev', '#clr'].forEach(s => $(s).disabled = !n || S.busy);
    S.t = clamp(S.t, 0, GV.total());
    GV.setT(S.t);
  };

  /* kontrol -> state */
  $$('[data-k]').forEach(el => {
    const k = el.dataset.k;
    if (el.tagName === 'INPUT') {
      el.addEventListener('input', () => {
        S[k] = el.type === 'checkbox' ? el.checked : el.type === 'range' ? +el.value : el.value;
        GV.sync(); GV.refresh();
      });
    } else {
      el.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        S[k] = el.dataset.num != null ? +b.dataset.v : b.dataset.v;
        GV.sync(); GV.refresh();
      });
    }
  });

  $$('[data-t]').forEach(b => b.onclick = () => {
    const k = b.dataset.t;
    S[k] = !S[k];
    GV.sync(); GV.refresh();
  });

  cv.addEventListener('contextlost', () => {
    $('#msg').textContent = 'The browser reset the canvas. Try 720p, fewer photos, or reload the page.';
  });
})();

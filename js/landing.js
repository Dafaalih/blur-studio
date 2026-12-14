/* ========== landing.js : madeatblur® scroll progress, pixel wipe, marquee, reveal ========== */
(function () {
  const rm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const $ = s => document.querySelector(s);

  requestAnimationFrame(() => document.body.classList.add('ready'));

  /* hero idle animation after staying 10s at the hero without scrolling/interacting */
  const h1 = $('.title');
  let idleTimer = null;
  function resetHeroIdle() {
    if (!h1) return;
    h1.classList.remove('idle');
    clearTimeout(idleTimer);
    if (rm || scrollY > 40) return;
    idleTimer = setTimeout(() => { if (scrollY <= 40) h1.classList.add('idle'); }, 10000);
  }
  if (!rm && h1) {
    addEventListener('scroll', resetHeroIdle, { passive: true });
    addEventListener('pointerdown', resetHeroIdle, { passive: true });
    addEventListener('keydown', resetHeroIdle);
    resetHeroIdle();
  }

  /* reveal on scroll */
  const io = new IntersectionObserver(
    es => es.forEach(x => { if (x.isIntersecting) { x.target.classList.add('in'); io.unobserve(x.target); } }),
    { threshold: .1 }
  );
  document.querySelectorAll('.rv').forEach(el => io.observe(el));

  /* marquee content */
  const mqEl = $('#mq');
  if (mqEl) {
    const items = ['Grid Video®', 'Stepped Scanline', 'Blob Tracker®', 'Constellation HUD', '100% Client-Side', 'Zero Uploads'];
    const row = items.map(t => `<span>${t}</span>`).join('');
    mqEl.innerHTML = row + row;
  }

  /* pixel-block mosaic wipe at bottom of dark hero */
  const hero = $('#hero'), heroInner = $('#hero-inner'), pxWrap = $('#px-wipe');
  let pxCells = [];
  function hash2d(r, c) {
    const n = Math.sin((r + 1) * 12.9898 + (c + 1) * 78.233) * 43758.5453;
    return n - Math.floor(n);
  }
  function buildPixels() {
    if (!pxWrap) return;
    const cols = innerWidth < 640 ? 12 : innerWidth < 1000 ? 18 : 26;
    const rows = 3;
    pxWrap.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
    pxWrap.innerHTML = '';
    pxCells = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const el = document.createElement('span');
        pxWrap.append(el);
        const rnd = hash2d(r, c);
        const rowBase = (rows - 1 - r) / (rows - 1);
        const accent = rnd > .7 ? '#D8F85E' : rnd > .46 ? '#2a2a34' : rnd > .24 ? '#e8e8e4' : '#ffffff';
        const flipAt = Math.min(.95, Math.max(.18, .18 + rowBase * .52 + rnd * .24));
        pxCells.push({ el, accent, flipAt, last: '' });
      }
    }
  }
  buildPixels();
  addEventListener('resize', buildPixels);

  const hd = $('header'), bar = $('.sbar');
  let ly = 0, v = 0, mx = 0;
  (function tick() {
    const y = scrollY, dy = y - ly;
    v += (dy - v) * .12;
    ly = y;

    if (bar) bar.style.transform = `scaleX(${y / Math.max(1, document.documentElement.scrollHeight - innerHeight)})`;
    if (hd && Math.abs(dy) > 2) hd.classList.toggle('hide', dy > 0 && y > 180);

    if (hero) {
      const hr = hero.getBoundingClientRect();
      const onDark = hr.bottom > 72;
      if (hd) hd.classList.toggle('on-dark', onDark);
      if (bar) bar.classList.toggle('on-dark', onDark);
      const sp = rm ? 0 : Math.min(1, Math.max(0, y / Math.max(1, hero.offsetHeight * .72)));
      if (heroInner && !rm) {
        heroInner.style.transform = `translate3d(0,${(sp * 54).toFixed(1)}px,0)`;
        heroInner.style.opacity = String(Math.max(0, 1 - sp * 1.25));
      }
      for (let i = 0; i < pxCells.length; i++) {
        const cell = pxCells[i];
        let bg = 'transparent';
        if (sp > .005) {
          if (sp >= cell.flipAt) bg = '#ffffff';
          else if (sp >= cell.flipAt - .17) bg = cell.accent;
        }
        if (cell.last !== bg) { cell.el.style.backgroundColor = bg; cell.last = bg; }
      }
    }

    if (mqEl && !rm) {
      const w = mqEl.scrollWidth / 2;
      mx -= .7 + Math.abs(v) * .4;
      if (mx < -w) mx += w;
      mqEl.style.transform = `translate3d(${mx}px,0,0)`;
    }
    requestAnimationFrame(tick);
  })();
})();

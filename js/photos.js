/* photos.js : upload foto, filmstrip, drag & drop, shuffle / reverse / clear */
(function () {
  const S = GV.state, { $ } = GV;
  const MAX = 1800;   // sisi terpanjang foto di memori (hemat RAM)

  /* decode foto. Fallback ke <img> kalau createImageBitmap gagal (mis. beberapa format di Safari) */
  async function decodeNative(f) {
    try { return await createImageBitmap(f, { imageOrientation: 'from-image' }); }
    catch (e) {
      return new Promise((res, rej) => {
        const u = URL.createObjectURL(f), im = new Image();
        im.onload = () => { URL.revokeObjectURL(u); res(im); };
        im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('decode failed')); };
        im.src = u;
      });
    }
  }

  /* HEIC/HEIF (foto iPhone): dikonversi ke JPEG di browser kalau browser tidak bisa baca sendiri */
  const isHeic = f => /image\/hei[cf]/i.test(f.type) || /\.(heic|heif)$/i.test(f.name);
  let heicLib = null;
  function loadHeic() {
    if (window.heic2any) return Promise.resolve(window.heic2any);
    if (heicLib) return heicLib;
    heicLib = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js';
      s.onload = () => res(window.heic2any);
      s.onerror = () => { heicLib = null; rej(new Error('heic library failed to load')); };
      document.head.appendChild(s);
    });
    return heicLib;
  }
  async function decode(f) {
    if (!isHeic(f)) return decodeNative(f);
    try { return await decodeNative(f); }
    catch (_) {
      const lib = await loadHeic();
      const out = await lib({ blob: f, toType: 'image/jpeg', quality: .92 });
      return decodeNative(Array.isArray(out) ? out[0] : out);
    }
  }

  async function addFiles(files) {
    for (const f of files) {
      if (!f.type.startsWith('image/') && !isHeic(f)) continue;
      try {
        if (isHeic(f)) $('#msg').textContent = 'Converting HEIC: ' + f.name + '…';
        const b = await decode(f);
        if (isHeic(f)) $('#msg').textContent = '';
        const w = b.width || b.naturalWidth, h = b.height || b.naturalHeight;
        const k = Math.min(1, MAX / Math.max(w, h));
        const c = document.createElement('canvas');
        c.width = Math.round(w * k); c.height = Math.round(h * k);
        c.getContext('2d').drawImage(b, 0, 0, c.width, c.height);
        if (b.close) b.close();
        const t = document.createElement('canvas'), tk = 160 / Math.max(c.width, c.height);
        t.width = Math.round(c.width * tk); t.height = Math.round(c.height * tk);
        t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
        S.photos.push({ src: c, thumb: t.toDataURL('image/jpeg', .7), mos: {} });
      } catch (e) {
        $('#msg').textContent = 'One photo could not be read: ' + f.name;
      }
    }
    GV.refresh();
  }
  GV.addFiles = addFiles;

  /* filmstrip: klik 2 thumbnail untuk tukar, atau drag */
  GV.renderFilm = function () {
    const box = $('#film'); box.innerHTML = '';
    S.photos.forEach((p, i) => {
      const d = document.createElement('div');
      d.className = 'th' + (S.sel === i ? ' sel' : '');
      d.draggable = true; d.tabIndex = 0;
      d.setAttribute('role', 'button');
      d.setAttribute('aria-label', 'Photo ' + (i + 1) + ', select to swap');
      d.innerHTML = '<img alt=""><i>' + (i + 1) + '</i><span class="x" aria-label="Remove">×</span>';
      d.querySelector('img').src = p.thumb;

      d.querySelector('.x').onclick = e => { e.stopPropagation(); S.photos.splice(i, 1); S.sel = -1; GV.refresh(); };
      d.onclick = () => {
        if (S.sel < 0) S.sel = i;
        else if (S.sel === i) S.sel = -1;
        else { [S.photos[S.sel], S.photos[i]] = [S.photos[i], S.photos[S.sel]]; S.sel = -1; GV.refresh(); return; }
        GV.renderFilm();
      };
      d.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); d.click(); } };
      d.ondragstart = e => { e.dataTransfer.setData('text/plain', String(i)); e.dataTransfer.effectAllowed = 'move'; };
      d.ondragover = e => { e.preventDefault(); d.classList.add('ov'); };
      d.ondragleave = () => d.classList.remove('ov');
      d.ondrop = e => {
        e.preventDefault(); e.stopPropagation();
        const from = +e.dataTransfer.getData('text/plain');
        if (isNaN(from) || from === i) return GV.renderFilm();
        const [m] = S.photos.splice(from, 1); S.photos.splice(i, 0, m);
        S.sel = -1; GV.refresh();
      };
      box.appendChild(d);
    });
    const add = document.createElement('button');
    add.className = 'th add'; add.textContent = '+'; add.setAttribute('aria-label', 'Add photos');
    add.onclick = () => $('#file').click();
    box.appendChild(add);
  };

  $('#shuf').onclick = () => {
    for (let i = S.photos.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [S.photos[i], S.photos[j]] = [S.photos[j], S.photos[i]];
    }
    GV.refresh();
  };
  $('#rev').onclick = () => { S.photos.reverse(); GV.refresh(); };

  let armed = 0;   // Clear butuh 2 klik
  $('#clr').onclick = e => {
    if (!armed) {
      armed = 1; e.target.textContent = 'Sure?';
      setTimeout(() => { armed = 0; e.target.textContent = 'Clear'; }, 2200);
    } else {
      armed = 0; e.target.textContent = 'Clear';
      GV.pause(); S.photos = []; S.sel = -1; S.t = 0; GV.refresh();
    }
  };

  $('#pick').onclick = () => $('#file').click();
  $('#file').onchange = e => { addFiles([...e.target.files]); e.target.value = ''; };

  /* drag & drop file ke stage / ke seluruh halaman */
  const stage = $('#stage');
  ['dragenter', 'dragover'].forEach(v => stage.addEventListener(v, e => { e.preventDefault(); stage.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(v => stage.addEventListener(v, () => stage.classList.remove('over')));
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop', e => {
    if (e.dataTransfer.files.length) { e.preventDefault(); addFiles([...e.dataTransfer.files]); }
  });
})();
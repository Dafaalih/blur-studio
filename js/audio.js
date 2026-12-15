/* audio.js : soundtrack (preview + ikut direkam saat export) */
(function () {
  const S = GV.state, { $, clamp } = GV;
  const au = new Audio();
  let AC, dest, gain, file = null;

  function ready() {
    if (!AC) {
      AC = new (window.AudioContext || window.webkitAudioContext)();
      dest = AC.createMediaStreamDestination();
      gain = AC.createGain();
      const src = AC.createMediaElementSource(au);
      src.connect(gain); gain.connect(dest); gain.connect(AC.destination);
    }
    if (AC.state === 'suspended') AC.resume();
  }

  GV.audio = {
    has: () => !!au.src,
    start(t) {
      if (!au.src) return;
      ready();
      try { au.currentTime = Math.min(t, (au.duration || t + 1) - .05); } catch (e) {}
      gain.gain.value = S.vol / 100;
      au.play().catch(() => {});
    },
    fade(t) { if (au.src && gain) gain.gain.value = S.vol / 100 * clamp((GV.total() - t) / 1); },
    pause() { au.pause(); },
    track() { ready(); return dest.stream.getAudioTracks()[0] || null; },
    file: () => file
  };

  $('#aud').onchange = e => {
    const f = e.target.files[0]; if (!f) return;
    file = f;
    if (au.src) URL.revokeObjectURL(au.src);
    au.src = URL.createObjectURL(f);
    $('#aname').textContent = f.name;
    $('#auddel').hidden = false;
    e.target.value = '';
  };
  $('#auddel').onclick = () => {
    au.pause(); file = null; URL.revokeObjectURL(au.src); au.removeAttribute('src'); au.load();
    $('#aname').textContent = 'No audio. Fades out at the end.';
    $('#auddel').hidden = true;
  };
  $('label.fb').onkeydown = e => { if (e.key === 'Enter') $('#aud').click(); };
})();

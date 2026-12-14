/* exporter.js : render video lewat MediaRecorder (canvas.captureStream + audio) */
(function () {
  const S = GV.state, { $, cv } = GV;
  let out = null, videoURL = null;

  function setBusy(b) {
    S.busy = b;
    $('#ws').classList.toggle('busy', b);    // kunci panel selama export
    GV.refresh();
  }

  async function create() {
    GV.pause();
    $('#result').style.display = 'none';
    $('#msg').textContent = 'Preparing…';

    const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    const mime = window.MediaRecorder && cv.captureStream && types.find(t => MediaRecorder.isTypeSupported(t));
    if (!mime) { $('#msg').textContent = 'This browser can’t record video. Try the latest Chrome, Edge or Safari.'; return; }

    setBusy(true);
    const bar = $('#bar'), fill = $('#fill'), T = GV.total();
    bar.style.display = 'block'; fill.style.width = '0';

    const stream = cv.captureStream(S.fps);
    if (GV.audio.has()) { const tr = GV.audio.track(); if (tr) stream.addTrack(tr); }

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
      GV.audio.pause();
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
      GV.setT(0);
    };

    rec.start(250);
    GV.audio.start(0);
    let s0 = null;

    const tick = now => {
      try {
        if (hidden) {   // tab disembunyikan: browser menghentikan animasi, hasil video akan rusak
          rec.onstop = null; try { rec.stop(); } catch (_) {}
          GV.audio.pause(); finish();
          $('#msg').textContent = 'Stopped: the tab was hidden. Keep this tab in front while the video is being created.';
          return;
        }
        if (s0 === null) s0 = now;
        const t = Math.max(0, (now - s0) / 1000);
        if (t >= T) { GV.frame(T); fill.style.width = '100%'; setTimeout(() => rec.stop(), 250); return; }
        GV.frame(t); GV.audio.fade(t);
        fill.style.width = t / T * 100 + '%';
        $('#msg').textContent = 'Creating video… ' + Math.round(t / T * 100) + '% (keep this tab open)';
        requestAnimationFrame(tick);
      } catch (e) {
        console.error(e);
        rec.onstop = null; try { rec.stop(); } catch (_) {}
        GV.audio.pause(); finish();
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
  $('#save').onclick = () => out && GV.download(out.blob, 'grid-video.' + out.ext);
})();

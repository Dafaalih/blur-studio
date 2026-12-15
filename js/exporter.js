/* exporter.js : render video deterministik lewat WebCodecs + MP4/WebM muxer (fallback MediaRecorder) */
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
    if (!window.StudioEncode) throw new Error('Encoder not loaded.');

    setBusy(true);
    const bar = $('#bar'), fill = $('#fill'), T = GV.total();
    bar.style.display = 'block'; fill.style.width = '0';

    try {
      out = await window.StudioEncode.exportVideo({
        cv,
        duration: T,
        fps: S.fps,
        bitrate: S.q >= 1080 ? 14e6 : 8e6,
        renderFrame: GV.frame,
        audioFile: GV.audio.has() ? GV.audio.file() : null,
        vol: S.vol,
        audioFallback: GV.audio.has() ? {
          startTrack: () => { const tr = GV.audio.track(); if (tr) GV.audio.start(0); return tr; },
          fade: t => GV.audio.fade(t),
          stop: () => GV.audio.pause()
        } : null,
        onProgress: r => {
          fill.style.width = (r * 100) + '%';
          $('#msg').textContent = 'Creating video… ' + Math.round(r * 100) + '%';
        }
      });

      if (videoURL) URL.revokeObjectURL(videoURL);
      videoURL = URL.createObjectURL(out.blob);
      $('#vid').src = videoURL;
      $('#result').style.display = 'grid';
      $('#save').textContent = 'Save video (.' + out.ext + ')';
      $('#msg').textContent = 'Done. Your video is ready.';
      $('#result').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      GV.setT(0);
    } catch (e) {
      console.error(e);
      $('#msg').textContent = 'Stopped: ' + (e && e.message || e);
    } finally {
      GV.audio.pause();
      bar.style.display = 'none';
      setBusy(false);
    }
  }

  $('#make').onclick = () => create().catch(e => {
    console.error(e);
    $('#bar').style.display = 'none'; setBusy(false);
    $('#msg').textContent = 'Could not create the video: ' + (e && e.message || e);
  });
  $('#save').onclick = () => out && GV.download(out.blob, 'grid-video.' + out.ext);
})();

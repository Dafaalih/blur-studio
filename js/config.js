/* config.js : state global, warna. Semua modul berbagi namespace window.GV */
window.GV = window.GV || {};

GV.state = {
  photos: [],          // [{src: canvas, thumb: dataURL}]
  sel: -1,             // index thumbnail yang dipilih untuk swap
  aspect: '16:9', q: 720, fps: 30,
  fit: 'fit',          // 'fit' = foto utuh + bar hitam, 'fill' = crop memenuhi frame
  cells: 18, style: 'mix', tint: 'photo',
  lines: true, lc: 'ink',
  hold: .8, trans: .9, kb: 0,
  fxGrain: false, fxDreamy: false, fxWarm: false, fxFade: false, fxVig: false, fxMono: false, fxAmt: 65,
  tl: '', tr: '', tpos: 'bottom', tsize: 4.5,
  vol: 80,
  t: 0, playing: false, busy: false
};

GV.colors = {
  lime: '#D8F85E',
  ink: '#212127',
  white: '#fff',
  lineRGBA: { white: 'rgba(255,255,255,.22)', ink: 'rgba(33,33,39,.3)', lime: 'rgba(216,248,94,.6)' }
};

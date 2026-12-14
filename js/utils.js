/* utils.js : helper kecil */
GV.$  = s => document.querySelector(s);
GV.$$ = s => [...document.querySelectorAll(s)];
GV.clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
GV.mm = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');

/* random deterministik (hash integer) supaya preview dan export identik */
GV.rnd = function (a) {
  a = Math.imul(a ^ a >>> 15, a | 1);
  a ^= a + Math.imul(a ^ a >>> 7, a | 61);
  return ((a ^ a >>> 14) >>> 0) / 4294967296;
};

/* ukuran canvas dari rasio + kualitas, selalu genap (syarat encoder H.264) */
GV.dims = function () {
  const S = GV.state, [a, b] = S.aspect.split(':').map(Number), q = S.q;
  let W = q, H = q;
  if (a < b) H = q * b / a; else if (a > b) W = q * a / b;
  return [Math.round(W / 2) * 2, Math.round(H / 2) * 2];
};

/* download blob sebagai file */
GV.download = function (blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
};

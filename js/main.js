/* main.js : titik masuk. Semua modul sudah dimuat sebelum file ini. */
GV.sync();
GV.refresh();

/* setelah font Inter Tight siap, gambar ulang (teks memakai font ini) */
(document.fonts && document.fonts.ready || Promise.resolve()).then(() => {
  GV.refresh();
});

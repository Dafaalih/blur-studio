# Grid Video® Studio

Editor video grid transition yang jalan 100% di browser (tanpa server, tanpa upload).

## Cara pakai
Buka `index.html` langsung di Chrome / Edge / Safari terbaru. Tidak perlu install apa pun.
(Koneksi internet hanya dipakai untuk font Inter Tight dari Google Fonts. Tanpa internet tetap jalan dengan font cadangan.)

## Struktur
```
grid-video-studio/
├── index.html          kerangka halaman (HTML saja)
├── css/
│   ├── base.css        warna, reset, tipografi, dark mode
│   ├── layout.css      header, 3 kolom, stage, responsive
│   └── components.css  tombol, slider, thumbnail, state
└── js/
    ├── config.js       state global, preset, warna
    ├── utils.js        helper (clamp, random, ukuran canvas, download)
    ├── engine.js       render 1 frame: grid, transisi, garis, teks, end card
    ├── audio.js        soundtrack
    ├── player.js       play / pause / timeline
    ├── photos.js       upload foto, filmstrip, drag & drop
    ├── exporter.js     export video (MediaRecorder)
    ├── ui.js           sinkron kontrol dan state
    └── main.js         titik masuk
```
Urutan `<script>` di `index.html` penting, jangan ditukar.

## Catatan
- Script sengaja memakai `<script src>` biasa, bukan `type="module"`, karena ES module diblokir Chrome kalau halaman dibuka lewat `file://`.
- Saat export, tab harus tetap di depan. Browser menghentikan animasi di tab tersembunyi.

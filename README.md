# WhatsApp Sticker Sound Studio (v3.0)

![Version](https://img.shields.io/badge/version-3.0.0-brightgreen.svg)
![License](https://img.shields.io/badge/license-MIT-blue.svg)
![Python](https://img.shields.io/badge/python-3.10+-blue.svg)
![React](https://img.shields.io/badge/frontend-React%20%2B%20Vite%20%2B%20Tailwind-142820.svg)
![FFmpeg](https://img.shields.io/badge/FFmpeg-libwebp%20%2B%20libopus-orange.svg)

## Overview

**WhatsApp Sticker Sound Studio (v3.0)** *(audit dokumentasi terakhir: 2026-12-22)* adalah platform Web Full-Stack Hybrid (**Python FastAPI + React/Vite/Tailwind CSS**) untuk mengubah video menjadi **WhatsApp Animated Sound Stickers** (resmi WhatsApp Android `2.26.48.10+`):

- **Sinkronisasi Visual `.webp` + Audio `.opus`**: Memecah klip video (`<= 10.0 detik`) secara presisi (input seeking sebelum `-i`) menjadi Animated `.webp` (`512×512`, `<= 500 KB`) dan audio Ogg `.opus` (`mono`, `48 kHz`, normalisasi `loudnorm`, bebas gap Ogg granule via `aresample=48000:async=1:first_pts=0`, `<= 256 KB`) dengan verifikasi selisih durasi (*sync drift*).
- **FPS-First Auto Smart Ladder + Galloping-Secant**: Memprioritaskan FPS tertinggi (`<= source_fps`) terlebih dahulu dengan menurunkan kualitas WebP hingga batas Floor pilihan pengguna (bawaan `Q1` untuk kelancaran gerak di chat WA, tersedia preset cepat `Q1` / `Q15` / `Q35` dengan indikator live `Q`), menggunakan encoder `libwebp` + scaling `bicubic` bersih (`-compression_level 4`) dan optimasi **Galloping Bracket + Safeguarded Secant** hingga konvergensi eksak di bawah 500 KB (`>= 99%` atau tepat `low_q + 1 == high_q`), serta baru turun tangga FPS (`29.97 -> 25 -> 24 -> 15 -> 12 -> 10 -> 8 FPS`) bila klip panjang (hingga 10 detik) masih melebihi 500 KB — ditambah **Manual FPS Preset Override**.
- **Flexible Framing 1:1 & Drag-and-Drop Aktif**: Mendukung `Center Crop`, `Fit + Transparent Pad` (kanal alpha `RGBA` asli tanpa memotong subjek), `Custom Crop/Zoom 1:1` interaktif, serta drag-and-drop pengganti video langsung di atas Single Studio yang sedang aktif.
- **Zoomable Waveform Timeline, Frame Readout & Synced Preview**: Pratinjau `<video>` native dengan kanvas High-DPI waveform yang bisa di-zoom hingga `50×` (diekstrak via FFmpeg peaks + Mini-Map Overview), pembacaan nomor frame presisi (`F1..FN`, tombol `-1f/+1f`, shortcut keyboard), tanda `FRAME #1` (thumbnail istirahat WhatsApp), penjaga batas `10.0 detik`, penamaan output timestamp milidetik (`YYYYMMDDHHMMSSmmm`), dan pemutar **WebP + Opus serentak** di atas 4 latar chat (Dark, Light, Pattern, Transparent).
- **Batch Queue & Official Pack Builder**: Unggah multi-video hingga 30 klip sekaligus, lalu susun menjadi **WhatsApp Sticker Pack ZIP** siap pakai (`contents.json`, `tray_icon.png` `96×96 <= 50 KB`, emoji 1–3, `accessibility_text` maks 255 karakter, dan validator resmi WhatsApp sebelum ekspor).
- **Hybrid Deployment**: Jalankan lokal dengan satu perintah (`python main.py`, otomatis membuka browser) atau deploy ke server publik menggunakan `Dockerfile` / `docker-compose.yml` (dilengkapi isolasi sesi UUID, batas ukuran unggahan, antrean konkurensi FFmpeg, dan pembersihan TTL otomatis).
- **Bilingual (ID/EN) & Dark/Light Mode**: Mengusung sistem desain **"The Cassette J-Card"** (permukaan matte datar dengan token di `frontend/src/styles/tokens.css`, tipografi `Archivo` & `JetBrains Mono` `tabular-nums`, tanpa efek neon atau glassmorphism).

> Script GUI desktop Tkinter v2.0 lama (`main_tkinter.py` & `main_discord_tkinter.py`) tetap diarsipkan di folder `legacy/`.

---

## Prerequisites

- **Python 3.10+**: [python.org](https://www.python.org/downloads/)
- **FFmpeg & FFprobe** (wajib mendukung encoder `libwebp` / `libwebp_anim` dan `libopus`):
  - **Windows**: Unduh build lengkap dari [gyan.dev](https://www.gyan.dev/ffmpeg/builds/) atau [ffmpeg.org](https://ffmpeg.org/download.html), ekstrak, dan tambahkan folder `bin/` ke System `PATH`.
  - **Linux/macOS**: `sudo apt install ffmpeg` atau `brew install ffmpeg`.
- **Node.js 20+** *(hanya diperlukan jika membangun ulang frontend dari sumber)*: [nodejs.org](https://nodejs.org/)

---

## Quick Start (Lokal)

1. **Clone repositori**:
   ```sh
   git clone https://github.com/yusufadji/whatsapp-sticker-generator.git
   cd whatsapp-sticker-generator
   ```

2. **Buat dan aktifkan Virtual Environment Python**:
   ```sh
   python -m venv .venv
   # Windows PowerShell:
   .\.venv\Scripts\Activate.ps1
   # Linux/macOS:
   source .venv/bin/activate
   ```

3. **Pasang dependensi backend**:
   ```sh
   pip install -r requirements.txt
   ```

4. **Build frontend (sekali saja, atau setiap mengubah UI)**:
   ```sh
   cd frontend
   npm install
   npm run build
   cd ..
   ```

5. **Jalankan Studio Web**:
   ```sh
   python main.py
   ```
   Browser akan terbuka otomatis ke `http://127.0.0.1:8000`.

### Opsi CLI `main.py`
- `python main.py --port 8080` — ubah port server.
- `python main.py --no-browser` — jalankan tanpa membuka browser otomatis.
- `python main.py --mode public --host 0.0.0.0` — aktifkan mode publik (menonaktifkan penyimpanan lokal ke `output/`).

---

## Deploy Publik dengan Docker

```sh
docker compose up --build -d
```
Server siap diakses di `http://localhost:8000` (variabel lingkungan: `APP_MODE`, `APP_PORT`, `MAX_UPLOAD_MB`, `SESSION_TTL_SECONDS`, `MAX_CONCURRENT_JOBS`).

---

## Cara Memakai Hasil Pack ZIP di WhatsApp Android

1. Buka tab **Pack Builder**, kumpulkan **3–30 stiker**, buat `tray_icon.png` (`96×96 <= 50 KB`), isi metadata (`name`, `identifier`, `publisher`, `image_data_version`) dan emoji, lalu pastikan semua indikator **Validator Resmi WhatsApp** hijau.
2. Klik **Ekspor WhatsApp Pack (.zip)**.
3. Ekstrak `contents.json` beserta folder `<identifier>/` ke dalam proyek resmi Android `SampleStickerApp/app/src/main/assets/`.
4. Pastikan `app/build.gradle` menyertakan `noCompress "webp", "opus", "m4a"` dan perangkat uji memakai **WhatsApp Android v2.26.48.10+**.

---

## Menjalankan Pengujian Otomatis

```sh
pytest tests/ -v
```

---

## Struktur Proyek & Peta Rute API

```text
whatsapp-sticker-generator/
├── main.py                      # Entry point FastAPI / Uvicorn (auto-open browser di mode lokal)
├── src/
│   ├── config.py                # Konstanta spesifikasi resmi WA, FPS ladder, & konfigurasi runtime
│   ├── helpers.py               # Cache codec FFmpeg, sanitasi filename WA, SessionWorkspaceManager (TTL)
│   ├── media_probe.py           # Inspeksi ringan FFprobe (video/Opus) & Pillow (frame Animated WebP)
│   ├── video_processor.py       # Framing 512x512, encoder libwebp, FPS-First Galloping-Secant
│   ├── audio_processor.py       # Encoder Ogg Opus gapless (loudnorm + aresample 48kHz + auto bitrate)
│   ├── sync_pipeline.py         # Orkestrator sinkron .webp + .opus + pengukuran sync drift
│   ├── pack_builder.py          # Generator tray_icon 96x96, validator resmi WA, & ekspor ZIP Pack
│   └── api/                     # FastAPI app, REST routes, SSE JobManager, & skema Pydantic
├── frontend/                    # React + Vite + TypeScript + Tailwind CSS v4 ("The Cassette J-Card")
├── tests/                       # Suite pytest E2E (media engine, Galloping-Secant, pack, & API)
├── legacy/                      # Arsip GUI desktop Tkinter v2.0 & mode Discord
├── Dockerfile                   # Multi-stage Node 22 + Python 3.11 + FFmpeg (non-root)
└── docker-compose.yml           # Orkestrasi deploy publik siap pakai
```

**Endpoint API Utama (`/api`):**
- `GET /api/health` — Cek kesiapan FFmpeg, FFprobe, codec (`libwebp`, `libopus`), dan batas WA.
- `POST /api/media/upload` — Unggah 1 atau banyak video ke sesi UUID + probe metadata.
- `GET /api/media/{session_id}/peaks/{filename}` — Ekstraksi & cache puncak waveform resolusi tinggi via FFmpeg.
- `GET /api/media/{session_id}/{bucket}/{filename}` — Streaming media (mendukung HTTP `Range`).
- `POST /api/render/single` & `POST /api/render/batch` — Antrean render sinkron terbatas semaphore.
- `GET /api/jobs/{job_id}/events` & `POST /api/jobs/{job_id}/cancel` — Progres SSE real-time & batal.
- `GET /api/download/{session_id}/bundle` — Unduh pasangan `.webp` + `.opus` dalam ZIP ringkas.
- `POST /api/pack/tray-icon/upload`, `/from-sticker`, `/validate`, & `/export` — Penyusun & validator Pack resmi.

---

## License

Distributed under the MIT License. See `LICENSE` for more information.

## Contact

[@yusufadji_asli](https://instagram.com/yusufadji_asli)

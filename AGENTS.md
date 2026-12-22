# AI Agent Operating Rules — WhatsApp Sticker Sound Studio (v3.0)

Dokumen ini menjadi aturan universal (*always-on*) untuk seluruh kontribusi kode pada repositori **WhatsApp Sticker Sound Studio v3.0** (Python FastAPI + React/Vite/Tailwind CSS). Untuk lingkungan pengembangan lokal, aturan teknis mendalam per domain dapat dipisahkan ke berkas opsional di `.agents/rules/` (di-ignore dari Git).

## Index & Routing Table

| Domain | Berkas Aturan | Cakupan | Rules |
|---|---|---|---|
| Core & Python Standards | `AGENTS.md` | PEP 8, Type Hints, Modularitas, Dokumentasi Indonesia | 1 – 4 |
| File Encoding Windows | `.agents/rules/python-encoding.md` | Standar `encoding='utf-8'` untuk I/O teks Python | — |
| Media Engine & FFmpeg | `.agents/rules/media-and-ffmpeg.md` | `libwebp`, transparansi `fit_pad`, `.opus` gapless, FPS-First Galloping Secant, Pack Builder | 5 – 8 |
| Web Backend & Security | `.agents/rules/web-backend-and-security.md` | FastAPI, isolasi sesi UUID, anti path-traversal, semaphore, SSE | 9 |
| Frontend, Design & UX | `.agents/rules/frontend-design-and-ux.md` *(lokal)* | Cassette J-Card (`frontend/src/styles/tokens.css`), Drag-Drop aktif, Tailwind v4 kanonik | 10 – 11 |

---

## 1. Strict Type Safety & Python Standards
- **PEP 8 Compliance:** WAJIB mematuhi panduan gaya PEP 8 untuk seluruh kode Python.
- **Type Hinting:** Seluruh fungsi, metode, dataclass, dan variabel utama WAJIB menggunakan Python type hints (misal `def probe_media(file_path: str) -> MediaMetadata:`).
- **Virtual Environment:** Seluruh eksekusi dan instalasi paket Python diasumsikan berjalan di `.venv/`. DILARANG menyarankan `pip install` global. WAJIB memperbarui `requirements.txt` bila menambah atau menghapus dependensi.

## 2. Architecture & Modularity
- **Entry Point Only:** `main.py` WAJIB tetap bersih hanya sebagai peluncur server FastAPI/Uvicorn (`if __name__ == "__main__":`) dengan argumen CLI ringan dan auto-open browser di mode lokal. Script GUI Tkinter lama disimpan di `legacy/`.
- **Separation of Concerns:** Seluruh logika bisnis dan pemrosesan media WAJIB dipisah ke modul di dalam `src/`:
  - `src/config.py`, `src/helpers.py`, `src/media_probe.py` (konfigurasi, utilitas sesi, FFprobe).
  - `src/video_processor.py`, `src/audio_processor.py`, `src/sync_pipeline.py` (konversi WebP, audio Opus, sinkronisasi).
  - `src/pack_builder.py` (tray icon `96x96`, validator resmi WhatsApp, ekspor ZIP `contents.json`).
  - `src/api/` (`app.py`, `routes.py`, `job_manager.py`, `schemas.py`) untuk antarmuka HTTP/SSE.
- **Frontend Terpisah:** Seluruh antarmuka web berada di `frontend/src/` (React + TypeScript + Tailwind CSS v4) dan hasil build `frontend/dist/` disajikan langsung oleh FastAPI.

## 3. Media Processing Constraints (WhatsApp Sticker Specs)
- **Dimensi & Format:** Stiker WAJIB tepat `512x512` piksel berformat `.webp` tanpa distorsi proporsi; suara stiker opsional WAJIB berformat Ogg Opus (`.opus`, Android `2.26.48.10+`).
- **Batas Ukuran & Durasi:** Stiker statis `<= 100 KB`, stiker animasi `<= 500 KB`, audio `.opus` `<= 256 KB` (rekomendasi `<= 100 KB`), tray icon `96x96` `<= 50 KB`, dan durasi animasi maupun audio `<= 10.0` detik (durasi frame minimal `>= 8 ms`).
- **Error Handling:** Seluruh operasi file I/O, `Pillow`, `FFmpeg`, dan `FFprobe` WAJIB dibungkus blok `try-except` ketat agar proses utama tidak crash pada berkas rusak.

## 4. Inline Code Documentation (Strictly Indonesian)
- **Docstrings:** WAJIB menggunakan docstring Python standar (`""" """`) pada seluruh kelas dan fungsi untuk menjelaskan parameter serta nilai balik.
- **Inline Comments:** WAJIB menambahkan komentar inline singkat pada alur logika atau invariant penting.
- **Batasan Bahasa & Gaya:** Seluruh komentar dan docstring kode Python WAJIB ditulis dalam Bahasa Indonesia yang singkat, langsung, dan profesional. DILARANG KERAS menggunakan emoji di dalam kode atau komentar.

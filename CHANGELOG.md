# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [3.0.0] - 2026-12-22

### Added
- **WhatsApp Sound Stickers Support (Android 2.26.48.10+)**: Synchronized video-to-sticker pipeline outputting `512x512` Animated `.webp` (`<= 500 KB`) paired with gapless Ogg `.opus` audio (`-ac 1`, `loudnorm`, `aresample=48000:async=1:first_pts=0`, `-map_metadata -1`, `<= 256 KB`, `<= 10.0s`).
- **Auto Smart FPS Ladder & Binary Search Engine**: Automatically steps down FPS (`29.97 -> 25 -> 24 -> 15 -> 12 -> 10 -> 8 FPS`) when WebP quality hits the comfort floor (`Q=35`) with `-compression_level 6` and binary search to preserve full duration and audio sync under 500 KB, plus manual FPS preset override.
- **Flexible 1:1 Framing**: Added `Center Crop`, `Fit + Transparent Pad` (`yuva420p`), and interactive `Custom Crop / Zoom 1:1`.
- **Hybrid Full-Stack Web UI ("The Cassette J-Card")**: Replaced desktop Tkinter UI with Python FastAPI (`src/api/`) + React/Vite/Tailwind CSS (`frontend/`) featuring bilingual ID/EN, Dark/Light themes, Web Audio waveform timeline trimmer, `FRAME #1` marker, real-time SSE compression progress, and synchronized WebP + Opus chat-stage preview.
- **WhatsApp Sticker Pack Builder & Official Validator**: Assemble 3–30 stickers with `96x96 <= 50 KB` tray icon generator, emoji tags, `accessibility_text`, pre-export spec validator, and `contents.json` ZIP export compatible with Android `SampleStickerApp`.
- **Docker Public Deployment**: Added multi-stage `Dockerfile`, `docker-compose.yml`, UUID session isolation, concurrency semaphore, upload limits, and automatic TTL cleanup.
- **Automated Test Suite**: Added `pytest` end-to-end tests (`tests/`) covering `media_probe`, `video_processor`, `audio_processor`, `sync_pipeline`, `pack_builder`, and FastAPI routes.
- **Design System & Product Specs**: Added `PRODUCT.md`, `DESIGN.md`, and `.impeccable/` tokens/contracts.

### Changed
- **Lightweight Probing**: Replaced OpenCV full-frame RAM loading with `ffprobe` + Pillow inspection (`src/media_probe.py`), removing `opencv-python`, `numpy`, and `tkinterdnd2` from core dependencies.
- **Entry Point & Legacy Archival**: Converted `main.py` into the FastAPI web launcher (with automatic browser opening in local mode) and archived Tkinter scripts (`main.py` v2.0 & `main_discord.py`) under `legacy/`.

## [2.0.0] - 2026-04-30

### Added
- **Batch Processing**: Feature to process an entire folder of videos automatically.
- **Adaptive Quality Search**: Implemented linear interpolation and ratio-based estimation to find the optimal quality closest to 500 KB in minimal iterations.
- **Automatic Cleanup**: Logic to delete oversized, failed, or cancelled output files to keep the output directory clean.
- **Detailed Progress Log**: UI console that displays real-time compression iterations, quality levels, and file sizes.
- **Precise Duration Detection**: Fast video duration analysis without full frame extraction for batch efficiency.

### Changed
- **Architectural Refactor**: Modularized codebase by moving core logic to the `src/` directory.
- **Adaptive Render Engine**: Updated the rendering core to support smart quality stepping (Extreme reduction for large files, fine-tuning for near-target files).
- **Quality Standards**: Increased max compression iterations to 40 and set default initial quality to 75.

### Fixed
- **PEP 8 Compliance**: Fixed violations regarding multiple statements on one line and bare except blocks.
- **Dependency Management**: Aligned `requirements.txt` with local environment and added missing `numpy` dependency.

## [1.1.0] - 2026-04-30
- Initial modularization and GUI separation.
- Integrated `tkinterdnd2` for drag-and-drop.
- Added timeline range selector and frame preview.

## [1.0.0] - 2026-04-30
- Initial release with basic FFmpeg integration.

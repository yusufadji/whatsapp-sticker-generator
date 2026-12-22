import argparse
import os
import sys
import threading
import time
import webbrowser

import uvicorn

from src.api.app import create_app
from src.config import AppSettings, load_settings
from src.helpers import check_ffmpeg, check_ffprobe


def parse_cli_args() -> argparse.Namespace:
    """
    Memparsing argumen baris perintah untuk menjalankan server web studio.

    Returns:
        argparse.Namespace: Hasil parsing argumen CLI.
    """
    parser = argparse.ArgumentParser(
        description="WhatsApp Sticker Sound Studio v3.0 (FastAPI Web Server)"
    )
    parser.add_argument(
        "--host",
        type=str,
        default=None,
        help="Alamat host server (bawaan: 127.0.0.1 lokal, 0.0.0.0 publik).",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=None,
        help="Port server HTTP (bawaan: 8000).",
    )
    parser.add_argument(
        "--mode",
        type=str,
        choices=["local", "public"],
        default=None,
        help="Mode operasi server ('local' atau 'public').",
    )
    parser.add_argument(
        "--no-browser",
        action="store_true",
        help="Jangan membuka browser secara otomatis saat server berjalan.",
    )
    return parser.parse_args()


def _open_browser_delayed(url: str) -> None:
    """
    Membuka browser bawaan pengguna setelah server siap menerima koneksi.

    Args:
        url (str): Alamat URL studio lokal.
    """
    time.sleep(1.2)
    try:
        webbrowser.open(url)
    except Exception:
        pass


def main() -> None:
    """
    Titik masuk utama untuk menjalankan WhatsApp Sticker Sound Studio v3.0.
    """
    args: argparse.Namespace = parse_cli_args()

    if args.mode:
        os.environ["APP_MODE"] = args.mode
    if args.host:
        os.environ["APP_HOST"] = args.host
    if args.port:
        os.environ["APP_PORT"] = str(args.port)

    settings: AppSettings = load_settings()

    if not check_ffmpeg() or not check_ffprobe():
        print(
            "[PERINGATAN] FFmpeg atau FFprobe tidak ditemukan di PATH sistem. "
            "Konversi video/audio membutuhkan FFmpeg yang mendukung libwebp dan libopus.",
            file=sys.stderr,
        )

    app = create_app(settings)
    open_url: str = f"http://127.0.0.1:{settings.port}"

    if settings.app_mode == "local" and not args.no_browser:
        threading.Thread(
            target=_open_browser_delayed,
            args=(open_url,),
            daemon=True,
        ).start()

    print(
        f"WhatsApp Sticker Sound Studio v3.0 berjalan di {open_url} "
        f"(mode={settings.app_mode})"
    )
    uvicorn.run(app, host=settings.host, port=settings.port)


if __name__ == "__main__":
    main()

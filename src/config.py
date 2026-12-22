import os
from dataclasses import dataclass
from typing import Tuple

# Konstanta spesifikasi resmi stiker WhatsApp (Android 2.26.48.10+)
STICKER_DIMENSION: int = 512
TRAY_ICON_DIMENSION: int = 96
MAX_ANIMATED_WEBP_BYTES: int = 500 * 1024
MAX_STATIC_WEBP_BYTES: int = 100 * 1024
MAX_TRAY_ICON_BYTES: int = 50 * 1024
MAX_SOUND_BYTES: int = 256 * 1024
RECOMMENDED_SOUND_BYTES: int = 100 * 1024
MAX_DURATION_SECONDS: float = 10.0
MIN_DURATION_SECONDS: float = 0.2
MIN_FRAME_DURATION_MS: int = 8

# Batas metadata dan struktur Sticker Pack resmi WhatsApp
MIN_PACK_STICKERS: int = 3
MAX_PACK_STICKERS: int = 30
MAX_FILENAME_LENGTH: int = 128
MAX_IDENTIFIER_LENGTH: int = 127
MAX_NAME_LENGTH: int = 128
MAX_PUBLISHER_LENGTH: int = 128
MAX_EMOJIS_PER_STICKER: int = 3
MAX_ANIMATED_ACCESSIBILITY_LENGTH: int = 255

# Tangga FPS dan parameter kompresi cerdas WebP & Opus
FPS_LADDER: Tuple[float, ...] = (29.97, 25.0, 24.0, 15.0, 12.0, 10.0, 8.0)
COMFORT_QUALITY_FLOOR: int = 1
DEFAULT_INITIAL_QUALITY: int = 75
WEBP_COMPRESSION_LEVEL: int = 4
TARGET_SWEET_SPOT_RATIO: float = 0.99
DEFAULT_AUDIO_BITRATE: str = "32k"
AUDIO_BITRATE_LADDER: Tuple[str, ...] = ("64k", "48k", "32k", "24k", "16k")

# Ekstensi file media yang didukung
ALLOWED_VIDEO_EXTENSIONS: Tuple[str, ...] = (
    ".mp4",
    ".mov",
    ".avi",
    ".mkv",
    ".webm",
    ".m4v",
    ".gif",
)
ALLOWED_IMAGE_EXTENSIONS: Tuple[str, ...] = (
    ".png",
    ".jpg",
    ".jpeg",
    ".webp",
)


@dataclass(frozen=True)
class AppSettings:
    """
    Konfigurasi runtime aplikasi untuk mode lokal maupun publik (Docker).

    Attributes:
        app_mode (str): Mode operasi ('local' atau 'public').
        host (str): Alamat host server FastAPI.
        port (int): Port server FastAPI.
        max_upload_mb (int): Batas ukuran file unggahan dalam megabyte.
        session_ttl_seconds (int): Masa simpan sesi sementara dalam detik.
        max_concurrent_jobs (int): Jumlah maksimal proses FFmpeg paralel.
        save_to_local_output (bool): Apakah salinan hasil disimpan ke folder output/.
        output_dir (str): Path direktori output lokal.
        temp_sessions_dir (str): Path direktori sesi sementara.
        frontend_dist_dir (str): Path hasil build frontend statis.
    """

    app_mode: str = "local"
    host: str = "127.0.0.1"
    port: int = 8000
    max_upload_mb: int = 100
    session_ttl_seconds: int = 3600
    max_concurrent_jobs: int = 2
    save_to_local_output: bool = False
    output_dir: str = "output"
    temp_sessions_dir: str = "temp_sessions"
    frontend_dist_dir: str = os.path.join("frontend", "dist")

    @property
    def max_upload_bytes(self) -> int:
        """
        Mengonversi batas unggahan dari MB ke byte.

        Returns:
            int: Batas ukuran unggahan dalam byte.
        """
        return self.max_upload_mb * 1024 * 1024


def load_settings() -> AppSettings:
    """
    Memuat konfigurasi aplikasi dari variabel lingkungan dengan nilai bawaan aman.

    Returns:
        AppSettings: Objek konfigurasi runtime aktif.
    """
    app_mode: str = os.getenv("APP_MODE", "local").strip().lower()
    if app_mode not in ("local", "public"):
        app_mode = "local"

    default_host: str = "0.0.0.0" if app_mode == "public" else "127.0.0.1"
    host: str = os.getenv("APP_HOST", default_host).strip()

    try:
        port: int = int(os.getenv("APP_PORT", "8000"))
    except ValueError:
        port = 8000

    try:
        max_upload_mb: int = max(10, int(os.getenv("MAX_UPLOAD_MB", "100")))
    except ValueError:
        max_upload_mb = 100

    try:
        session_ttl_seconds: int = max(
            300, int(os.getenv("SESSION_TTL_SECONDS", "3600"))
        )
    except ValueError:
        session_ttl_seconds = 3600

    try:
        max_concurrent_jobs: int = max(
            1, int(os.getenv("MAX_CONCURRENT_JOBS", "2"))
        )
    except ValueError:
        max_concurrent_jobs = 2

    save_local_raw: str = os.getenv("SAVE_TO_LOCAL_OUTPUT", "false").lower()
    save_to_local_output: bool = save_local_raw in ("1", "true", "yes")

    return AppSettings(
        app_mode=app_mode,
        host=host,
        port=port,
        max_upload_mb=max_upload_mb,
        session_ttl_seconds=session_ttl_seconds,
        max_concurrent_jobs=max_concurrent_jobs,
        save_to_local_output=save_to_local_output,
        output_dir=os.getenv("OUTPUT_DIR", "output"),
        temp_sessions_dir=os.getenv("TEMP_SESSIONS_DIR", "temp_sessions"),
        frontend_dist_dir=os.getenv(
            "FRONTEND_DIST_DIR", os.path.join("frontend", "dist")
        ),
    )

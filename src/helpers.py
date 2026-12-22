import os
import re
import shutil
import subprocess
import threading
import time
import uuid
from datetime import datetime
from functools import lru_cache
from typing import Callable, Dict, List, Optional, Tuple

from src.config import MAX_FILENAME_LENGTH, MAX_IDENTIFIER_LENGTH


def fmt_ts() -> str:
    """
    Menghasilkan timestamp string hingga milidetik dengan format YYYYMMDDHHMMSSmmm.

    Returns:
        str: String timestamp saat ini (17 digit, misal '20261222162126458').
    """
    return datetime.now().strftime("%Y%m%d%H%M%S%f")[:-3]


def safe_mkdir(path: str) -> None:
    """
    Membuat direktori secara aman jika belum ada.

    Args:
        path (str): Path direktori yang akan dibuat.
    """
    try:
        os.makedirs(path, exist_ok=True)
    except OSError as exc:
        raise RuntimeError(f"Gagal membuat direktori {path}: {exc}") from exc


def safe_remove(path: str) -> None:
    """
    Menghapus file secara aman tanpa menghentikan alur utama jika gagal.

    Args:
        path (str): Path file yang akan dihapus.
    """
    if not path:
        return
    try:
        if os.path.isfile(path):
            os.remove(path)
    except OSError:
        pass


def check_ffmpeg() -> bool:
    """
    Memeriksa apakah FFmpeg tersedia di sistem PATH.

    Returns:
        bool: True jika FFmpeg ditemukan, False jika tidak.
    """
    return shutil.which("ffmpeg") is not None


def check_ffprobe() -> bool:
    """
    Memeriksa apakah FFprobe tersedia di sistem PATH.

    Returns:
        bool: True jika FFprobe ditemukan, False jika tidak.
    """
    return shutil.which("ffprobe") is not None


@lru_cache(maxsize=1)
def _detect_ffmpeg_codecs_cached() -> Tuple[bool, bool, bool]:
    """
    Mendeteksi dukungan encoder FFmpeg sekali per proses untuk efisiensi.

    Returns:
        Tuple[bool, bool, bool]: (libwebp_anim, libwebp, libopus).
    """
    if not check_ffmpeg():
        return False, False, False

    try:
        result = subprocess.run(
            ["ffmpeg", "-hide_banner", "-encoders"],
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        output: str = result.stdout or ""
        return (
            "libwebp_anim" in output,
            bool(re.search(r"\blibwebp\b", output)),
            "libopus" in output,
        )
    except (OSError, subprocess.SubprocessError):
        return False, False, False


def check_ffmpeg_codecs() -> Dict[str, bool]:
    """
    Memeriksa ketersediaan encoder penting FFmpeg (libwebp_anim, libwebp, libopus).

    Returns:
        Dict[str, bool]: Status ketersediaan masing-masing encoder.
    """
    has_anim, has_webp, has_opus = _detect_ffmpeg_codecs_cached()
    return {
        "libwebp_anim": has_anim,
        "libwebp": has_webp,
        "libopus": has_opus,
    }


def sanitize_whatsapp_filename(name: str, ext: str) -> str:
    """
    Membersihkan nama file agar mematuhi batas resmi WhatsApp (maks 128 karakter,
    tanpa '/' atau '..').

    Args:
        name (str): Nama dasar file.
        ext (str): Ekstensi file termasuk titik (misal '.webp' atau '.opus').

    Returns:
        str: Nama file aman yang valid untuk WhatsApp.
    """
    clean_ext: str = ext if ext.startswith(".") else f".{ext}"
    clean_ext = re.sub(r"[^a-zA-Z0-9.]", "", clean_ext).lower()

    # Hapus ekstensi lama jika sudah menempel di nama dasar
    base: str = os.path.splitext(os.path.basename(name))[0]
    # Ganti karakter tidak aman termasuk slash dan titik ganda
    base = base.replace("..", "_").replace("/", "_").replace("\\", "_")
    base = re.sub(r"[^a-zA-Z0-9_\-.]", "_", base)
    base = re.sub(r"_+", "_", base).strip("._")

    if not base:
        base = f"sticker_{fmt_ts()}"

    max_base_len: int = max(1, MAX_FILENAME_LENGTH - len(clean_ext))
    base = base[:max_base_len]
    return f"{base}{clean_ext}"


def sanitize_pack_identifier(identifier: str) -> str:
    """
    Membersihkan identifier sticker pack agar sesuai aturan karakter WhatsApp.

    Args:
        identifier (str): Identifier pack mentah.

    Returns:
        str: Identifier aman (< 128 karakter, hanya alfanumerik, '_', '-', '.', spasi).
    """
    cleaned: str = re.sub(r"[^a-zA-Z0-9_.\- ]", "_", identifier.strip())
    cleaned = re.sub(r"\.{2,}", ".", cleaned).strip(" .")
    if not cleaned:
        cleaned = f"pack_{fmt_ts()}"
    return cleaned[:MAX_IDENTIFIER_LENGTH]


def run_proc_and_wait(
    args: List[str],
    cancel_check_func: Callable[[], bool],
    timeout_seconds: float = 120.0,
) -> Tuple[int, str]:
    """
    Menjalankan proses subprocess secara aman dengan dukungan pembatalan,
    batas waktu, dan penangkapan log error stderr tanpa deadlock.

    Args:
        args (List[str]): Daftar argumen perintah.
        cancel_check_func (Callable[[], bool]): Fungsi pemeriksa permintaan batal.
        timeout_seconds (float): Batas waktu eksekusi dalam detik.

    Returns:
        Tuple[int, str]: (return_code, pesan_stderr).
            0 = sukses, -1 = dibatalkan, -2 = file/perintah tidak ditemukan,
            -3 = timeout atau error tak terduga.
    """
    stderr_lines: List[str] = []

    def _drain_stderr(stream: Optional[object]) -> None:
        if stream is None:
            return
        try:
            for line in iter(stream.readline, ""):  # type: ignore[attr-defined]
                if len(stderr_lines) < 50:
                    stderr_lines.append(line.rstrip())
        except Exception:
            pass

    try:
        proc = subprocess.Popen(
            args,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
    except FileNotFoundError:
        return -2, "Program FFmpeg tidak ditemukan pada PATH sistem."
    except OSError as exc:
        return -3, f"Gagal menjalankan proses: {exc}"

    reader_thread = threading.Thread(
        target=_drain_stderr, args=(proc.stderr,), daemon=True
    )
    reader_thread.start()

    start_wall: float = time.monotonic()
    try:
        while True:
            if cancel_check_func():
                try:
                    proc.terminate()
                    proc.wait(timeout=3.0)
                except Exception:
                    try:
                        proc.kill()
                    except Exception:
                        pass
                reader_thread.join(timeout=1.0)
                return -1, "Proses dibatalkan oleh pengguna."

            ret: Optional[int] = proc.poll()
            if ret is not None:
                reader_thread.join(timeout=2.0)
                return ret, "\n".join(stderr_lines[-10:])

            if time.monotonic() - start_wall > timeout_seconds:
                try:
                    proc.kill()
                except Exception:
                    pass
                reader_thread.join(timeout=1.0)
                return -3, "Proses melebihi batas waktu eksekusi."

            time.sleep(0.05)
    finally:
        if proc.stderr is not None:
            try:
                proc.stderr.close()
            except Exception:
                pass


class SessionWorkspaceManager:
    """
    Mengelola direktori kerja sementara berbasis UUID per sesi beserta
    pembersihan otomatis berdasarkan TTL.
    """

    def __init__(self, base_dir: str, ttl_seconds: int = 3600) -> None:
        """
        Inisialisasi manajer sesi.

        Args:
            base_dir (str): Direktori induk untuk semua sesi sementara.
            ttl_seconds (int): Batas waktu kedaluwarsa sesi dalam detik.
        """
        self.base_dir: str = os.path.abspath(base_dir)
        self.ttl_seconds: int = ttl_seconds
        safe_mkdir(self.base_dir)

    def create_session(self) -> str:
        """
        Membuat ID sesi UUID baru beserta subdirektorinya.

        Returns:
            str: ID sesi baru yang aman.
        """
        session_id: str = uuid.uuid4().hex
        session_path: str = self.get_session_dir(session_id, create=True)
        safe_mkdir(os.path.join(session_path, "uploads"))
        safe_mkdir(os.path.join(session_path, "renders"))
        safe_mkdir(os.path.join(session_path, "packs"))
        return session_id

    def validate_session_id(self, session_id: str) -> str:
        """
        Memvalidasi format ID sesi agar bebas dari path traversal.

        Args:
            session_id (str): ID sesi dari klien.

        Returns:
            str: ID sesi valid.
        """
        if not re.fullmatch(r"[a-f0-9]{16,64}", session_id):
            raise ValueError("Format session_id tidak valid.")
        return session_id

    def get_session_dir(self, session_id: str, create: bool = False) -> str:
        """
        Mendapatkan path absolut direktori sesi yang tervalidasi.

        Args:
            session_id (str): ID sesi.
            create (bool): Jika True, buat direktori jika belum ada.

        Returns:
            str: Path absolut direktori sesi.
        """
        valid_id: str = self.validate_session_id(session_id)
        session_path: str = os.path.abspath(os.path.join(self.base_dir, valid_id))
        if not session_path.startswith(self.base_dir + os.sep):
            raise ValueError("Path sesi berada di luar direktori yang diizinkan.")
        if create:
            safe_mkdir(session_path)
            safe_mkdir(os.path.join(session_path, "uploads"))
            safe_mkdir(os.path.join(session_path, "renders"))
            safe_mkdir(os.path.join(session_path, "packs"))
        elif not os.path.isdir(session_path):
            raise FileNotFoundError(f"Sesi tidak ditemukan: {valid_id}")
        self.touch_session(session_path)
        return session_path

    def resolve_safe_path(self, session_id: str, *parts: str) -> str:
        """
        Menyusun path file secara aman di dalam direktori sesi.

        Args:
            session_id (str): ID sesi.
            *parts (str): Komponen path relatif di dalam sesi.

        Returns:
            str: Path absolut yang dijamin berada di dalam direktori sesi.
        """
        session_dir: str = self.get_session_dir(session_id, create=False)
        candidate: str = os.path.abspath(os.path.join(session_dir, *parts))
        if not candidate.startswith(session_dir + os.sep):
            raise ValueError("Akses file di luar direktori sesi ditolak.")
        return candidate

    def touch_session(self, session_path: str) -> None:
        """
        Memperbarui waktu modifikasi sesi agar tidak ikut terhapus saat masih aktif.

        Args:
            session_path (str): Path direktori sesi.
        """
        try:
            os.utime(session_path, None)
        except OSError:
            pass

    def cleanup_expired_sessions(self) -> int:
        """
        Menghapus direktori sesi yang sudah melewati batas TTL.

        Returns:
            int: Jumlah sesi kedaluwarsa yang berhasil dihapus.
        """
        removed: int = 0
        now: float = time.time()
        try:
            entries: List[str] = os.listdir(self.base_dir)
        except OSError:
            return 0

        for entry in entries:
            full_path: str = os.path.join(self.base_dir, entry)
            if not os.path.isdir(full_path):
                continue
            try:
                mtime: float = os.path.getmtime(full_path)
                if now - mtime > self.ttl_seconds:
                    shutil.rmtree(full_path, ignore_errors=True)
                    removed += 1
            except OSError:
                continue

        return removed

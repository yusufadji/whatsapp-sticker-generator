import os
from dataclasses import dataclass
from typing import Any, Callable, Dict, List, Optional

from src.config import (
    AUDIO_BITRATE_LADDER,
    DEFAULT_AUDIO_BITRATE,
    MAX_DURATION_SECONDS,
    MAX_SOUND_BYTES,
    MIN_DURATION_SECONDS,
)
from src.helpers import run_proc_and_wait, safe_mkdir, safe_remove
from src.media_probe import probe_opus_info
from src.video_processor import build_seek_args


@dataclass
class AudioRenderResult:
    """
    Hasil ekstraksi dan encoding suara stiker WhatsApp berformat Ogg Opus (.opus).

    Attributes:
        status (int): 0 sukses, 1 dilewati (tidak ada audio), -1 dibatalkan, -2 gagal.
        output_path (str): Path file .opus hasil encode.
        size_bytes (int): Ukuran file dalam byte.
        size_kb (float): Ukuran file dalam KB.
        duration_seconds (float): Durasi audio aktual hasil verifikasi FFprobe.
        bitrate (str): Bitrate akhir yang dipakai (misal '32k').
        sample_rate (int): Sample rate akhir dalam Hz (48000).
        channels (int): Jumlah kanal audio (1 untuk mono).
        codec (str): Nama codec terverifikasi ('opus').
        normalized (bool): True jika normalisasi loudness aktif.
        error_message (str): Pesan kesalahan jika gagal.
    """

    status: int
    output_path: str = ""
    size_bytes: int = 0
    size_kb: float = 0.0
    duration_seconds: float = 0.0
    bitrate: str = DEFAULT_AUDIO_BITRATE
    sample_rate: int = 48000
    channels: int = 1
    codec: str = ""
    normalized: bool = True
    error_message: str = ""


def _build_bitrate_candidates(requested_bitrate: str) -> List[str]:
    """
    Menyusun daftar fallback bitrate audio dimulai dari pilihan pengguna hingga 16k.

    Args:
        requested_bitrate (str): Bitrate pilihan pengguna (misal '32k', '48k', '64k').

    Returns:
        List[str]: Urutan bitrate dari yang diminta ke lebih kecil.
    """
    clean_req: str = requested_bitrate.strip().lower()
    if clean_req in AUDIO_BITRATE_LADDER:
        start_idx: int = AUDIO_BITRATE_LADDER.index(clean_req)
        return list(AUDIO_BITRATE_LADDER[start_idx:])
    return [DEFAULT_AUDIO_BITRATE, "24k", "16k"]


def extract_sticker_audio(
    video_path: str,
    start_time: float,
    duration: float,
    output_path: str,
    has_audio_stream: bool = True,
    bitrate: str = DEFAULT_AUDIO_BITRATE,
    normalize_loudness: bool = True,
    max_bytes: int = MAX_SOUND_BYTES,
    cancel_check_func: Callable[[], bool] = lambda: False,
    progress_callback: Optional[Callable[[Dict[str, Any]], None]] = None,
) -> AudioRenderResult:
    """
    Mengekstrak dan mengodekan audio dari video menjadi file Ogg Opus (.opus)
    yang mematuhi spesifikasi resmi Sound Stickers WhatsApp (mono, 48kHz,
    bebas gap timestamp Ogg granule, <= 10 detik, <= 256 KB).

    Args:
        video_path (str): Path file video sumber.
        start_time (float): Waktu mulai potong dalam detik.
        duration (float): Durasi potong dalam detik (maks 10.0 detik).
        output_path (str): Path file .opus tujuan.
        has_audio_stream (bool): Apakah video sumber memiliki stream audio.
        bitrate (str): Target bitrate Opus (default '32k', rekomendasi WhatsApp).
        normalize_loudness (bool): Jika True terapkan filter loudnorm.
        max_bytes (int): Batas ukuran file maksimal dalam byte (default 256 KB).
        cancel_check_func (Callable[[], bool]): Fungsi pemeriksa pembatalan.
        progress_callback (Optional[Callable]): Callback progres untuk UI.

    Returns:
        AudioRenderResult: Hasil ekstraksi dan validasi audio .opus.
    """
    if not has_audio_stream:
        return AudioRenderResult(
            status=1,
            normalized=normalize_loudness,
            error_message="Video sumber tidak memiliki track audio.",
        )

    safe_dir: str = os.path.dirname(os.path.abspath(output_path))
    safe_mkdir(safe_dir)

    clamped_duration: float = max(
        MIN_DURATION_SECONDS, min(MAX_DURATION_SECONDS, duration)
    )
    bitrate_candidates: List[str] = _build_bitrate_candidates(bitrate)

    # Susun rantai filter audio resmi WhatsApp:
    # aresample=48000:async=1:first_pts=0 wajib di belakang loudnorm untuk mencegah gap Ogg granule
    filter_parts: List[str] = ["asetpts=PTS-STARTPTS"]
    if normalize_loudness:
        filter_parts.append("loudnorm")
    filter_parts.append("aresample=48000:async=1:first_pts=0")
    af_chain: str = ",".join(filter_parts)

    last_error: str = ""

    for current_bitrate in bitrate_candidates:
        if cancel_check_func():
            safe_remove(output_path)
            return AudioRenderResult(
                status=-1,
                bitrate=current_bitrate,
                normalized=normalize_loudness,
                error_message="Ekstraksi audio dibatalkan oleh pengguna.",
            )

        if progress_callback is not None:
            progress_callback(
                {
                    "phase": "audio_encode",
                    "bitrate": current_bitrate,
                    "message": f"Mengodekan audio WhatsApp (.opus @ {current_bitrate})...",
                }
            )

        cmd: List[str] = [
            "ffmpeg",
            "-y",
            "-nostats",
            "-loglevel",
            "error",
            *build_seek_args(video_path, start_time, clamped_duration),
            "-vn",
            "-ac",
            "1",
            "-af",
            af_chain,
            "-t",
            f"{clamped_duration:.3f}",
            "-c:a",
            "libopus",
            "-b:a",
            current_bitrate,
            "-vbr",
            "on",
            "-map_metadata",
            "-1",
            "-f",
            "ogg",
            output_path,
        ]

        rc, err_msg = run_proc_and_wait(cmd, cancel_check_func)
        if rc == -1:
            safe_remove(output_path)
            return AudioRenderResult(
                status=-1,
                bitrate=current_bitrate,
                normalized=normalize_loudness,
                error_message="Ekstraksi audio dibatalkan oleh pengguna.",
            )
        if rc != 0:
            safe_remove(output_path)
            last_error = err_msg or "FFmpeg gagal mengodekan audio Opus."
            continue

        try:
            opus_info: Dict[str, Any] = probe_opus_info(output_path)
        except Exception as exc:
            safe_remove(output_path)
            last_error = f"Gagal memverifikasi hasil audio Opus: {exc}"
            continue

        size_bytes: int = int(opus_info.get("size_bytes", 0))
        actual_duration: float = float(opus_info.get("duration_seconds", 0.0))

        # Jika melebihi batas 256 KB, lanjut turun ke bitrate berikutnya
        if size_bytes > max_bytes:
            last_error = (
                f"Ukuran audio {size_bytes / 1024.0:.1f} KB melebihi batas 256 KB."
            )
            safe_remove(output_path)
            continue

        if not opus_info.get("valid", False):
            last_error = "Format file audio tidak terdeteksi sebagai Ogg Opus yang valid."
            safe_remove(output_path)
            continue

        if actual_duration > MAX_DURATION_SECONDS + 0.05:
            last_error = (
                f"Durasi audio ({actual_duration:.2f}s) melebihi batas 10 detik WhatsApp."
            )
            safe_remove(output_path)
            continue

        return AudioRenderResult(
            status=0,
            output_path=output_path,
            size_bytes=size_bytes,
            size_kb=round(size_bytes / 1024.0, 2),
            duration_seconds=actual_duration,
            bitrate=current_bitrate,
            sample_rate=int(opus_info.get("sample_rate", 48000)),
            channels=int(opus_info.get("channels", 1)),
            codec=str(opus_info.get("codec", "opus")),
            normalized=normalize_loudness,
        )

    safe_remove(output_path)
    return AudioRenderResult(
        status=-2,
        normalized=normalize_loudness,
        error_message=last_error or "Gagal menghasilkan file audio .opus yang valid.",
    )

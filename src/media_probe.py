import array
import json
import os
import subprocess
import sys
from dataclasses import dataclass
from typing import Any, Dict, List, Optional

from PIL import Image


@dataclass(frozen=True)
class MediaMetadata:
    """
    Metadata video dan audio hasil pembacaan ringan menggunakan FFprobe.

    Attributes:
        duration (float): Durasi media dalam detik.
        width (int): Lebar frame video dalam piksel.
        height (int): Tinggi frame video dalam piksel.
        fps (float): Frame rate video sumber.
        has_audio (bool): True jika file memiliki stream audio.
        audio_codec (Optional[str]): Nama codec audio jika tersedia.
        audio_sample_rate (Optional[int]): Sample rate audio dalam Hz.
        audio_channels (Optional[int]): Jumlah kanal audio.
        file_size_bytes (int): Ukuran file sumber dalam byte.
        format_name (str): Nama container format dari FFprobe.
    """

    duration: float
    width: int
    height: int
    fps: float
    has_audio: bool
    audio_codec: Optional[str]
    audio_sample_rate: Optional[int]
    audio_channels: Optional[int]
    file_size_bytes: int
    format_name: str


def _parse_fraction_fps(raw_value: Optional[str]) -> float:
    """
    Mengonversi string rasio FPS dari FFprobe (misal '30000/1001') ke float.

    Args:
        raw_value (Optional[str]): String rasio frame rate.

    Returns:
        float: Nilai FPS dalam float, atau 0.0 jika tidak valid.
    """
    if not raw_value or raw_value in ("0/0", "N/A"):
        return 0.0
    try:
        if "/" in raw_value:
            num_str, den_str = raw_value.split("/", 1)
            den: float = float(den_str)
            if den <= 0:
                return 0.0
            return float(num_str) / den
        return float(raw_value)
    except (ValueError, ZeroDivisionError):
        return 0.0


def _run_ffprobe_json(file_path: str) -> Dict[str, Any]:
    """
    Menjalankan FFprobe dengan output JSON untuk membaca stream dan format media.

    Args:
        file_path (str): Path ke file media.

    Returns:
        Dict[str, Any]: Objek hasil parsing JSON dari FFprobe.
    """
    if not os.path.isfile(file_path):
        raise FileNotFoundError(f"File media tidak ditemukan: {file_path}")

    cmd: List[str] = [
        "ffprobe",
        "-v",
        "quiet",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        file_path,
    ]
    try:
        res = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=20,
            check=False,
        )
    except FileNotFoundError as exc:
        raise RuntimeError("FFprobe tidak ditemukan di sistem PATH.") from exc
    except subprocess.SubprocessError as exc:
        raise RuntimeError(f"Gagal menjalankan FFprobe: {exc}") from exc

    if res.returncode != 0 or not res.stdout.strip():
        raise ValueError("File media rusak atau tidak dapat dibaca oleh FFprobe.")

    try:
        parsed: Dict[str, Any] = json.loads(res.stdout)
        return parsed
    except json.JSONDecodeError as exc:
        raise ValueError(f"Output FFprobe bukan JSON yang valid: {exc}") from exc


def probe_media(file_path: str) -> MediaMetadata:
    """
    Membaca metadata video dan audio tanpa memuat seluruh frame ke memori.

    Args:
        file_path (str): Path ke file video sumber.

    Returns:
        MediaMetadata: Metadata terstruktur untuk proses trimming dan rendering.
    """
    data: Dict[str, Any] = _run_ffprobe_json(file_path)
    streams: List[Dict[str, Any]] = data.get("streams", [])
    fmt: Dict[str, Any] = data.get("format", {})

    video_stream: Optional[Dict[str, Any]] = None
    audio_stream: Optional[Dict[str, Any]] = None

    for stream in streams:
        codec_type: str = str(stream.get("codec_type", ""))
        if codec_type == "video" and video_stream is None:
            video_stream = stream
        elif codec_type == "audio" and audio_stream is None:
            audio_stream = stream

    if video_stream is None:
        raise ValueError("File tidak memiliki stream video yang valid.")

    width: int = int(video_stream.get("width", 0) or 0)
    height: int = int(video_stream.get("height", 0) or 0)

    # Koreksi dimensi jika video memiliki rotasi metadata (90 atau 270 derajat)
    rotation: int = 0
    tags: Dict[str, Any] = video_stream.get("tags", {}) or {}
    if "rotate" in tags:
        try:
            rotation = abs(int(tags["rotate"])) % 360
        except (ValueError, TypeError):
            rotation = 0
    for side_data in video_stream.get("side_data_list", []) or []:
        if "rotation" in side_data:
            try:
                rotation = abs(int(side_data["rotation"])) % 360
            except (ValueError, TypeError):
                pass
    if rotation in (90, 270):
        width, height = height, width

    fps: float = _parse_fraction_fps(video_stream.get("avg_frame_rate"))
    if fps <= 0 or fps > 240:
        fps = _parse_fraction_fps(video_stream.get("r_frame_rate"))
    if fps <= 0 or fps > 240:
        fps = 30.0

    duration: float = 0.0
    for raw_dur in (fmt.get("duration"), video_stream.get("duration")):
        if raw_dur and raw_dur != "N/A":
            try:
                duration = float(raw_dur)
                if duration > 0:
                    break
            except ValueError:
                continue

    has_audio: bool = audio_stream is not None
    audio_codec: Optional[str] = (
        str(audio_stream.get("codec_name")) if audio_stream else None
    )
    audio_sample_rate: Optional[int] = None
    audio_channels: Optional[int] = None
    if audio_stream:
        try:
            audio_sample_rate = int(audio_stream.get("sample_rate", 0) or 0) or None
        except (ValueError, TypeError):
            audio_sample_rate = None
        try:
            audio_channels = int(audio_stream.get("channels", 0) or 0) or None
        except (ValueError, TypeError):
            audio_channels = None

    file_size_bytes: int = os.path.getsize(file_path)
    format_name: str = str(fmt.get("format_name", "unknown"))

    return MediaMetadata(
        duration=round(duration, 3),
        width=width,
        height=height,
        fps=round(fps, 3),
        has_audio=has_audio,
        audio_codec=audio_codec,
        audio_sample_rate=audio_sample_rate,
        audio_channels=audio_channels,
        file_size_bytes=file_size_bytes,
        format_name=format_name,
    )


def probe_webp_info(file_path: str) -> Dict[str, Any]:
    """
    Memeriksa properti teknis file Animated WebP (dimensi, jumlah frame,
    durasi total, durasi frame minimal, dan ukuran) menggunakan Pillow.

    Args:
        file_path (str): Path file .webp.

    Returns:
        Dict[str, Any]: Kamus berisi hasil inspeksi WebP.
    """
    if not os.path.isfile(file_path):
        raise FileNotFoundError(f"File WebP tidak ditemukan: {file_path}")

    size_bytes: int = os.path.getsize(file_path)
    try:
        with Image.open(file_path) as img:
            width, height = img.size
            image_format: str = str(img.format or "")
            n_frames: int = int(getattr(img, "n_frames", 1))
            is_animated: bool = bool(getattr(img, "is_animated", n_frames > 1))

            total_ms: int = 0
            min_frame_ms: int = 0
            durations: List[int] = []

            for frame_idx in range(n_frames):
                img.seek(frame_idx)
                frame_dur: int = int(img.info.get("duration", 0) or 0)
                if frame_dur > 0:
                    durations.append(frame_dur)
                    total_ms += frame_dur

            if durations:
                min_frame_ms = min(durations)
    except Exception as exc:
        raise ValueError(f"Gagal membaca properti file WebP: {exc}") from exc

    return {
        "valid": image_format.upper() == "WEBP",
        "format": image_format,
        "width": width,
        "height": height,
        "size_bytes": size_bytes,
        "size_kb": round(size_bytes / 1024.0, 2),
        "is_animated": is_animated,
        "frame_count": n_frames,
        "duration_seconds": round(total_ms / 1000.0, 3),
        "min_frame_ms": min_frame_ms,
    }


def probe_opus_info(file_path: str) -> Dict[str, Any]:
    """
    Memeriksa kepatuhan file suara .opus (container Ogg, codec opus,
    kanal, sample rate, durasi, dan ukuran) menggunakan FFprobe.

    Args:
        file_path (str): Path file .opus.

    Returns:
        Dict[str, Any]: Kamus berisi hasil inspeksi audio Opus.
    """
    data: Dict[str, Any] = _run_ffprobe_json(file_path)
    streams: List[Dict[str, Any]] = data.get("streams", [])
    fmt: Dict[str, Any] = data.get("format", {})
    size_bytes: int = os.path.getsize(file_path)

    audio_stream: Optional[Dict[str, Any]] = None
    for stream in streams:
        if stream.get("codec_type") == "audio":
            audio_stream = stream
            break

    if audio_stream is None:
        return {
            "valid": False,
            "format_name": str(fmt.get("format_name", "")),
            "codec": "",
            "channels": 0,
            "sample_rate": 0,
            "duration_seconds": 0.0,
            "size_bytes": size_bytes,
            "size_kb": round(size_bytes / 1024.0, 2),
        }

    format_name: str = str(fmt.get("format_name", "")).lower()
    codec_name: str = str(audio_stream.get("codec_name", "")).lower()
    channels: int = int(audio_stream.get("channels", 0) or 0)
    sample_rate: int = int(audio_stream.get("sample_rate", 0) or 0)

    duration: float = 0.0
    for raw_dur in (fmt.get("duration"), audio_stream.get("duration")):
        if raw_dur and raw_dur != "N/A":
            try:
                duration = float(raw_dur)
                if duration > 0:
                    break
            except ValueError:
                continue

    is_ogg_opus: bool = ("ogg" in format_name) and (codec_name == "opus")
    return {
        "valid": is_ogg_opus,
        "format_name": format_name,
        "codec": codec_name,
        "channels": channels,
        "sample_rate": sample_rate,
        "duration_seconds": round(duration, 3),
        "size_bytes": size_bytes,
        "size_kb": round(size_bytes / 1024.0, 2),
    }


def extract_waveform_peaks(
    file_path: str,
    max_points: int = 6000,
) -> Dict[str, Any]:
    """
    Mengekstrak array puncak amplitudo audio resolusi tinggi (0-100) dari video
    menggunakan FFmpeg PCM mono berkecepatan tinggi tanpa memuat file penuh ke RAM browser.

    Args:
        file_path (str): Path ke file video sumber.
        max_points (int): Jumlah maksimum titik puncak pada array keluaran.

    Returns:
        Dict[str, Any]: Kamus berisi status has_audio, duration, point_count, dan peaks.
    """
    meta: MediaMetadata = probe_media(file_path)
    if not meta.has_audio or meta.duration <= 0.0:
        return {
            "has_audio": False,
            "duration": meta.duration,
            "point_count": 0,
            "peaks": [],
        }

    # Hitung kerapatan titik adaptif (~40 titik/detik, dibatasi 1200..max_points)
    target_points: int = min(
        max(100, int(max_points)),
        max(1200, int(round(meta.duration * 40.0))),
    )
    # Oversampling 4x per bucket agar puncak gelombang tetap tajam saat di-zoom
    sample_rate: int = max(
        400,
        min(4000, int(round((target_points / max(0.5, meta.duration)) * 4.0))),
    )

    cmd: List[str] = [
        "ffmpeg",
        "-v",
        "error",
        "-i",
        file_path,
        "-vn",
        "-ac",
        "1",
        "-ar",
        str(sample_rate),
        "-f",
        "s16le",
        "pipe:1",
    ]

    try:
        res = subprocess.run(
            cmd,
            capture_output=True,
            timeout=30,
            check=False,
        )
    except (FileNotFoundError, subprocess.SubprocessError) as exc:
        raise RuntimeError(f"Gagal mengekstrak waveform FFmpeg: {exc}") from exc

    raw_bytes: bytes = res.stdout or b""
    usable_len: int = len(raw_bytes) - (len(raw_bytes) % 2)
    if res.returncode != 0 or usable_len < 2:
        return {
            "has_audio": False,
            "duration": meta.duration,
            "point_count": 0,
            "peaks": [],
        }

    samples = array.array("h")
    samples.frombytes(raw_bytes[:usable_len])
    if sys.byteorder != "little":
        samples.byteswap()

    total_samples: int = len(samples)
    actual_points: int = min(target_points, total_samples)
    raw_peaks: List[int] = []
    global_max: int = 1

    # Reduksi sampel PCM menjadi bucket amplitudo maksimum per titik
    for idx in range(actual_points):
        start_idx: int = (idx * total_samples) // actual_points
        end_idx: int = max(start_idx + 1, ((idx + 1) * total_samples) // actual_points)
        local_max: int = 0
        for sample_val in samples[start_idx:end_idx]:
            amp: int = -sample_val if sample_val < 0 else sample_val
            if amp > local_max:
                local_max = amp
        raw_peaks.append(local_max)
        if local_max > global_max:
            global_max = local_max

    normalized: List[int] = [
        max(4, min(100, int(round((val / global_max) * 100.0))))
        for val in raw_peaks
    ]

    return {
        "has_audio": True,
        "duration": meta.duration,
        "point_count": len(normalized),
        "peaks": normalized,
    }

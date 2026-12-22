import os
import shutil
import time
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional

from src.audio_processor import AudioRenderResult, extract_sticker_audio
from src.config import (
    COMFORT_QUALITY_FLOOR,
    DEFAULT_AUDIO_BITRATE,
    DEFAULT_INITIAL_QUALITY,
    MAX_ANIMATED_WEBP_BYTES,
    MAX_DURATION_SECONDS,
    MAX_SOUND_BYTES,
    MIN_DURATION_SECONDS,
)
from src.helpers import fmt_ts, safe_mkdir, sanitize_whatsapp_filename
from src.media_probe import MediaMetadata, probe_media
from src.video_processor import FramingConfig, WebPRenderResult, render_animated_webp


@dataclass
class SyncStickerResult:
    """
    Hasil gabungan pipeline sinkron Animated WebP dan Ogg Opus Sound Sticker.

    Attributes:
        status (int): 0 sukses, -1 dibatalkan, -2 gagal.
        webp_path (str): Path file .webp hasil render.
        webp_filename (str): Nama file .webp yang sudah disanitasi.
        opus_path (Optional[str]): Path file .opus jika audio disertakan & tersedia.
        opus_filename (Optional[str]): Nama file .opus yang sudah disanitasi.
        has_sound (bool): True jika file audio .opus berhasil dibuat.
        audio_skipped_reason (str): Penjelasan jika audio tidak dibuat.
        webp_size_bytes (int): Ukuran .webp dalam byte.
        webp_size_kb (float): Ukuran .webp dalam KB.
        opus_size_bytes (int): Ukuran .opus dalam byte.
        opus_size_kb (float): Ukuran .opus dalam KB.
        final_fps (float): FPS akhir stiker WebP.
        final_quality (int): Kualitas WebP akhir.
        target_duration (float): Durasi trim target dalam detik.
        webp_duration (float): Durasi aktual .webp dalam detik.
        opus_duration (float): Durasi aktual .opus dalam detik.
        sync_drift_ms (float): Selisih durasi antara .webp dan .opus dalam milidetik.
        frame_count (int): Total frame pada .webp.
        min_frame_ms (int): Durasi frame minimum dalam ms.
        iterations (int): Total iterasi pencarian kualitas WebP.
        fps_history (List[Dict[str, Any]]): Riwayat evaluasi Auto Smart FPS Ladder.
        local_output_paths (List[str]): Daftar path salinan lokal di output/ jika aktif.
        error_message (str): Pesan kesalahan jika gagal.
    """

    status: int
    webp_path: str = ""
    webp_filename: str = ""
    opus_path: Optional[str] = None
    opus_filename: Optional[str] = None
    has_sound: bool = False
    audio_skipped_reason: str = ""
    webp_size_bytes: int = 0
    webp_size_kb: float = 0.0
    opus_size_bytes: int = 0
    opus_size_kb: float = 0.0
    final_fps: float = 0.0
    final_quality: int = 0
    target_duration: float = 0.0
    webp_duration: float = 0.0
    opus_duration: float = 0.0
    sync_drift_ms: float = 0.0
    frame_count: int = 0
    min_frame_ms: int = 0
    iterations: int = 0
    fps_history: List[Dict[str, Any]] = field(default_factory=list)
    local_output_paths: List[str] = field(default_factory=list)
    error_message: str = ""


def process_video_to_sound_sticker(
    video_path: str,
    output_dir: str,
    base_name: Optional[str] = None,
    start_time: float = 0.0,
    end_time: Optional[float] = None,
    framing: Optional[FramingConfig] = None,
    fps_mode: str = "auto_smart",
    manual_fps: float = 24.0,
    initial_quality: int = DEFAULT_INITIAL_QUALITY,
    comfort_quality_floor: int = COMFORT_QUALITY_FLOOR,
    include_audio: bool = True,
    audio_bitrate: str = DEFAULT_AUDIO_BITRATE,
    normalize_loudness: bool = True,
    save_to_local_output: bool = False,
    local_output_dir: str = "output",
    cancel_check_func: Callable[[], bool] = lambda: False,
    progress_callback: Optional[Callable[[Dict[str, Any]], None]] = None,
) -> SyncStickerResult:
    """
    Orkestrator utama untuk memecah video menjadi pasangan stiker WhatsApp
    Animated .webp (<= 500 KB) dan audio Ogg .opus (<= 256 KB) secara sinkron.

    Args:
        video_path (str): Path ke file video sumber.
        output_dir (str): Direktori penyimpanan output sesi.
        base_name (Optional[str]): Nama dasar opsional untuk file output.
        start_time (float): Waktu mulai trim dalam detik.
        end_time (Optional[float]): Waktu akhir trim dalam detik.
        framing (Optional[FramingConfig]): Pengaturan framing 512x512.
        fps_mode (str): 'auto_smart' atau 'manual'.
        manual_fps (float): FPS target saat mode manual.
        initial_quality (int): Kualitas awal pencarian WebP (1-100).
        comfort_quality_floor (int): Ambang kualitas nyaman sebelum turun FPS.
        include_audio (bool): Jika True ekstrak audio ke .opus bila tersedia.
        audio_bitrate (str): Bitrate target .opus ('32k', '48k', '64k').
        normalize_loudness (bool): Jika True aktifkan filter loudnorm.
        save_to_local_output (bool): Jika True salin juga hasil ke folder output/.
        local_output_dir (str): Direktori output lokal pengguna.
        cancel_check_func (Callable[[], bool]): Fungsi pemeriksa batal.
        progress_callback (Optional[Callable]): Callback progres SSE.

    Returns:
        SyncStickerResult: Laporan lengkap hasil render visual, audio, dan drift sinkronisasi.
    """
    try:
        meta: MediaMetadata = probe_media(video_path)
    except Exception as exc:
        return SyncStickerResult(
            status=-2,
            error_message=f"Gagal membaca metadata video: {exc}",
        )

    safe_mkdir(output_dir)

    # Normalisasi rentang trim dan batasi ketat <= 10.0 detik sesuai aturan WhatsApp
    safe_start: float = max(0.0, float(start_time))
    if meta.duration > 0 and safe_start >= meta.duration:
        safe_start = max(0.0, meta.duration - MIN_DURATION_SECONDS)

    resolved_end: float = (
        float(end_time) if end_time is not None else meta.duration
    )
    if meta.duration > 0:
        resolved_end = min(resolved_end, meta.duration)

    raw_duration: float = resolved_end - safe_start
    if raw_duration < MIN_DURATION_SECONDS:
        raw_duration = min(
            MAX_DURATION_SECONDS,
            max(MIN_DURATION_SECONDS, meta.duration - safe_start),
        )
    clamped_duration: float = round(
        max(MIN_DURATION_SECONDS, min(MAX_DURATION_SECONDS, raw_duration)), 3
    )

    # Gunakan nama file murni berbasis timestamp milidetik (YYYYMMDDHHMMSSmmm)
    del base_name
    unique_stem: str = fmt_ts()
    while os.path.exists(os.path.join(output_dir, f"{unique_stem}.webp")):
        time.sleep(0.002)
        unique_stem = fmt_ts()
    webp_filename: str = sanitize_whatsapp_filename(unique_stem, ".webp")
    opus_filename: str = sanitize_whatsapp_filename(unique_stem, ".opus")

    webp_path: str = os.path.join(output_dir, webp_filename)
    opus_path: str = os.path.join(output_dir, opus_filename)
    active_framing: FramingConfig = framing or FramingConfig(mode="center_crop")

    if progress_callback is not None:
        progress_callback(
            {
                "phase": "started",
                "message": (
                    f"Memulai render sinkron ({clamped_duration:.2f}s, "
                    f"framing={active_framing.mode}, audio={'ON' if include_audio else 'OFF'})"
                ),
            }
        )

    # Tahap 1: Render visual Animated WebP 512x512
    webp_res: WebPRenderResult = render_animated_webp(
        video_path=video_path,
        start_time=safe_start,
        duration=clamped_duration,
        output_path=webp_path,
        src_width=meta.width,
        src_height=meta.height,
        source_fps=meta.fps,
        framing=active_framing,
        fps_mode=fps_mode,
        manual_fps=manual_fps,
        initial_quality=initial_quality,
        comfort_quality_floor=comfort_quality_floor,
        target_size=MAX_ANIMATED_WEBP_BYTES,
        cancel_check_func=cancel_check_func,
        progress_callback=progress_callback,
    )

    if webp_res.status != 0:
        return SyncStickerResult(
            status=webp_res.status,
            target_duration=clamped_duration,
            iterations=webp_res.iterations,
            fps_history=webp_res.fps_history,
            error_message=webp_res.error_message,
        )

    # Tahap 2: Ekstraksi & encoding audio Ogg Opus jika diaktifkan
    audio_res: Optional[AudioRenderResult] = None
    audio_skipped_reason: str = ""
    final_opus_path: Optional[str] = None
    final_opus_name: Optional[str] = None

    if include_audio:
        if not meta.has_audio:
            audio_skipped_reason = "Video sumber tidak memiliki track audio."
        else:
            audio_res = extract_sticker_audio(
                video_path=video_path,
                start_time=safe_start,
                duration=clamped_duration,
                output_path=opus_path,
                has_audio_stream=meta.has_audio,
                bitrate=audio_bitrate,
                normalize_loudness=normalize_loudness,
                max_bytes=MAX_SOUND_BYTES,
                cancel_check_func=cancel_check_func,
                progress_callback=progress_callback,
            )
            if audio_res.status == -1:
                return SyncStickerResult(
                    status=-1,
                    target_duration=clamped_duration,
                    iterations=webp_res.iterations,
                    fps_history=webp_res.fps_history,
                    error_message="Render dibatalkan saat mengodekan audio.",
                )
            if audio_res.status == 0:
                final_opus_path = audio_res.output_path
                final_opus_name = opus_filename
            else:
                audio_skipped_reason = (
                    audio_res.error_message or "Audio tidak dapat diekstrak."
                )
    else:
        audio_skipped_reason = "Audio dimatikan oleh pengguna."

    # Tahap 3: Hitung selisih durasi (sync drift) antara WebP dan Opus
    has_sound: bool = final_opus_path is not None and audio_res is not None
    opus_duration: float = audio_res.duration_seconds if has_sound and audio_res else 0.0
    sync_drift_ms: float = (
        round(abs(webp_res.duration_seconds - opus_duration) * 1000.0, 1)
        if has_sound and webp_res.duration_seconds > 0 and opus_duration > 0
        else 0.0
    )

    # Tahap 4: Opsional salin ke folder output lokal untuk alur pengguna desktop
    local_copies: List[str] = []
    if save_to_local_output:
        try:
            safe_mkdir(local_output_dir)
            local_webp: str = os.path.join(local_output_dir, webp_filename)
            shutil.copyfile(webp_res.output_path, local_webp)
            local_copies.append(local_webp)
            if has_sound and final_opus_path and final_opus_name:
                local_opus: str = os.path.join(local_output_dir, final_opus_name)
                shutil.copyfile(final_opus_path, local_opus)
                local_copies.append(local_opus)
        except OSError:
            pass

    if progress_callback is not None:
        progress_callback(
            {
                "phase": "completed",
                "fps": webp_res.final_fps,
                "quality": webp_res.final_quality,
                "size_kb": webp_res.size_kb,
                "opus_kb": audio_res.size_kb if has_sound and audio_res else 0.0,
                "sync_drift_ms": sync_drift_ms,
                "fps_history": webp_res.fps_history,
                "message": "Render stiker selesai dan terverifikasi.",
            }
        )

    return SyncStickerResult(
        status=0,
        webp_path=webp_res.output_path,
        webp_filename=webp_filename,
        opus_path=final_opus_path,
        opus_filename=final_opus_name,
        has_sound=has_sound,
        audio_skipped_reason=audio_skipped_reason,
        webp_size_bytes=webp_res.size_bytes,
        webp_size_kb=webp_res.size_kb,
        opus_size_bytes=audio_res.size_bytes if has_sound and audio_res else 0,
        opus_size_kb=audio_res.size_kb if has_sound and audio_res else 0.0,
        final_fps=webp_res.final_fps,
        final_quality=webp_res.final_quality,
        target_duration=clamped_duration,
        webp_duration=webp_res.duration_seconds,
        opus_duration=opus_duration,
        sync_drift_ms=sync_drift_ms,
        frame_count=webp_res.frame_count,
        min_frame_ms=webp_res.min_frame_ms,
        iterations=webp_res.iterations,
        fps_history=webp_res.fps_history,
        local_output_paths=local_copies,
    )

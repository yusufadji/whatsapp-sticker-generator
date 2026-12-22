import os
import shutil
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional, Tuple

from src.config import (
    COMFORT_QUALITY_FLOOR,
    DEFAULT_INITIAL_QUALITY,
    FPS_LADDER,
    MAX_ANIMATED_WEBP_BYTES,
    MAX_DURATION_SECONDS,
    MIN_DURATION_SECONDS,
    STICKER_DIMENSION,
    TARGET_SWEET_SPOT_RATIO,
    WEBP_COMPRESSION_LEVEL,
)
from src.helpers import (
    check_ffmpeg_codecs,
    fmt_ts,
    run_proc_and_wait,
    safe_mkdir,
    safe_remove,
)
from src.media_probe import probe_webp_info


@dataclass(frozen=True)
class FramingConfig:
    """
    Konfigurasi pemotongan dan penyesuaian bingkai video ke kanvas 512x512.

    Attributes:
        mode (str): Mode framing ('center_crop', 'fit_pad', atau 'custom_crop').
        crop_x (float): Posisi kiri kotak crop ternormalisasi (0.0 sampai 1.0).
        crop_y (float): Posisi atas kotak crop ternormalisasi (0.0 sampai 1.0).
        crop_size (float): Rasio sisi persegi terhadap sisi terkecil video (0.1 - 1.0).
    """

    mode: str = "center_crop"
    crop_x: float = 0.0
    crop_y: float = 0.0
    crop_size: float = 1.0


@dataclass
class WebPRenderResult:
    """
    Hasil akhir proses perenderan Animated WebP beserta riwayat pencarian FPS.

    Attributes:
        status (int): 0 sukses, -1 dibatalkan, -2 gagal kompresi/FFmpeg.
        output_path (str): Path absolut atau relatif file .webp hasil render.
        size_bytes (int): Ukuran akhir dalam byte.
        size_kb (float): Ukuran akhir dalam KB.
        final_fps (float): FPS akhir yang terkunci di bawah batas ukuran.
        final_quality (int): Kualitas qscale akhir (1-100).
        duration_seconds (float): Durasi aktual animasi WebP dalam detik.
        frame_count (int): Jumlah frame pada file WebP.
        min_frame_ms (int): Durasi frame terpendek dalam milidetik.
        iterations (int): Total iterasi encode yang dijalankan.
        fps_history (List[Dict[str, Any]]): Riwayat status tiap anak tangga FPS.
        error_message (str): Pesan kesalahan jika gagal.
    """

    status: int
    output_path: str = ""
    size_bytes: int = 0
    size_kb: float = 0.0
    final_fps: float = 0.0
    final_quality: int = 0
    duration_seconds: float = 0.0
    frame_count: int = 0
    min_frame_ms: int = 0
    iterations: int = 0
    fps_history: List[Dict[str, Any]] = field(default_factory=list)
    error_message: str = ""


def build_framing_filter(
    framing: FramingConfig,
    src_width: int,
    src_height: int,
) -> str:
    """
    Menyusun rantai filter video FFmpeg untuk menghasilkan bingkai tepat 512x512
    tanpa distorsi proporsi.

    Args:
        framing (FramingConfig): Konfigurasi mode framing dari pengguna.
        src_width (int): Lebar video sumber dalam piksel.
        src_height (int): Tinggi video sumber dalam piksel.

    Returns:
        str: String filter video FFmpeg sebelum filter fps dan setpts.
    """
    dim: int = STICKER_DIMENSION
    mode: str = framing.mode.strip().lower()

    if mode == "fit_pad":
        # Skala bicubic proporsional, lalu ubah ke RGBA sebelum pad agar bantalan transparan
        return (
            f"scale={dim}:{dim}:force_original_aspect_ratio=decrease,"
            "format=rgba,"
            f"pad={dim}:{dim}:(ow-iw)/2:(oh-ih)/2:color=0x00000000"
        )

    if mode == "custom_crop" and src_width > 0 and src_height > 0:
        # Hitung kotak crop 1:1 berdasarkan koordinat ternormalisasi
        min_side: int = min(src_width, src_height)
        clamped_scale: float = max(0.1, min(1.0, float(framing.crop_size)))
        crop_side: int = max(16, int(round(min_side * clamped_scale)))
        crop_side = min(crop_side, src_width, src_height)

        max_x: int = max(0, src_width - crop_side)
        max_y: int = max(0, src_height - crop_side)
        offset_x: int = int(round(max(0.0, min(1.0, float(framing.crop_x))) * src_width))
        offset_y: int = int(round(max(0.0, min(1.0, float(framing.crop_y))) * src_height))
        offset_x = max(0, min(max_x, offset_x))
        offset_y = max(0, min(max_y, offset_y))

        return (
            f"crop={crop_side}:{crop_side}:{offset_x}:{offset_y},"
            f"scale={dim}:{dim}"
        )

    # Default: potong persegi tepat di tengah video lalu skala bicubic ke 512x512
    return f"crop='min(iw,ih)':'min(iw,ih)',scale={dim}:{dim}"


def build_seek_args(video_path: str, start_time: float, duration: float) -> List[str]:
    """
    Menyusun argumen input dan pemotongan waktu presisi mikrodetik (input seeking
    sebelum -i) agar timestamp awal video dan audio tetap sinkron tanpa error
    pembulatan milidetik.

    Args:
        video_path (str): Path ke file video sumber.
        start_time (float): Waktu mulai dalam detik.
        duration (float): Durasi klip dalam detik.

    Returns:
        List[str]: Daftar argumen FFmpeg untuk input dan pemotongan akurat.
    """
    safe_start: float = max(0.0, float(start_time))
    safe_duration: float = max(
        0.03, min(MAX_DURATION_SECONDS + 0.005, float(duration))
    )

    return [
        "-ss",
        f"{safe_start:.6f}",
        "-i",
        video_path,
        "-t",
        f"{safe_duration:.6f}",
    ]


def _compute_video_frame_guard(
    start_time: float,
    duration: float,
    target_fps: float,
) -> Tuple[float, float, int]:
    """
    Menghitung jendela guard-band mikrodetik dan batas frame maksimal (-frames:v)
    untuk decoder video agar frame pada batas PTS >= end_time tidak bocor masuk
    menjadi +1 frame ekstra akibat pembulatan float atau timescale container.

    Args:
        start_time (float): Waktu mulai klip dalam detik.
        duration (float): Durasi eksak klip dalam detik.
        target_fps (float): Target FPS output Animated WebP.

    Returns:
        Tuple[float, float, int]: (guarded_start, guarded_duration, expected_frames).
    """
    safe_start: float = max(0.0, float(start_time))
    safe_duration: float = max(0.03, min(MAX_DURATION_SECONDS, float(duration)))
    safe_fps: float = max(1.0, float(target_fps))

    # Geser awal -0.5 ms untuk menyerap jitter timescale tanpa menarik frame sebelumnya
    guarded_start: float = max(0.0, safe_start - 0.0005) if safe_start > 0.0 else 0.0
    start_shift: float = safe_start - guarded_start

    # Kurangi akhir video 1.5 ms agar decoder berhenti sebelum PTS frame berikutnya
    guarded_duration: float = max(0.03, (safe_duration + start_shift) - 0.0015)

    # Kunci batas frame output secara eksplisit sesuai durasi eksak dan target FPS
    expected_frames: int = max(1, int(round(safe_duration * safe_fps)))
    return guarded_start, guarded_duration, expected_frames


def _select_webp_encoder() -> str:
    """
    Memilih encoder WebP utama dengan prioritas libwebp (kompresi frame bersih
    ala v2.0) dan fallback ke libwebp_anim bila libwebp tidak tersedia.

    Returns:
        str: Nama encoder ('libwebp' atau 'libwebp_anim').
    """
    codecs: Dict[str, bool] = check_ffmpeg_codecs()
    if codecs.get("libwebp", False):
        return "libwebp"
    return "libwebp_anim"


def _build_fps_candidates(
    fps_mode: str,
    source_fps: float,
    manual_fps: float,
) -> List[float]:
    """
    Menentukan daftar kandidat FPS sesuai mode Auto Smart Ladder atau Manual Preset.

    Args:
        fps_mode (str): 'auto_smart' atau 'manual'.
        source_fps (float): FPS asli video sumber.
        manual_fps (float): FPS target jika pengguna memilih mode manual.

    Returns:
        List[float]: Daftar FPS yang akan dievaluasi secara berurutan.
    """
    if fps_mode == "manual":
        clamped_fps: float = max(4.0, min(60.0, float(manual_fps)))
        return [round(clamped_fps, 2)]

    # Saring tangga FPS agar tidak melebihi FPS asli video (toleransi +0.5 FPS)
    safe_src_fps: float = source_fps if source_fps > 0 else 30.0
    candidates: List[float] = [
        fps for fps in FPS_LADDER if fps <= safe_src_fps + 0.5
    ]
    if not candidates:
        candidates = [min(FPS_LADDER[-1], max(4.0, round(safe_src_fps, 2)))]
    return candidates


def _encode_single_webp_pass(
    video_path: str,
    start_time: float,
    duration: float,
    framing_filter: str,
    fps: float,
    quality: int,
    encoder: str,
    out_path: str,
    cancel_check_func: Callable[[], bool],
) -> Tuple[int, int, str]:
    """
    Menjalankan satu iterasi encode Animated WebP melalui FFmpeg.

    Args:
        video_path (str): Path video sumber.
        start_time (float): Waktu mulai dalam detik.
        duration (float): Durasi klip dalam detik.
        framing_filter (str): Filter crop/scale/pad 512x512.
        fps (float): Target frame rate.
        quality (int): Kualitas WebP (1-100).
        encoder (str): Nama encoder libwebp.
        out_path (str): Path file tujuan sementara.
        cancel_check_func (Callable[[], bool]): Pemeriksa pembatalan.

    Returns:
        Tuple[int, int, str]: (status_code, size_bytes, error_message).
    """
    guarded_start, guarded_duration, expected_frames = _compute_video_frame_guard(
        start_time=start_time,
        duration=duration,
        target_fps=fps,
    )
    vf_chain: str = f"{framing_filter},setpts=PTS-STARTPTS,fps={fps:.4f}"
    pix_fmt_args: List[str] = (
        ["-pix_fmt", "yuva420p"] if "format=rgba" in framing_filter else []
    )
    cmd: List[str] = [
        "ffmpeg",
        "-y",
        "-nostats",
        "-loglevel",
        "error",
        *build_seek_args(video_path, guarded_start, guarded_duration),
        "-vf",
        vf_chain,
        *pix_fmt_args,
        "-frames:v",
        str(expected_frames),
        "-c:v",
        encoder,
        "-loop",
        "0",
        "-lossless",
        "0",
        "-compression_level",
        str(WEBP_COMPRESSION_LEVEL),
        "-qscale",
        str(quality),
        "-an",
        out_path,
    ]

    rc, err_msg = run_proc_and_wait(cmd, cancel_check_func)
    if rc != 0:
        safe_remove(out_path)
        return rc, 0, err_msg

    try:
        size_bytes: int = os.path.getsize(out_path)
    except OSError as exc:
        safe_remove(out_path)
        return -2, 0, f"Gagal membaca ukuran file hasil render: {exc}"

    return 0, size_bytes, ""


def _search_optimal_quality_for_fps(
    candidate_fps: float,
    low_q: int,
    low_size: int,
    high_q: Optional[int],
    high_size: Optional[int],
    target_size: int,
    sweet_spot_bytes: int,
    try_encode_fn: Callable[[float, int], Tuple[int, int]],
    max_steps: int = 8,
) -> Tuple[int, int, int]:
    """
    Mencari kualitas integer WebP tertinggi yang tetap <= target_size pada satu FPS
    menggunakan metode Galloping Bracket dilanjutkan Safeguarded Secant (interpolasi
    linear dengan fallback bisection) hingga konvergen eksak (low_q + 1 == high_q)
    atau menyentuh sweet spot >= 99% batas ukuran.

    Args:
        candidate_fps (float): FPS yang sedang dikunci.
        low_q (int): Batas bawah kualitas yang sudah terbukti <= target_size.
        low_size (int): Ukuran file (byte) pada low_q.
        high_q (Optional[int]): Batas atas kualitas (> target_size) jika sudah diketahui.
        high_size (Optional[int]): Ukuran file (byte) pada high_q jika sudah diketahui.
        target_size (int): Batas ukuran maksimal dalam byte (500 KB).
        sweet_spot_bytes (int): Ambang berhenti awal ketat (99% dari target_size).
        try_encode_fn (Callable): Fungsi percobaan encode satu iterasi.
        max_steps (int): Batas pengaman jumlah langkah pencarian.

    Returns:
        Tuple[int, int, int]: (status_code, best_q, best_size_bytes).
    """
    if low_size >= sweet_spot_bytes or low_q >= 100:
        return 0, low_q, low_size

    tried: Dict[int, int] = {low_q: low_size}
    if high_q is not None and high_size is not None:
        tried[high_q] = high_size

    steps: int = 0
    gallop_step: int = 0

    # Fase 1: Galloping Bracket untuk menemukan batas atas high_q secara adaptif
    while high_q is None and low_q < 100 and steps < max_steps:
        headroom: float = max(0.0, (target_size - low_size) / max(1, low_size))
        if gallop_step == 0:
            # Langkah awal proporsional terhadap sisa ruang (hindari lompatan buta)
            gallop_step = max(
                4,
                min(60, int(round(max(15.0, float(low_q)) * headroom * 3.0))),
            )
        else:
            gallop_step = min(60, gallop_step * 2)

        probe_q: int = min(100, low_q + gallop_step)
        if probe_q <= low_q or probe_q in tried:
            break

        rc, probe_size = try_encode_fn(candidate_fps, probe_q)
        if rc == -1:
            return -1, low_q, low_size
        if rc != 0:
            return 0, low_q, low_size

        tried[probe_q] = probe_size
        steps += 1

        if probe_size <= target_size:
            low_q = probe_q
            low_size = probe_size
            if low_size >= sweet_spot_bytes or low_q >= 100:
                return 0, low_q, low_size
        else:
            high_q = probe_q
            high_size = probe_size

    # Fase 2: Safeguarded Secant (interpolasi linear + pengaman bisection)
    stagnant_low: int = 0
    stagnant_high: int = 0
    aim_bytes: float = target_size * 0.992

    while (
        high_q is not None
        and high_size is not None
        and low_q + 1 < high_q
        and steps < max_steps
    ):
        use_bisection: bool = (
            stagnant_low >= 2
            or stagnant_high >= 2
            or high_size <= low_size + 1024
        )
        if use_bisection:
            next_q: int = (low_q + high_q) // 2
            stagnant_low = 0
            stagnant_high = 0
        else:
            frac: float = (aim_bytes - low_size) / float(high_size - low_size)
            est_q: int = int(round(low_q + frac * (high_q - low_q)))
            next_q = max(low_q + 1, min(high_q - 1, est_q))

        if next_q in tried:
            next_q = (low_q + high_q) // 2
            if next_q in tried or next_q <= low_q or next_q >= high_q:
                break

        rc, next_size = try_encode_fn(candidate_fps, next_q)
        if rc == -1:
            return -1, low_q, low_size
        if rc != 0:
            return 0, low_q, low_size

        tried[next_q] = next_size
        steps += 1

        if next_size <= target_size:
            low_q = next_q
            low_size = next_size
            stagnant_low = 0
            stagnant_high += 1
            if low_size >= sweet_spot_bytes:
                return 0, low_q, low_size
        else:
            high_q = next_q
            high_size = next_size
            stagnant_high = 0
            stagnant_low += 1

    return 0, low_q, low_size


def render_animated_webp(
    video_path: str,
    start_time: float,
    duration: float,
    output_path: str,
    src_width: int,
    src_height: int,
    source_fps: float,
    framing: FramingConfig,
    fps_mode: str = "auto_smart",
    manual_fps: float = 24.0,
    initial_quality: int = DEFAULT_INITIAL_QUALITY,
    comfort_quality_floor: int = COMFORT_QUALITY_FLOOR,
    target_size: int = MAX_ANIMATED_WEBP_BYTES,
    cancel_check_func: Callable[[], bool] = lambda: False,
    progress_callback: Optional[Callable[[Dict[str, Any]], None]] = None,
) -> WebPRenderResult:
    """
    Merender Animated WebP 512x512 dengan Auto Smart FPS Ladder dan Binary Search
    untuk mempertahankan durasi penuh di bawah batas ukuran WhatsApp (500 KB).

    Args:
        video_path (str): Path file video sumber.
        start_time (float): Waktu mulai potong dalam detik.
        duration (float): Durasi potong dalam detik (maks 10.0 detik).
        output_path (str): Path tujuan file .webp.
        src_width (int): Lebar asli video.
        src_height (int): Tinggi asli video.
        source_fps (float): FPS asli video.
        framing (FramingConfig): Konfigurasi framing 1:1.
        fps_mode (str): Mode 'auto_smart' atau 'manual'.
        manual_fps (float): FPS manual saat fps_mode='manual'.
        initial_quality (int): Kualitas awal pencarian (1-100).
        comfort_quality_floor (int): Batas kualitas nyaman sebelum turun tangga FPS.
        target_size (int): Batas ukuran maksimal dalam byte (default 500 KB).
        cancel_check_func (Callable[[], bool]): Fungsi pemeriksa batal.
        progress_callback (Optional[Callable]): Callback progres terstruktur untuk UI.

    Returns:
        WebPRenderResult: Hasil render lengkap beserta metrik ukuran, FPS, dan kualitas.
    """
    safe_dir: str = os.path.dirname(os.path.abspath(output_path))
    safe_mkdir(safe_dir)

    clamped_duration: float = max(
        MIN_DURATION_SECONDS, min(MAX_DURATION_SECONDS, duration)
    )
    clamped_init_q: int = max(1, min(100, int(initial_quality)))
    clamped_floor: int = max(1, min(clamped_init_q, int(comfort_quality_floor)))
    sweet_spot_bytes: int = int(target_size * TARGET_SWEET_SPOT_RATIO)

    framing_filter: str = build_framing_filter(framing, src_width, src_height)
    encoder: str = _select_webp_encoder()
    fps_candidates: List[float] = _build_fps_candidates(
        fps_mode=fps_mode,
        source_fps=source_fps,
        manual_fps=manual_fps,
    )

    tmp_probe_path: str = f"{output_path}.probe.webp"
    best_tmp_path: str = f"{output_path}.best.webp"
    safe_remove(tmp_probe_path)
    safe_remove(best_tmp_path)

    total_iterations: int = 0
    fps_history: List[Dict[str, Any]] = []
    best_size_bytes: int = 0
    best_quality: int = 0
    best_fps: float = 0.0
    last_error: str = ""

    def _emit(
        phase: str,
        fps: float,
        quality: int,
        size_bytes: int,
        message: str,
    ) -> None:
        if progress_callback is not None:
            progress_callback(
                {
                    "phase": phase,
                    "iteration": total_iterations,
                    "fps": fps,
                    "quality": quality,
                    "size_bytes": size_bytes,
                    "size_kb": round(size_bytes / 1024.0, 2),
                    "target_kb": round(target_size / 1024.0, 2),
                    "fps_history": list(fps_history),
                    "message": message,
                }
            )

    def _try_encode(fps: float, quality: int) -> Tuple[int, int]:
        nonlocal total_iterations, best_size_bytes, best_quality, best_fps, last_error
        total_iterations += 1
        rc, size_b, err = _encode_single_webp_pass(
            video_path=video_path,
            start_time=start_time,
            duration=clamped_duration,
            framing_filter=framing_filter,
            fps=fps,
            quality=quality,
            encoder=encoder,
            out_path=tmp_probe_path,
            cancel_check_func=cancel_check_func,
        )
        if rc != 0:
            last_error = err
            return rc, 0

        # Simpan kandidat terbaik yang memenuhi batas ukuran
        if size_b <= target_size and (
            best_fps == 0.0
            or fps > best_fps
            or (fps == best_fps and quality > best_quality)
        ):
            best_size_bytes = size_b
            best_quality = quality
            best_fps = fps
            try:
                shutil.copyfile(tmp_probe_path, best_tmp_path)
            except OSError as exc:
                last_error = f"Gagal menyalin kandidat WebP terbaik: {exc}"
                return -2, 0

        _emit(
            phase="video_search",
            fps=fps,
            quality=quality,
            size_bytes=size_b,
            message=(
                f"[Iterasi {total_iterations}] {fps:g} FPS | Q={quality} | "
                f"{size_b / 1024.0:.1f} KB"
            ),
        )
        return 0, size_b

    try:
        previous_rung_oversized: bool = False
        for idx, candidate_fps in enumerate(fps_candidates):
            is_last_rung: bool = idx == len(fps_candidates) - 1
            active_floor: int = 1 if (is_last_rung or fps_mode == "manual") else clamped_floor
            known_high_q: Optional[int] = None
            known_high_size: Optional[int] = None

            # Jika anak tangga FPS sebelumnya terlalu besar, langsung uji floor agar hemat waktu
            if not previous_rung_oversized:
                rc, size_init = _try_encode(candidate_fps, clamped_init_q)
                if rc == -1:
                    return WebPRenderResult(
                        status=-1,
                        iterations=total_iterations,
                        fps_history=fps_history,
                        error_message="Render dibatalkan oleh pengguna.",
                    )
                if rc != 0:
                    return WebPRenderResult(
                        status=-2,
                        iterations=total_iterations,
                        fps_history=fps_history,
                        error_message=last_error or "FFmpeg gagal merender WebP.",
                    )

                if size_init <= target_size:
                    # Langsung lolos di kualitas awal -> jalankan Galloping + Safeguarded Secant
                    rc_opt, rung_best_q, rung_best_size = _search_optimal_quality_for_fps(
                        candidate_fps=candidate_fps,
                        low_q=clamped_init_q,
                        low_size=size_init,
                        high_q=None,
                        high_size=None,
                        target_size=target_size,
                        sweet_spot_bytes=sweet_spot_bytes,
                        try_encode_fn=_try_encode,
                    )
                    if rc_opt == -1:
                        return WebPRenderResult(
                            status=-1,
                            iterations=total_iterations,
                            fps_history=fps_history,
                            error_message="Render dibatalkan oleh pengguna.",
                        )

                    fps_history.append(
                        {
                            "fps": candidate_fps,
                            "status": "locked",
                            "quality": rung_best_q,
                            "size_kb": round(rung_best_size / 1024.0, 2),
                        }
                    )
                    break

                # Simpan kualitas awal yang kebesaran sebagai batas atas high_q
                known_high_q = clamped_init_q
                known_high_size = size_init

            # Langkah 2: Uji batas minimum kualitas di anak tangga FPS saat ini
            rc_floor, size_floor = _try_encode(candidate_fps, active_floor)
            if rc_floor == -1:
                return WebPRenderResult(
                    status=-1,
                    iterations=total_iterations,
                    fps_history=fps_history,
                    error_message="Render dibatalkan oleh pengguna.",
                )
            if rc_floor != 0:
                return WebPRenderResult(
                    status=-2,
                    iterations=total_iterations,
                    fps_history=fps_history,
                    error_message=last_error or "FFmpeg gagal merender WebP.",
                )

            if size_floor > target_size:
                # Tidak muat di batas minimum; turun ke anak tangga FPS berikutnya
                previous_rung_oversized = True
                fps_history.append(
                    {
                        "fps": candidate_fps,
                        "status": "skipped",
                        "quality": active_floor,
                        "size_kb": round(size_floor / 1024.0, 2),
                    }
                )
                continue

            # Langkah 3: Muat di batas minimum -> kunci FPS dan cari Q tertinggi secara eksak
            rc_opt, rung_best_q, rung_best_size = _search_optimal_quality_for_fps(
                candidate_fps=candidate_fps,
                low_q=active_floor,
                low_size=size_floor,
                high_q=known_high_q,
                high_size=known_high_size,
                target_size=target_size,
                sweet_spot_bytes=sweet_spot_bytes,
                try_encode_fn=_try_encode,
            )
            if rc_opt == -1:
                return WebPRenderResult(
                    status=-1,
                    iterations=total_iterations,
                    fps_history=fps_history,
                    error_message="Render dibatalkan oleh pengguna.",
                )

            fps_history.append(
                {
                    "fps": candidate_fps,
                    "status": "locked",
                    "quality": rung_best_q,
                    "size_kb": round(rung_best_size / 1024.0, 2),
                }
            )
            break

        # Finalisasi file hasil terbaik
        if best_size_bytes > 0 and os.path.isfile(best_tmp_path):
            try:
                shutil.move(best_tmp_path, output_path)
            except OSError as exc:
                return WebPRenderResult(
                    status=-2,
                    iterations=total_iterations,
                    fps_history=fps_history,
                    error_message=f"Gagal menyimpan file WebP akhir: {exc}",
                )

            try:
                webp_meta: Dict[str, Any] = probe_webp_info(output_path)
            except Exception:
                webp_meta = {
                    "duration_seconds": round(clamped_duration, 3),
                    "frame_count": 0,
                    "min_frame_ms": 0,
                }

            return WebPRenderResult(
                status=0,
                output_path=output_path,
                size_bytes=best_size_bytes,
                size_kb=round(best_size_bytes / 1024.0, 2),
                final_fps=best_fps,
                final_quality=best_quality,
                duration_seconds=float(
                    webp_meta.get("duration_seconds", clamped_duration)
                ),
                frame_count=int(webp_meta.get("frame_count", 0)),
                min_frame_ms=int(webp_meta.get("min_frame_ms", 0)),
                iterations=total_iterations,
                fps_history=fps_history,
            )

        return WebPRenderResult(
            status=-2,
            iterations=total_iterations,
            fps_history=fps_history,
            error_message=(
                "Ukuran file masih melebihi 500 KB bahkan pada FPS dan kualitas terendah. "
                "Kurangi durasi klip agar muat di bawah 500 KB."
            ),
        )
    finally:
        safe_remove(tmp_probe_path)
        safe_remove(best_tmp_path)


def render_sticker(
    video_path: str,
    start_time: float,
    end_time: float,
    initial_quality: int,
    target_size: int,
    quality_step: int,
    cancel_check_func: Callable[[], bool],
    progress_callback: Optional[Callable[[str], None]] = None,
    adaptive_mode: bool = True,
) -> Tuple[int, str, float]:
    """
    Wrapper kompatibilitas mundur bagi pemanggil lama v2.0.

    Args:
        video_path (str): Path ke video sumber.
        start_time (float): Waktu mulai dalam detik.
        end_time (float): Waktu akhir dalam detik.
        initial_quality (int): Kualitas awal (1-100).
        target_size (int): Batas ukuran maksimal dalam byte.
        quality_step (int): Parameter lama (dipertahankan untuk kompatibilitas).
        cancel_check_func (Callable[[], bool]): Fungsi pemeriksa pembatalan.
        progress_callback (Optional[Callable[[str], None]]): Callback log string.
        adaptive_mode (bool): Jika True gunakan Auto Smart FPS Ladder.

    Returns:
        Tuple[int, str, float]: (status_code, output_path, final_size_kb).
    """
    del quality_step
    safe_mkdir("output")
    out_path: str = os.path.join("output", f"wa_sticker_{fmt_ts()}.webp")

    def _string_cb(event: Dict[str, Any]) -> None:
        if progress_callback is not None:
            progress_callback(f"{event.get('message', '')}\n")

    duration: float = max(MIN_DURATION_SECONDS, end_time - start_time)
    res: WebPRenderResult = render_animated_webp(
        video_path=video_path,
        start_time=start_time,
        duration=duration,
        output_path=out_path,
        src_width=0,
        src_height=0,
        source_fps=30.0,
        framing=FramingConfig(mode="center_crop"),
        fps_mode="auto_smart" if adaptive_mode else "manual",
        manual_fps=30.0,
        initial_quality=initial_quality,
        target_size=target_size,
        cancel_check_func=cancel_check_func,
        progress_callback=_string_cb,
    )
    return res.status, res.output_path, res.size_kb

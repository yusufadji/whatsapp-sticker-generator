import json
import os
import re
import subprocess
import zipfile
from pathlib import Path
from typing import Dict

from PIL import Image

from src.audio_processor import extract_sticker_audio
from src.config import (
    MAX_ANIMATED_WEBP_BYTES,
    MAX_DURATION_SECONDS,
    MAX_SOUND_BYTES,
    MAX_TRAY_ICON_BYTES,
    STICKER_DIMENSION,
    TRAY_ICON_DIMENSION,
)
from src.media_probe import (
    extract_waveform_peaks,
    probe_media,
    probe_opus_info,
    probe_webp_info,
)
from src.pack_builder import export_pack_zip, generate_tray_icon, validate_sticker_pack
from src.sync_pipeline import process_video_to_sound_sticker
from src.video_processor import (
    FramingConfig,
    _search_optimal_quality_for_fps,
    render_animated_webp,
)


def test_galloping_secant_exact_convergence_on_user_curve() -> None:
    """Memastikan Galloping Bracket + Safeguarded Secant mencapai Q=9 eksak (bukan menyerah di Q=5)."""
    # Simulasi kurva nyata dari log pengguna (Q=5 -> 432.9 KB, Q=9 -> 490.0 KB, Q=10 -> 504.2 KB)
    def _mock_encode(_fps: float, q: int) -> tuple[int, int]:
        if q <= 10:
            kb = 432.9 + (q - 5) * 14.26
        else:
            kb = 504.2 + (q - 10) * 11.21
        return 0, int(kb * 1024)

    calls: list[int] = []

    def _tracked_encode(fps: float, q: int) -> tuple[int, int]:
        calls.append(q)
        return _mock_encode(fps, q)

    rc, best_q, best_size = _search_optimal_quality_for_fps(
        candidate_fps=15.0,
        low_q=5,
        low_size=int(432.9 * 1024),
        high_q=None,
        high_size=None,
        target_size=MAX_ANIMATED_WEBP_BYTES,
        sweet_spot_bytes=int(MAX_ANIMATED_WEBP_BYTES * 0.99),
        try_encode_fn=_tracked_encode,
    )
    assert rc == 0
    assert best_q == 9
    assert best_size <= MAX_ANIMATED_WEBP_BYTES
    assert len(calls) <= 5


def test_probe_media_detects_audio_and_muted(synthetic_videos: Dict[str, str]) -> None:
    """Memastikan FFprobe mendeteksi metadata video bersuara dan video bisu dengan akurat."""
    meta_audio = probe_media(synthetic_videos["normal_audio"])
    assert meta_audio.width == 640
    assert meta_audio.height == 360
    assert 5.5 <= meta_audio.duration <= 6.5
    assert meta_audio.has_audio is True
    assert meta_audio.fps >= 29.0

    meta_muted = probe_media(synthetic_videos["muted_vertical"])
    assert meta_muted.width == 360
    assert meta_muted.height == 640
    assert meta_muted.has_audio is False


def test_extract_waveform_peaks_audio_and_muted(
    synthetic_videos: Dict[str, str],
) -> None:
    """Memastikan ekstraksi waveform FFmpeg akurat untuk video bersuara dan bisu."""
    peaks_audio = extract_waveform_peaks(synthetic_videos["normal_audio"])
    assert peaks_audio["has_audio"] is True
    assert peaks_audio["point_count"] >= 1200
    assert len(peaks_audio["peaks"]) == peaks_audio["point_count"]
    assert all(0 <= p <= 100 for p in peaks_audio["peaks"])
    assert max(peaks_audio["peaks"]) == 100

    peaks_muted = extract_waveform_peaks(synthetic_videos["muted_vertical"])
    assert peaks_muted["has_audio"] is False
    assert peaks_muted["point_count"] == 0
    assert peaks_muted["peaks"] == []


def test_video_processor_framing_modes_and_fps_ladder(
    synthetic_videos: Dict[str, str],
    tmp_path: Path,
) -> None:
    """Memastikan 3 mode framing menghasilkan 512x512 <= 500 KB dan FPS ladder bekerja."""
    # 1. Center Crop + Manual FPS 15
    out_center = str(tmp_path / "center.webp")
    res_center = render_animated_webp(
        video_path=synthetic_videos["normal_audio"],
        start_time=0.5,
        duration=3.0,
        output_path=out_center,
        src_width=640,
        src_height=360,
        source_fps=30.0,
        framing=FramingConfig(mode="center_crop"),
        fps_mode="manual",
        manual_fps=15.0,
    )
    assert res_center.status == 0
    assert res_center.size_bytes <= MAX_ANIMATED_WEBP_BYTES
    assert res_center.final_fps == 15.0
    info_center = probe_webp_info(out_center)
    assert info_center["width"] == STICKER_DIMENSION
    assert info_center["height"] == STICKER_DIMENSION
    assert info_center["is_animated"] is True

    # 2. Fit + Pad Transparan (memiliki alpha channel)
    out_pad = str(tmp_path / "fit_pad.webp")
    res_pad = render_animated_webp(
        video_path=synthetic_videos["muted_vertical"],
        start_time=0.0,
        duration=2.0,
        output_path=out_pad,
        src_width=360,
        src_height=640,
        source_fps=25.0,
        framing=FramingConfig(mode="fit_pad"),
        fps_mode="auto_smart",
    )
    assert res_pad.status == 0
    assert res_pad.size_bytes <= MAX_ANIMATED_WEBP_BYTES
    with Image.open(out_pad) as img_pad:
        assert img_pad.size == (STICKER_DIMENSION, STICKER_DIMENSION)
        assert "A" in img_pad.mode

    # 3. Custom Crop + Auto Smart FPS-First pada video 10 detik ber-entropi tinggi
    out_custom = str(tmp_path / "custom_10s.webp")
    res_custom = render_animated_webp(
        video_path=synthetic_videos["long_high_entropy"],
        start_time=0.0,
        duration=10.0,
        output_path=out_custom,
        src_width=640,
        src_height=480,
        source_fps=30.0,
        framing=FramingConfig(mode="custom_crop", crop_x=0.1, crop_y=0.0, crop_size=0.8),
        fps_mode="auto_smart",
        comfort_quality_floor=1,
    )
    assert res_custom.status == 0
    assert res_custom.size_bytes <= MAX_ANIMATED_WEBP_BYTES
    assert res_custom.duration_seconds <= MAX_DURATION_SECONDS + 0.1
    assert len(res_custom.fps_history) >= 1

    # 4. Prioritas FPS-First pada klip pendek-menengah (Floor Q=1 mempertahankan FPS tinggi >= 24)
    out_fps_first = str(tmp_path / "fps_first_short.webp")
    res_fps_first = render_animated_webp(
        video_path=synthetic_videos["normal_audio"],
        start_time=0.0,
        duration=2.0,
        output_path=out_fps_first,
        src_width=640,
        src_height=360,
        source_fps=30.0,
        framing=FramingConfig(mode="center_crop"),
        fps_mode="auto_smart",
        comfort_quality_floor=1,
    )
    assert res_fps_first.status == 0
    assert res_fps_first.size_bytes <= MAX_ANIMATED_WEBP_BYTES
    assert res_fps_first.final_fps >= 24.0


def test_audio_processor_whatsapp_opus_compliance(
    synthetic_videos: Dict[str, str],
    tmp_path: Path,
) -> None:
    """Memastikan output .opus ber-container Ogg, mono, 48kHz, <= 256 KB, <= 10s."""
    out_opus = str(tmp_path / "sound.opus")
    res = extract_sticker_audio(
        video_path=synthetic_videos["normal_audio"],
        start_time=1.0,
        duration=4.5,
        output_path=out_opus,
        has_audio_stream=True,
        bitrate="32k",
        normalize_loudness=True,
    )
    assert res.status == 0
    assert res.size_bytes <= MAX_SOUND_BYTES
    assert res.channels == 1
    assert res.sample_rate == 48000
    assert res.codec == "opus"
    assert 4.0 <= res.duration_seconds <= 5.0

    info = probe_opus_info(out_opus)
    assert info["valid"] is True

    # Video bisu dilewati dengan bersih (status 1)
    res_muted = extract_sticker_audio(
        video_path=synthetic_videos["muted_vertical"],
        start_time=0.0,
        duration=2.0,
        output_path=str(tmp_path / "muted.opus"),
        has_audio_stream=False,
    )
    assert res_muted.status == 1


def test_sync_pipeline_and_pack_builder_zip_export(
    synthetic_videos: Dict[str, str],
    tmp_path: Path,
) -> None:
    """Memastikan sinkronisasi WebP+Opus, clamp 10s, validasi Pack, dan ekspor ZIP."""
    renders_dir = str(tmp_path / "renders")

    # Uji auto-clamp durasi 12s -> 10.0s dan sinkronisasi audio
    res1 = process_video_to_sound_sticker(
        video_path=synthetic_videos["long_high_entropy"],
        output_dir=renders_dir,
        base_name="clip_one",
        start_time=0.0,
        end_time=12.0,
        include_audio=True,
    )
    assert res1.status == 0
    assert re.fullmatch(r"\d{17}\.webp", res1.webp_filename)
    assert res1.opus_filename == f"{os.path.splitext(res1.webp_filename)[0]}.opus"
    assert res1.target_duration == MAX_DURATION_SECONDS
    assert res1.has_sound is True
    assert res1.webp_size_bytes <= MAX_ANIMATED_WEBP_BYTES
    assert res1.opus_size_bytes <= MAX_SOUND_BYTES
    assert res1.sync_drift_ms < 450.0

    # Buat 2 stiker tambahan agar pack memenuhi batas minimal 3 stiker
    res2 = process_video_to_sound_sticker(
        video_path=synthetic_videos["normal_audio"],
        output_dir=renders_dir,
        base_name="clip_two",
        start_time=0.5,
        end_time=3.5,
        include_audio=True,
    )
    res3 = process_video_to_sound_sticker(
        video_path=synthetic_videos["muted_vertical"],
        output_dir=renders_dir,
        base_name="clip_three",
        start_time=0.0,
        end_time=2.5,
        include_audio=True,
    )
    assert res2.status == 0 and res2.has_sound is True
    assert res3.status == 0 and res3.has_sound is False

    # Buat tray icon 96x96 dari stiker pertama
    tray_path = str(tmp_path / "renders" / "tray_icon.png")
    tray_res = generate_tray_icon(res1.webp_path, tray_path)
    assert tray_res.valid is True
    assert tray_res.width == TRAY_ICON_DIMENSION
    assert tray_res.height == TRAY_ICON_DIMENSION
    assert tray_res.size_bytes <= MAX_TRAY_ICON_BYTES

    resolver = lambda fname: os.path.join(renders_dir, os.path.basename(fname))

    # Validasi harus GAGAL jika stiker < 3
    invalid_spec = {
        "identifier": "test_pack_01",
        "name": "Test Sound Pack",
        "publisher": "Studio QA",
        "image_data_version": "1",
        "tray_image_file": "tray_icon.png",
        "stickers": [
            {"image_file": res1.webp_filename, "sound_file": res1.opus_filename, "emojis": ["😂"]}
        ],
    }
    bad_report = validate_sticker_pack(invalid_spec, resolver)
    assert bad_report.is_valid is False

    # Validasi harus LULUS untuk 3 stiker campuran bersuara & bisu + ekspor ZIP
    valid_spec = {
        **invalid_spec,
        "stickers": [
            {
                "image_file": res1.webp_filename,
                "sound_file": res1.opus_filename,
                "emojis": ["😂", "🔥"],
                "accessibility_text": "Animated test sticker with sound",
            },
            {
                "image_file": res2.webp_filename,
                "sound_file": res2.opus_filename,
                "emojis": ["🎵"],
            },
            {
                "image_file": res3.webp_filename,
                "sound_file": None,
                "emojis": ["😎"],
            },
        ],
    }
    zip_out = str(tmp_path / "pack.zip")
    export_report = export_pack_zip(valid_spec, resolver, zip_out)
    assert export_report.is_valid is True
    assert export_report.sound_count == 2
    assert os.path.isfile(zip_out)

    with zipfile.ZipFile(zip_out, "r") as zf:
        names = set(zf.namelist())
        assert "contents.json" in names
        assert "test_pack_01/tray_icon.png" in names
        assert "test_pack_01/sticker_01.webp" in names
        assert "test_pack_01/sticker_01.opus" in names
        assert "test_pack_01/sticker_03.webp" in names
        assert "test_pack_01/sticker_03.opus" not in names

        contents = json.loads(zf.read("contents.json").decode("utf-8"))
        pack = contents["sticker_packs"][0]
        assert pack["animated_sticker_pack"] is True
        assert pack["stickers"][0]["sound_file"] == "sticker_01.opus"
        assert "sound_file" not in pack["stickers"][2]


def test_frame_accurate_cut_no_plus_one_overshoot(tmp_path: Path) -> None:
    """
    Memastikan potongan video pada batas transisi adegan maupun durasi pecahan
    (misal 14/30 = 0.466667s) tidak pernah mengalami kelebihan +1 frame atau
    kebocoran frame dari adegan sebelum/sesudah batas trim.
    """
    scene_video = str(tmp_path / "two_scene_30fps.mp4")
    # Buat video 30 FPS: detik 0.0..1.0 merah (30 frame), detik 1.0..2.0 biru (30 frame)
    cmd = [
        "ffmpeg",
        "-y",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=red:s=256x256:r=30:d=1.0",
        "-f",
        "lavfi",
        "-i",
        "color=c=blue:s=256x256:r=30:d=1.0",
        "-filter_complex",
        "[0:v][1:v]concat=n=2:v=1:a=0[v]",
        "-map",
        "[v]",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-r",
        "30",
        scene_video,
    ]
    res_gen = subprocess.run(cmd, capture_output=True, text=True, check=False)
    assert res_gen.returncode == 0, res_gen.stderr

    # Kasus A: Potong tepat di batas adegan merah [0.0, 1.0] -> tepat 30 frame, frame terakhir merah
    out_a = str(tmp_path / "cut_scene_a.webp")
    render_a = render_animated_webp(
        video_path=scene_video,
        output_path=out_a,
        start_time=0.0,
        duration=1.0,
        src_width=256,
        src_height=256,
        source_fps=30.0,
        framing=FramingConfig(mode="center_crop"),
        fps_mode="manual",
        manual_fps=30.0,
        initial_quality=75,
    )
    assert render_a.status == 0
    info_a = probe_webp_info(out_a)
    assert info_a["frame_count"] == 30
    with Image.open(out_a) as img_a:
        img_a.seek(img_a.n_frames - 1)
        r_a, _, b_a = img_a.convert("RGB").getpixel((256, 256))
        assert r_a > 180 and b_a < 60

    # Kasus B: Durasi pecahan 14/30 = 0.466667s (dulu .toFixed(3) jadi 0.467 -> 15 frame)
    out_b = str(tmp_path / "cut_frac_b.webp")
    render_b = render_animated_webp(
        video_path=scene_video,
        output_path=out_b,
        start_time=0.0,
        duration=round(14 / 30.0, 6),
        src_width=256,
        src_height=256,
        source_fps=30.0,
        framing=FramingConfig(mode="center_crop"),
        fps_mode="manual",
        manual_fps=30.0,
        initial_quality=75,
    )
    assert render_b.status == 0
    info_b = probe_webp_info(out_b)
    assert info_b["frame_count"] == 14

    # Kasus C: Awal non-nol [1.0, 2.0] -> tepat 30 frame biru (frame pertama & terakhir biru)
    out_c = str(tmp_path / "cut_scene_c.webp")
    render_c = render_animated_webp(
        video_path=scene_video,
        output_path=out_c,
        start_time=1.0,
        duration=1.0,
        src_width=256,
        src_height=256,
        source_fps=30.0,
        framing=FramingConfig(mode="center_crop"),
        fps_mode="manual",
        manual_fps=30.0,
        initial_quality=75,
    )
    assert render_c.status == 0
    info_c = probe_webp_info(out_c)
    assert info_c["frame_count"] == 30
    with Image.open(out_c) as img_c:
        img_c.seek(0)
        r_first, _, b_first = img_c.convert("RGB").getpixel((256, 256))
        assert b_first > 180 and r_first < 60
        img_c.seek(img_c.n_frames - 1)
        r_last, _, b_last = img_c.convert("RGB").getpixel((256, 256))
        assert b_last > 180 and r_last < 60

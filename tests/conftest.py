import subprocess
from pathlib import Path
from typing import Dict

import pytest


def _generate_video(args: list[str], dest: Path) -> str:
    """
    Membuat file video sintetis deterministik menggunakan FFmpeg untuk pengujian.

    Args:
        args (list[str]): Argumen filter/encoder FFmpeg.
        dest (Path): Path tujuan file video.

    Returns:
        str: Path string file video yang telah dibuat.
    """
    cmd = ["ffmpeg", "-y", "-nostats", "-loglevel", "error", *args, str(dest)]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=60, check=False)
    assert res.returncode == 0, f"Gagal membuat video uji: {res.stderr}"
    return str(dest)


@pytest.fixture(scope="session")
def synthetic_videos(tmp_path_factory: pytest.TempPathFactory) -> Dict[str, str]:
    """
    Menyediakan 3 video uji sintetis (normal bersuara, panjang ber-entropi tinggi,
    dan vertikal bisu) untuk seluruh suite pengujian.

    Args:
        tmp_path_factory (pytest.TempPathFactory): Factory direktori temporer pytest.

    Returns:
        Dict[str, str]: Pemetaan nama fixture ke path file video.
    """
    media_dir: Path = tmp_path_factory.mktemp("synthetic_media")

    normal_path: str = _generate_video(
        [
            "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=6",
            "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100:duration=6",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "ultrafast",
            "-c:a", "aac", "-b:a", "96k",
        ],
        media_dir / "normal_audio.mp4",
    )

    long_high_entropy: str = _generate_video(
        [
            "-f", "lavfi", "-i", "testsrc2=size=640x480:rate=30:duration=12",
            "-f", "lavfi", "-i", "sine=frequency=660:sample_rate=48000:duration=12",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "ultrafast",
            "-c:a", "aac", "-b:a", "96k",
        ],
        media_dir / "long_high_entropy.mp4",
    )

    muted_vertical: str = _generate_video(
        [
            "-f", "lavfi", "-i", "testsrc2=size=360x640:rate=25:duration=3",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "ultrafast",
            "-an",
        ],
        media_dir / "muted_vertical.mp4",
    )

    return {
        "normal_audio": normal_path,
        "long_high_entropy": long_high_entropy,
        "muted_vertical": muted_vertical,
    }

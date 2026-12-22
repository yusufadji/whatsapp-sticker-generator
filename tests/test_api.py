import time
from pathlib import Path
from typing import Dict

from fastapi.testclient import TestClient

from src.api.app import create_app
from src.config import AppSettings


def test_api_end_to_end_single_render_and_pack_export(
    synthetic_videos: Dict[str, str],
    tmp_path: Path,
) -> None:
    """Menguji seluruh alur REST API FastAPI dari health, upload, render, hingga pack ZIP."""
    settings = AppSettings(
        app_mode="local",
        temp_sessions_dir=str(tmp_path / "sessions"),
        output_dir=str(tmp_path / "output"),
        frontend_dist_dir=str(tmp_path / "no_dist"),
    )
    app = create_app(settings)

    with TestClient(app) as client:
        # 1. Health endpoint
        health_res = client.get("/api/health")
        assert health_res.status_code == 200
        health_data = health_res.json()
        assert health_data["ffmpeg_available"] is True
        assert health_data["codecs"]["libopus"] is True

        # 2. Upload 3 video ke sesi yang sama
        with open(synthetic_videos["normal_audio"], "rb") as f1, open(
            synthetic_videos["muted_vertical"], "rb"
        ) as f2:
            upload_res = client.post(
                "/api/media/upload",
                files=[
                    ("files", ("clip_a.mp4", f1, "video/mp4")),
                    ("files", ("clip_b.mp4", f2, "video/mp4")),
                ],
            )
        assert upload_res.status_code == 200
        up_data = upload_res.json()
        session_id: str = up_data["session_id"]
        assert len(up_data["files"]) == 2
        file_a = up_data["files"][0]
        file_b = up_data["files"][1]

        # 3. Path traversal protection & waveform peaks endpoint check
        bad_media = client.get(f"/api/media/{session_id}/uploads/..%2F..%2Fmain.py")
        assert bad_media.status_code in (400, 404)

        peaks_res = client.get(
            f"/api/media/{session_id}/peaks/{file_a['stored_filename']}"
        )
        assert peaks_res.status_code == 200
        peaks_data = peaks_res.json()
        assert peaks_data["has_audio"] is True
        assert peaks_data["point_count"] >= 1200

        # Pemanggilan ulang harus memakai cache dan mengembalikan data identik
        peaks_cached = client.get(
            f"/api/media/{session_id}/peaks/{file_a['stored_filename']}"
        )
        assert peaks_cached.status_code == 200
        assert peaks_cached.json()["point_count"] == peaks_data["point_count"]

        peaks_muted = client.get(
            f"/api/media/{session_id}/peaks/{file_b['stored_filename']}"
        )
        assert peaks_muted.status_code == 200
        assert peaks_muted.json()["has_audio"] is False

        # 4. Single render job untuk file_a
        render_res = client.post(
            "/api/render/single",
            json={
                "session_id": session_id,
                "stored_filename": file_a["stored_filename"],
                "base_name": "sticker_a",
                "start_time": 0.0,
                "end_time": 3.0,
                "framing": {"mode": "center_crop", "crop_x": 0.0, "crop_y": 0.0, "crop_size": 1.0},
                "fps_mode": "auto_smart",
                "include_audio": True,
            },
        )
        assert render_res.status_code == 200
        job_id: str = render_res.json()["job_id"]

        # Tunggu hingga job selesai
        snapshot = None
        for _ in range(240):
            snap_res = client.get(f"/api/jobs/{job_id}")
            assert snap_res.status_code == 200
            snapshot = snap_res.json()
            if snapshot["status"] in ("completed", "failed", "cancelled"):
                break
            time.sleep(0.25)

        assert snapshot is not None
        assert snapshot["status"] == "completed", f"Job gagal: {snapshot}"
        res_a = snapshot["result"]
        assert res_a["has_sound"] is True
        assert res_a["webp_size_kb"] <= 500.0
        assert res_a["opus_size_kb"] <= 256.0

        # 5. Unduh ZIP bundle satuan
        bundle_res = client.get(res_a["bundle_url"])
        assert bundle_res.status_code == 200
        assert bundle_res.headers["content-type"] == "application/zip"

        # 6. Buat 2 stiker tambahan lewat batch endpoint
        batch_res = client.post(
            "/api/render/batch",
            json={
                "session_id": session_id,
                "items": [
                    {
                        "stored_filename": file_a["stored_filename"],
                        "original_name": "batch_1.mp4",
                        "start_time": 1.0,
                        "end_time": 3.5,
                    },
                    {
                        "stored_filename": file_b["stored_filename"],
                        "original_name": "batch_2.mp4",
                        "start_time": 0.0,
                        "end_time": 2.0,
                    },
                ],
                "include_audio": True,
            },
        )
        assert batch_res.status_code == 200
        batch_job_id: str = batch_res.json()["job_id"]

        batch_snap = None
        for _ in range(240):
            s = client.get(f"/api/jobs/{batch_job_id}").json()
            if s["status"] in ("completed", "failed", "cancelled"):
                batch_snap = s
                break
            time.sleep(0.25)

        assert batch_snap is not None and batch_snap["status"] == "completed"
        batch_items = batch_snap["result"]["items"]
        assert len(batch_items) == 2

        # 7. Generate Tray Icon dari stiker pertama
        tray_res = client.post(
            "/api/pack/tray-icon/from-sticker",
            json={
                "session_id": session_id,
                "sticker_filename": res_a["webp_filename"],
            },
        )
        assert tray_res.status_code == 200
        tray_data = tray_res.json()
        assert tray_data["valid"] is True
        assert tray_data["width"] == 96

        # 8. Validasi & Export Pack ZIP (3 stiker)
        pack_payload = {
            "session_id": session_id,
            "identifier": "api_sound_pack",
            "name": "API Sound Pack",
            "publisher": "Test Suite",
            "image_data_version": "1",
            "tray_image_file": tray_data["filename"],
            "stickers": [
                {
                    "image_file": res_a["webp_filename"],
                    "sound_file": res_a["opus_filename"],
                    "emojis": ["😂"],
                    "accessibility_text": "First sound sticker",
                },
                {
                    "image_file": batch_items[0]["webp_filename"],
                    "sound_file": batch_items[0]["opus_filename"],
                    "emojis": ["🔥"],
                },
                {
                    "image_file": batch_items[1]["webp_filename"],
                    "sound_file": None,
                    "emojis": ["😎"],
                },
            ],
        }
        val_res = client.post("/api/pack/validate", json=pack_payload)
        assert val_res.status_code == 200
        assert val_res.json()["is_valid"] is True

        exp_res = client.post("/api/pack/export", json=pack_payload)
        assert exp_res.status_code == 200
        assert exp_res.headers["content-type"] == "application/zip"
        assert len(exp_res.content) > 1000

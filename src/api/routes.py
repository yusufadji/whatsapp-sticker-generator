import io
import json
import os
import uuid
import zipfile
from typing import Any, Callable, Dict, List, Optional

from fastapi import APIRouter, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, StreamingResponse

from src.api.job_manager import JobManager, RenderJob
from src.api.schemas import (
    BatchRenderRequest,
    HealthResponse,
    JobCreatedResponse,
    JobSnapshotResponse,
    MediaUploadItem,
    PackValidationResponse,
    SingleRenderRequest,
    StickerPackPayload,
    TrayIconFromStickerRequest,
    TrayIconResponse,
    UploadResponse,
    ValidationCheckResponse,
    WaveformPeaksResponse,
)
from src.config import (
    ALLOWED_IMAGE_EXTENSIONS,
    ALLOWED_VIDEO_EXTENSIONS,
    AppSettings,
    FPS_LADDER,
    MAX_ANIMATED_WEBP_BYTES,
    MAX_DURATION_SECONDS,
    MAX_PACK_STICKERS,
    MAX_SOUND_BYTES,
    MAX_TRAY_ICON_BYTES,
    MIN_PACK_STICKERS,
    RECOMMENDED_SOUND_BYTES,
    STICKER_DIMENSION,
    TRAY_ICON_DIMENSION,
)
from src.helpers import (
    SessionWorkspaceManager,
    check_ffmpeg,
    check_ffmpeg_codecs,
    check_ffprobe,
    fmt_ts,
    safe_remove,
    sanitize_pack_identifier,
    sanitize_whatsapp_filename,
)
from src.media_probe import MediaMetadata, extract_waveform_peaks, probe_media
from src.pack_builder import (
    PackValidationReport,
    TrayIconResult,
    export_pack_zip,
    generate_tray_icon,
    validate_sticker_pack,
)
from src.sync_pipeline import SyncStickerResult, process_video_to_sound_sticker
from src.video_processor import FramingConfig

MEDIA_MIME_TYPES: Dict[str, str] = {
    ".webp": "image/webp",
    ".opus": "audio/ogg",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
    ".mkv": "video/x-matroska",
    ".avi": "video/x-msvideo",
    ".zip": "application/zip",
}


def _get_services(
    request: Request,
) -> tuple[AppSettings, SessionWorkspaceManager, JobManager]:
    """
    Mengambil dependensi layanan utama dari state aplikasi FastAPI.

    Args:
        request (Request): Objek permintaan FastAPI.

    Returns:
        tuple: (AppSettings, SessionWorkspaceManager, JobManager).
    """
    return (
        request.app.state.settings,
        request.app.state.sessions,
        request.app.state.jobs,
    )


def _format_sync_result(
    session_id: str,
    res: SyncStickerResult,
    source_name: str,
) -> Dict[str, Any]:
    """
    Mengonversi SyncStickerResult menjadi payload JSON lengkap dengan URL media.

    Args:
        session_id (str): ID sesi pemilik aset.
        res (SyncStickerResult): Hasil pipeline sinkron.
        source_name (str): Nama file sumber asli.

    Returns:
        Dict[str, Any]: Kamus hasil render siap kirim ke frontend.
    """
    webp_url: str = (
        f"/api/media/{session_id}/renders/{res.webp_filename}"
        if res.webp_filename
        else ""
    )
    opus_url: Optional[str] = (
        f"/api/media/{session_id}/renders/{res.opus_filename}"
        if res.has_sound and res.opus_filename
        else None
    )
    bundle_url: str = ""
    if res.webp_filename:
        bundle_url = f"/api/download/{session_id}/bundle?webp={res.webp_filename}"
        if res.has_sound and res.opus_filename:
            bundle_url += f"&opus={res.opus_filename}"

    return {
        "status": res.status,
        "source_name": source_name,
        "webp_filename": res.webp_filename,
        "webp_url": webp_url,
        "opus_filename": res.opus_filename,
        "opus_url": opus_url,
        "bundle_url": bundle_url,
        "has_sound": res.has_sound,
        "audio_skipped_reason": res.audio_skipped_reason,
        "webp_size_bytes": res.webp_size_bytes,
        "webp_size_kb": res.webp_size_kb,
        "opus_size_bytes": res.opus_size_bytes,
        "opus_size_kb": res.opus_size_kb,
        "final_fps": res.final_fps,
        "final_quality": res.final_quality,
        "target_duration": res.target_duration,
        "webp_duration": res.webp_duration,
        "opus_duration": res.opus_duration,
        "sync_drift_ms": res.sync_drift_ms,
        "frame_count": res.frame_count,
        "min_frame_ms": res.min_frame_ms,
        "iterations": res.iterations,
        "fps_history": res.fps_history,
        "local_output_paths": res.local_output_paths,
        "error_message": res.error_message,
    }


def _build_asset_resolver(
    sessions: SessionWorkspaceManager,
    session_id: str,
) -> Callable[[str], str]:
    """
    Membuat fungsi pencari path file aset secara aman di subdirektori sesi.

    Args:
        sessions (SessionWorkspaceManager): Manajer direktori sesi.
        session_id (str): ID sesi aktif.

    Returns:
        Callable[[str], str]: Fungsi pemetaan nama file ke path absolut.
    """

    def _resolve(filename: str) -> str:
        clean_name: str = os.path.basename(filename)
        for bucket in ("renders", "packs", "uploads"):
            candidate: str = sessions.resolve_safe_path(session_id, bucket, clean_name)
            if os.path.isfile(candidate):
                return candidate
        return sessions.resolve_safe_path(session_id, "renders", clean_name)

    return _resolve


def build_api_router() -> APIRouter:
    """
    Membangun seluruh router REST dan SSE untuk backend WhatsApp Sticker Studio.

    Returns:
        APIRouter: Router FastAPI dengan prefix '/api'.
    """
    router = APIRouter(prefix="/api", tags=["sticker-studio"])

    @router.get("/health", response_model=HealthResponse)
    async def get_health(request: Request) -> HealthResponse:
        """Memeriksa status FFmpeg, FFprobe, dukungan codec, dan batas spesifikasi WA."""
        settings, _, _ = _get_services(request)
        return HealthResponse(
            status="ok",
            app_mode=settings.app_mode,
            ffmpeg_available=check_ffmpeg(),
            ffprobe_available=check_ffprobe(),
            codecs=check_ffmpeg_codecs(),
            max_upload_mb=settings.max_upload_mb,
            save_to_local_output=settings.save_to_local_output,
            whatsapp_limits={
                "dimension": STICKER_DIMENSION,
                "tray_dimension": TRAY_ICON_DIMENSION,
                "max_webp_kb": MAX_ANIMATED_WEBP_BYTES // 1024,
                "max_sound_kb": MAX_SOUND_BYTES // 1024,
                "recommended_sound_kb": RECOMMENDED_SOUND_BYTES // 1024,
                "max_tray_kb": MAX_TRAY_ICON_BYTES // 1024,
                "max_duration_seconds": MAX_DURATION_SECONDS,
                "min_pack_stickers": MIN_PACK_STICKERS,
                "max_pack_stickers": MAX_PACK_STICKERS,
                "fps_ladder": list(FPS_LADDER),
            },
        )

    @router.post("/media/upload", response_model=UploadResponse)
    async def upload_media(
        request: Request,
        files: List[UploadFile] = File(...),
        session_id: Optional[str] = Form(default=None),
    ) -> UploadResponse:
        """Mengunggah satu atau lebih video ke sesi UUID dan membaca metadata FFprobe."""
        settings, sessions, _ = _get_services(request)

        if not files:
            raise HTTPException(status_code=400, detail="Minimal satu file video wajib diunggah.")

        try:
            if session_id:
                sessions.get_session_dir(session_id, create=True)
                active_session: str = session_id
            else:
                active_session = sessions.create_session()
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        uploaded_items: List[MediaUploadItem] = []

        for upload in files:
            original_name: str = upload.filename or f"video_{fmt_ts()}.mp4"
            ext: str = os.path.splitext(original_name)[1].lower()
            if ext not in ALLOWED_VIDEO_EXTENSIONS:
                raise HTTPException(
                    status_code=400,
                    detail=(
                        f"Format file '{ext or 'tanpa ekstensi'}' tidak didukung. "
                        f"Gunakan: {', '.join(ALLOWED_VIDEO_EXTENSIONS)}"
                    ),
                )

            file_id: str = uuid.uuid4().hex[:12]
            stored_filename: str = sanitize_whatsapp_filename(
                f"{file_id}_{os.path.splitext(original_name)[0]}", ext
            )
            dest_path: str = sessions.resolve_safe_path(
                active_session, "uploads", stored_filename
            )

            total_written: int = 0
            try:
                with open(dest_path, "wb") as out_file:
                    while True:
                        chunk: bytes = await upload.read(1024 * 1024)
                        if not chunk:
                            break
                        total_written += len(chunk)
                        if total_written > settings.max_upload_bytes:
                            raise HTTPException(
                                status_code=413,
                                detail=(
                                    f"Ukuran file melebihi batas server "
                                    f"({settings.max_upload_mb} MB)."
                                ),
                            )
                        out_file.write(chunk)
            except HTTPException:
                safe_remove(dest_path)
                raise
            except Exception as exc:
                safe_remove(dest_path)
                raise HTTPException(
                    status_code=500, detail=f"Gagal menyimpan file unggahan: {exc}"
                ) from exc
            finally:
                await upload.close()

            try:
                meta: MediaMetadata = probe_media(dest_path)
            except Exception as exc:
                safe_remove(dest_path)
                raise HTTPException(
                    status_code=400,
                    detail=f"Video '{original_name}' tidak dapat dibaca: {exc}",
                ) from exc

            uploaded_items.append(
                MediaUploadItem(
                    file_id=file_id,
                    original_name=original_name,
                    stored_filename=stored_filename,
                    preview_url=f"/api/media/{active_session}/uploads/{stored_filename}",
                    duration=meta.duration,
                    width=meta.width,
                    height=meta.height,
                    fps=meta.fps,
                    has_audio=meta.has_audio,
                    audio_codec=meta.audio_codec,
                    audio_sample_rate=meta.audio_sample_rate,
                    audio_channels=meta.audio_channels,
                    file_size_bytes=meta.file_size_bytes,
                )
            )

        return UploadResponse(session_id=active_session, files=uploaded_items)

    @router.get(
        "/media/{session_id}/peaks/{filename}",
        response_model=WaveformPeaksResponse,
    )
    async def get_media_waveform_peaks(
        request: Request,
        session_id: str,
        filename: str,
    ) -> WaveformPeaksResponse:
        """Mengekstrak dan meng-cache array puncak waveform resolusi tinggi via FFmpeg."""
        _, sessions, _ = _get_services(request)
        safe_name: str = os.path.basename(filename)
        try:
            video_path: str = sessions.resolve_safe_path(
                session_id, "uploads", safe_name
            )
            cache_path: str = sessions.resolve_safe_path(
                session_id, "uploads", f"{safe_name}.peaks.json"
            )
        except (ValueError, FileNotFoundError) as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

        if not os.path.isfile(video_path):
            raise HTTPException(status_code=404, detail="File video tidak ditemukan.")

        # Gunakan cache JSON bila sudah pernah diekstrak pada sesi ini
        if os.path.isfile(cache_path):
            try:
                with open(cache_path, "r", encoding="utf-8") as fp:
                    cached_data: Dict[str, Any] = json.load(fp)
                return WaveformPeaksResponse(**cached_data)
            except Exception:
                safe_remove(cache_path)

        try:
            peaks_data: Dict[str, Any] = extract_waveform_peaks(video_path)
        except Exception as exc:
            raise HTTPException(
                status_code=500, detail=f"Gagal mengekstrak waveform: {exc}"
            ) from exc

        try:
            with open(cache_path, "w", encoding="utf-8") as fp:
                json.dump(peaks_data, fp, ensure_ascii=False)
        except OSError:
            pass

        return WaveformPeaksResponse(**peaks_data)

    @router.get("/media/{session_id}/{bucket}/{filename}")
    async def serve_session_media(
        request: Request,
        session_id: str,
        bucket: str,
        filename: str,
    ) -> FileResponse:
        """Melayani file media sesi (video, webp, opus, tray) dengan dukungan Range."""
        _, sessions, _ = _get_services(request)
        if bucket not in ("uploads", "renders", "packs"):
            raise HTTPException(status_code=400, detail="Bucket media tidak valid.")

        try:
            file_path: str = sessions.resolve_safe_path(
                session_id, bucket, os.path.basename(filename)
            )
        except (ValueError, FileNotFoundError) as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

        if not os.path.isfile(file_path):
            raise HTTPException(status_code=404, detail="File media tidak ditemukan.")

        ext: str = os.path.splitext(file_path)[1].lower()
        media_type: str = MEDIA_MIME_TYPES.get(ext, "application/octet-stream")
        return FileResponse(path=file_path, media_type=media_type)

    @router.post("/render/single", response_model=JobCreatedResponse)
    async def start_single_render(
        request: Request,
        payload: SingleRenderRequest,
    ) -> JobCreatedResponse:
        """Memulai tugas render sinkron Animated WebP + Opus di background worker."""
        settings, sessions, jobs = _get_services(request)
        try:
            video_path: str = sessions.resolve_safe_path(
                payload.session_id, "uploads", os.path.basename(payload.stored_filename)
            )
            renders_dir: str = sessions.resolve_safe_path(payload.session_id, "renders")
        except (ValueError, FileNotFoundError) as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

        if not os.path.isfile(video_path):
            raise HTTPException(status_code=404, detail="File video sumber tidak ditemukan.")

        allow_local_copy: bool = (
            settings.app_mode == "local"
            and (payload.save_to_local_output or settings.save_to_local_output)
        )
        framing_cfg: FramingConfig = FramingConfig(
            mode=payload.framing.mode,
            crop_x=payload.framing.crop_x,
            crop_y=payload.framing.crop_y,
            crop_size=payload.framing.crop_size,
        )

        def _worker(
            cancel_check: Callable[[], bool],
            emit: Callable[[Dict[str, Any]], None],
        ) -> Dict[str, Any]:
            res: SyncStickerResult = process_video_to_sound_sticker(
                video_path=video_path,
                output_dir=renders_dir,
                base_name=payload.base_name or payload.stored_filename,
                start_time=payload.start_time,
                end_time=payload.end_time,
                framing=framing_cfg,
                fps_mode=payload.fps_mode,
                manual_fps=payload.manual_fps,
                initial_quality=payload.initial_quality,
                comfort_quality_floor=payload.comfort_quality_floor,
                include_audio=payload.include_audio,
                audio_bitrate=payload.audio_bitrate,
                normalize_loudness=payload.normalize_loudness,
                save_to_local_output=allow_local_copy,
                local_output_dir=settings.output_dir,
                cancel_check_func=cancel_check,
                progress_callback=emit,
            )
            return _format_sync_result(
                payload.session_id,
                res,
                payload.base_name or payload.stored_filename,
            )

        job: RenderJob = jobs.submit_job(payload.session_id, "single", _worker)
        return JobCreatedResponse(
            job_id=job.job_id,
            status=job.status,
            events_url=f"/api/jobs/{job.job_id}/events",
        )

    @router.post("/render/batch", response_model=JobCreatedResponse)
    async def start_batch_render(
        request: Request,
        payload: BatchRenderRequest,
    ) -> JobCreatedResponse:
        """Memulai antrean render batch multi-video dengan progres real-time via SSE."""
        settings, sessions, jobs = _get_services(request)
        try:
            renders_dir: str = sessions.resolve_safe_path(payload.session_id, "renders")
            packs_dir: str = sessions.resolve_safe_path(payload.session_id, "packs")
        except (ValueError, FileNotFoundError) as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

        allow_local_copy: bool = (
            settings.app_mode == "local"
            and (payload.save_to_local_output or settings.save_to_local_output)
        )
        framing_cfg: FramingConfig = FramingConfig(
            mode=payload.framing.mode,
            crop_x=payload.framing.crop_x,
            crop_y=payload.framing.crop_y,
            crop_size=payload.framing.crop_size,
        )

        def _worker(
            cancel_check: Callable[[], bool],
            emit: Callable[[Dict[str, Any]], None],
        ) -> Dict[str, Any]:
            total: int = len(payload.items)
            item_results: List[Dict[str, Any]] = []
            succeeded: int = 0
            failed: int = 0

            for idx, item in enumerate(payload.items):
                if cancel_check():
                    return {
                        "status": -1,
                        "items": item_results,
                        "succeeded": succeeded,
                        "failed": failed,
                        "error_message": "Proses batch dibatalkan oleh pengguna.",
                    }

                emit(
                    {
                        "phase": "batch_item_start",
                        "index": idx,
                        "total": total,
                        "filename": item.original_name,
                        "message": f"[{idx + 1}/{total}] Memproses {item.original_name}...",
                    }
                )

                try:
                    video_path: str = sessions.resolve_safe_path(
                        payload.session_id,
                        "uploads",
                        os.path.basename(item.stored_filename),
                    )
                except Exception as exc:
                    failed += 1
                    item_results.append(
                        {
                            "status": -2,
                            "source_name": item.original_name,
                            "error_message": str(exc),
                        }
                    )
                    continue

                def _item_cb(ev: Dict[str, Any], cur_idx: int = idx, name: str = item.original_name) -> None:
                    emit(
                        {
                            **ev,
                            "batch_index": cur_idx,
                            "batch_total": total,
                            "filename": name,
                        }
                    )

                res: SyncStickerResult = process_video_to_sound_sticker(
                    video_path=video_path,
                    output_dir=renders_dir,
                    base_name=item.original_name,
                    start_time=item.start_time,
                    end_time=item.end_time,
                    framing=framing_cfg,
                    fps_mode=payload.fps_mode,
                    manual_fps=payload.manual_fps,
                    initial_quality=payload.initial_quality,
                    comfort_quality_floor=payload.comfort_quality_floor,
                    include_audio=payload.include_audio,
                    audio_bitrate=payload.audio_bitrate,
                    normalize_loudness=payload.normalize_loudness,
                    save_to_local_output=allow_local_copy,
                    local_output_dir=settings.output_dir,
                    cancel_check_func=cancel_check,
                    progress_callback=_item_cb,
                )

                formatted: Dict[str, Any] = _format_sync_result(
                    payload.session_id, res, item.original_name
                )
                item_results.append(formatted)

                if res.status == -1:
                    return {
                        "status": -1,
                        "items": item_results,
                        "succeeded": succeeded,
                        "failed": failed,
                        "error_message": "Proses batch dibatalkan oleh pengguna.",
                    }
                if res.status == 0:
                    succeeded += 1
                else:
                    failed += 1

                emit(
                    {
                        "phase": "batch_item_done",
                        "index": idx,
                        "total": total,
                        "item_result": formatted,
                    }
                )

            # Kemas semua file yang berhasil ke dalam satu arsip ZIP batch
            batch_zip_url: str = ""
            if succeeded > 0:
                zip_name: str = f"batch_stickers_{fmt_ts()}.zip"
                zip_path: str = os.path.join(packs_dir, zip_name)
                try:
                    with zipfile.ZipFile(
                        zip_path, mode="w", compression=zipfile.ZIP_DEFLATED
                    ) as zf:
                        for entry in item_results:
                            if entry.get("status") != 0:
                                continue
                            wname: str = str(entry.get("webp_filename", ""))
                            if wname:
                                wpath: str = os.path.join(renders_dir, wname)
                                if os.path.isfile(wpath):
                                    zf.write(wpath, arcname=wname)
                            oname: str = str(entry.get("opus_filename") or "")
                            if oname:
                                opath: str = os.path.join(renders_dir, oname)
                                if os.path.isfile(opath):
                                    zf.write(opath, arcname=oname)
                    batch_zip_url = f"/api/media/{payload.session_id}/packs/{zip_name}"
                except Exception:
                    batch_zip_url = ""

            return {
                "status": 0 if succeeded > 0 else -2,
                "total": total,
                "succeeded": succeeded,
                "failed": failed,
                "batch_zip_url": batch_zip_url,
                "items": item_results,
                "error_message": (
                    "" if succeeded > 0 else "Semua video pada antrean batch gagal dirender."
                ),
            }

        job: RenderJob = jobs.submit_job(payload.session_id, "batch", _worker)
        return JobCreatedResponse(
            job_id=job.job_id,
            status=job.status,
            events_url=f"/api/jobs/{job.job_id}/events",
        )

    @router.get("/jobs/{job_id}", response_model=JobSnapshotResponse)
    async def get_job_snapshot(request: Request, job_id: str) -> JobSnapshotResponse:
        """Mengambil snapshot status dan hasil akhir job render."""
        _, _, jobs = _get_services(request)
        job: Optional[RenderJob] = jobs.get_job(job_id)
        if job is None:
            raise HTTPException(status_code=404, detail="Job render tidak ditemukan.")
        return JobSnapshotResponse(
            job_id=job.job_id,
            session_id=job.session_id,
            kind=job.kind,
            status=job.status,
            events=list(job.events),
            result=job.result,
            error=job.error,
        )

    @router.get("/jobs/{job_id}/events")
    async def stream_job_events(request: Request, job_id: str) -> StreamingResponse:
        """Mengalirkan progres iterasi FPS dan audio secara real-time melalui SSE."""
        _, _, jobs = _get_services(request)
        return StreamingResponse(
            jobs.stream_events(job_id),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",
            },
        )

    @router.post("/jobs/{job_id}/cancel")
    async def cancel_job(request: Request, job_id: str) -> Dict[str, Any]:
        """Membatalkan job render FFmpeg yang sedang berjalan."""
        _, _, jobs = _get_services(request)
        cancelled: bool = jobs.cancel_job(job_id)
        if not cancelled:
            raise HTTPException(status_code=404, detail="Job render tidak ditemukan.")
        return {"job_id": job_id, "cancel_requested": True}

    @router.get("/download/{session_id}/bundle")
    async def download_sticker_bundle(
        request: Request,
        session_id: str,
        webp: str = Query(...),
        opus: Optional[str] = Query(default=None),
    ) -> StreamingResponse:
        """Mengunduh pasangan .webp + .opus dalam satu file ZIP ringkas."""
        _, sessions, _ = _get_services(request)
        try:
            webp_path: str = sessions.resolve_safe_path(
                session_id, "renders", os.path.basename(webp)
            )
            opus_path: Optional[str] = (
                sessions.resolve_safe_path(session_id, "renders", os.path.basename(opus))
                if opus
                else None
            )
        except (ValueError, FileNotFoundError) as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

        if not os.path.isfile(webp_path):
            raise HTTPException(status_code=404, detail="File .webp tidak ditemukan.")

        buf = io.BytesIO()
        with zipfile.ZipFile(buf, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.write(webp_path, arcname=os.path.basename(webp_path))
            if opus_path and os.path.isfile(opus_path):
                zf.write(opus_path, arcname=os.path.basename(opus_path))
        buf.seek(0)

        stem: str = os.path.splitext(os.path.basename(webp_path))[0]
        zip_filename: str = sanitize_whatsapp_filename(stem, ".zip")
        return StreamingResponse(
            buf,
            media_type="application/zip",
            headers={"Content-Disposition": f'attachment; filename="{zip_filename}"'},
        )

    @router.post("/pack/tray-icon/upload", response_model=TrayIconResponse)
    async def upload_tray_icon(
        request: Request,
        session_id: str = Form(...),
        file: UploadFile = File(...),
    ) -> TrayIconResponse:
        """Mengunggah gambar kustom dan mengonversinya menjadi tray_icon 96x96 <= 50 KB."""
        settings, sessions, _ = _get_services(request)
        orig: str = file.filename or "tray.png"
        ext: str = os.path.splitext(orig)[1].lower()
        if ext not in ALLOWED_IMAGE_EXTENSIONS:
            raise HTTPException(
                status_code=400,
                detail=f"Format gambar tray icon harus salah satu dari: {', '.join(ALLOWED_IMAGE_EXTENSIONS)}",
            )

        try:
            sessions.get_session_dir(session_id, create=True)
            raw_path: str = sessions.resolve_safe_path(
                session_id, "uploads", f"raw_tray_{fmt_ts()}{ext}"
            )
            out_name: str = f"tray_icon_{fmt_ts()}.png"
            out_path: str = sessions.resolve_safe_path(session_id, "packs", out_name)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        try:
            content: bytes = await file.read()
            if len(content) > settings.max_upload_bytes:
                raise HTTPException(status_code=413, detail="Ukuran gambar terlalu besar.")
            with open(raw_path, "wb") as fp:
                fp.write(content)
        finally:
            await file.close()

        res: TrayIconResult = generate_tray_icon(raw_path, out_path)
        safe_remove(raw_path)

        if not res.valid:
            raise HTTPException(status_code=400, detail=res.error_message)

        return TrayIconResponse(
            valid=res.valid,
            filename=out_name,
            preview_url=f"/api/media/{session_id}/packs/{out_name}",
            size_bytes=res.size_bytes,
            size_kb=res.size_kb,
            width=res.width,
            height=res.height,
        )

    @router.post("/pack/tray-icon/from-sticker", response_model=TrayIconResponse)
    async def tray_icon_from_sticker(
        request: Request,
        payload: TrayIconFromStickerRequest,
    ) -> TrayIconResponse:
        """Membuat tray_icon 96x96 <= 50 KB dari frame pertama stiker .webp."""
        _, sessions, _ = _get_services(request)
        try:
            src_path: str = sessions.resolve_safe_path(
                payload.session_id, "renders", os.path.basename(payload.sticker_filename)
            )
            out_name: str = f"tray_icon_{fmt_ts()}.png"
            out_path: str = sessions.resolve_safe_path(
                payload.session_id, "packs", out_name
            )
        except (ValueError, FileNotFoundError) as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

        res: TrayIconResult = generate_tray_icon(src_path, out_path)
        if not res.valid:
            raise HTTPException(status_code=400, detail=res.error_message)

        return TrayIconResponse(
            valid=res.valid,
            filename=out_name,
            preview_url=f"/api/media/{payload.session_id}/packs/{out_name}",
            size_bytes=res.size_bytes,
            size_kb=res.size_kb,
            width=res.width,
            height=res.height,
        )

    @router.post("/pack/validate", response_model=PackValidationResponse)
    async def validate_pack_endpoint(
        request: Request,
        payload: StickerPackPayload,
    ) -> PackValidationResponse:
        """Menjalankan validator resmi WhatsApp Sound Sticker Pack secara real-time."""
        _, sessions, _ = _get_services(request)
        try:
            sessions.get_session_dir(payload.session_id, create=False)
        except (ValueError, FileNotFoundError) as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

        resolver = _build_asset_resolver(sessions, payload.session_id)
        report: PackValidationReport = validate_sticker_pack(
            payload.model_dump(), resolver
        )
        return PackValidationResponse(
            is_valid=report.is_valid,
            sticker_count=report.sticker_count,
            sound_count=report.sound_count,
            checks=[
                ValidationCheckResponse(
                    code=c.code,
                    label=c.label,
                    passed=c.passed,
                    severity=c.severity,
                    detail=c.detail,
                )
                for c in report.checks
            ],
            errors=report.errors,
            warnings=report.warnings,
        )

    @router.post("/pack/export")
    async def export_pack_endpoint(
        request: Request,
        payload: StickerPackPayload,
    ) -> FileResponse:
        """Memvalidasi dan mengunduh WhatsApp Sticker Pack ZIP (contents.json + aset)."""
        _, sessions, _ = _get_services(request)
        try:
            sessions.get_session_dir(payload.session_id, create=False)
            clean_id: str = sanitize_pack_identifier(payload.identifier)
            zip_name: str = sanitize_whatsapp_filename(
                f"whatsapp_pack_{clean_id}_{fmt_ts()}", ".zip"
            )
            zip_path: str = sessions.resolve_safe_path(
                payload.session_id, "packs", zip_name
            )
        except (ValueError, FileNotFoundError) as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

        resolver = _build_asset_resolver(sessions, payload.session_id)
        report: PackValidationReport = export_pack_zip(
            payload.model_dump(), resolver, zip_path
        )
        if not report.is_valid or not os.path.isfile(zip_path):
            raise HTTPException(
                status_code=400,
                detail={
                    "message": "Pack belum memenuhi seluruh persyaratan resmi WhatsApp.",
                    "errors": report.errors,
                },
            )

        return FileResponse(
            path=zip_path,
            media_type="application/zip",
            filename=zip_name,
        )

    return router

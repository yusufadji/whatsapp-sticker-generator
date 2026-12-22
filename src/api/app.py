import asyncio
import os
from contextlib import asynccontextmanager
from typing import AsyncIterator, Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles

from src.api.job_manager import JobManager
from src.api.routes import build_api_router
from src.config import AppSettings, load_settings
from src.helpers import SessionWorkspaceManager


def create_app(custom_settings: Optional[AppSettings] = None) -> FastAPI:
    """
    Factory utama aplikasi FastAPI yang menggabungkan API media,
    pembersihan sesi TTL otomatis, dan penyajian bundle statis React.

    Args:
        custom_settings (Optional[AppSettings]): Konfigurasi opsional (misal untuk pengujian).

    Returns:
        FastAPI: Instansi aplikasi FastAPI siap dijalankan Uvicorn.
    """
    settings: AppSettings = custom_settings or load_settings()
    sessions = SessionWorkspaceManager(
        base_dir=settings.temp_sessions_dir,
        ttl_seconds=settings.session_ttl_seconds,
    )
    jobs = JobManager(max_concurrent_jobs=settings.max_concurrent_jobs)

    @asynccontextmanager
    async def _lifespan(app_instance: FastAPI) -> AsyncIterator[None]:
        stop_event = asyncio.Event()

        async def _cleanup_loop() -> None:
            while not stop_event.is_set():
                try:
                    sessions.cleanup_expired_sessions()
                except Exception:
                    pass
                try:
                    await asyncio.wait_for(stop_event.wait(), timeout=300.0)
                except asyncio.TimeoutError:
                    continue

        cleanup_task = asyncio.create_task(_cleanup_loop())
        try:
            yield
        finally:
            stop_event.set()
            cleanup_task.cancel()
            try:
                await cleanup_task
            except asyncio.CancelledError:
                pass

    app = FastAPI(
        title="WhatsApp Sticker Sound Studio",
        version="3.0.0",
        description=(
            "Platform konversi video ke stiker WhatsApp Animated WebP + "
            "Ogg Opus Sound Sticker dan penyusun Pack resmi."
        ),
        lifespan=_lifespan,
    )

    app.state.settings = settings
    app.state.sessions = sessions
    app.state.jobs = jobs

    # Izinkan CORS untuk mode pengembangan Vite di port 5173
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[
            "http://127.0.0.1:5173",
            "http://localhost:5173",
            f"http://127.0.0.1:{settings.port}",
            f"http://localhost:{settings.port}",
        ],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(build_api_router())

    # Sajikan file frontend hasil build Vite (frontend/dist)
    dist_dir: str = os.path.abspath(settings.frontend_dist_dir)
    assets_dir: str = os.path.join(dist_dir, "assets")
    index_html_path: str = os.path.join(dist_dir, "index.html")

    if os.path.isdir(assets_dir):
        app.mount("/assets", StaticFiles(directory=assets_dir), name="frontend-assets")

    @app.get("/{full_path:path}", response_model=None)
    async def serve_spa(full_path: str) -> object:
        """Melayani berkas statis frontend atau fallback SPA ke index.html."""
        if full_path.startswith("api/") or full_path == "api":
            raise HTTPException(status_code=404, detail="Endpoint API tidak ditemukan.")

        if full_path and os.path.isdir(dist_dir):
            candidate: str = os.path.abspath(os.path.join(dist_dir, full_path))
            if candidate.startswith(dist_dir + os.sep) and os.path.isfile(candidate):
                return FileResponse(candidate)

        if os.path.isfile(index_html_path):
            return FileResponse(index_html_path, media_type="text/html")

        return HTMLResponse(
            content=(
                "<!doctype html><html><body style='font-family:sans-serif;padding:32px;"
                "background:#171A19;color:#ECEBE4;'>"
                "<h2>WhatsApp Sticker Sound Studio API Aktif</h2>"
                "<p>Bundle frontend belum di-build. Jalankan <code>cd frontend && npm install && npm run build</code> "
                "atau jalankan Vite dev server di <code>http://localhost:5173</code>.</p>"
                "</body></html>"
            ),
            status_code=200,
        )

    return app

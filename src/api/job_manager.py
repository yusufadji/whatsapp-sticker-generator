import asyncio
import json
import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, AsyncGenerator, Callable, Dict, List, Optional


@dataclass
class RenderJob:
    """
    Representasi satu tugas render latar belakang (tunggal atau batch).

    Attributes:
        job_id (str): Pengenal unik job.
        session_id (str): Pengenal sesi pemilik job.
        kind (str): Jenis job ('single' atau 'batch').
        status (str): Status terkini ('queued', 'running', 'completed', 'failed', 'cancelled').
        cancel_event (threading.Event): Sinyal pembatalan proses FFmpeg.
        events (List[Dict[str, Any]]): Daftar kronologis event progres untuk SSE.
        result (Optional[Dict[str, Any]]): Payload hasil akhir saat selesai.
        error (str): Pesan kesalahan jika gagal.
        created_at (float): Timestamp pembuatan job.
    """

    job_id: str
    session_id: str
    kind: str
    status: str = "queued"
    cancel_event: threading.Event = field(default_factory=threading.Event)
    events: List[Dict[str, Any]] = field(default_factory=list)
    result: Optional[Dict[str, Any]] = None
    error: str = ""
    created_at: float = field(default_factory=time.time)


class JobManager:
    """
    Mengelola antrean worker render FFmpeg secara aman (thread-safe) dengan
    batas konkurensi dan dukungan streaming Server-Sent Events (SSE).
    """

    def __init__(self, max_concurrent_jobs: int = 2) -> None:
        """
        Inisialisasi manajer job dengan semaphore batas paralelisme.

        Args:
            max_concurrent_jobs (int): Jumlah maksimal render FFmpeg paralel.
        """
        self._semaphore: threading.Semaphore = threading.Semaphore(
            max(1, max_concurrent_jobs)
        )
        self._lock: threading.Lock = threading.Lock()
        self._jobs: Dict[str, RenderJob] = {}

    def submit_job(
        self,
        session_id: str,
        kind: str,
        worker_fn: Callable[
            [Callable[[], bool], Callable[[Dict[str, Any]], None]],
            Dict[str, Any],
        ],
    ) -> RenderJob:
        """
        Mendaftarkan job baru dan menjalankannya pada thread worker terbatas.

        Args:
            session_id (str): ID sesi pemilik job.
            kind (str): 'single' atau 'batch'.
            worker_fn (Callable): Fungsi eksekusi yang menerima cancel_check dan emit_event.

        Returns:
            RenderJob: Objek job yang baru dibuat.
        """
        job_id: str = uuid.uuid4().hex[:16]
        job: RenderJob = RenderJob(
            job_id=job_id,
            session_id=session_id,
            kind=kind,
            status="queued",
        )
        with self._lock:
            self._jobs[job_id] = job
            self._prune_old_jobs_locked()

        def _emit(event_payload: Dict[str, Any]) -> None:
            enriched: Dict[str, Any] = {
                "timestamp": round(time.time(), 3),
                **event_payload,
            }
            with self._lock:
                job.events.append(enriched)

        def _runner() -> None:
            _emit({"phase": "queued", "message": "Menunggu slot proses FFmpeg..."})
            self._semaphore.acquire()
            try:
                if job.cancel_event.is_set():
                    with self._lock:
                        job.status = "cancelled"
                    _emit({"phase": "cancelled", "message": "Job dibatalkan sebelum dimulai."})
                    return

                with self._lock:
                    job.status = "running"

                result_data: Dict[str, Any] = worker_fn(job.cancel_event.is_set, _emit)

                with self._lock:
                    if job.cancel_event.is_set() or result_data.get("status") == -1:
                        job.status = "cancelled"
                        job.error = str(
                            result_data.get("error_message", "Proses dibatalkan.")
                        )
                    elif result_data.get("status", 0) != 0:
                        job.status = "failed"
                        job.error = str(
                            result_data.get("error_message", "Proses render gagal.")
                        )
                        job.result = result_data
                    else:
                        job.status = "completed"
                        job.result = result_data
            except Exception as exc:
                with self._lock:
                    job.status = "failed"
                    job.error = f"Kesalahan internal worker: {exc}"
                _emit({"phase": "error", "message": job.error})
            finally:
                self._semaphore.release()
                _emit(
                    {
                        "phase": "done",
                        "status": job.status,
                        "result": job.result,
                        "error": job.error,
                    }
                )

        thread = threading.Thread(target=_runner, daemon=True)
        thread.start()
        return job

    def get_job(self, job_id: str) -> Optional[RenderJob]:
        """
        Mengambil objek job berdasarkan ID.

        Args:
            job_id (str): ID job.

        Returns:
            Optional[RenderJob]: Objek job jika ditemukan, else None.
        """
        with self._lock:
            return self._jobs.get(job_id)

    def cancel_job(self, job_id: str) -> bool:
        """
        Meminta pembatalan job yang sedang menunggu atau berjalan.

        Args:
            job_id (str): ID job.

        Returns:
            bool: True jika job ditemukan dan sinyal batal dikirim.
        """
        job: Optional[RenderJob] = self.get_job(job_id)
        if job is None:
            return False
        job.cancel_event.set()
        return True

    async def stream_events(self, job_id: str) -> AsyncGenerator[str, None]:
        """
        Generator asinkron untuk mengalirkan event progres job melalui SSE.

        Args:
            job_id (str): ID job yang dipantau.

        Yields:
            str: Baris berformat SSE ('data: {...}\\n\\n').
        """
        cursor: int = 0
        while True:
            job: Optional[RenderJob] = self.get_job(job_id)
            if job is None:
                payload: str = json.dumps(
                    {"phase": "error", "message": "Job tidak ditemukan."},
                    ensure_ascii=False,
                )
                yield f"data: {payload}\n\n"
                return

            with self._lock:
                pending: List[Dict[str, Any]] = job.events[cursor:]
                cursor += len(pending)
                current_status: str = job.status

            for event in pending:
                encoded: str = json.dumps(event, ensure_ascii=False)
                yield f"data: {encoded}\n\n"
                if event.get("phase") == "done":
                    return

            if current_status in ("completed", "failed", "cancelled") and not pending:
                final_payload: str = json.dumps(
                    {
                        "phase": "done",
                        "status": current_status,
                        "result": job.result,
                        "error": job.error,
                    },
                    ensure_ascii=False,
                )
                yield f"data: {final_payload}\n\n"
                return

            await asyncio.sleep(0.1)

    def _prune_old_jobs_locked(self) -> None:
        """
        Membersihkan riwayat job lama di memori jika melampaui 200 entri.
        """
        if len(self._jobs) <= 200:
            return
        cutoff: float = time.time() - 3600
        expired_ids: List[str] = [
            jid
            for jid, j in self._jobs.items()
            if j.status in ("completed", "failed", "cancelled")
            and j.created_at < cutoff
        ]
        for jid in expired_ids:
            self._jobs.pop(jid, None)

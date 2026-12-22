import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  Loader2,
  PackagePlus,
  Play,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  cancelJob,
  startBatchRender,
  subscribeJobEvents,
  uploadVideos,
} from "../api/client";
import type {
  BatchResultPayload,
  FramingMode,
  JobProgressEvent,
  MediaUploadItem,
  RenderResultItem,
} from "../types/api";
import type { TranslationMap } from "../i18n/translations";

interface BatchWorkspaceProps {
  sessionId: string | null;
  onSessionReady: (sessionId: string) => void;
  queue: MediaUploadItem[];
  onChangeQueue: (items: MediaUploadItem[]) => void;
  onAddManyToPack: (items: RenderResultItem[]) => void;
  t: TranslationMap;
}

export function BatchWorkspace({
  sessionId,
  onSessionReady,
  queue,
  onChangeQueue,
  onAddManyToPack,
  t,
}: BatchWorkspaceProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const unsubRef = useRef<(() => void) | null>(null);

  const [isUploading, setIsUploading] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [framingMode, setFramingMode] = useState<FramingMode>("center_crop");
  const [includeAudio, setIncludeAudio] = useState(true);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [itemResults, setItemResults] = useState<Record<number, RenderResultItem>>(
    {}
  );
  const [batchZipUrl, setBatchZipUrl] = useState("");
  const [undoItem, setUndoItem] = useState<{
    item: MediaUploadItem;
    index: number;
  } | null>(null);

  useEffect(() => {
    return () => {
      if (unsubRef.current) unsubRef.current();
    };
  }, []);

  useEffect(() => {
    if (!undoItem) return;
    const timer = window.setTimeout(() => setUndoItem(null), 5000);
    return () => window.clearTimeout(timer);
  }, [undoItem]);

  const handleAddFiles = async (fileList: FileList | File[]) => {
    const arr = Array.from(fileList).slice(0, 30 - queue.length);
    if (arr.length === 0) return;

    setErrorMessage("");
    setIsUploading(true);
    try {
      const resp = await uploadVideos(arr, sessionId);
      onSessionReady(resp.session_id);
      onChangeQueue([...queue, ...resp.files]);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Gagal mengunggah file batch."
      );
    } finally {
      setIsUploading(false);
    }
  };

  const handleRemoveItem = (idx: number) => {
    const removed = queue[idx];
    if (!removed) return;
    setUndoItem({ item: removed, index: idx });
    onChangeQueue(queue.filter((_, i) => i !== idx));
  };

  const handleUndoRemove = () => {
    if (!undoItem) return;
    const next = [...queue];
    next.splice(undoItem.index, 0, undoItem.item);
    onChangeQueue(next);
    setUndoItem(null);
  };

  const handleStartBatch = async () => {
    if (!sessionId || queue.length === 0) return;

    setErrorMessage("");
    setIsRunning(true);
    setItemResults({});
    setBatchZipUrl("");
    setActiveIndex(0);

    try {
      const created = await startBatchRender({
        session_id: sessionId,
        items: queue.map((q) => ({
          stored_filename: q.stored_filename,
          original_name: q.original_name,
          start_time: 0,
          end_time: Math.min(q.duration || 10, 10.0),
        })),
        framing: {
          mode: framingMode,
          crop_x: 0,
          crop_y: 0,
          crop_size: 1,
        },
        fps_mode: "auto_smart",
        manual_fps: 24,
        initial_quality: 75,
        comfort_quality_floor: 1,
        include_audio: includeAudio,
        audio_bitrate: "32k",
        normalize_loudness: true,
        save_to_local_output: false,
      });

      setActiveJobId(created.job_id);
      if (unsubRef.current) unsubRef.current();

      unsubRef.current = subscribeJobEvents(
        created.events_url,
        (event: JobProgressEvent) => {
          if (event.message) setStatusMessage(event.message);
          if (typeof event.index === "number" && event.phase === "batch_item_start") {
            setActiveIndex(event.index);
          }
          if (
            event.phase === "batch_item_done" &&
            typeof event.index === "number" &&
            event.item_result
          ) {
            setItemResults((prev) => ({
              ...prev,
              [event.index!]: event.item_result!,
            }));
          }
          if (event.phase === "done") {
            setIsRunning(false);
            setActiveJobId(null);
            setActiveIndex(null);
            if (event.result) {
              const payload = event.result as BatchResultPayload;
              if (payload.batch_zip_url) setBatchZipUrl(payload.batch_zip_url);
              if (Array.isArray(payload.items)) {
                const map: Record<number, RenderResultItem> = {};
                payload.items.forEach((it, idx) => {
                  map[idx] = it;
                });
                setItemResults(map);
              }
            }
            if (event.status === "failed" && event.error) {
              setErrorMessage(event.error);
            }
          }
        },
        (err) => {
          setIsRunning(false);
          setActiveJobId(null);
          setErrorMessage(err);
        }
      );
    } catch (err) {
      setIsRunning(false);
      setErrorMessage(
        err instanceof Error ? err.message : "Gagal memulai proses batch."
      );
    }
  };

  const succeededList = Object.values(itemResults).filter((r) => r.status === 0);

  return (
    <div className="mx-auto max-w-330 px-4 py-6 sm:px-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-[-0.02em]">{t.batchTitle}</h1>
          <p className="mt-1 text-xs" style={{ color: "var(--color-muted)" }}>
            {t.batchDropHint}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            ref={inputRef}
            type="file"
            multiple
            accept=".mp4,.mov,.avi,.mkv,.webm,.m4v,.gif,video/*"
            className="hidden"
            onChange={(ev) => {
              if (ev.target.files) void handleAddFiles(ev.target.files);
              ev.target.value = "";
            }}
          />
          <button
            type="button"
            disabled={isUploading || isRunning}
            onClick={() => inputRef.current?.click()}
            className="flex min-h-10.5 items-center gap-2 rounded-sm border px-4 text-xs font-semibold"
            style={{
              backgroundColor: "var(--color-panel)",
              borderColor: "var(--color-border-strong)",
              color: "var(--color-text)",
            }}
          >
            {isUploading ? (
              <Loader2 className="animate-spin size-4" aria-hidden="true" />
            ) : (
              <Upload className="size-4" aria-hidden="true" />
            )}
            <span>{t.batchAddVideos}</span>
          </button>

          <select
            aria-label="Batch framing mode"
            value={framingMode}
            disabled={isRunning}
            onChange={(ev) => setFramingMode(ev.target.value as FramingMode)}
            className="min-h-10.5 rounded-sm border px-3 text-xs font-semibold"
            style={{
              backgroundColor: "var(--color-panel)",
              borderColor: "var(--color-border-strong)",
              color: "var(--color-text)",
            }}
          >
            <option value="center_crop">{t.framingCenter}</option>
            <option value="fit_pad">{t.framingFit}</option>
          </select>

          <label
            className="flex min-h-10.5 cursor-pointer items-center gap-2 rounded-sm border px-3 text-xs font-semibold"
            style={{
              backgroundColor: "var(--color-panel)",
              borderColor: "var(--color-border)",
            }}
          >
            <input
              type="checkbox"
              checked={includeAudio}
              disabled={isRunning}
              onChange={(ev) => setIncludeAudio(ev.target.checked)}
              className="accent-[#25d366] size-4"
            />
            <span>.opus</span>
          </label>

          <button
            type="button"
            disabled={queue.length === 0 || isRunning}
            onClick={handleStartBatch}
            className="flex min-h-10.5 items-center gap-2 rounded-sm px-4 text-xs font-bold"
            style={{
              backgroundColor:
                queue.length === 0 || isRunning
                  ? "var(--color-disabled-bg)"
                  : "var(--color-action)",
              color:
                queue.length === 0 || isRunning
                  ? "var(--color-disabled-text)"
                  : "var(--color-action-ink)",
            }}
          >
            {isRunning ? (
              <Loader2 className="animate-spin size-4" aria-hidden="true" />
            ) : (
              <Play className="size-4" aria-hidden="true" />
            )}
            <span>{isRunning ? t.renderingBtn : t.batchStartBtn}</span>
          </button>

          {isRunning && activeJobId && (
            <button
              type="button"
              onClick={() => void cancelJob(activeJobId)}
              className="flex min-h-10.5 items-center gap-1.5 rounded-sm border px-3.5 text-xs font-bold"
              style={{
                backgroundColor: "var(--color-errata-surface)",
                borderColor: "var(--color-errata)",
                color: "var(--color-errata-text)",
              }}
            >
              <X className="size-4" aria-hidden="true" />
              <span>{t.cancelBtn}</span>
            </button>
          )}
        </div>
      </div>

      {undoItem && (
        <div
          className="mb-4 flex items-center justify-between rounded-sm border px-4 py-2.5 text-xs"
          style={{
            backgroundColor: "var(--color-panel)",
            borderColor: "var(--color-border-strong)",
          }}
        >
          <span>
            {t.itemRemoved} <strong>{undoItem.item.original_name}</strong>
          </span>
          <button
            type="button"
            onClick={handleUndoRemove}
            className="flex min-h-8 items-center gap-1.5 rounded-xs px-2.5 font-bold"
            style={{
              backgroundColor: "var(--color-action-subtle)",
              color: "var(--color-action)",
            }}
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            <span>{t.undoLabel}</span>
          </button>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="mb-4 flex items-center gap-2 rounded-sm border px-4 py-3 text-xs"
          style={{
            backgroundColor: "var(--color-errata-surface)",
            borderColor: "var(--color-errata)",
            color: "var(--color-errata-text)",
          }}
        >
          <AlertCircle
            className="shrink-0 size-4"
            style={{ color: "var(--color-errata)" }}
            aria-hidden="true"
          />
          <span>{errorMessage}</span>
        </div>
      )}

      {statusMessage && isRunning && (
        <div
          className="mono-tabular mb-4 rounded-sm border px-3.5 py-2 text-xs"
          style={{
            backgroundColor: "var(--color-well)",
            borderColor: "var(--color-border)",
            color: "var(--color-muted)",
          }}
        >
          {statusMessage}
        </div>
      )}

      {queue.length === 0 ? (
        <div
          onDragOver={(ev) => ev.preventDefault()}
          onDrop={(ev) => {
            ev.preventDefault();
            if (ev.dataTransfer.files) void handleAddFiles(ev.dataTransfer.files);
          }}
          className="rounded-sm border-2 border-dashed p-12 text-center"
          style={{
            backgroundColor: "var(--color-panel)",
            borderColor: "var(--color-border-strong)",
            color: "var(--color-muted)",
          }}
        >
          <p className="text-sm">{t.batchEmpty}</p>
        </div>
      ) : (
        <div
          className="overflow-x-auto rounded-sm border"
          style={{
            backgroundColor: "var(--color-panel)",
            borderColor: "var(--color-border)",
          }}
        >
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr
                className="border-b uppercase tracking-[0.04em]"
                style={{
                  backgroundColor: "var(--color-well)",
                  borderBottomColor: "var(--color-border)",
                  color: "var(--color-muted)",
                }}
              >
                <th className="px-4 py-3 font-semibold">#</th>
                <th className="px-4 py-3 font-semibold">{t.batchColFile}</th>
                <th className="px-4 py-3 font-semibold">{t.batchColDuration}</th>
                <th className="px-4 py-3 font-semibold">{t.batchColStatus}</th>
                <th className="px-4 py-3 font-semibold">{t.batchColOutput}</th>
                <th className="px-4 py-3 text-right font-semibold">
                  {t.batchColActions}
                </th>
              </tr>
            </thead>
            <tbody>
              {queue.map((item, idx) => {
                const res = itemResults[idx];
                const isCurrent = isRunning && activeIndex === idx;
                return (
                  <tr
                    key={item.file_id}
                    className="border-b last:border-b-0"
                    style={{ borderBottomColor: "var(--color-border)" }}
                  >
                    <td className="mono-tabular px-4 py-3 font-semibold" style={{ color: "var(--color-muted)" }}>
                      {String(idx + 1).padStart(2, "0")}
                    </td>
                    <td className="px-4 py-3 font-semibold">
                      <div>{item.original_name}</div>
                      <div className="mono-tabular text-[11px] font-normal" style={{ color: "var(--color-muted)" }}>
                        {item.width}×{item.height} · {item.fps} FPS ·{" "}
                        {item.has_audio ? "Audio" : "Muted"}
                      </div>
                    </td>
                    <td className="mono-tabular px-4 py-3">
                      {Math.min(item.duration, 10).toFixed(2)}s
                      {item.duration > 10 && (
                        <span className="ml-1 text-[11px]" style={{ color: "var(--color-opus)" }}>
                          (clamped)
                        </span>
                      )}
                    </td>
                    <td className="mono-tabular px-4 py-3">
                      {isCurrent ? (
                        <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: "var(--color-opus)" }}>
                          <Loader2 className="animate-spin size-3.5" aria-hidden="true" />
                          RENDERING
                        </span>
                      ) : res ? (
                        res.status === 0 ? (
                          <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: "var(--color-action)" }}>
                            <CheckCircle2 className="size-3.5" aria-hidden="true" />
                            READY
                          </span>
                        ) : (
                          <span style={{ color: "var(--color-errata)" }}>
                            FAILED: {res.error_message}
                          </span>
                        )
                      ) : (
                        <span style={{ color: "var(--color-muted)" }}>QUEUED</span>
                      )}
                    </td>
                    <td className="mono-tabular px-4 py-3">
                      {res && res.status === 0 ? (
                        <span>
                          {res.webp_size_kb.toFixed(1)} KB ({res.final_fps} FPS)
                          {res.has_sound
                            ? ` · ${res.opus_size_kb.toFixed(1)} KB .opus`
                            : " · Muted"}
                        </span>
                      ) : (
                        <span style={{ color: "var(--color-muted)" }}>—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => handleRemoveItem(idx)}
                        className="inline-flex min-h-8.5 items-center gap-1 rounded-xs border px-2.5 text-xs font-semibold"
                        style={{
                          borderColor: "var(--color-border)",
                          color: "var(--color-muted)",
                        }}
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                        <span>Hapus</span>
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {succeededList.length > 0 && (
        <div className="mt-5 flex flex-wrap items-center justify-end gap-3">
          {batchZipUrl && (
            <a
              href={batchZipUrl}
              download
              className="flex min-h-11 items-center gap-2 rounded-sm border px-4 text-xs font-bold"
              style={{
                backgroundColor: "var(--color-panel)",
                borderColor: "var(--color-border-strong)",
                color: "var(--color-text)",
              }}
            >
              <Archive className="size-4" aria-hidden="true" />
              <span>{t.batchDownloadAll}</span>
            </a>
          )}

          <button
            type="button"
            onClick={() => onAddManyToPack(succeededList)}
            className="flex min-h-11 items-center gap-2 rounded-sm px-5 text-xs font-bold"
            style={{
              backgroundColor: "var(--color-action)",
              color: "var(--color-action-ink)",
            }}
          >
            <PackagePlus className="size-4" aria-hidden="true" />
            <span>
              {t.batchSendAllToPack} ({succeededList.length})
            </span>
          </button>
        </div>
      )}
    </div>
  );
}

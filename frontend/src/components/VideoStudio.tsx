import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  Layers,
  Loader2,
  Package,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Upload,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  cancelJob,
  startSingleRender,
  subscribeJobEvents,
  uploadVideos,
} from "../api/client";
import type {
  ActiveTab,
  AudioBitrate,
  FpsHistoryEntry,
  FpsMode,
  FramingConfig,
  FramingMode,
  HealthResponse,
  JobProgressEvent,
  MediaUploadItem,
  RenderResultItem,
} from "../types/api";
import type { TranslationMap } from "../i18n/translations";
import { WaveformTimeline } from "./WaveformTimeline";
import { SyncedStickerPreview } from "./SyncedStickerPreview";
import {
  getSafeFps,
  snapTimeToFrame,
  stepByFrames,
  timeToFrameNumber,
} from "../utils/frameMath";

interface VideoStudioProps {
  sessionId: string | null;
  onSessionReady: (sessionId: string) => void;
  health: HealthResponse | null;
  packFilenames: Set<string>;
  onAddToPack: (item: RenderResultItem) => void;
  onJumpTab: (tab: ActiveTab) => void;
  t: TranslationMap;
}

const FPS_RAIL_STOPS = [29.97, 25, 24, 15, 12, 10];
const MANUAL_FPS_OPTIONS = [29.97, 25, 24, 15, 12, 10, 8];

export function VideoStudio({
  sessionId,
  onSessionReady,
  health,
  packFilenames,
  onAddToPack,
  onJumpTab,
  t,
}: VideoStudioProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cropStageRef = useRef<HTMLDivElement | null>(null);
  const unsubRef = useRef<(() => void) | null>(null);
  const dragDepthRef = useRef<number>(0);
  const playbackModeRef = useRef<"clip" | "free">("clip");

  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const [media, setMedia] = useState<MediaUploadItem | null>(null);
  const [startTime, setStartTime] = useState(0);
  const [endTime, setEndTime] = useState(10);
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);

  // Kontrol utama (4 kontrol inti)
  const [framing, setFraming] = useState<FramingConfig>({
    mode: "center_crop",
    crop_x: 0.25,
    crop_y: 0.0,
    crop_size: 1.0,
  });
  const [includeAudio, setIncludeAudio] = useState(true);

  // Opsi lanjutan (progressive disclosure)
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [fpsMode, setFpsMode] = useState<FpsMode>("auto_smart");
  const [manualFps, setManualFps] = useState<number>(24);
  const [initialQuality, setInitialQuality] = useState<number>(75);
  const [comfortFloor, setComfortFloor] = useState<number>(1);
  const [audioBitrate, setAudioBitrate] = useState<AudioBitrate>("32k");
  const [normalizeLoudness, setNormalizeLoudness] = useState<boolean>(true);
  const [saveLocalCopy, setSaveLocalCopy] = useState<boolean>(false);

  // State custom crop drag
  const [draggingCrop, setDraggingCrop] = useState(false);
  const dragOriginRef = useRef<{
    clientX: number;
    clientY: number;
    cropX: number;
    cropY: number;
  } | null>(null);

  // State render SSE
  const [isRendering, setIsRendering] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [liveLogs, setLiveLogs] = useState<string[]>([]);
  const [liveFps, setLiveFps] = useState<number | null>(null);
  const [liveQuality, setLiveQuality] = useState<number | null>(null);
  const [liveWebpKb, setLiveWebpKb] = useState<number>(0);
  const [liveOpusKb, setLiveOpusKb] = useState<number>(0);
  const [fpsHistory, setFpsHistory] = useState<FpsHistoryEntry[]>([]);
  const [renderResult, setRenderResult] = useState<RenderResultItem | null>(
    null
  );

  useEffect(() => {
    return () => {
      if (unsubRef.current) unsubRef.current();
    };
  }, []);

  const handleUploadFile = async (file: File) => {
    if (isRendering) return;
    if (videoRef.current && !videoRef.current.paused) {
      videoRef.current.pause();
    }
    setErrorMessage("");
    setIsUploading(true);
    setRenderResult(null);
    setFpsHistory([]);
    setLiveWebpKb(0);
    setLiveOpusKb(0);
    setLiveFps(null);
    setLiveQuality(null);
    setLiveLogs([]);

    try {
      const resp = await uploadVideos([file], sessionId);
      onSessionReady(resp.session_id);
      const first = resp.files[0];
      if (!first) return;

      setMedia(first);
      setStartTime(0);
      setEndTime(
        snapTimeToFrame(
          Math.min(first.duration || 5, 10.0),
          first.fps,
          first.duration || 5
        )
      );
      setCurrentTime(0);
      setIsPlaying(false);
      setIncludeAudio(first.has_audio);

      // Posisikan kotak custom crop di tengah video secara default
      const aspect = first.width > 0 && first.height > 0 ? first.width / first.height : 1;
      const defaultX = aspect > 1 ? Number(((1 - 1 / aspect) / 2).toFixed(3)) : 0;
      const defaultY = aspect < 1 ? Number(((1 - aspect) / 2).toFixed(3)) : 0;
      setFraming({
        mode: "center_crop",
        crop_x: defaultX,
        crop_y: defaultY,
        crop_size: 1.0,
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Gagal mengunggah video."
      );
    } finally {
      setIsUploading(false);
    }
  };

  const handlePlayClip = useCallback(() => {
    const vid = videoRef.current;
    if (!vid) return;
    playbackModeRef.current = "clip";
    vid.currentTime = startTime;
    setCurrentTime(startTime);
    void vid.play();
    setIsPlaying(true);
  }, [startTime]);

  const handleTogglePlay = useCallback(() => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      const safeFps = getSafeFps(media?.fps ?? 30);
      const halfFrame = 0.5 / safeFps;
      const inActiveClip =
        vid.currentTime >= startTime - 0.005 &&
        vid.currentTime < endTime - halfFrame;

      if (inActiveClip) {
        playbackModeRef.current = "clip";
      } else {
        playbackModeRef.current = "free";
        if (media && vid.currentTime >= media.duration - halfFrame) {
          vid.currentTime = 0;
          setCurrentTime(0);
        }
      }
      void vid.play();
      setIsPlaying(true);
    } else {
      vid.pause();
      setIsPlaying(false);
    }
  }, [media, startTime, endTime]);

  const handleScrubStart = useCallback(() => {
    const vid = videoRef.current;
    if (vid && !vid.paused) {
      vid.pause();
      setIsPlaying(false);
    }
  }, []);

  const handleSeek = useCallback((sec: number) => {
    const vid = videoRef.current;
    setCurrentTime(sec);
    if (vid) {
      vid.currentTime = sec;
    }
  }, []);

  // Loop preview 60Hz (requestAnimationFrame) agar batas akhir klip akurat per-frame
  useEffect(() => {
    if (!isPlaying || !media) return;
    const safeFps = getSafeFps(media.fps);
    const endGuard = Math.max(startTime + 0.02, endTime - 0.5 / safeFps);
    let rafId = 0;

    const tick = () => {
      const vid = videoRef.current;
      if (!vid || vid.paused) return;
      const now = vid.currentTime;
      if (playbackModeRef.current === "clip" && now >= endGuard) {
        vid.currentTime = startTime;
        setCurrentTime(startTime);
      } else {
        setCurrentTime(now);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, media, startTime, endTime]);

  // Shortcut keyboard: Space (Play/Free), Shift+Space (Loop Klip), Panah (±1f / Shift ±10f), [ & ]
  useEffect(() => {
    if (!media) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      const tag = (ev.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (ev.code === "Space") {
        ev.preventDefault();
        if (ev.shiftKey) {
          handlePlayClip();
        } else {
          handleTogglePlay();
        }
      } else if (ev.code === "ArrowLeft") {
        ev.preventDefault();
        const delta = ev.shiftKey ? -10 : -1;
        handleSeek(
          stepByFrames(currentTime, delta, media.fps, 0, media.duration)
        );
      } else if (ev.code === "ArrowRight") {
        ev.preventDefault();
        const delta = ev.shiftKey ? 10 : 1;
        handleSeek(
          stepByFrames(currentTime, delta, media.fps, 0, media.duration)
        );
      } else if (ev.key === "[" || ev.code === "KeyI") {
        ev.preventDefault();
        const snapped = snapTimeToFrame(currentTime, media.fps, media.duration);
        if (snapped < endTime - 0.2) {
          setStartTime(snapped);
        }
      } else if (ev.key === "]" || ev.code === "KeyO") {
        ev.preventDefault();
        const snapped = snapTimeToFrame(currentTime, media.fps, media.duration);
        if (snapped > startTime + 0.2) {
          setEndTime(snapped);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [media, currentTime, startTime, endTime, handlePlayClip, handleTogglePlay, handleSeek]);

  // Drag handler untuk kotak custom crop 1:1
  useEffect(() => {
    if (!draggingCrop || !media) return;

    const handleMove = (ev: PointerEvent) => {
      const stage = cropStageRef.current;
      const origin = dragOriginRef.current;
      if (!stage || !origin) return;
      const rect = stage.getBoundingClientRect();
      const dx = (ev.clientX - origin.clientX) / rect.width;
      const dy = (ev.clientY - origin.clientY) / rect.height;

      const minSide = Math.min(media.width, media.height);
      const boxWFrac = (minSide * framing.crop_size) / Math.max(1, media.width);
      const boxHFrac = (minSide * framing.crop_size) / Math.max(1, media.height);

      const nextX = Math.max(0, Math.min(1 - boxWFrac, origin.cropX + dx));
      const nextY = Math.max(0, Math.min(1 - boxHFrac, origin.cropY + dy));

      setFraming((prev) => ({
        ...prev,
        crop_x: Number(nextX.toFixed(4)),
        crop_y: Number(nextY.toFixed(4)),
      }));
    };

    const handleUp = () => {
      setDraggingCrop(false);
      dragOriginRef.current = null;
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
    };
  }, [draggingCrop, media, framing.crop_size]);

  const clipDuration = Math.max(0, endTime - startTime);
  const isOverLimit = clipDuration > 10.01;

  const handleRender = async () => {
    if (!media || !sessionId || isOverLimit) return;

    setErrorMessage("");
    setIsRendering(true);
    setRenderResult(null);
    setFpsHistory([]);
    setLiveWebpKb(0);
    setLiveOpusKb(0);
    setLiveFps(null);
    setLiveQuality(null);
    setLiveLogs([]);

    try {
      const created = await startSingleRender({
        session_id: sessionId,
        stored_filename: media.stored_filename,
        base_name: media.original_name,
        start_time: startTime,
        end_time: endTime,
        framing,
        fps_mode: fpsMode,
        manual_fps: manualFps,
        initial_quality: initialQuality,
        comfort_quality_floor: comfortFloor,
        include_audio: includeAudio && media.has_audio,
        audio_bitrate: audioBitrate,
        normalize_loudness: normalizeLoudness,
        save_to_local_output: saveLocalCopy,
      });

      setActiveJobId(created.job_id);
      if (unsubRef.current) unsubRef.current();

      unsubRef.current = subscribeJobEvents(
        created.events_url,
        (event: JobProgressEvent) => {
          if (event.message) {
            setLiveLogs((prev) => [...prev.slice(-40), event.message!]);
          }
          if (typeof event.fps === "number") setLiveFps(event.fps);
          if (typeof event.quality === "number") setLiveQuality(event.quality);
          if (typeof event.size_kb === "number") setLiveWebpKb(event.size_kb);
          if (typeof event.opus_kb === "number") setLiveOpusKb(event.opus_kb);
          if (Array.isArray(event.fps_history)) {
            setFpsHistory(event.fps_history);
          }

          if (event.phase === "done") {
            setIsRendering(false);
            setActiveJobId(null);
            if (event.status === "completed" && event.result) {
              const res = event.result as RenderResultItem;
              setRenderResult(res);
              setLiveWebpKb(res.webp_size_kb);
              setLiveOpusKb(res.opus_size_kb);
              setLiveFps(res.final_fps);
              setLiveQuality(res.final_quality);
              setFpsHistory(res.fps_history || []);
            } else if (event.status === "failed") {
              setErrorMessage(event.error || "Render gagal diselesaikan.");
            }
          }
        },
        (errMsg) => {
          setIsRendering(false);
          setActiveJobId(null);
          setErrorMessage(errMsg);
        }
      );
    } catch (err) {
      setIsRendering(false);
      setErrorMessage(
        err instanceof Error ? err.message : "Gagal memulai proses render."
      );
    }
  };

  const handleCancelRender = async () => {
    if (!activeJobId) return;
    await cancelJob(activeJobId);
  };

  const getStopState = (stopFps: number): "locked" | "skipped" | "testing" | "idle" => {
    const found = fpsHistory.find((entry) => Math.abs(entry.fps - stopFps) < 0.2);
    if (found) return found.status;
    if (isRendering && liveFps !== null && Math.abs(liveFps - stopFps) < 0.2) {
      return "testing";
    }
    if (fpsMode === "manual" && Math.abs(manualFps - stopFps) < 0.2) {
      return "testing";
    }
    return "idle";
  };

  // Empty State: Direct-to-task Studio Drop Mat
  if (!media) {
    return (
      <div className="mx-auto flex min-h-[calc(100vh-58px)] max-w-180 flex-col items-center justify-center px-4 py-12">
        <div
          onDragOver={(ev) => {
            ev.preventDefault();
            setIsDraggingFile(true);
          }}
          onDragLeave={() => setIsDraggingFile(false)}
          onDrop={(ev) => {
            ev.preventDefault();
            setIsDraggingFile(false);
            const dropped = ev.dataTransfer.files?.[0];
            if (dropped) void handleUploadFile(dropped);
          }}
          className="w-full rounded-sm border-2 border-dashed p-8 text-center transition-colors sm:p-12"
          style={{
            backgroundColor: isDraggingFile
              ? "var(--color-action-subtle)"
              : "var(--color-panel)",
            borderColor: isDraggingFile
              ? "var(--color-action)"
              : "var(--color-border-strong)",
          }}
        >
          <div
            className="mx-auto mb-5 flex items-center justify-center rounded-sm border size-14"
            style={{
              backgroundColor: "var(--color-well)",
              borderColor: "var(--color-border)",
              color: "var(--color-action)",
            }}
          >
            {isUploading ? (
              <Loader2 className="animate-spin size-6" aria-hidden="true" />
            ) : (
              <Upload className="size-6" aria-hidden="true" />
            )}
          </div>

          <h1 className="text-xl font-bold tracking-[-0.02em]">
            {isUploading ? t.uploading : t.dropTitle}
          </h1>
          <p className="mx-auto mt-2 max-w-[60ch] text-balance text-sm" style={{ color: "var(--color-muted)" }}>
            {t.dropSub}
          </p>

          <div className="mt-6 flex justify-center">
            <input
              ref={fileInputRef}
              type="file"
              accept=".mp4,.mov,.avi,.mkv,.webm,.m4v,.gif,video/*"
              className="hidden"
              onChange={(ev) => {
                const selected = ev.target.files?.[0];
                if (selected) void handleUploadFile(selected);
              }}
            />
            <button
              type="button"
              disabled={isUploading}
              onClick={() => fileInputRef.current?.click()}
              className="flex min-h-11 items-center gap-2 rounded-sm px-6 text-sm font-bold transition-colors"
              style={{
                backgroundColor: isUploading
                  ? "var(--color-disabled-bg)"
                  : "var(--color-action)",
                color: isUploading
                  ? "var(--color-disabled-text)"
                  : "var(--color-action-ink)",
              }}
            >
              <FolderOpen className="size-4" aria-hidden="true" />
              <span>{t.dropButton}</span>
            </button>
          </div>

          <p
            className="mono-tabular mt-6 border-t pt-4 text-xs"
            style={{
              borderTopColor: "var(--color-border)",
              color: "var(--color-muted)",
            }}
          >
            {t.dropSpecLine}
          </p>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="mt-4 flex w-full items-center gap-2 rounded-sm border px-4 py-3 text-xs"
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

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3 text-xs">
          <span style={{ color: "var(--color-muted)" }}>{t.orSwitchTo}</span>
          <button
            type="button"
            onClick={() => onJumpTab("batch")}
            className="flex min-h-9 items-center gap-1.5 rounded-sm border px-3 font-semibold"
            style={{
              backgroundColor: "var(--color-panel)",
              borderColor: "var(--color-border)",
              color: "var(--color-text)",
            }}
          >
            <Layers className="size-3.5" aria-hidden="true" />
            <span>{t.tabBatch}</span>
          </button>
          <button
            type="button"
            onClick={() => onJumpTab("pack")}
            className="flex min-h-9 items-center gap-1.5 rounded-sm border px-3 font-semibold"
            style={{
              backgroundColor: "var(--color-panel)",
              borderColor: "var(--color-border)",
              color: "var(--color-text)",
            }}
          >
            <Package className="size-3.5" aria-hidden="true" />
            <span>{t.tabPack}</span>
          </button>
        </div>
      </div>
    );
  }

  // Hitung dimensi kotak custom crop pada layar
  const minSide = Math.min(media.width || 1, media.height || 1);
  const boxWidthPct = ((minSide * framing.crop_size) / Math.max(1, media.width || 1)) * 100;
  const boxHeightPct = ((minSide * framing.crop_size) / Math.max(1, media.height || 1)) * 100;

  const webpGaugePct = Math.min(100, (liveWebpKb / 500) * 100);
  const opusGaugePct = Math.min(100, (liveOpusKb / 256) * 100);
  const webpOverBudget = liveWebpKb > 500;

  const hasDraggedFiles = (ev: React.DragEvent): boolean =>
    Array.from(ev.dataTransfer?.types ?? []).includes("Files");

  const handleStudioDragEnter = (ev: React.DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(ev)) return;
    ev.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingFile(true);
  };

  const handleStudioDragOver = (ev: React.DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(ev)) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = isRendering || isUploading ? "none" : "copy";
  };

  const handleStudioDragLeave = (ev: React.DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(ev)) return;
    ev.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingFile(false);
    }
  };

  const handleStudioDrop = (ev: React.DragEvent<HTMLDivElement>) => {
    if (!hasDraggedFiles(ev)) return;
    ev.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingFile(false);
    if (isRendering || isUploading) return;
    const dropped = ev.dataTransfer.files?.[0];
    if (dropped) void handleUploadFile(dropped);
  };

  return (
    <div
      onDragEnter={handleStudioDragEnter}
      onDragOver={handleStudioDragOver}
      onDragLeave={handleStudioDragLeave}
      onDrop={handleStudioDrop}
      className="relative mx-auto flex max-w-[1600px] flex-col"
    >
      {(isDraggingFile || isUploading) && (
        <div
          aria-live="polite"
          className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center p-6"
          style={{ backgroundColor: "rgba(19, 22, 21, 0.88)" }}
        >
          <div
            className="flex max-w-120 flex-col items-center rounded-sm border-2 border-dashed px-8 py-7 text-center"
            style={{
              backgroundColor: "var(--color-panel)",
              borderColor: isRendering
                ? "var(--color-errata)"
                : "var(--color-action)",
            }}
          >
            <div
              className="mb-3 flex size-12 items-center justify-center rounded-sm border"
              style={{
                backgroundColor: "var(--color-well)",
                borderColor: "var(--color-border)",
                color: isRendering
                  ? "var(--color-errata)"
                  : "var(--color-action)",
              }}
            >
              {isUploading ? (
                <Loader2 className="animate-spin size-5" aria-hidden="true" />
              ) : (
                <Upload className="size-5" aria-hidden="true" />
              )}
            </div>
            <p className="text-base font-bold tracking-[-0.01em]">
              {isUploading
                ? t.uploading
                : isRendering
                  ? t.dropBlockedRendering
                  : t.dropReplaceTitle}
            </p>
            {!isUploading && !isRendering && (
              <p
                className="mt-1 text-xs"
                style={{ color: "var(--color-muted)" }}
              >
                {t.dropReplaceSub}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Main Split Stage: Left Preview + Right J-Card Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_400px]">
        {/* Left Stage */}
        <section
          aria-label="Video preview and framing"
          className="flex flex-col justify-between gap-4 border-b p-4 sm:p-6 lg:border-r lg:border-b-0"
          style={{ borderColor: "var(--color-border)" }}
        >
          {/* Stage Top Bar: File Info + Framing Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="max-w-65 truncate text-sm font-bold">
                {media.original_name}
              </span>
              <span
                className="mono-tabular text-xs"
                style={{ color: "var(--color-muted)" }}
              >
                {media.width}×{media.height} · {media.fps} FPS ·{" "}
                {media.has_audio ? media.audio_codec || "Audio" : "Muted"}
              </span>
              <input
                ref={fileInputRef}
                type="file"
                accept=".mp4,.mov,.avi,.mkv,.webm,.m4v,.gif,video/*"
                className="hidden"
                onChange={(ev) => {
                  const selected = ev.target.files?.[0];
                  if (selected) void handleUploadFile(selected);
                  ev.target.value = "";
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex min-h-8 items-center gap-1.5 rounded-sm border px-2.5 text-xs font-semibold"
                style={{
                  backgroundColor: "var(--color-panel)",
                  borderColor: "var(--color-border)",
                  color: "var(--color-muted)",
                }}
              >
                <RefreshCw className="size-3" aria-hidden="true" />
                <span>{t.changeVideo}</span>
              </button>
            </div>

            {/* 3-Way Framing Segmented Control */}
            <div
              role="radiogroup"
              aria-label="Framing mode"
              className="inline-flex overflow-hidden rounded-sm border"
              style={{
                borderColor: "var(--color-border-strong)",
                backgroundColor: "var(--color-panel)",
              }}
            >
              {(
                [
                  ["center_crop", t.framingCenter],
                  ["fit_pad", t.framingFit],
                  ["custom_crop", t.framingCustom],
                ] as Array<[FramingMode, string]>
              ).map(([mode, label], idx) => {
                const active = framing.mode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() =>
                      setFraming((prev) => ({ ...prev, mode }))
                    }
                    className="min-h-9.5 px-3 text-xs font-semibold transition-colors"
                    style={{
                      backgroundColor: active
                        ? "var(--color-text)"
                        : "transparent",
                      color: active
                        ? "var(--color-ground)"
                        : "var(--color-muted)",
                      borderRight:
                        idx < 2 ? "1px solid var(--color-border)" : "none",
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Center Preview Stage + J-Card Spec Proof */}
          <div className="flex flex-col items-center justify-center gap-6 py-2 xl:flex-row">
            <div className="flex flex-col items-center gap-3">
              {/* Un-tinted 512x512 Preview Bed (0px corner radius + corner ticks) */}
              {framing.mode === "custom_crop" ? (
                <div
                  ref={cropStageRef}
                  className="relative max-h-95 max-w-110 select-none overflow-hidden border"
                  style={{
                    borderColor: "var(--color-border-strong)",
                    backgroundColor: "var(--color-well)",
                  }}
                >
                  <video
                    ref={videoRef}
                    src={media.preview_url}
                    playsInline
                    onTimeUpdate={(ev) => {
                      if (ev.currentTarget.paused) {
                        setCurrentTime(ev.currentTarget.currentTime);
                      }
                    }}
                    onEnded={() => setIsPlaying(false)}
                    onPause={() => setIsPlaying(false)}
                    onPlay={() => setIsPlaying(true)}
                    className="block max-h-95 w-auto max-w-full"
                  />
                  {/* Draggable 1:1 crop box */}
                  <div
                    onPointerDown={(ev) => {
                      ev.preventDefault();
                      setDraggingCrop(true);
                      dragOriginRef.current = {
                        clientX: ev.clientX,
                        clientY: ev.clientY,
                        cropX: framing.crop_x,
                        cropY: framing.crop_y,
                      };
                    }}
                    className="absolute cursor-move border-2"
                    style={{
                      left: `${framing.crop_x * 100}%`,
                      top: `${framing.crop_y * 100}%`,
                      width: `${boxWidthPct}%`,
                      height: `${boxHeightPct}%`,
                      borderColor: "#25d366",
                      boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.55)",
                    }}
                  >
                    <span className="mono-tabular absolute top-1 left-1 bg-[#142820] px-1.5 py-0.5 text-[10px] font-bold text-[#ecebe4]">
                      1:1 · 512px
                    </span>
                  </div>
                </div>
              ) : (
                <div
                  className="relative flex items-center justify-center border p-3 size-80 sm:size-93"
                  style={{
                    backgroundColor: "var(--color-well)",
                    borderColor: "var(--color-border-strong)",
                  }}
                >
                  {/* Registration Corner Ticks */}
                  <span className="pointer-events-none absolute top-1.5 left-1.5 border-t-2 border-l-2 border-[#25d366] size-3" />
                  <span className="pointer-events-none absolute top-1.5 right-1.5 border-t-2 border-r-2 border-[#25d366] size-3" />
                  <span className="pointer-events-none absolute bottom-1.5 left-1.5 border-b-2 border-l-2 border-[#25d366] size-3" />
                  <span className="pointer-events-none absolute right-1.5 bottom-1.5 border-r-2 border-b-2 border-[#25d366] size-3" />

                  <div
                    className={`relative overflow-hidden border size-full ${
                      framing.mode === "fit_pad" ? "sticker-checkerboard" : ""
                    }`}
                    style={{
                      borderColor: "var(--color-text)",
                      backgroundColor:
                        framing.mode === "center_crop"
                          ? "var(--color-ground)"
                          : undefined,
                    }}
                  >
                    <video
                      ref={videoRef}
                      src={media.preview_url}
                      playsInline
                      onTimeUpdate={(ev) => {
                        if (ev.currentTarget.paused) {
                          setCurrentTime(ev.currentTarget.currentTime);
                        }
                      }}
                      onEnded={() => setIsPlaying(false)}
                      onPause={() => setIsPlaying(false)}
                      onPlay={() => setIsPlaying(true)}
                      className={`size-full ${
                        framing.mode === "fit_pad"
                          ? "object-contain"
                          : "object-cover"
                      }`}
                    />
                  </div>
                </div>
              )}

              {framing.mode === "custom_crop" && (
                <div className="flex w-full max-w-95 flex-col gap-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span style={{ color: "var(--color-muted)" }}>
                      {t.cropZoomLabel}
                    </span>
                    <span className="mono-tabular font-semibold">
                      {Math.round(framing.crop_size * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.25}
                    max={1.0}
                    step={0.02}
                    value={framing.crop_size}
                    onChange={(ev) => {
                      const nextScale = Number(ev.target.value);
                      const boxW =
                        (minSide * nextScale) / Math.max(1, media.width || 1);
                      const boxH =
                        (minSide * nextScale) / Math.max(1, media.height || 1);
                      setFraming((prev) => ({
                        ...prev,
                        crop_size: nextScale,
                        crop_x: Math.min(prev.crop_x, Math.max(0, 1 - boxW)),
                        crop_y: Math.min(prev.crop_y, Math.max(0, 1 - boxH)),
                      }));
                    }}
                    className="w-full accent-[#25d366]"
                  />
                  <p className="text-[11px]" style={{ color: "var(--color-muted)" }}>
                    {t.customCropHint}
                  </p>
                </div>
              )}
            </div>

            {/* J-Card Spec Proof Readout */}
            <div
              className="w-full max-w-93 rounded-sm border p-4 xl:w-55"
              style={{
                backgroundColor: "var(--color-panel)",
                borderColor: "var(--color-border)",
              }}
            >
              <div
                className="mono-tabular border-b pb-2 text-[11px] font-semibold uppercase tracking-[0.06em]"
                style={{
                  borderBottomColor: "var(--color-border)",
                  color: "var(--color-muted)",
                }}
              >
                {t.specProofTitle}
              </div>
              <dl className="mt-3 space-y-2.5 text-xs">
                <div className="flex justify-between gap-2">
                  <dt style={{ color: "var(--color-muted)" }}>{t.labelDimensions}</dt>
                  <dd className="mono-tabular font-semibold">512 × 512 px</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt style={{ color: "var(--color-muted)" }}>{t.labelDuration}</dt>
                  <dd
                    className="mono-tabular text-right font-semibold"
                    style={{
                      color: isOverLimit
                        ? "var(--color-errata)"
                        : "var(--color-text)",
                    }}
                  >
                    <div>{clipDuration.toFixed(2)}s / 10.0s</div>
                    <div
                      className="text-[11px] font-normal"
                      style={{ color: "var(--color-muted)" }}
                    >
                      F{timeToFrameNumber(startTime, media.fps, media.duration)}→F
                      {timeToFrameNumber(endTime, media.fps, media.duration)}
                    </div>
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt style={{ color: "var(--color-muted)" }}>{t.labelLockedFps}</dt>
                  <dd className="mono-tabular font-semibold">
                    {liveFps !== null
                      ? `${liveFps} FPS${liveQuality !== null ? ` · Q${liveQuality}` : ""}`
                      : fpsMode === "auto_smart"
                        ? `FPS-First (Min Q${comfortFloor})`
                        : `${manualFps} FPS`}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt style={{ color: "var(--color-muted)" }}>{t.labelAudioTrack}</dt>
                  <dd className="mono-tabular font-semibold">
                    {includeAudio && media.has_audio ? t.audioPresent : "OFF"}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt style={{ color: "var(--color-muted)" }}>{t.labelSyncDrift}</dt>
                  <dd className="mono-tabular font-semibold">
                    {renderResult && renderResult.has_sound
                      ? `${renderResult.sync_drift_ms.toFixed(0)} ms`
                      : "—"}
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          <p className="text-xs" style={{ color: "var(--color-muted)" }}>
            {t.whatsappCompatNote}
          </p>
        </section>

        {/* Right J-Card Inspector (400px) */}
        <aside
          aria-label="Sticker output controls"
          className="flex flex-col justify-between gap-5 p-4 sm:p-5"
          style={{ backgroundColor: "var(--color-panel)" }}
        >
          <div className="flex flex-col gap-4">
            {/* J-Card Header Strip */}
            <div
              className="flex items-center justify-between rounded-sm px-3.5 py-2.5"
              style={{
                backgroundColor: "var(--color-text)",
                color: "var(--color-ground)",
              }}
            >
              <span className="text-xs font-bold uppercase tracking-[0.04em]">
                {t.inspectorTitle}
              </span>
              <span className="mono-tabular text-[11px] font-bold">
                MAX 10.0s
              </span>
            </div>

            {/* Dual Calibrated Budget Gauge */}
            <div
              className="space-y-3 border-b pb-4"
              style={{ borderBottomColor: "var(--color-border)" }}
            >
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span
                    className="font-semibold uppercase tracking-[0.04em]"
                    style={{ color: "var(--color-muted)" }}
                  >
                    {t.budgetWebp}
                  </span>
                  <span
                    className="mono-tabular font-semibold"
                    style={{
                      color: webpOverBudget
                        ? "var(--color-errata)"
                        : "var(--color-text)",
                    }}
                  >
                    {liveQuality !== null ? `Q${liveQuality} · ` : `Min Q${comfortFloor} · `}
                    {liveWebpKb > 0 ? `${liveWebpKb.toFixed(1)}` : "—"} / 500 KB
                  </span>
                </div>
                <div
                  className="h-2 w-full overflow-hidden rounded-xs"
                  style={{ backgroundColor: "var(--color-well)" }}
                >
                  <div
                    className="h-full transition-[width]"
                    style={{
                      width: `${webpGaugePct}%`,
                      backgroundColor: webpOverBudget
                        ? "var(--color-errata)"
                        : "var(--color-action)",
                      transitionDuration: "180ms",
                    }}
                  />
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span
                    className="font-semibold uppercase tracking-[0.04em]"
                    style={{ color: "var(--color-muted)" }}
                  >
                    {t.budgetOpus}
                  </span>
                  <span className="mono-tabular font-semibold">
                    {liveOpusKb > 0 ? `${liveOpusKb.toFixed(1)}` : "—"} / 256 KB
                  </span>
                </div>
                <div
                  className="relative h-2 w-full overflow-hidden rounded-xs"
                  style={{ backgroundColor: "var(--color-well)" }}
                >
                  <div
                    className="h-full transition-[width]"
                    style={{
                      width: `${opusGaugePct}%`,
                      backgroundColor: "var(--color-opus)",
                      transitionDuration: "180ms",
                    }}
                  />
                  {/* Tanda rekomendasi 100 KB WhatsApp (39%) */}
                  <span
                    title="100 KB recommended"
                    className="absolute inset-y-0 w-px opacity-60"
                    style={{
                      left: "39%",
                      backgroundColor: "var(--color-text)",
                    }}
                  />
                </div>
              </div>
            </div>

            {/* Auto Smart FPS Ladder 6-Stop Rail */}
            <div
              className="border-b pb-4"
              style={{ borderBottomColor: "var(--color-border)" }}
            >
              <div className="mb-2 flex items-center justify-between text-xs">
                <span
                  className="font-semibold uppercase tracking-[0.04em]"
                  style={{ color: "var(--color-muted)" }}
                >
                  {t.fpsLadderTitle}
                </span>
                <span
                  className="mono-tabular rounded-xs px-1.5 py-0.5 text-[10px] font-bold"
                  style={{
                    backgroundColor: "var(--color-action-subtle)",
                    color: "var(--color-action)",
                  }}
                >
                  {fpsMode === "auto_smart" ? t.fpsAutoBadge : t.fpsManualBadge}
                </span>
              </div>

              <div className="mono-tabular grid grid-cols-6 gap-1">
                {FPS_RAIL_STOPS.map((stop) => {
                  const state = getStopState(stop);
                  const isLocked = state === "locked";
                  const isSkipped = state === "skipped";
                  const isTesting = state === "testing";
                  return (
                    <div
                      key={stop}
                      className="flex items-center justify-center gap-0.5 rounded-xs border py-1.5 text-[11px] font-semibold"
                      style={{
                        backgroundColor: isLocked
                          ? "var(--color-action-subtle)"
                          : isTesting
                            ? "var(--color-opus-subtle)"
                            : "var(--color-well)",
                        borderColor: isLocked
                          ? "var(--color-action)"
                          : isTesting
                            ? "var(--color-opus)"
                            : "var(--color-border)",
                        color: isLocked
                          ? "var(--color-text)"
                          : isTesting
                            ? "var(--color-opus)"
                            : "var(--color-muted)",
                        textDecoration: isSkipped ? "line-through" : "none",
                        opacity: isSkipped ? 0.45 : 1,
                      }}
                    >
                      <span>{stop}</span>
                      {isLocked && (
                        <Check className="shrink-0 size-3" aria-hidden="true" />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Core Audio Toggle */}
            <div
              className="border-b pb-4"
              style={{ borderBottomColor: "var(--color-border)" }}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  {includeAudio && media.has_audio ? (
                    <Volume2
                      className="shrink-0 size-4"
                      style={{ color: "var(--color-opus)" }}
                      aria-hidden="true"
                    />
                  ) : (
                    <VolumeX
                      className="shrink-0 size-4"
                      style={{ color: "var(--color-muted)" }}
                      aria-hidden="true"
                    />
                  )}
                  <span className="text-sm font-semibold">
                    {t.audioToggleLabel}
                  </span>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={includeAudio && media.has_audio}
                  disabled={!media.has_audio}
                  onClick={() => setIncludeAudio((v) => !v)}
                  className="mono-tabular min-h-8.5 min-w-18.5 rounded-sm border px-2.5 text-xs font-bold transition-colors"
                  style={{
                    backgroundColor: !media.has_audio
                      ? "var(--color-disabled-bg)"
                      : includeAudio
                        ? "var(--color-action-subtle)"
                        : "var(--color-well)",
                    borderColor: !media.has_audio
                      ? "var(--color-border)"
                      : includeAudio
                        ? "var(--color-action)"
                        : "var(--color-border-strong)",
                    color: !media.has_audio
                      ? "var(--color-disabled-text)"
                      : includeAudio
                        ? "var(--color-action)"
                        : "var(--color-muted)",
                  }}
                >
                  {!media.has_audio
                    ? "N/A"
                    : includeAudio
                      ? `ON · ${audioBitrate}`
                      : "OFF"}
                </button>
              </div>
              <p className="mt-1.5 text-xs" style={{ color: "var(--color-muted)" }}>
                {media.has_audio ? t.audioToggleSub : t.noAudioInSource}
              </p>
            </div>

            {/* Progressive Disclosure: Advanced Options Accordion */}
            <div>
              <button
                type="button"
                onClick={() => setAdvancedOpen((v) => !v)}
                aria-expanded={advancedOpen}
                className="flex min-h-9.5 w-full items-center justify-between rounded-sm border px-3 text-xs font-semibold"
                style={{
                  backgroundColor: "var(--color-well)",
                  borderColor: "var(--color-border)",
                  color: "var(--color-text)",
                }}
              >
                <span className="flex items-center gap-2">
                  <SlidersHorizontal className="size-3.5" aria-hidden="true" />
                  <span>{t.advancedToggle}</span>
                </span>
                <span className="flex items-center gap-2">
                  <span
                    className="mono-tabular rounded-xs px-1.5 py-0.5 text-[10px] font-bold"
                    style={{
                      backgroundColor: "var(--color-panel)",
                      color: "var(--color-muted)",
                    }}
                  >
                    Q{initialQuality}→{comfortFloor}
                  </span>
                  {advancedOpen ? (
                    <ChevronDown className="size-4" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="size-4" aria-hidden="true" />
                  )}
                </span>
              </button>

              {advancedOpen && (
                <div
                  className="mt-2.5 space-y-3.5 rounded-sm border p-3.5 text-xs"
                  style={{
                    backgroundColor: "var(--color-well)",
                    borderColor: "var(--color-border)",
                  }}
                >
                  <div>
                    <label className="mb-1.5 block font-semibold" style={{ color: "var(--color-muted)" }}>
                      {t.fpsModeLabel}
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(
                        [
                          ["auto_smart", t.fpsModeAuto],
                          ["manual", t.fpsModeManual],
                        ] as Array<[FpsMode, string]>
                      ).map(([mode, label]) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setFpsMode(mode)}
                          className="min-h-9 rounded-sm border px-2 text-xs font-semibold"
                          style={{
                            backgroundColor:
                              fpsMode === mode
                                ? "var(--color-text)"
                                : "var(--color-panel)",
                            color:
                              fpsMode === mode
                                ? "var(--color-ground)"
                                : "var(--color-muted)",
                            borderColor: "var(--color-border)",
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {fpsMode === "manual" && (
                    <div>
                      <label
                        htmlFor="manual-fps-select"
                        className="mb-1 block font-semibold"
                        style={{ color: "var(--color-muted)" }}
                      >
                        {t.manualFpsLabel}
                      </label>
                      <select
                        id="manual-fps-select"
                        value={manualFps}
                        onChange={(ev) => setManualFps(Number(ev.target.value))}
                        className="mono-tabular min-h-9.5 w-full rounded-sm border px-2.5 text-xs"
                        style={{
                          backgroundColor: "var(--color-panel)",
                          borderColor: "var(--color-border-strong)",
                          color: "var(--color-text)",
                        }}
                      >
                        {MANUAL_FPS_OPTIONS.map((f) => (
                          <option key={f} value={f}>
                            {f} FPS
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="space-y-2.5">
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          [1, t.floorPresetMaxFps],
                          [15, t.floorPresetBalanced],
                          [35, t.floorPresetSharp],
                        ] as Array<[number, string]>
                      ).map(([presetVal, presetLabel]) => {
                        const active = comfortFloor === presetVal;
                        return (
                          <button
                            key={presetVal}
                            type="button"
                            onClick={() => {
                              setComfortFloor(presetVal);
                              if (initialQuality < presetVal) {
                                setInitialQuality(presetVal);
                              }
                            }}
                            className="min-h-8 rounded-sm border px-1.5 text-[11px] font-semibold"
                            style={{
                              backgroundColor: active
                                ? "var(--color-action-subtle)"
                                : "var(--color-panel)",
                              borderColor: active
                                ? "var(--color-action)"
                                : "var(--color-border)",
                              color: active
                                ? "var(--color-action)"
                                : "var(--color-muted)",
                            }}
                          >
                            {presetLabel}
                          </button>
                        );
                      })}
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <div className="mb-1 flex justify-between gap-1">
                          <span style={{ color: "var(--color-muted)" }}>
                            {t.initialQualityLabel}
                          </span>
                          <span className="mono-tabular font-bold">
                            Q{initialQuality}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={1}
                          max={100}
                          value={initialQuality}
                          onChange={(ev) => {
                            const nextInit = Number(ev.target.value);
                            setInitialQuality(nextInit);
                            if (comfortFloor > nextInit) {
                              setComfortFloor(nextInit);
                            }
                          }}
                          className="w-full accent-[#25d366]"
                        />
                      </div>
                      <div>
                        <div className="mb-1 flex justify-between gap-1">
                          <span style={{ color: "var(--color-muted)" }}>
                            {t.comfortFloorLabel}
                          </span>
                          <span className="mono-tabular font-bold">
                            Q{comfortFloor}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={1}
                          max={95}
                          value={comfortFloor}
                          onChange={(ev) => {
                            const nextFloor = Number(ev.target.value);
                            setComfortFloor(nextFloor);
                            if (initialQuality < nextFloor) {
                              setInitialQuality(nextFloor);
                            }
                          }}
                          className="w-full accent-[#25d366]"
                        />
                      </div>
                    </div>

                    <p className="text-[11px]" style={{ color: "var(--color-muted)" }}>
                      {t.floorHelpNote}
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="opus-bitrate-select"
                      className="mb-1 block font-semibold"
                      style={{ color: "var(--color-muted)" }}
                    >
                      {t.audioBitrateLabel}
                    </label>
                    <select
                      id="opus-bitrate-select"
                      value={audioBitrate}
                      onChange={(ev) =>
                        setAudioBitrate(ev.target.value as AudioBitrate)
                      }
                      className="mono-tabular min-h-9.5 w-full rounded-sm border px-2.5 text-xs"
                      style={{
                        backgroundColor: "var(--color-panel)",
                        borderColor: "var(--color-border-strong)",
                        color: "var(--color-text)",
                      }}
                    >
                      <option value="32k">32 kbps (WhatsApp Recommended ~40 KB/10s)</option>
                      <option value="48k">48 kbps (~60 KB/10s)</option>
                      <option value="64k">64 kbps (~80 KB/10s)</option>
                      <option value="24k">24 kbps (~30 KB/10s)</option>
                    </select>
                  </div>

                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={normalizeLoudness}
                      onChange={(ev) => setNormalizeLoudness(ev.target.checked)}
                      className="accent-[#25d366] size-4"
                    />
                    <span>{t.loudnormLabel}</span>
                  </label>

                  {health?.app_mode === "local" && (
                    <label className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={saveLocalCopy}
                        onChange={(ev) => setSaveLocalCopy(ev.target.checked)}
                        className="accent-[#25d366] size-4"
                      />
                      <span>{t.saveLocalLabel}</span>
                    </label>
                  )}

                  {liveLogs.length > 0 && (
                    <div>
                      <div className="mb-1 font-semibold" style={{ color: "var(--color-muted)" }}>
                        {t.liveLogTitle}
                      </div>
                      <pre
                        className="mono-tabular max-h-30 overflow-y-auto rounded-xs border p-2 text-[11px] leading-relaxed"
                        style={{
                          backgroundColor: "var(--color-ground)",
                          borderColor: "var(--color-border)",
                          color: "var(--color-muted)",
                        }}
                      >
                        {liveLogs.join("\n")}
                      </pre>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Primary Action & Inline Error */}
          <div className="flex flex-col gap-2.5">
            {errorMessage && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-sm border px-3 py-2.5 text-xs"
                style={{
                  backgroundColor: "var(--color-errata-surface)",
                  borderColor: "var(--color-errata)",
                  color: "var(--color-errata-text)",
                }}
              >
                <AlertCircle
                  className="mt-0.5 shrink-0 size-4"
                  style={{ color: "var(--color-errata)" }}
                  aria-hidden="true"
                />
                <span>{errorMessage}</span>
              </div>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                disabled={isRendering || isOverLimit}
                onClick={handleRender}
                className="flex min-h-11.5 flex-1 items-center justify-center gap-2 rounded-sm px-4 text-sm font-bold transition-colors"
                style={{
                  backgroundColor:
                    isRendering || isOverLimit
                      ? "var(--color-disabled-bg)"
                      : "var(--color-action)",
                  color:
                    isRendering || isOverLimit
                      ? "var(--color-disabled-text)"
                      : "var(--color-action-ink)",
                }}
              >
                {isRendering ? (
                  <Loader2 className="animate-spin size-4" aria-hidden="true" />
                ) : (
                  <Sparkles className="size-4" aria-hidden="true" />
                )}
                <span>{isRendering ? t.renderingBtn : t.renderCta}</span>
              </button>

              {isRendering && (
                <button
                  type="button"
                  onClick={handleCancelRender}
                  className="flex min-h-11.5 items-center gap-1.5 rounded-sm border px-4 text-xs font-bold"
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
        </aside>
      </div>

      {/* Bottom Signature J-Card Tape-Window Trim Strip */}
      <WaveformTimeline
        sessionId={sessionId}
        storedFilename={media.stored_filename}
        hasAudio={media.has_audio}
        duration={media.duration}
        fps={media.fps}
        startTime={startTime}
        endTime={endTime}
        currentTime={currentTime}
        isPlaying={isPlaying}
        onChangeRange={(s, e) => {
          setStartTime(s);
          setEndTime(e);
        }}
        onSeek={handleSeek}
        onScrubStart={handleScrubStart}
        onTogglePlay={handleTogglePlay}
        onPlayClip={handlePlayClip}
        t={t}
      />

      {/* Synchronized Render Result Preview */}
      {renderResult && (
        <SyncedStickerPreview
          result={renderResult}
          isInPack={packFilenames.has(renderResult.webp_filename)}
          onAddToPack={onAddToPack}
          t={t}
        />
      )}
    </div>
  );
}

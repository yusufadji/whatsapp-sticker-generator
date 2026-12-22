import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Focus,
  Maximize2,
  Pause,
  Play,
  Repeat,
  Scissors,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { fetchWaveformPeaks } from "../api/client";
import type { TranslationMap } from "../i18n/translations";
import {
  formatTimecode,
  getClipFrameCount,
  getSafeFps,
  getTotalFrames,
  snapTimeToFrame,
  stepByFrames,
  timeToFrameNumber,
} from "../utils/frameMath";

interface WaveformTimelineProps {
  sessionId: string | null;
  storedFilename: string;
  hasAudio: boolean;
  duration: number;
  fps: number;
  startTime: number;
  endTime: number;
  currentTime: number;
  isPlaying: boolean;
  onChangeRange: (start: number, end: number) => void;
  onSeek: (time: number) => void;
  onScrubStart?: () => void;
  onTogglePlay: () => void;
  onPlayClip: () => void;
  t: TranslationMap;
}

const MAX_WA_SECONDS = 10.0;
const MIN_CLIP_SECONDS = 0.2;

function pickRulerStep(visibleSeconds: number): number {
  const candidates = [0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  for (const step of candidates) {
    if (visibleSeconds / step <= 12) return step;
  }
  return 300;
}

function readThemePalette() {
  const cs = getComputedStyle(document.documentElement);
  return {
    panel: cs.getPropertyValue("--color-panel").trim() || "#1f2321",
    well: cs.getPropertyValue("--color-well").trim() || "#131615",
    border: cs.getPropertyValue("--color-border").trim() || "#2e3532",
    borderStrong: cs.getPropertyValue("--color-border-strong").trim() || "#434d48",
    muted: cs.getPropertyValue("--color-muted").trim() || "#9aa59f",
    action: cs.getPropertyValue("--color-action").trim() || "#25d366",
    errata: cs.getPropertyValue("--color-errata").trim() || "#dc3b26",
    text: cs.getPropertyValue("--color-text").trim() || "#ecebe4",
  };
}

export function WaveformTimeline({
  sessionId,
  storedFilename,
  hasAudio,
  duration,
  fps,
  startTime,
  endTime,
  currentTime,
  isPlaying,
  onChangeRange,
  onSeek,
  onScrubStart,
  onTogglePlay,
  onPlayClip,
  t,
}: WaveformTimelineProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const minimapRef = useRef<HTMLDivElement | null>(null);
  const minimapCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const safeDuration = Math.max(0.2, duration);
  const safeFps = getSafeFps(fps);
  const totalFrames = getTotalFrames(safeDuration, safeFps);
  const maxZoom = Math.min(60, Math.max(4, Math.ceil(safeDuration / 2.5)));

  const [peaks, setPeaks] = useState<number[]>([]);
  const [isLoadingPeaks, setIsLoadingPeaks] = useState(false);
  const [viewStart, setViewStart] = useState(0);
  const [viewEnd, setViewEnd] = useState(safeDuration);
  const [canvasTick, setCanvasTick] = useState(0);

  const [dragState, setDragState] = useState<
    | { kind: "scrub" }
    | { kind: "start" }
    | { kind: "end" }
    | { kind: "window"; originX: number; origStart: number; origEnd: number }
    | { kind: "minimap"; originX: number; origViewStart: number; origViewEnd: number }
    | null
  >(null);

  // Reset viewport zoom setiap kali video berganti
  useEffect(() => {
    setViewStart(0);
    setViewEnd(Math.max(0.2, duration));
  }, [storedFilename, duration]);

  // Ambil puncak waveform resolusi tinggi dari backend FFmpeg (ringan & ter-cache)
  useEffect(() => {
    if (!sessionId || !storedFilename || !hasAudio) {
      setPeaks([]);
      setIsLoadingPeaks(false);
      return;
    }

    let cancelled = false;
    setIsLoadingPeaks(true);
    fetchWaveformPeaks(sessionId, storedFilename)
      .then((res) => {
        if (!cancelled) {
          setPeaks(res.has_audio ? res.peaks : []);
        }
      })
      .catch(() => {
        if (!cancelled) setPeaks([]);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingPeaks(false);
      });

    return () => {
      cancelled = true;
    };
  }, [sessionId, storedFilename, hasAudio]);

  // Pantau perubahan ukuran track & perubahan tema Dark/Light untuk redraw canvas
  useEffect(() => {
    const bump = () => setCanvasTick((v) => v + 1);
    const ro = new ResizeObserver(bump);
    if (trackRef.current) ro.observe(trackRef.current);
    if (minimapRef.current) ro.observe(minimapRef.current);

    const mo = new MutationObserver(bump);
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });

    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, []);

  const visibleSpan = Math.max(0.2, viewEnd - viewStart);
  const zoomLevel = safeDuration / visibleSpan;
  const clipDuration = Math.max(0, endTime - startTime);
  const isOverLimit = clipDuration > MAX_WA_SECONDS + 0.005;

  const startFrame = timeToFrameNumber(startTime, safeFps, safeDuration);
  const endFrame = timeToFrameNumber(endTime, safeFps, safeDuration);
  const playheadFrame = timeToFrameNumber(currentTime, safeFps, safeDuration);
  const clipFrames = getClipFrameCount(startTime, endTime, safeFps);

  const clampViewport = useCallback(
    (nextStart: number, nextEnd: number): [number, number] => {
      const minSpan = Math.max(0.5, safeDuration / maxZoom);
      const span = Math.min(safeDuration, Math.max(minSpan, nextEnd - nextStart));
      let s = Math.max(0, Math.min(safeDuration - span, nextStart));
      let e = s + span;
      if (e > safeDuration) {
        e = safeDuration;
        s = Math.max(0, e - span);
      }
      return [Number(s.toFixed(3)), Number(e.toFixed(3))];
    },
    [safeDuration, maxZoom]
  );

  const zoomAroundTime = useCallback(
    (targetZoom: number, anchorTime: number) => {
      const clampedZoom = Math.min(maxZoom, Math.max(1, targetZoom));
      const newSpan = safeDuration / clampedZoom;
      const ratio = (anchorTime - viewStart) / Math.max(0.001, visibleSpan);
      const nextStart = anchorTime - ratio * newSpan;
      const [s, e] = clampViewport(nextStart, nextStart + newSpan);
      setViewStart(s);
      setViewEnd(e);
    },
    [maxZoom, safeDuration, viewStart, visibleSpan, clampViewport]
  );

  const handleZoomToClip = useCallback(() => {
    const pad = Math.max(0.4, clipDuration * 0.18);
    const [s, e] = clampViewport(startTime - pad, endTime + pad);
    setViewStart(s);
    setViewEnd(e);
  }, [clipDuration, startTime, endTime, clampViewport]);

  const handleResetZoom = useCallback(() => {
    setViewStart(0);
    setViewEnd(safeDuration);
  }, [safeDuration]);

  // Pasang listener wheel non-pasif agar scroll di atas track zoom tepat ke kursor
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;

    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const rect = el.getBoundingClientRect();
      const cursorRatio = Math.min(
        1,
        Math.max(0, (ev.clientX - rect.left) / Math.max(1, rect.width))
      );

      // Shift+Wheel atau swipe horizontal untuk menggeser (pan) viewport
      if (ev.shiftKey || Math.abs(ev.deltaX) > Math.abs(ev.deltaY)) {
        const delta = Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ? ev.deltaX : ev.deltaY;
        const shiftSec = (delta / Math.max(1, rect.width)) * visibleSpan * 0.85;
        const [s, e] = clampViewport(viewStart + shiftSec, viewEnd + shiftSec);
        setViewStart(s);
        setViewEnd(e);
        return;
      }

      const anchorTime = viewStart + cursorRatio * visibleSpan;
      const factor = ev.deltaY < 0 ? 1.28 : 1 / 1.28;
      zoomAroundTime(zoomLevel * factor, anchorTime);
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [visibleSpan, viewStart, viewEnd, zoomLevel, clampViewport, zoomAroundTime]);

  // Gambar waveform utama + penggaris waktu pada High-DPI <canvas>
  useEffect(() => {
    const canvas = mainCanvasRef.current;
    const wrap = trackRef.current;
    if (!canvas || !wrap) return;

    const rect = wrap.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    const w = rect.width;
    const h = rect.height;
    const rulerH = 22;
    const waveTop = rulerH + 4;
    const waveH = h - waveTop - 4;
    const waveMid = waveTop + waveH / 2;

    const pal = readThemePalette();
    ctx.clearRect(0, 0, w, h);

    // Latar penggaris atas
    ctx.fillStyle = pal.well;
    ctx.fillRect(0, 0, w, rulerH);
    ctx.strokeStyle = pal.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, rulerH + 0.5);
    ctx.lineTo(w, rulerH + 0.5);
    ctx.stroke();

    // Tick waktu adaptif pada penggaris
    const step = pickRulerStep(visibleSpan);
    const firstTick = Math.ceil(viewStart / step) * step;
    ctx.fillStyle = pal.muted;
    ctx.font = '500 10px "JetBrains Mono", monospace';
    ctx.textBaseline = "middle";

    for (let sec = firstTick; sec <= viewEnd + 0.0001; sec += step) {
      const x = ((sec - viewStart) / visibleSpan) * w;
      ctx.strokeStyle = pal.borderStrong;
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, rulerH - 5);
      ctx.lineTo(Math.round(x) + 0.5, rulerH);
      ctx.stroke();

      if (x >= 2 && x <= w - 42) {
        ctx.fillText(formatTimecode(sec), x + 4, rulerH / 2);
      }
    }

    // Garis tengah dasar gelombang
    ctx.strokeStyle = pal.border;
    ctx.beginPath();
    ctx.moveTo(0, Math.round(waveMid) + 0.5);
    ctx.lineTo(w, Math.round(waveMid) + 0.5);
    ctx.stroke();

    if (peaks.length === 0) return;

    const barPitch = 3;
    const barW = 2;
    const cols = Math.floor(w / barPitch);
    const totalPeaks = peaks.length;

    for (let c = 0; c < cols; c++) {
      const x = c * barPitch;
      const t0 = viewStart + (x / w) * visibleSpan;
      const t1 = viewStart + ((x + barPitch) / w) * visibleSpan;
      const tMid = (t0 + t1) / 2;

      const idx0 = Math.max(
        0,
        Math.min(totalPeaks - 1, Math.floor((t0 / safeDuration) * totalPeaks))
      );
      const idx1 = Math.max(
        idx0 + 1,
        Math.min(totalPeaks, Math.ceil((t1 / safeDuration) * totalPeaks))
      );

      let maxPeak = 0;
      for (let i = idx0; i < idx1; i++) {
        if (peaks[i] > maxPeak) maxPeak = peaks[i];
      }

      const barHeight = Math.max(3, (maxPeak / 100) * waveH * 0.92);
      const insideTrim = tMid >= startTime && tMid <= endTime;

      ctx.fillStyle = insideTrim
        ? isOverLimit
          ? pal.errata
          : pal.action
        : pal.borderStrong;
      ctx.globalAlpha = insideTrim ? 0.94 : 0.45;
      ctx.fillRect(x, waveMid - barHeight / 2, barW, barHeight);
    }
    ctx.globalAlpha = 1;
  }, [
    peaks,
    viewStart,
    viewEnd,
    visibleSpan,
    safeDuration,
    startTime,
    endTime,
    isOverLimit,
    canvasTick,
  ]);

  // Gambar Mini-Map Overview bar penuh (0..duration)
  const showMinimap = safeDuration > 12 || zoomLevel > 1.05;
  useEffect(() => {
    if (!showMinimap) return;
    const canvas = minimapCanvasRef.current;
    const wrap = minimapRef.current;
    if (!canvas || !wrap) return;

    const rect = wrap.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    const w = rect.width;
    const h = rect.height;
    const pal = readThemePalette();
    ctx.clearRect(0, 0, w, h);

    if (peaks.length > 0) {
      const cols = Math.floor(w / 2);
      const totalPeaks = peaks.length;
      for (let c = 0; c < cols; c++) {
        const x = c * 2;
        const idx = Math.min(
          totalPeaks - 1,
          Math.floor((c / cols) * totalPeaks)
        );
        const bh = Math.max(2, (peaks[idx] / 100) * (h - 6));
        const tSec = (c / cols) * safeDuration;
        const inClip = tSec >= startTime && tSec <= endTime;
        ctx.fillStyle = inClip
          ? isOverLimit
            ? pal.errata
            : pal.action
          : pal.borderStrong;
        ctx.globalAlpha = inClip ? 0.9 : 0.4;
        ctx.fillRect(x, (h - bh) / 2, 1, bh);
      }
      ctx.globalAlpha = 1;
    }
  }, [showMinimap, peaks, safeDuration, startTime, endTime, isOverLimit, canvasTick]);

  const clientXToVisibleTime = useCallback(
    (clientX: number): number => {
      const el = trackRef.current;
      if (!el) return viewStart;
      const rect = el.getBoundingClientRect();
      const ratio = Math.min(
        1,
        Math.max(0, (clientX - rect.left) / Math.max(1, rect.width))
      );
      return snapTimeToFrame(viewStart + ratio * visibleSpan, safeFps, safeDuration);
    },
    [viewStart, visibleSpan, safeFps, safeDuration]
  );

  // Pointer drag global untuk Scrub Playhead, Start/End Handle, Jendela Trim, & Mini-Map Lens
  useEffect(() => {
    if (!dragState) return;

    const handleMove = (ev: PointerEvent) => {
      if (dragState.kind === "scrub") {
        onSeek(clientXToVisibleTime(ev.clientX));
      } else if (dragState.kind === "start") {
        const tVal = clientXToVisibleTime(ev.clientX);
        const clamped = Math.min(tVal, Math.max(0, endTime - MIN_CLIP_SECONDS));
        onChangeRange(clamped, endTime);
        onSeek(clamped);
      } else if (dragState.kind === "end") {
        const tVal = clientXToVisibleTime(ev.clientX);
        const clamped = Math.max(
          tVal,
          Math.min(safeDuration, startTime + MIN_CLIP_SECONDS)
        );
        onChangeRange(startTime, clamped);
        onSeek(clamped);
      } else if (dragState.kind === "window") {
        const el = trackRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const deltaSec =
          ((ev.clientX - dragState.originX) / Math.max(1, rect.width)) *
          visibleSpan;
        const len = dragState.origEnd - dragState.origStart;
        const rawStart = Math.max(
          0,
          Math.min(safeDuration - len, dragState.origStart + deltaSec)
        );
        const snappedStart = snapTimeToFrame(rawStart, safeFps, safeDuration);
        const snappedEnd = snapTimeToFrame(
          Math.min(safeDuration, snappedStart + len),
          safeFps,
          safeDuration
        );
        onChangeRange(snappedStart, snappedEnd);
        onSeek(snappedStart);
      } else if (dragState.kind === "minimap") {
        const el = minimapRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const deltaSec =
          ((ev.clientX - dragState.originX) / Math.max(1, rect.width)) *
          safeDuration;
        const [s, e] = clampViewport(
          dragState.origViewStart + deltaSec,
          dragState.origViewEnd + deltaSec
        );
        setViewStart(s);
        setViewEnd(e);
      }
    };

    const handleUp = () => setDragState(null);
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
    };
  }, [
    dragState,
    clientXToVisibleTime,
    endTime,
    startTime,
    safeDuration,
    visibleSpan,
    safeFps,
    clampViewport,
    onChangeRange,
    onSeek,
  ]);

  const timeToPct = (sec: number): number =>
    ((sec - viewStart) / Math.max(0.001, visibleSpan)) * 100;

  const startPctRaw = timeToPct(startTime);
  const endPctRaw = timeToPct(endTime);
  const playheadPctRaw = timeToPct(currentTime);

  const clampedWinLeft = Math.max(0, Math.min(100, startPctRaw));
  const clampedWinRight = Math.max(clampedWinLeft, Math.min(100, endPctRaw));
  const winVisible = endPctRaw >= 0 && startPctRaw <= 100;

  const handleNudgeStart = (deltaFrames: number) => {
    const next = stepByFrames(
      startTime,
      deltaFrames,
      safeFps,
      0,
      Math.max(0, endTime - MIN_CLIP_SECONDS)
    );
    onChangeRange(next, endTime);
    onSeek(next);
  };

  const handleNudgeEnd = (deltaFrames: number) => {
    const next = stepByFrames(
      endTime,
      deltaFrames,
      safeFps,
      Math.min(safeDuration, startTime + MIN_CLIP_SECONDS),
      safeDuration
    );
    onChangeRange(startTime, next);
    onSeek(next);
  };

  const handleSetStartAtPlayhead = () => {
    const snapped = snapTimeToFrame(currentTime, safeFps, safeDuration);
    if (snapped >= endTime - MIN_CLIP_SECONDS) {
      const nextEnd = snapTimeToFrame(
        Math.min(safeDuration, snapped + Math.min(MAX_WA_SECONDS, 5.0)),
        safeFps,
        safeDuration
      );
      onChangeRange(snapped, nextEnd);
    } else {
      onChangeRange(snapped, endTime);
    }
  };

  const handleSetEndAtPlayhead = () => {
    const snapped = snapTimeToFrame(currentTime, safeFps, safeDuration);
    if (snapped <= startTime + MIN_CLIP_SECONDS) {
      const nextStart = snapTimeToFrame(
        Math.max(0, snapped - 3.0),
        safeFps,
        safeDuration
      );
      onChangeRange(nextStart, snapped);
    } else {
      onChangeRange(startTime, snapped);
    }
  };

  const handleClampToTen = () => {
    const newEnd = snapTimeToFrame(
      Math.min(safeDuration, startTime + MAX_WA_SECONDS),
      safeFps,
      safeDuration
    );
    onChangeRange(startTime, newEnd);
  };

  const handleMinimapClick = (ev: React.PointerEvent<HTMLDivElement>) => {
    const el = minimapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.min(
      1,
      Math.max(0, (ev.clientX - rect.left) / Math.max(1, rect.width))
    );
    const centerTime = ratio * safeDuration;
    const [s, e] = clampViewport(
      centerTime - visibleSpan / 2,
      centerTime + visibleSpan / 2
    );
    setViewStart(s);
    setViewEnd(e);
  };

  const miniLensLeft = (viewStart / safeDuration) * 100;
  const miniLensWidth = Math.max(2, (visibleSpan / safeDuration) * 100);
  const miniClipLeft = (startTime / safeDuration) * 100;
  const miniClipWidth = Math.max(0.8, (clipDuration / safeDuration) * 100);

  return (
    <section
      aria-label="Zoomable trim timeline"
      className="border-t px-4 py-3.5 sm:px-6"
      style={{
        backgroundColor: "var(--color-well)",
        borderTopColor: "var(--color-border)",
      }}
    >
      {isOverLimit && (
        <div
          role="alert"
          className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-sm border px-3.5 py-2.5 text-xs"
          style={{
            backgroundColor: "var(--color-errata-surface)",
            borderColor: "var(--color-errata)",
            color: "var(--color-errata-text)",
          }}
        >
          <div className="flex items-center gap-2">
            <AlertCircle
              className="shrink-0 size-4"
              style={{ color: "var(--color-errata)" }}
              aria-hidden="true"
            />
            <span>
              <strong style={{ color: "var(--color-text)" }}>
                {t.trimOverLimitTitle}
              </strong>{" "}
              {t.trimOverLimitReason}
            </span>
          </div>
          <button
            type="button"
            onClick={handleClampToTen}
            className="flex min-h-8.5 items-center gap-1.5 rounded-xs px-3 text-xs font-bold text-white"
            style={{ backgroundColor: "var(--color-errata)" }}
          >
            <Scissors className="size-3.5" aria-hidden="true" />
            <span>{t.clampToTenBtn}</span>
          </button>
        </div>
      )}

      {/* Row 1: Playhead, Set Start/End, and Zoom Controls */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onTogglePlay}
            title="Space"
            className="flex min-h-9 items-center gap-1.5 rounded-sm border px-3 text-xs font-semibold transition-colors"
            style={{
              backgroundColor: "var(--color-panel)",
              borderColor: "var(--color-border-strong)",
              color: "var(--color-text)",
            }}
          >
            {isPlaying ? (
              <Pause className="size-3.5" aria-hidden="true" />
            ) : (
              <Play className="size-3.5" aria-hidden="true" />
            )}
            <span>{isPlaying ? t.pauseClip : t.playClip}</span>
          </button>

          <button
            type="button"
            onClick={onPlayClip}
            title="Shift+Space"
            className="flex min-h-9 items-center gap-1.5 rounded-sm border px-2.5 text-xs font-semibold transition-colors"
            style={{
              backgroundColor: "var(--color-panel)",
              borderColor: "var(--color-border)",
              color: "var(--color-action)",
            }}
          >
            <Repeat className="size-3.5" aria-hidden="true" />
            <span>{t.loopClip}</span>
          </button>

          <div
            className="mono-tabular flex items-center gap-2 rounded-sm border px-2.5 py-1.5 text-xs"
            style={{
              backgroundColor: "var(--color-panel)",
              borderColor: "var(--color-border)",
            }}
          >
            <span style={{ color: "var(--color-muted)" }}>{t.playheadLabel}</span>
            <strong>{formatTimecode(currentTime)}</strong>
            <span style={{ color: "var(--color-opus)" }}>
              F{playheadFrame}/{totalFrames}
            </span>
          </div>

          <button
            type="button"
            onClick={handleSetStartAtPlayhead}
            title="["
            className="min-h-8 rounded-sm border px-2.5 text-xs font-semibold"
            style={{
              backgroundColor: "var(--color-panel)",
              borderColor: "var(--color-border)",
              color: "var(--color-text)",
            }}
          >
            [ {t.setStartHere}
          </button>
          <button
            type="button"
            onClick={handleSetEndAtPlayhead}
            title="]"
            className="min-h-8 rounded-sm border px-2.5 text-xs font-semibold"
            style={{
              backgroundColor: "var(--color-panel)",
              borderColor: "var(--color-border)",
              color: "var(--color-text)",
            }}
          >
            {t.setEndHere} ]
          </button>
        </div>

        {/* Zoom Toolbar */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-label={t.zoomOut}
            disabled={zoomLevel <= 1.01}
            onClick={() =>
              zoomAroundTime(zoomLevel / 1.6, viewStart + visibleSpan / 2)
            }
            className="flex min-h-8 items-center gap-1 rounded-sm border px-2 text-xs font-semibold"
            style={{
              backgroundColor: "var(--color-panel)",
              borderColor: "var(--color-border)",
              color:
                zoomLevel <= 1.01
                  ? "var(--color-disabled-text)"
                  : "var(--color-text)",
            }}
          >
            <ZoomOut className="size-3.5" aria-hidden="true" />
          </button>

          <span
            className="mono-tabular min-w-12 text-center text-xs font-bold"
            style={{ color: "var(--color-muted)" }}
          >
            {zoomLevel.toFixed(1)}×
          </span>

          <button
            type="button"
            aria-label={t.zoomIn}
            disabled={zoomLevel >= maxZoom - 0.05}
            onClick={() =>
              zoomAroundTime(zoomLevel * 1.6, viewStart + visibleSpan / 2)
            }
            className="flex min-h-8 items-center gap-1 rounded-sm border px-2 text-xs font-semibold"
            style={{
              backgroundColor: "var(--color-panel)",
              borderColor: "var(--color-border)",
              color:
                zoomLevel >= maxZoom - 0.05
                  ? "var(--color-disabled-text)"
                  : "var(--color-text)",
            }}
          >
            <ZoomIn className="size-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={handleZoomToClip}
            className="flex min-h-8 items-center gap-1.5 rounded-sm border px-2.5 text-xs font-semibold"
            style={{
              backgroundColor: "var(--color-panel)",
              borderColor: "var(--color-border-strong)",
              color: "var(--color-text)",
            }}
          >
            <Focus className="size-3.5" aria-hidden="true" />
            <span>{t.zoomToClip}</span>
          </button>

          {zoomLevel > 1.05 && (
            <button
              type="button"
              onClick={handleResetZoom}
              className="flex min-h-8 items-center gap-1 rounded-sm border px-2.5 text-xs font-semibold"
              style={{
                backgroundColor: "var(--color-panel)",
                borderColor: "var(--color-border)",
                color: "var(--color-muted)",
              }}
            >
              <Maximize2 className="size-3.5" aria-hidden="true" />
              <span>{t.zoomReset}</span>
            </button>
          )}
        </div>
      </div>

      {/* Row 2: Precision Start/End Frame Nudge Controls + Duration/Frame Counter */}
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="mono-tabular flex flex-wrap items-center gap-3">
          {/* Start Nudge */}
          <div className="flex items-center gap-1">
            <span style={{ color: "var(--color-muted)" }}>{t.trimStart}</span>
            <button
              type="button"
              aria-label="Start minus 1 frame"
              onClick={() => handleNudgeStart(-1)}
              className="flex min-h-7 items-center rounded-xs border px-1.5 text-[11px] font-semibold"
              style={{
                backgroundColor: "var(--color-panel)",
                borderColor: "var(--color-border)",
                color: "var(--color-text)",
              }}
            >
              <ChevronLeft className="size-3" aria-hidden="true" />
              <span>1f</span>
            </button>
            <strong className="px-1">
              {formatTimecode(startTime)} · F{startFrame}
            </strong>
            <button
              type="button"
              aria-label="Start plus 1 frame"
              onClick={() => handleNudgeStart(1)}
              className="flex min-h-7 items-center rounded-xs border px-1.5 text-[11px] font-semibold"
              style={{
                backgroundColor: "var(--color-panel)",
                borderColor: "var(--color-border)",
                color: "var(--color-text)",
              }}
            >
              <span>1f</span>
              <ChevronRight className="size-3" aria-hidden="true" />
            </button>
          </div>

          {/* End Nudge */}
          <div className="flex items-center gap-1">
            <span style={{ color: "var(--color-muted)" }}>{t.trimEnd}</span>
            <button
              type="button"
              aria-label="End minus 1 frame"
              onClick={() => handleNudgeEnd(-1)}
              className="flex min-h-7 items-center rounded-xs border px-1.5 text-[11px] font-semibold"
              style={{
                backgroundColor: "var(--color-panel)",
                borderColor: "var(--color-border)",
                color: "var(--color-text)",
              }}
            >
              <ChevronLeft className="size-3" aria-hidden="true" />
              <span>1f</span>
            </button>
            <strong className="px-1">
              {formatTimecode(endTime)} · F{endFrame}
            </strong>
            <button
              type="button"
              aria-label="End plus 1 frame"
              onClick={() => handleNudgeEnd(1)}
              className="flex min-h-7 items-center rounded-xs border px-1.5 text-[11px] font-semibold"
              style={{
                backgroundColor: "var(--color-panel)",
                borderColor: "var(--color-border)",
                color: "var(--color-text)",
              }}
            >
              <span>1f</span>
              <ChevronRight className="size-3" aria-hidden="true" />
            </button>
          </div>

          {/* Duration & Frame Badge */}
          <span
            className="rounded-xs border px-2 py-0.5 text-[11px] font-semibold"
            style={{
              backgroundColor: isOverLimit
                ? "var(--color-errata-surface)"
                : "var(--color-action-subtle)",
              borderColor: isOverLimit
                ? "var(--color-errata)"
                : "var(--color-action)",
              color: isOverLimit ? "var(--color-errata)" : "var(--color-action)",
            }}
          >
            {t.trimDuration} {clipDuration.toFixed(2)}s · {clipFrames}f @{" "}
            {safeFps} FPS
          </span>
        </div>

        <p
          className="hidden text-[11px] xl:block"
          style={{ color: "var(--color-muted)" }}
        >
          {t.shortcutsHint}
        </p>
      </div>

      {/* Main Zoomable High-DPI Canvas Track */}
      <div
        ref={trackRef}
        onPointerDown={(ev) => {
          if (dragState) return;
          ev.preventDefault();
          onScrubStart?.();
          setDragState({ kind: "scrub" });
          onSeek(clientXToVisibleTime(ev.clientX));
        }}
        className={`relative h-23 w-full select-none overflow-hidden rounded-sm border ${
          dragState?.kind === "scrub" ? "cursor-ew-resize" : "cursor-pointer"
        }`}
        style={{
          backgroundColor: "var(--color-panel)",
          borderColor: "var(--color-border)",
        }}
      >
        <canvas
          ref={mainCanvasRef}
          className="pointer-events-none block size-full"
        />

        {isLoadingPeaks && (
          <span
            className="mono-tabular pointer-events-none absolute right-2 bottom-1.5 rounded-xs px-1.5 py-0.5 text-[10px]"
            style={{
              backgroundColor: "var(--color-well)",
              color: "var(--color-muted)",
            }}
          >
            {t.loadingWaveform}
          </span>
        )}

        {/* Draggable Active Trim Window (starts below 22px ruler so ruler always scrubs freely) */}
        {winVisible && (
          <div
            onPointerDown={(ev) => {
              ev.stopPropagation();
              onScrubStart?.();
              setDragState({
                kind: "window",
                originX: ev.clientX,
                origStart: startTime,
                origEnd: endTime,
              });
            }}
            className={`absolute top-5.5 bottom-0 border-y-2 ${
              dragState?.kind === "window" ? "cursor-grabbing" : "cursor-grab"
            }`}
            style={{
              left: `${clampedWinLeft}%`,
              width: `${Math.max(0.5, clampedWinRight - clampedWinLeft)}%`,
              borderColor: isOverLimit
                ? "var(--color-errata)"
                : "var(--color-action)",
              backgroundColor: isOverLimit
                ? "rgba(220, 59, 38, 0.14)"
                : "rgba(37, 211, 102, 0.09)",
            }}
          >
            {startPctRaw >= -2 && startPctRaw <= 96 && (
              <span
                className="mono-tabular pointer-events-none absolute top-0 left-1 rounded-b-xs px-1.5 py-0.5 text-[10px] font-bold"
                style={{
                  backgroundColor: "var(--color-text)",
                  color: "var(--color-ground)",
                }}
              >
                {t.firstFrameTag} · F{startFrame}
              </span>
            )}
          </div>
        )}

        {/* Playhead Indicator + Draggable Ruler Pin (Kdenlive-style free scrub) */}
        {playheadPctRaw >= -1 && playheadPctRaw <= 101 && (
          <>
            <div
              className="pointer-events-none absolute inset-y-0 z-20 w-0.5"
              style={{
                left: `${playheadPctRaw}%`,
                backgroundColor: "var(--color-opus)",
              }}
            />
            <button
              type="button"
              aria-label="Scrub playhead"
              onPointerDown={(ev) => {
                ev.stopPropagation();
                ev.preventDefault();
                onScrubStart?.();
                setDragState({ kind: "scrub" });
                onSeek(clientXToVisibleTime(ev.clientX));
              }}
              className="absolute top-0 z-20 -ml-2.5 flex h-5.5 w-5 cursor-ew-resize items-start justify-center bg-transparent"
              style={{ left: `${playheadPctRaw}%` }}
            >
              <span
                className="mt-0.5 h-3.5 w-2.5 rounded-b-xs"
                style={{
                  backgroundColor: "var(--color-opus)",
                  border: "1px solid var(--color-ground)",
                }}
              />
            </button>
          </>
        )}

        {/* Start Trim Handle (44px touch target, starts below 22px ruler) */}
        {startPctRaw >= -4 && startPctRaw <= 104 && (
          <button
            type="button"
            aria-label="Adjust trim start"
            onPointerDown={(ev) => {
              ev.stopPropagation();
              onScrubStart?.();
              setDragState({ kind: "start" });
            }}
            className="absolute top-5.5 bottom-0 z-10 -ml-5.5 flex w-11 cursor-ew-resize items-center justify-center bg-transparent"
            style={{ left: `${startPctRaw}%` }}
          >
            <span
              className="h-full w-1.5 rounded-xs"
              style={{
                backgroundColor: "var(--color-text)",
                border: "1px solid var(--color-ground)",
              }}
            />
          </button>
        )}

        {/* End Trim Handle (44px touch target, starts below 22px ruler) */}
        {endPctRaw >= -4 && endPctRaw <= 104 && (
          <button
            type="button"
            aria-label="Adjust trim end"
            onPointerDown={(ev) => {
              ev.stopPropagation();
              onScrubStart?.();
              setDragState({ kind: "end" });
            }}
            className="absolute top-5.5 bottom-0 z-10 -ml-5.5 flex w-11 cursor-ew-resize items-center justify-center bg-transparent"
            style={{ left: `${endPctRaw}%` }}
          >
            <span
              className="h-full w-1.5 rounded-xs"
              style={{
                backgroundColor: "var(--color-text)",
                border: "1px solid var(--color-ground)",
              }}
            />
          </button>
        )}
      </div>

      {/* Mini-Map Overview Bar (for multi-minute videos or zoomed viewports) */}
      {showMinimap && (
        <div className="mt-2">
          <div
            ref={minimapRef}
            onPointerDown={handleMinimapClick}
            className="relative h-7 w-full cursor-pointer select-none overflow-hidden rounded-xs border"
            style={{
              backgroundColor: "var(--color-panel)",
              borderColor: "var(--color-border)",
            }}
          >
            <canvas
              ref={minimapCanvasRef}
              className="pointer-events-none block size-full"
            />

            {/* Clip Location Marker on Full Timeline */}
            <div
              className="pointer-events-none absolute inset-y-0"
              style={{
                left: `${miniClipLeft}%`,
                width: `${miniClipWidth}%`,
                backgroundColor: isOverLimit
                  ? "rgba(220, 59, 38, 0.35)"
                  : "rgba(37, 211, 102, 0.32)",
              }}
            />

            {/* Draggable Viewport Lens */}
            <div
              onPointerDown={(ev) => {
                ev.stopPropagation();
                setDragState({
                  kind: "minimap",
                  originX: ev.clientX,
                  origViewStart: viewStart,
                  origViewEnd: viewEnd,
                });
              }}
              className={`absolute inset-y-0 border-2 ${
                dragState?.kind === "minimap" ? "cursor-grabbing" : "cursor-grab"
              }`}
              style={{
                left: `${miniLensLeft}%`,
                width: `${miniLensWidth}%`,
                borderColor: "var(--color-text)",
                backgroundColor: "rgba(236, 235, 228, 0.1)",
              }}
            />
          </div>
          <p
            className="mt-1 text-[11px]"
            style={{ color: "var(--color-muted)" }}
          >
            {t.minimapHint}
          </p>
        </div>
      )}
    </section>
  );
}

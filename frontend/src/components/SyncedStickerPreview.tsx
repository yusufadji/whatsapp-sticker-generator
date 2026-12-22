import { useEffect, useRef, useState } from "react";
import {
  Archive,
  Check,
  Download,
  PackagePlus,
  Play,
  Square,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { RenderResultItem } from "../types/api";
import type { TranslationMap } from "../i18n/translations";

type ChatBgMode = "dark" | "light" | "pattern" | "transparent";

interface SyncedStickerPreviewProps {
  result: RenderResultItem;
  isInPack: boolean;
  onAddToPack: (item: RenderResultItem) => void;
  t: TranslationMap;
}

export function SyncedStickerPreview({
  result,
  isInPack,
  onAddToPack,
  t,
}: SyncedStickerPreviewProps) {
  const [chatBg, setChatBg] = useState<ChatBgMode>("dark");
  const [isPlaying, setIsPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [replayNonce, setReplayNonce] = useState(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const timerRef = useRef<number | null>(null);

  const stopPlayback = () => {
    setIsPlaying(false);
    setElapsed(0);
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
  };

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
      }
    };
  }, []);

  const handlePlaySynced = () => {
    if (isPlaying) {
      stopPlayback();
      return;
    }

    // Reset animasi .webp dan audio .opus serentak pada tick yang sama
    setReplayNonce((n) => n + 1);
    setIsPlaying(true);
    setElapsed(0);

    const startWall = performance.now();
    const totalDur = Math.max(0.2, result.webp_duration || result.target_duration);

    if (result.has_sound && audioRef.current) {
      audioRef.current.currentTime = 0;
      void audioRef.current.play().catch(() => {
        // Browser autoplay guard fallback
      });
    }

    timerRef.current = window.setInterval(() => {
      const sec = (performance.now() - startWall) / 1000;
      if (sec >= totalDur) {
        stopPlayback();
      } else {
        setElapsed(sec);
      }
    }, 50);
  };

  const bgClass =
    chatBg === "dark"
      ? "wa-chat-dark"
      : chatBg === "light"
        ? "wa-chat-light"
        : chatBg === "pattern"
          ? "wa-chat-pattern"
          : "sticker-checkerboard";

  const totalDur = Math.max(0.2, result.webp_duration || result.target_duration);
  const progressPct = Math.min(100, (elapsed / totalDur) * 100);
  const imgSrc = `${result.webp_url}?play=${replayNonce}`;

  return (
    <section
      aria-label={t.resultTitle}
      className="border-t px-4 py-5 sm:px-6"
      style={{
        backgroundColor: "var(--color-ground)",
        borderTopColor: "var(--color-border)",
      }}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold tracking-[-0.01em]">
          {t.resultTitle}
        </h2>
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span style={{ color: "var(--color-muted)" }}>{t.chatBgLabel}</span>
          {(
            [
              ["dark", t.bgDark],
              ["light", t.bgLight],
              ["pattern", t.bgPattern],
              ["transparent", t.bgTransparent],
            ] as Array<[ChatBgMode, string]>
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => setChatBg(mode)}
              className="min-h-7.5 rounded-xs border px-2.5 text-xs font-semibold transition-colors"
              style={{
                backgroundColor:
                  chatBg === mode ? "var(--color-text)" : "var(--color-panel)",
                color:
                  chatBg === mode ? "var(--color-ground)" : "var(--color-muted)",
                borderColor: "var(--color-border)",
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[260px_1fr]">
        {/* Stage 512x512 preview */}
        <div className="flex flex-col gap-2.5">
          <div
            className={`relative flex items-center justify-center border size-60 ${bgClass}`}
            style={{ borderColor: "var(--color-border-strong)" }}
          >
            <img
              src={imgSrc}
              alt={result.webp_filename}
              className="object-contain size-55"
            />
            {result.has_sound && (
              <span
                className="mono-tabular absolute right-2 bottom-2 flex items-center gap-1 rounded-xs px-1.5 py-0.5 text-[10px] font-bold"
                style={{
                  backgroundColor: "var(--color-pine-shell)",
                  color: "#dff9e8",
                }}
              >
                <Volume2 className="size-3" aria-hidden="true" />
                OPUS
              </span>
            )}
          </div>

          {result.has_sound && result.opus_url && (
            <audio ref={audioRef} src={result.opus_url} preload="auto" />
          )}

          <button
            type="button"
            onClick={handlePlaySynced}
            className="flex min-h-10.5 w-60 items-center justify-center gap-2 rounded-sm border text-xs font-bold transition-colors"
            style={{
              backgroundColor: isPlaying
                ? "var(--color-pine-shell)"
                : "var(--color-panel)",
              borderColor: "var(--color-action)",
              color: isPlaying ? "#dff9e8" : "var(--color-text)",
            }}
          >
            {isPlaying ? (
              <Square className="size-3.5" aria-hidden="true" />
            ) : (
              <Play className="size-3.5" aria-hidden="true" />
            )}
            <span>{isPlaying ? t.stopSyncedBtn : t.playSyncedBtn}</span>
            <span className="mono-tabular text-[11px] opacity-80">
              {elapsed.toFixed(1)}s/{totalDur.toFixed(1)}s
            </span>
          </button>

          <div
            className="h-1.5 w-60 overflow-hidden rounded-xs"
            style={{ backgroundColor: "var(--color-well)" }}
          >
            <div
              className="h-full"
              style={{
                width: `${progressPct}%`,
                backgroundColor: "var(--color-action)",
              }}
            />
          </div>
        </div>

        {/* Metrics & Actions */}
        <div className="flex flex-col justify-between gap-4">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <div
              className="rounded-sm border p-3"
              style={{
                backgroundColor: "var(--color-panel)",
                borderColor: "var(--color-border)",
              }}
            >
              <div className="text-[11px] font-semibold uppercase tracking-[0.04em]" style={{ color: "var(--color-muted)" }}>
                Visual .webp
              </div>
              <div className="mono-tabular mt-1 text-sm font-bold" style={{ color: "var(--color-action)" }}>
                {result.webp_size_kb.toFixed(1)} / 500 KB
              </div>
            </div>

            <div
              className="rounded-sm border p-3"
              style={{
                backgroundColor: "var(--color-panel)",
                borderColor: "var(--color-border)",
              }}
            >
              <div className="text-[11px] font-semibold uppercase tracking-[0.04em]" style={{ color: "var(--color-muted)" }}>
                Audio .opus
              </div>
              <div
                className="mono-tabular mt-1 flex items-center gap-1.5 text-sm font-bold"
                style={{
                  color: result.has_sound
                    ? "var(--color-opus)"
                    : "var(--color-muted)",
                }}
              >
                {result.has_sound ? (
                  <>
                    <Volume2 className="size-3.5" aria-hidden="true" />
                    <span>{result.opus_size_kb.toFixed(1)} / 256 KB</span>
                  </>
                ) : (
                  <>
                    <VolumeX className="size-3.5" aria-hidden="true" />
                    <span>No Audio</span>
                  </>
                )}
              </div>
            </div>

            <div
              className="rounded-sm border p-3"
              style={{
                backgroundColor: "var(--color-panel)",
                borderColor: "var(--color-border)",
              }}
            >
              <div className="text-[11px] font-semibold uppercase tracking-[0.04em]" style={{ color: "var(--color-muted)" }}>
                {t.labelLockedFps}
              </div>
              <div className="mono-tabular mt-1 text-sm font-bold">
                {result.final_fps} FPS · Q{result.final_quality}
              </div>
            </div>

            <div
              className="rounded-sm border p-3"
              style={{
                backgroundColor: "var(--color-panel)",
                borderColor: "var(--color-border)",
              }}
            >
              <div className="text-[11px] font-semibold uppercase tracking-[0.04em]" style={{ color: "var(--color-muted)" }}>
                {t.labelDimensions}
              </div>
              <div className="mono-tabular mt-1 text-sm font-bold">
                512 × 512 px
              </div>
            </div>

            <div
              className="rounded-sm border p-3"
              style={{
                backgroundColor: "var(--color-panel)",
                borderColor: "var(--color-border)",
              }}
            >
              <div className="text-[11px] font-semibold uppercase tracking-[0.04em]" style={{ color: "var(--color-muted)" }}>
                {t.labelDuration}
              </div>
              <div className="mono-tabular mt-1 text-sm font-bold">
                {result.webp_duration.toFixed(2)}s ({result.frame_count}f)
              </div>
            </div>

            <div
              className="rounded-sm border p-3"
              style={{
                backgroundColor: "var(--color-panel)",
                borderColor: "var(--color-border)",
              }}
            >
              <div className="text-[11px] font-semibold uppercase tracking-[0.04em]" style={{ color: "var(--color-muted)" }}>
                {t.labelSyncDrift}
              </div>
              <div className="mono-tabular mt-1 text-sm font-bold">
                {result.has_sound ? `${result.sync_drift_ms.toFixed(0)} ms` : "—"}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <a
              href={result.webp_url}
              download={result.webp_filename}
              className="flex min-h-10.5 items-center gap-2 rounded-sm border px-4 text-xs font-semibold"
              style={{
                backgroundColor: "var(--color-panel)",
                borderColor: "var(--color-border-strong)",
                color: "var(--color-text)",
              }}
            >
              <Download className="size-4" aria-hidden="true" />
              <span>{t.downloadWebp}</span>
            </a>

            {result.has_sound && result.opus_url && result.opus_filename && (
              <a
                href={result.opus_url}
                download={result.opus_filename}
                className="flex min-h-10.5 items-center gap-2 rounded-sm border px-4 text-xs font-semibold"
                style={{
                  backgroundColor: "var(--color-panel)",
                  borderColor: "var(--color-opus)",
                  color: "var(--color-opus)",
                }}
              >
                <Download className="size-4" aria-hidden="true" />
                <span>{t.downloadOpus}</span>
              </a>
            )}

            <a
              href={result.bundle_url}
              download
              className="flex min-h-10.5 items-center gap-2 rounded-sm border px-4 text-xs font-semibold"
              style={{
                backgroundColor: "var(--color-panel)",
                borderColor: "var(--color-border-strong)",
                color: "var(--color-text)",
              }}
            >
              <Archive className="size-4" aria-hidden="true" />
              <span>{t.downloadZipPair}</span>
            </a>

            <button
              type="button"
              onClick={() => onAddToPack(result)}
              disabled={isInPack}
              className="flex min-h-10.5 items-center gap-2 rounded-sm px-4 text-xs font-bold transition-colors"
              style={{
                backgroundColor: isInPack
                  ? "var(--color-disabled-bg)"
                  : "var(--color-action)",
                color: isInPack
                  ? "var(--color-disabled-text)"
                  : "var(--color-action-ink)",
              }}
            >
              {isInPack ? (
                <Check className="size-4" aria-hidden="true" />
              ) : (
                <PackagePlus className="size-4" aria-hidden="true" />
              )}
              <span>{isInPack ? t.addedToPackBadge : t.addToPackBtn}</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

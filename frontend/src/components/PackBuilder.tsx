import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  Film,
  Image as ImageIcon,
  Loader2,
  RotateCcw,
  Trash2,
  Upload,
  Volume2,
  XCircle,
} from "lucide-react";
import {
  createTrayIconFromSticker,
  exportPackZipBlob,
  uploadTrayIconFile,
  validatePack,
} from "../api/client";
import type {
  PackStickerSlot,
  PackValidationResponse,
  TrayIconResponse,
} from "../types/api";
import type { TranslationMap } from "../i18n/translations";

interface PackBuilderProps {
  sessionId: string | null;
  slots: PackStickerSlot[];
  onChangeSlots: (slots: PackStickerSlot[]) => void;
  onJumpSingle: () => void;
  t: TranslationMap;
}

const QUICK_EMOJIS = ["😂", "🔥", "😭", "💀", "❤️", "😎", "🤯", "👏", "🐱", "🎵"];

function slugifyIdentifier(raw: string): string {
  return (
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_.\- ]+/g, "_")
      .replace(/\s+/g, "_")
      .replace(/_+/g, "_")
      .slice(0, 120) || "my_sound_pack"
  );
}

export function PackBuilder({
  sessionId,
  slots,
  onChangeSlots,
  onJumpSingle,
  t,
}: PackBuilderProps) {
  const trayInputRef = useRef<HTMLInputElement | null>(null);

  const [packName, setPackName] = useState("My Sound Stickers");
  const [identifier, setIdentifier] = useState("my_sound_stickers");
  const [publisher, setPublisher] = useState("Sticker Studio Creator");
  const [version, setVersion] = useState("1");
  const [trayIcon, setTrayIcon] = useState<TrayIconResponse | null>(null);
  const [isTrayLoading, setIsTrayLoading] = useState(false);

  const [validation, setValidation] = useState<PackValidationResponse | null>(
    null
  );
  const [isExporting, setIsExporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [undoRemoved, setUndoRemoved] = useState<{
    slot: PackStickerSlot;
    index: number;
  } | null>(null);

  useEffect(() => {
    if (!undoRemoved) return;
    const timer = window.setTimeout(() => setUndoRemoved(null), 5000);
    return () => window.clearTimeout(timer);
  }, [undoRemoved]);

  // Jalankan validator resmi WhatsApp secara otomatis setiap ada perubahan pack
  useEffect(() => {
    if (!sessionId || slots.length === 0) {
      setValidation(null);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const report = await validatePack({
          session_id: sessionId,
          identifier,
          name: packName,
          publisher,
          image_data_version: version,
          tray_image_file: trayIcon?.filename || "",
          android_play_store_link: "",
          ios_app_store_link: "",
          stickers: slots.map((s) => ({
            image_file: s.image_file,
            sound_file: s.sound_file,
            emojis: s.emojis,
            accessibility_text: s.accessibility_text,
          })),
        });
        if (!cancelled) setValidation(report);
      } catch {
        // Biarkan validator menunggu input berikutnya
      }
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [sessionId, slots, packName, identifier, publisher, version, trayIcon]);

  const handleTrayUpload = async (file: File) => {
    if (!sessionId) return;
    setErrorMsg("");
    setIsTrayLoading(true);
    try {
      const res = await uploadTrayIconFile(sessionId, file);
      setTrayIcon(res);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Gagal membuat tray icon."
      );
    } finally {
      setIsTrayLoading(false);
    }
  };

  const handleTrayFromFirst = async () => {
    if (!sessionId || slots.length === 0) return;
    setErrorMsg("");
    setIsTrayLoading(true);
    try {
      const res = await createTrayIconFromSticker(sessionId, slots[0].image_file);
      setTrayIcon(res);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Gagal mengekstrak tray icon."
      );
    } finally {
      setIsTrayLoading(false);
    }
  };

  const handleMoveSlot = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= slots.length) return;
    const next = [...slots];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    onChangeSlots(next);
  };

  const handleRemoveSlot = (index: number) => {
    const removed = slots[index];
    if (!removed) return;
    setUndoRemoved({ slot: removed, index });
    onChangeSlots(slots.filter((_, i) => i !== index));
  };

  const handleUndoSlot = () => {
    if (!undoRemoved) return;
    const next = [...slots];
    next.splice(undoRemoved.index, 0, undoRemoved.slot);
    onChangeSlots(next);
    setUndoRemoved(null);
  };

  const handleToggleEmoji = (slotId: string, emoji: string) => {
    onChangeSlots(
      slots.map((slot) => {
        if (slot.id !== slotId) return slot;
        if (slot.emojis.includes(emoji)) {
          const filtered = slot.emojis.filter((e) => e !== emoji);
          return { ...slot, emojis: filtered.length > 0 ? filtered : [emoji] };
        }
        if (slot.emojis.length >= 3) {
          return { ...slot, emojis: [...slot.emojis.slice(1), emoji] };
        }
        return { ...slot, emojis: [...slot.emojis, emoji] };
      })
    );
  };

  const handleExportZip = async () => {
    if (!sessionId || !validation?.is_valid) return;
    setErrorMsg("");
    setIsExporting(true);
    try {
      const blob = await exportPackZipBlob({
        session_id: sessionId,
        identifier,
        name: packName,
        publisher,
        image_data_version: version,
        tray_image_file: trayIcon?.filename || "",
        android_play_store_link: "",
        ios_app_store_link: "",
        stickers: slots.map((s) => ({
          image_file: s.image_file,
          sound_file: s.sound_file,
          emojis: s.emojis,
          accessibility_text: s.accessibility_text,
        })),
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `whatsapp_pack_${identifier}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Gagal mengekspor Pack ZIP."
      );
    } finally {
      setIsExporting(false);
    }
  };

  if (slots.length === 0) {
    return (
      <div className="mx-auto flex min-h-[calc(100vh-58px)] max-w-160 flex-col items-center justify-center px-4 text-center">
        <div
          className="w-full rounded-sm border p-10"
          style={{
            backgroundColor: "var(--color-panel)",
            borderColor: "var(--color-border)",
          }}
        >
          <h1 className="text-xl font-bold tracking-[-0.02em]">
            {t.packEmptyTitle}
          </h1>
          <p className="mx-auto mt-2 max-w-[50ch] text-sm" style={{ color: "var(--color-muted)" }}>
            {t.packEmptyBody}
          </p>
          <button
            type="button"
            onClick={onJumpSingle}
            className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-sm px-5 text-sm font-bold"
            style={{
              backgroundColor: "var(--color-action)",
              color: "var(--color-action-ink)",
            }}
          >
            <Film className="size-4" aria-hidden="true" />
            <span>{t.packGoSingle}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-360 px-4 py-6 sm:px-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold tracking-[-0.02em]">{t.packTitle}</h1>
        <span
          className="mono-tabular rounded-xs border px-2.5 py-1 text-xs font-bold"
          style={{
            backgroundColor: "var(--color-panel)",
            borderColor: "var(--color-border-strong)",
          }}
        >
          {String(slots.length).padStart(2, "0")} / 30 STICKERS
        </span>
      </div>

      {undoRemoved && (
        <div
          className="mb-4 flex items-center justify-between rounded-sm border px-4 py-2.5 text-xs"
          style={{
            backgroundColor: "var(--color-panel)",
            borderColor: "var(--color-border-strong)",
          }}
        >
          <span>
            {t.itemRemoved} <strong>{undoRemoved.slot.source_name}</strong>
          </span>
          <button
            type="button"
            onClick={handleUndoSlot}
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

      {errorMsg && (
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
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_390px]">
        {/* Left: 30-Slot J-Card Tracklist Index */}
        <section aria-label={t.packSlotsTitle} className="space-y-3">
          <h2 className="text-sm font-bold uppercase tracking-[0.04em]" style={{ color: "var(--color-muted)" }}>
            {t.packSlotsTitle}
          </h2>

          {slots.map((slot, idx) => (
            <div
              key={slot.id}
              className="grid grid-cols-1 gap-4 rounded-sm border p-3.5 sm:grid-cols-[92px_1fr_auto]"
              style={{
                backgroundColor: "var(--color-panel)",
                borderColor: "var(--color-border)",
              }}
            >
              {/* Slot Number + Sticker Thumbnail */}
              <div className="flex items-center gap-3 sm:flex-col sm:items-start sm:gap-1.5">
                <span className="mono-tabular text-xs font-bold" style={{ color: "var(--color-muted)" }}>
                  #{String(idx + 1).padStart(2, "0")}
                </span>
                <div
                  className="sticker-checkerboard relative border size-19"
                  style={{ borderColor: "var(--color-border-strong)" }}
                >
                  <img
                    src={slot.webp_url}
                    alt={slot.source_name}
                    className="object-contain size-full"
                  />
                  {slot.sound_file && (
                    <span
                      className="absolute right-0.5 bottom-0.5 rounded-xs p-0.5"
                      style={{
                        backgroundColor: "var(--color-pine-shell)",
                        color: "#25d366",
                      }}
                    >
                      <Volume2 className="size-3" aria-hidden="true" />
                    </span>
                  )}
                </div>
              </div>

              {/* Slot Metadata & Tags */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold">{slot.source_name}</span>
                  <span className="mono-tabular text-xs" style={{ color: "var(--color-muted)" }}>
                    {slot.webp_size_kb.toFixed(1)} KB .webp
                    {slot.sound_file
                      ? ` · ${slot.opus_size_kb.toFixed(1)} KB .opus`
                      : " · Muted"}
                    {` · ${slot.duration.toFixed(1)}s`}
                  </span>
                </div>

                <div>
                  <div className="mb-1 text-[11px] font-semibold" style={{ color: "var(--color-muted)" }}>
                    {t.emojisLabel}:{" "}
                    <span className="text-sm">{slot.emojis.join(" ")}</span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {QUICK_EMOJIS.map((em) => {
                      const active = slot.emojis.includes(em);
                      return (
                        <button
                          key={em}
                          type="button"
                          onClick={() => handleToggleEmoji(slot.id, em)}
                          className="min-h-7.5 min-w-8 rounded-xs border text-sm"
                          style={{
                            backgroundColor: active
                              ? "var(--color-action-subtle)"
                              : "var(--color-well)",
                            borderColor: active
                              ? "var(--color-action)"
                              : "var(--color-border)",
                          }}
                        >
                          {em}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="mb-1 flex justify-between text-[11px]" style={{ color: "var(--color-muted)" }}>
                    <label htmlFor={`acc-${slot.id}`}>{t.accessibilityLabel}</label>
                    <span className="mono-tabular">
                      {slot.accessibility_text.length}/255
                    </span>
                  </div>
                  <input
                    id={`acc-${slot.id}`}
                    type="text"
                    maxLength={255}
                    value={slot.accessibility_text}
                    placeholder={t.accessibilityPlaceholder}
                    onChange={(ev) =>
                      onChangeSlots(
                        slots.map((s) =>
                          s.id === slot.id
                            ? { ...s, accessibility_text: ev.target.value }
                            : s
                        )
                      )
                    }
                    className="min-h-9 w-full rounded-sm border px-2.5 text-xs"
                    style={{
                      backgroundColor: "var(--color-well)",
                      borderColor: "var(--color-border)",
                      color: "var(--color-text)",
                    }}
                  />
                </div>
              </div>

              {/* Reorder & Remove Actions */}
              <div className="flex flex-row items-start gap-1.5 sm:flex-col">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => handleMoveSlot(idx, -1)}
                  aria-label="Move sticker up"
                  className="flex min-h-8.5 min-w-8.5 items-center justify-center rounded-xs border"
                  style={{
                    borderColor: "var(--color-border)",
                    color:
                      idx === 0
                        ? "var(--color-disabled-text)"
                        : "var(--color-text)",
                  }}
                >
                  <ArrowUp className="size-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  disabled={idx === slots.length - 1}
                  onClick={() => handleMoveSlot(idx, 1)}
                  aria-label="Move sticker down"
                  className="flex min-h-8.5 min-w-8.5 items-center justify-center rounded-xs border"
                  style={{
                    borderColor: "var(--color-border)",
                    color:
                      idx === slots.length - 1
                        ? "var(--color-disabled-text)"
                        : "var(--color-text)",
                  }}
                >
                  <ArrowDown className="size-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => handleRemoveSlot(idx)}
                  aria-label="Remove sticker from pack"
                  className="flex min-h-8.5 min-w-8.5 items-center justify-center rounded-xs border"
                  style={{
                    borderColor: "var(--color-errata)",
                    color: "var(--color-errata)",
                  }}
                >
                  <Trash2 className="size-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          ))}
        </section>

        {/* Right: Metadata, Tray Icon, Official Validator & Export CTA */}
        <aside className="space-y-4">
          {/* Metadata Form */}
          <div
            className="space-y-3 rounded-sm border p-4"
            style={{
              backgroundColor: "var(--color-panel)",
              borderColor: "var(--color-border)",
            }}
          >
            <h2 className="text-xs font-bold uppercase tracking-[0.04em]" style={{ color: "var(--color-muted)" }}>
              {t.packMetaSection}
            </h2>

            <div>
              <label htmlFor="pack-name" className="mb-1 block text-xs font-semibold">
                {t.packNameLabel}
              </label>
              <input
                id="pack-name"
                type="text"
                maxLength={128}
                value={packName}
                onChange={(ev) => {
                  setPackName(ev.target.value);
                  setIdentifier(slugifyIdentifier(ev.target.value));
                }}
                className="min-h-9.5 w-full rounded-sm border px-3 text-xs"
                style={{
                  backgroundColor: "var(--color-well)",
                  borderColor: "var(--color-border-strong)",
                  color: "var(--color-text)",
                }}
              />
            </div>

            <div>
              <label htmlFor="pack-id" className="mb-1 block text-xs font-semibold">
                {t.packIdentifierLabel}
              </label>
              <input
                id="pack-id"
                type="text"
                maxLength={127}
                value={identifier}
                onChange={(ev) => setIdentifier(ev.target.value)}
                className="mono-tabular min-h-9.5 w-full rounded-sm border px-3 text-xs"
                style={{
                  backgroundColor: "var(--color-well)",
                  borderColor: "var(--color-border-strong)",
                  color: "var(--color-text)",
                }}
              />
            </div>

            <div className="grid grid-cols-[1fr_100px] gap-2.5">
              <div>
                <label htmlFor="pack-pub" className="mb-1 block text-xs font-semibold">
                  {t.packPublisherLabel}
                </label>
                <input
                  id="pack-pub"
                  type="text"
                  maxLength={128}
                  value={publisher}
                  onChange={(ev) => setPublisher(ev.target.value)}
                  className="min-h-9.5 w-full rounded-sm border px-3 text-xs"
                  style={{
                    backgroundColor: "var(--color-well)",
                    borderColor: "var(--color-border-strong)",
                    color: "var(--color-text)",
                  }}
                />
              </div>
              <div>
                <label htmlFor="pack-ver" className="mb-1 block text-xs font-semibold">
                  Ver.
                </label>
                <input
                  id="pack-ver"
                  type="text"
                  maxLength={16}
                  value={version}
                  onChange={(ev) => setVersion(ev.target.value)}
                  className="mono-tabular min-h-9.5 w-full rounded-sm border px-3 text-xs"
                  style={{
                    backgroundColor: "var(--color-well)",
                    borderColor: "var(--color-border-strong)",
                    color: "var(--color-text)",
                  }}
                />
              </div>
            </div>
          </div>

          {/* Tray Icon 96x96 */}
          <div
            className="space-y-3 rounded-sm border p-4"
            style={{
              backgroundColor: "var(--color-panel)",
              borderColor: "var(--color-border)",
            }}
          >
            <h2 className="text-xs font-bold uppercase tracking-[0.04em]" style={{ color: "var(--color-muted)" }}>
              {t.packTraySection}
            </h2>

            <div className="flex items-center gap-3.5">
              <div
                className="sticker-checkerboard flex shrink-0 items-center justify-center border size-18"
                style={{ borderColor: "var(--color-border-strong)" }}
              >
                {trayIcon ? (
                  <img
                    src={trayIcon.preview_url}
                    alt="Tray Icon 96x96"
                    className="object-contain size-full"
                  />
                ) : (
                  <ImageIcon
                    className="size-6"
                    style={{ color: "var(--color-muted)" }}
                    aria-hidden="true"
                  />
                )}
              </div>

              <div className="flex flex-1 flex-col gap-2">
                <div className="mono-tabular text-xs" style={{ color: "var(--color-muted)" }}>
                  {trayIcon
                    ? `${trayIcon.width}×${trayIcon.height} · ${trayIcon.size_kb.toFixed(1)} / 50 KB`
                    : t.trayNotSet}
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    ref={trayInputRef}
                    type="file"
                    accept=".png,.jpg,.jpeg,.webp,image/*"
                    className="hidden"
                    onChange={(ev) => {
                      const f = ev.target.files?.[0];
                      if (f) void handleTrayUpload(f);
                    }}
                  />
                  <button
                    type="button"
                    disabled={isTrayLoading}
                    onClick={handleTrayFromFirst}
                    className="flex min-h-8.5 items-center gap-1.5 rounded-sm border px-2.5 text-xs font-semibold"
                    style={{
                      backgroundColor: "var(--color-well)",
                      borderColor: "var(--color-border-strong)",
                      color: "var(--color-text)",
                    }}
                  >
                    <span>{t.trayFromFirstBtn}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isTrayLoading}
                    onClick={() => trayInputRef.current?.click()}
                    className="flex min-h-8.5 items-center gap-1.5 rounded-sm border px-2.5 text-xs font-semibold"
                    style={{
                      backgroundColor: "var(--color-well)",
                      borderColor: "var(--color-border)",
                      color: "var(--color-muted)",
                    }}
                  >
                    <Upload className="size-3.5" aria-hidden="true" />
                    <span>{t.trayUploadBtn}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Official WhatsApp Validator Checklist */}
          <div
            className="space-y-3 rounded-sm border p-4"
            style={{
              backgroundColor: "var(--color-panel)",
              borderColor: "var(--color-border)",
            }}
          >
            <h2 className="text-xs font-bold uppercase tracking-[0.04em]" style={{ color: "var(--color-muted)" }}>
              {t.validatorTitle}
            </h2>

            {validation && (
              <div className="space-y-2">
                {validation.checks.map((chk) => (
                  <div
                    key={chk.code}
                    className="flex items-start gap-2.5 rounded-xs border px-2.5 py-2 text-xs"
                    style={{
                      backgroundColor: chk.passed
                        ? "var(--color-well)"
                        : "var(--color-errata-surface)",
                      borderColor: chk.passed
                        ? "var(--color-border)"
                        : "var(--color-errata)",
                    }}
                  >
                    {chk.passed ? (
                      <CheckCircle2
                        className="mt-0.5 shrink-0 size-4"
                        style={{ color: "var(--color-action)" }}
                        aria-hidden="true"
                      />
                    ) : (
                      <XCircle
                        className="mt-0.5 shrink-0 size-4"
                        style={{ color: "var(--color-errata)" }}
                        aria-hidden="true"
                      />
                    )}
                    <div>
                      <div className="font-semibold">{chk.label}</div>
                      <div
                        className="mt-0.5 text-[11px]"
                        style={{
                          color: chk.passed
                            ? "var(--color-muted)"
                            : "var(--color-errata-text)",
                        }}
                      >
                        {chk.detail}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              disabled={!validation?.is_valid || isExporting}
              onClick={handleExportZip}
              className="flex min-h-11.5 w-full items-center justify-center gap-2 rounded-sm px-4 text-sm font-bold"
              style={{
                backgroundColor:
                  !validation?.is_valid || isExporting
                    ? "var(--color-disabled-bg)"
                    : "var(--color-action)",
                color:
                  !validation?.is_valid || isExporting
                    ? "var(--color-disabled-text)"
                    : "var(--color-action-ink)",
              }}
            >
              {isExporting ? (
                <Loader2 className="animate-spin size-4" aria-hidden="true" />
              ) : (
                <Download className="size-4" aria-hidden="true" />
              )}
              <span>{isExporting ? t.exportingPack : t.exportPackCta}</span>
            </button>

            <p className="text-[11px]" style={{ color: "var(--color-muted)" }}>
              {validation?.is_valid ? t.packReadyBanner : t.packNeedFixBanner}
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}

import { useEffect, useMemo, useState } from "react";
import { fetchHealth } from "./api/client";
import { BatchWorkspace } from "./components/BatchWorkspace";
import { Navbar } from "./components/Navbar";
import { PackBuilder } from "./components/PackBuilder";
import { VideoStudio } from "./components/VideoStudio";
import { TRANSLATIONS } from "./i18n/translations";
import type {
  ActiveTab,
  AppLanguage,
  AppTheme,
  HealthResponse,
  MediaUploadItem,
  PackStickerSlot,
  RenderResultItem,
} from "./types/api";

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("single");
  const [language, setLanguage] = useState<AppLanguage>("id");
  const [theme, setTheme] = useState<AppTheme>("dark");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [batchQueue, setBatchQueue] = useState<MediaUploadItem[]>([]);
  const [packSlots, setPackSlots] = useState<PackStickerSlot[]>([]);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  useEffect(() => {
    void fetchHealth()
      .then((res) => setHealth(res))
      .catch(() => {
        setHealth(null);
      });
  }, []);

  const t = TRANSLATIONS[language];

  const packFilenames = useMemo(
    () => new Set(packSlots.map((slot) => slot.image_file)),
    [packSlots]
  );

  const handleAddToPack = (item: RenderResultItem) => {
    if (packSlots.length >= 30) return;
    if (packFilenames.has(item.webp_filename)) return;

    const newSlot: PackStickerSlot = {
      id: `${item.webp_filename}_${Date.now()}`,
      source_name: item.source_name,
      image_file: item.webp_filename,
      webp_url: item.webp_url,
      sound_file: item.has_sound ? item.opus_filename : null,
      opus_url: item.has_sound ? item.opus_url : null,
      webp_size_kb: item.webp_size_kb,
      opus_size_kb: item.opus_size_kb,
      duration: item.webp_duration || item.target_duration,
      emojis: ["😂"],
      accessibility_text: "",
    };
    setPackSlots((prev) => [...prev, newSlot]);
  };

  const handleAddManyToPack = (items: RenderResultItem[]) => {
    setPackSlots((prev) => {
      const existing = new Set(prev.map((s) => s.image_file));
      const next = [...prev];
      for (const item of items) {
        if (next.length >= 30) break;
        if (item.status !== 0 || existing.has(item.webp_filename)) continue;
        existing.add(item.webp_filename);
        next.push({
          id: `${item.webp_filename}_${Math.random().toString(36).slice(2, 7)}`,
          source_name: item.source_name,
          image_file: item.webp_filename,
          webp_url: item.webp_url,
          sound_file: item.has_sound ? item.opus_filename : null,
          opus_url: item.has_sound ? item.opus_url : null,
          webp_size_kb: item.webp_size_kb,
          opus_size_kb: item.opus_size_kb,
          duration: item.webp_duration || item.target_duration,
          emojis: ["😂"],
          accessibility_text: "",
        });
      }
      return next;
    });
    setActiveTab("pack");
  };

  return (
    <div
      className="min-h-screen"
      style={{
        backgroundColor: "var(--color-ground)",
        color: "var(--color-text)",
      }}
    >
      <Navbar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        packCount={packSlots.length}
        batchCount={batchQueue.length}
        language={language}
        onToggleLanguage={() => setLanguage((l) => (l === "id" ? "en" : "id"))}
        theme={theme}
        onToggleTheme={() => setTheme((th) => (th === "dark" ? "light" : "dark"))}
        health={health}
        t={t}
      />

      <main>
        {activeTab === "single" && (
          <VideoStudio
            sessionId={sessionId}
            onSessionReady={setSessionId}
            health={health}
            packFilenames={packFilenames}
            onAddToPack={handleAddToPack}
            onJumpTab={setActiveTab}
            t={t}
          />
        )}

        {activeTab === "batch" && (
          <BatchWorkspace
            sessionId={sessionId}
            onSessionReady={setSessionId}
            queue={batchQueue}
            onChangeQueue={setBatchQueue}
            onAddManyToPack={handleAddManyToPack}
            t={t}
          />
        )}

        {activeTab === "pack" && (
          <PackBuilder
            sessionId={sessionId}
            slots={packSlots}
            onChangeSlots={setPackSlots}
            onJumpSingle={() => setActiveTab("single")}
            t={t}
          />
        )}
      </main>
    </div>
  );
}

export default App;

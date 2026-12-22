import {
  Film,
  Layers,
  Moon,
  Package,
  Sun,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";
import type {
  ActiveTab,
  AppLanguage,
  AppTheme,
  HealthResponse,
} from "../types/api";
import type { TranslationMap } from "../i18n/translations";

interface NavbarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  packCount: number;
  batchCount: number;
  language: AppLanguage;
  onToggleLanguage: () => void;
  theme: AppTheme;
  onToggleTheme: () => void;
  health: HealthResponse | null;
  t: TranslationMap;
}

export function Navbar({
  activeTab,
  onSelectTab,
  packCount,
  batchCount,
  language,
  onToggleLanguage,
  theme,
  onToggleTheme,
  health,
  t,
}: NavbarProps) {
  const ffmpegOk = Boolean(
    health?.ffmpeg_available &&
      health?.ffprobe_available &&
      health?.codecs?.libopus
  );

  const tabs: Array<{
    id: ActiveTab;
    label: string;
    icon: typeof Film;
    badge?: string;
  }> = [
    { id: "single", label: t.tabSingle, icon: Film },
    {
      id: "batch",
      label: t.tabBatch,
      icon: Layers,
      badge: batchCount > 0 ? String(batchCount) : undefined,
    },
    {
      id: "pack",
      label: t.tabPack,
      icon: Package,
      badge: `${String(packCount).padStart(2, "0")}/30`,
    },
  ];

  return (
    <header
      className="w-full border-b-2"
      style={{
        backgroundColor: "var(--color-pine-shell)",
        borderBottomColor: "var(--color-pine-border)",
        color: "var(--color-pine-text)",
      }}
    >
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-x-4 px-4 sm:px-6 lg:min-h-14 lg:flex-nowrap">
        <div className="flex items-center gap-2.5 py-2.5">
          <span
            className="mono-tabular rounded-xs px-1.5 py-0.5 text-xs font-bold tracking-tight"
            style={{
              backgroundColor: "#25d366",
              color: "#091a10",
            }}
          >
            WA·v3
          </span>
          <span className="text-[15px] font-bold tracking-[-0.01em]">
            {t.appName}
          </span>
        </div>

        <div className="flex items-center gap-2 py-2 lg:order-3">
          <div
            className="mono-tabular hidden items-center gap-1.5 rounded-sm border px-2.5 py-1.5 text-xs font-medium lg:flex"
            style={{
              borderColor: "var(--color-pine-border)",
              backgroundColor: "rgba(0, 0, 0, 0.2)",
              color: ffmpegOk ? "#dff9e8" : "#f5b3aa",
            }}
          >
            {ffmpegOk ? (
              <CheckCircle2
                className="shrink-0 text-[#25d366] size-3.5"
                aria-hidden="true"
              />
            ) : (
              <AlertTriangle
                className="shrink-0 text-[#dc3b26] size-3.5"
                aria-hidden="true"
              />
            )}
            <span>{ffmpegOk ? t.ffmpegReady : t.ffmpegMissing}</span>
          </div>

          <button
            type="button"
            onClick={onToggleLanguage}
            className="mono-tabular min-h-9 min-w-13.5 rounded-sm border px-2 text-xs font-semibold transition-colors"
            style={{
              borderColor: "var(--color-pine-border)",
              backgroundColor: "rgba(0, 0, 0, 0.2)",
              color: "var(--color-pine-text)",
            }}
            aria-label="Switch interface language"
          >
            {language === "id" ? "ID / en" : "id / EN"}
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            className="flex min-h-9 items-center gap-1.5 rounded-sm border px-2.5 text-xs font-semibold transition-colors"
            style={{
              borderColor: "var(--color-pine-border)",
              backgroundColor: "rgba(0, 0, 0, 0.2)",
              color: "var(--color-pine-text)",
            }}
          >
            {theme === "dark" ? (
              <Moon className="size-3.5" aria-hidden="true" />
            ) : (
              <Sun className="size-3.5" aria-hidden="true" />
            )}
            <span>{theme === "dark" ? t.themeDark : t.themeLight}</span>
          </button>
        </div>

        <nav
          aria-label="Primary workspace navigation"
          className="grid w-full grid-cols-3 border-t lg:order-2 lg:flex lg:w-auto lg:items-stretch lg:gap-1 lg:border-t-0"
          style={{ borderTopColor: "var(--color-pine-border)" }}
        >
          {tabs.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={isActive ? "page" : undefined}
                className="flex min-h-11 items-center justify-center gap-1.5 whitespace-nowrap border-b-[3px] px-2 text-xs font-semibold transition-colors sm:gap-2 sm:px-4 sm:text-[13px] lg:min-h-13.5"
                style={{
                  backgroundColor: isActive
                    ? "var(--color-pine-shell-active)"
                    : "transparent",
                  color: isActive
                    ? "var(--color-pine-text)"
                    : "var(--color-pine-muted)",
                  borderBottomColor: isActive ? "#25d366" : "transparent",
                  transitionDuration: "140ms",
                }}
              >
                <Icon className="shrink-0 size-3.5 sm:size-4" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
                {item.badge && (
                  <span
                    className="mono-tabular hidden rounded-xs px-1.5 py-0.5 text-[11px] font-semibold sm:inline"
                    style={{
                      backgroundColor: "var(--color-pine-border)",
                      color: "var(--color-pine-text)",
                    }}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
}

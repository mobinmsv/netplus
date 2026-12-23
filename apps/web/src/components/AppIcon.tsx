import * as React from "react";
import {
  Box,
  Calculator,
  Code2,
  FileText,
  FolderOpen,
  Globe2,
  Keyboard,
  Laptop,
  MessageCircle,
  MonitorSmartphone,
  Palette,
  PlayCircle,
  Settings,
  SquareTerminal,
  Table2,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@netplus/ui";
import { normalizeAppIcon } from "../lib/appIcon";

const PALETTE = ["text-brand", "text-primary", "text-warning", "text-success", "text-destructive"] as const;

function paletteFor(category: string): (typeof PALETTE)[number] {
  const index = [...category].reduce((sum, char) => sum + char.charCodeAt(0), 0) % PALETTE.length;
  return PALETTE[index]!;
}

/** Recognizable glyph fallbacks for common Windows apps when no icon bitmap exists. */
const GLYPHS: Array<{ pattern: RegExp; icon: LucideIcon }> = [
  { pattern: /chrome|firefox|edge|browser|مرورگر|اینترنت/i, icon: Globe2 },
  { pattern: /powershell|cmd|terminal|console|shell|ترمینال|خط فرمان/i, icon: SquareTerminal },
  { pattern: /charmap|character map|کاراکتر/i, icon: Keyboard },
  { pattern: /notepad|wordpad|word|writer|متن|دفترچه|یادداشت/i, icon: FileText },
  { pattern: /excel|spreadsheet|اکسل|صفحه.?گسترده/i, icon: Table2 },
  { pattern: /calculator|calc|ماشین.?حساب/i, icon: Calculator },
  { pattern: /explorer|file manager|files|folder|پوشه|فایل|کاوش/i, icon: FolderOpen },
  { pattern: /paint|photo|image|نقاشی|عکس|تصویر/i, icon: Palette },
  { pattern: /telegram|whatsapp|slack|teams|chat|پیام|چت/i, icon: MessageCircle },
  { pattern: /vlc|player|media|music|video|رسانه|پخش/i, icon: PlayCircle },
  { pattern: /vscode|code|studio|editor|برنامه.?نویس/i, icon: Code2 },
  { pattern: /cad|sketch|autocad|سه.?بعدی/i, icon: Box },
  { pattern: /remote|rdp|vnc|راه.?دور/i, icon: MonitorSmartphone },
  { pattern: /setting|control|تنظیمات|کنترل/i, icon: Settings },
];

function glyphFor(name: string, category: string): LucideIcon | null {
  const haystack = `${name} ${category}`;
  return GLYPHS.find((glyph) => glyph.pattern.test(haystack))?.icon ?? null;
}

export function AppIcon({
  icon,
  name,
  kind,
  category = "",
  size = "md",
  className,
}: {
  icon?: string | null;
  name: string;
  kind?: string;
  category?: string;
  size?: "sm" | "md" | "lg" | "xl";
  className?: string;
}) {
  const src = normalizeAppIcon(icon);
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => setFailed(false), [src]);

  const showImage = Boolean(src) && !failed;
  const initial = [...(name.trim() || "N")][0] ?? "N";
  const sizeClass =
    size === "sm" ? "size-8 text-sm" : size === "xl" ? "size-14 text-2xl" : size === "lg" ? "size-11 text-lg" : "size-10 text-base";
  const glyphSize = size === "sm" ? "size-4" : size === "xl" ? "size-7" : "size-5";
  const Glyph = kind === "desktop" ? Laptop : glyphFor(name, category);

  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center overflow-hidden rounded-control border-line border-border bg-secondary/70 font-semibold",
        sizeClass,
        showImage ? "bg-background" : paletteFor(category || name),
        className,
      )}
      aria-hidden="true"
      title={name}
    >
      {showImage ? (
        <img
          src={src!}
          alt=""
          className="size-full object-contain p-0.5"
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : Glyph ? (
        <Glyph className={glyphSize} />
      ) : (
        initial
      )}
    </span>
  );
}

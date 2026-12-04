import * as React from "react";
import { Laptop } from "lucide-react";
import { cn } from "@netplus/ui";
import { normalizeAppIcon } from "../lib/appIcon";

const PALETTE = ["text-brand", "text-primary", "text-warning", "text-success", "text-destructive"] as const;

function paletteFor(category: string): (typeof PALETTE)[number] {
  const index = [...category].reduce((sum, char) => sum + char.charCodeAt(0), 0) % PALETTE.length;
  return PALETTE[index]!;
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

  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center overflow-hidden rounded-control border-line border-border bg-secondary/70 font-semibold",
        sizeClass,
        showImage ? "bg-background" : paletteFor(category),
        className,
      )}
      aria-hidden="true"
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
      ) : kind === "desktop" ? (
        <Laptop className={glyphSize} />
      ) : (
        initial
      )}
    </span>
  );
}

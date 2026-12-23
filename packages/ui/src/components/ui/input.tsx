import * as React from "react";
import { cn } from "@ui/lib/utils";

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  /** Content rendered at the inline-start edge (e.g. a country code). */
  startAddon?: React.ReactNode;
  /** Content rendered at the inline-end edge (e.g. a unit or icon). */
  endAddon?: React.ReactNode;
  /** Optional error message; renders below and sets aria-invalid. */
  error?: string;
}

/**
 * ورودی متن. Persian text is RTL by default; pass `dir="ltr"` for phone
 * numbers, emails and codes so digits keep their natural order.
 */
export function Input({ className, type, startAddon, endAddon, error, id, dir, ...props }: InputProps) {
  const grouped = Boolean(startAddon || endAddon);
  const input = (
    <input
      id={id}
      type={type}
      dir={grouped ? undefined : dir}
      aria-invalid={error ? true : undefined}
      className={cn(
        "flex w-full min-w-0 text-base text-foreground placeholder:text-muted-foreground/80",
        "disabled:cursor-not-allowed disabled:opacity-50",
        grouped
          ? "h-full bg-transparent px-0 outline-none"
          : cn(
              "h-11 rounded-field border-line-field border-input bg-field px-3.5 shadow-field transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:border-transparent",
              "aria-invalid:border-destructive/60",
            ),
        className,
      )}
      {...props}
    />
  );

  if (!grouped) return withError(input, error);

  // The whole group takes the direction, so a `dir="ltr"` phone field puts «+98» on the left.
  return withError(
    <div
      dir={dir}
      className={cn(
        "flex h-11 w-full items-center gap-2 rounded-field border-line-field border-input bg-field shadow-field px-3.5 text-base transition-colors",
        "focus-within:border-transparent focus-within:ring-2 focus-within:ring-ring/60",
        error && "border-destructive/60",
      )}
    >
      {startAddon && <span className="shrink-0 text-muted-foreground">{startAddon}</span>}
      {input}
      {endAddon && <span className="shrink-0 text-muted-foreground">{endAddon}</span>}
    </div>,
    error,
  );
}

function withError(node: React.ReactNode, error?: string) {
  if (!error) return node;
  return (
    <div className="space-y-1.5">
      {node}
      <p className="text-xs text-destructive">{error}</p>
    </div>
  );
}

export function Label({ className, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn("text-sm font-semibold text-foreground/90", className)} {...props} />;
}

/** Stacks a Label above a control with consistent spacing. */
export function Field({
  label,
  htmlFor,
  hint,
  className,
  children,
}: {
  label: React.ReactNode;
  htmlFor?: string;
  hint?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  const hintId = hint && htmlFor ? `${htmlFor}-hint` : undefined;
  const child = React.isValidElement(children) ? (children as React.ReactElement<{ "aria-describedby"?: string }>) : null;
  const described = hintId && child
    ? React.cloneElement(child, {
        "aria-describedby": [child.props["aria-describedby"], hintId].filter(Boolean).join(" ") || undefined,
      })
    : children;
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {described}
      {hint && <p id={hintId} className="text-xs leading-6 text-muted-foreground">{hint}</p>}
    </div>
  );
}

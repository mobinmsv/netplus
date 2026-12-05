"use client";

import * as React from "react";
import { AlertCircle, Check, Info, X } from "lucide-react";
import { cn, fa } from "@ui/lib/utils";

export type Toast = {
  id: number;
  title: React.ReactNode;
  description?: React.ReactNode;
  variant?: "default" | "success" | "error";
  action?: { label: string; onClick: () => void };
  duration?: number;
};

type Ctx = { toast: (t: Omit<Toast, "id">) => number; dismiss: (id: number) => void; dismissAll: () => void };
const ToastCtx = React.createContext<Ctx | null>(null);

export interface ToastProviderProps {
  children: React.ReactNode;
  /** Visible at once; older ones are dropped. */
  max?: number;
  position?: "bottom-start" | "bottom-end" | "top-start" | "top-end";
}

/** Wrap your app once; then call `useToast().toast({...})` anywhere. Newest toast is nearest the edge; older ones stack behind. */
export function ToastProvider({ children, max = 3, position = "bottom-start" }: ToastProviderProps) {
  const [items, setItems] = React.useState<Toast[]>([]);
  const timers = React.useRef(new Map<number, number>());

  const dismiss = React.useCallback((id: number) => {
    setItems((list) => list.filter((toast) => toast.id !== id));
    window.clearTimeout(timers.current.get(id));
    timers.current.delete(id);
  }, []);
  const dismissAll = React.useCallback(() => {
    setItems([]);
    timers.current.forEach((timer) => window.clearTimeout(timer));
    timers.current.clear();
  }, []);
  const toast = React.useCallback((t: Omit<Toast, "id">) => {
    const id = Date.now() + Math.random();
    setItems((list) => [...list, { id, ...t }].slice(-max));
    timers.current.set(id, window.setTimeout(() => dismiss(id), t.duration ?? 4000));
    return id;
  }, [dismiss, max]);

  const pos = { "bottom-start": "bottom-4 start-4", "bottom-end": "bottom-4 end-4", "top-start": "top-4 start-4", "top-end": "top-4 end-4" }[position];
  const fromTop = position.startsWith("top");

  return (
    <ToastCtx.Provider value={{ toast, dismiss, dismissAll }}>
      {children}
      <div
        aria-live="polite"
        aria-relevant="additions text"
        className={cn("pointer-events-none fixed z-[120] flex w-[min(360px,calc(100vw-2rem))] flex-col gap-2", pos, fromTop ? "" : "flex-col-reverse")}
      >
        {items.map((item) => <ToastCard key={item.id} toast={item} onClose={() => dismiss(item.id)} />)}
        {items.length > 1 && (
          <button type="button" onClick={dismissAll} className="pointer-events-auto min-h-8 self-end rounded-md px-2 text-[11px] text-muted-foreground hover:text-foreground">
            بستن همه ({fa(items.length)})
          </button>
        )}
      </div>
    </ToastCtx.Provider>
  );
}

export function useToast() {
  const ctx = React.useContext(ToastCtx);
  if (!ctx) throw new Error("useToast باید داخل <ToastProvider> استفاده شود.");
  return ctx;
}

const icons = { default: Info, success: Check, error: AlertCircle };

/** اعلان. The card itself; rendered by the provider. The provider owns the live region. */
export function ToastCard({ toast, onClose, className }: { toast: Omit<Toast, "id">; onClose?: () => void; className?: string }) {
  const Icon = icons[toast.variant ?? "default"];
  return (
    <div
      className={cn(
        "pointer-events-auto flex items-start gap-3 rounded-overlay border-line border-border bg-popover px-3.5 py-3 text-popover-foreground shadow-overlay [backdrop-filter:var(--surface-filter)]",
        "animate-slide-in",
        className,
      )}
    >
      <span aria-hidden="true" className={cn("mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full", toast.variant === "error" ? "bg-destructive text-destructive-foreground" : "bg-foreground text-background")}>
        <Icon className="size-3" />
      </span>
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium leading-5">{toast.title}</p>
        {toast.description && <p className="text-xs text-muted-foreground">{toast.description}</p>}
      </div>
      {toast.action && (
        <button type="button" onClick={() => { toast.action?.onClick(); onClose?.(); }} className="min-h-8 cursor-pointer rounded-md border border-border px-2 text-xs transition-colors hover:bg-accent">
          {toast.action.label}
        </button>
      )}
      {onClose && (
        <button type="button" aria-label="بستن" onClick={onClose} className="-me-1 grid size-8 cursor-pointer place-items-center rounded-md text-muted-foreground hover:text-foreground">
          <X className="size-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

"use client";

import * as React from "react";
import { cn } from "@ui/lib/utils";
import { eventInside, FloatPortal, useFloat } from "@ui/lib/float";

export type MenuItem =
  | {
      type?: "item";
      label: React.ReactNode;
      icon?: React.ComponentType<{ className?: string }>;
      shortcut?: string;
      danger?: boolean;
      disabled?: boolean;
      onSelect?: () => void;
    }
  | { type: "separator" }
  | { type: "label"; label: React.ReactNode };

export interface DropdownMenuProps {
  trigger: React.ReactNode;
  items: MenuItem[];
  align?: "start" | "end";
  className?: string;
  /** Accessible name for the menu panel, e.g. «حساب کاربری». */
  menuLabel?: string;
}

type TriggerProps = {
  "aria-haspopup"?: "menu";
  "aria-expanded"?: boolean;
  onClick?: React.MouseEventHandler<HTMLElement>;
};

/**
 * منوی کشویی. Opens below the trigger aligned to the inline-start; closes on
 * outside click, Escape and Tab; arrow keys move between items and focus
 * returns to the trigger when the menu is dismissed with the keyboard.
 */
export function DropdownMenu({
  trigger,
  items,
  align = "start",
  className,
  menuLabel = "منو",
}: DropdownMenuProps) {
  const [open, setOpen] = React.useState(false);
  const root = React.useRef<HTMLDivElement>(null);
  const { mounted, style, theme, panel, update } = useFloat(open, root, { align });

  const restoreTriggerFocus = React.useCallback(() => {
    root.current?.querySelector<HTMLElement>('[aria-haspopup="menu"]')?.focus({ preventScroll: true });
  }, []);

  React.useEffect(() => {
    if (!open) return;
    const onDoc = (event: MouseEvent) => {
      if (!eventInside(event, root.current, panel.current)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        restoreTriggerFocus();
      } else if (event.key === "Tab") {
        // Let focus leave the menu naturally; close it so it is not left floating.
        setOpen(false);
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const elements = Array.from(
          panel.current?.querySelectorAll<HTMLElement>("[role=menuitem]:not([disabled])") ?? [],
        );
        const index = elements.indexOf(document.activeElement as HTMLElement);
        elements[(index + (event.key === "ArrowDown" ? 1 : -1) + elements.length) % elements.length]?.focus();
      }
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    const focusFrame = requestAnimationFrame(() => {
      panel.current?.querySelector<HTMLElement>("[role=menuitem]:not([disabled])")?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(focusFrame);
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, panel, restoreTriggerFocus]);

  const toggle = React.useCallback(() => {
    if (!open) update();
    setOpen((current) => !current);
  }, [open, update]);

  const triggerElement = React.isValidElement(trigger)
    ? React.cloneElement(trigger as React.ReactElement<TriggerProps>, {
        "aria-haspopup": "menu",
        "aria-expanded": open,
        onClick: (event: React.MouseEvent<HTMLElement>) => {
          (trigger.props as TriggerProps).onClick?.(event);
          if (!event.defaultPrevented) toggle();
        },
      })
    : (
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={toggle}
          className="inline-flex cursor-pointer"
        >
          {trigger}
        </button>
      );

  return (
    <div ref={root} className={cn("inline-block", className)}>
      {triggerElement}
      <FloatPortal
        open={open}
        mounted={mounted}
        style={style}
        theme={theme}
        panelRef={panel}
        role="menu"
        aria-label={menuLabel}
        className={cn(
          "fixed z-50 min-w-44 rounded-overlay border-line border-border bg-popover p-1 text-sm text-popover-foreground shadow-overlay [backdrop-filter:var(--surface-filter)]",
          "animate-fade-up [animation-duration:150ms]",
        )}
      >
        {items.map((item, index) => {
          if (item.type === "separator")
            return <hr key={index} className="my-1 border-border" />;
          if (item.type === "label")
            return (
              <p
                key={index}
                className="px-2 py-1 text-[11px] text-muted-foreground"
              >
                {item.label}
              </p>
            );
          return (
            <button
              key={index}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                item.onSelect?.();
                setOpen(false);
              }}
              className={cn(
                "flex w-full cursor-pointer items-center justify-between gap-6 rounded-md px-2 py-1.5 text-start outline-none transition-colors",
                "hover:bg-accent focus:bg-accent disabled:cursor-not-allowed disabled:opacity-50",
                item.danger ? "text-destructive" : "text-foreground/90",
              )}
            >
              <span className="flex items-center gap-2">
                {item.icon && <item.icon className="size-4" />}
                {item.label}
              </span>
              {item.shortcut && (
                <kbd className="text-[10px] text-muted-foreground">
                  {item.shortcut}
                </kbd>
              )}
            </button>
          );
        })}
      </FloatPortal>
    </div>
  );
}

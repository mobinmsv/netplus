"use client";

import * as React from "react";
import { ChevronDown } from "lucide-react";
import { cn, fa } from "@ui/lib/utils";

export interface SidebarItemProps {
  icon?: React.ComponentType<{ className?: string }>;
  label: React.ReactNode;
  href?: string;
  active?: boolean;
  badge?: number | string;
  onClick?: React.MouseEventHandler<HTMLAnchorElement>;
}

export function SidebarItem({ icon: Icon, label, href = "#", active, badge, onClick }: SidebarItemProps) {
  return (
    <a
      href={href}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-center gap-2 rounded-md px-2.5 py-2 text-sm transition-colors",
        active ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
      )}
    >
      <span className="flex min-w-0 items-center gap-2.5">
        {Icon && <Icon className="size-4 shrink-0" />}
        <span className="truncate">{label}</span>
        {badge !== undefined && (
          <span className="shrink-0 rounded-full bg-foreground px-1.5 text-[10px] font-semibold leading-4 text-background">
            {typeof badge === "number" ? fa(badge) : badge}
          </span>
        )}
      </span>
    </a>
  );
}

export function SidebarGroup({ title, collapsible, defaultOpen = true, children }: { title?: React.ReactNode; collapsible?: boolean; defaultOpen?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(defaultOpen);
  const contentId = React.useId();
  return (
    <div className="space-y-0.5">
      {title && (collapsible ? (
        <button
          type="button"
          onClick={() => setOpen((current) => !current)}
          aria-expanded={open}
          aria-controls={contentId}
          className="flex w-full cursor-pointer items-center justify-between px-2.5 pb-1 pt-3 text-[11px] font-medium text-muted-foreground hover:text-foreground"
        >
          {title}
          <ChevronDown className={cn("size-3 transition-transform", !open && "rotate-90")} aria-hidden="true" />
        </button>
      ) : (
        <p className="px-2.5 pb-1 pt-3 text-[11px] font-medium text-muted-foreground">{title}</p>
      ))}
      <div id={contentId} hidden={!open}>{open && children}</div>
    </div>
  );
}

/** نوار کناری. A navigation column that sits at the inline-start (right in RTL). */
export function Sidebar({ header, footer, className, children, navLabel }: { header?: React.ReactNode; footer?: React.ReactNode; className?: string; children: React.ReactNode; navLabel?: string }) {
  return (
    <aside className={cn("flex w-60 flex-col rounded-xl border border-border bg-card p-2", className)}>
      {header && <div className="border-b border-border px-2.5 pb-3 pt-1">{header}</div>}
      <nav aria-label={navLabel} className="flex-1 space-y-0.5 py-1">{children}</nav>
      {footer && <div className="border-t border-border px-2.5 pt-3">{footer}</div>}
    </aside>
  );
}

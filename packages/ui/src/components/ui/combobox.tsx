"use client";

import * as React from "react";
import { Check, ChevronsUpDown, Search, X } from "lucide-react";
import { cn } from "@ui/lib/utils";

export interface ComboboxOption {
  value: string;
  label: string;
  description?: string;
  /** Extra search terms (for example username or email). */
  keywords?: string;
  disabled?: boolean;
}

export interface ComboboxProps {
  id?: string;
  name?: string;
  value: string;
  onChange: (value: string) => void;
  options: ComboboxOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyLabel?: string;
  disabled?: boolean;
  className?: string;
  clearable?: boolean;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
}

/**
 * جست‌وجوپذیر. A WAI-ARIA combobox for dynamic/large option sets: focus opens
 * the list, typing filters it, ArrowUp/ArrowDown move the active option, Enter
 * selects and Escape closes. Small fixed enums keep the native Select.
 */
export function Combobox({
  id,
  name,
  value,
  onChange,
  options,
  placeholder = "انتخاب کنید…",
  searchPlaceholder = "جست‌وجو…",
  emptyLabel = "موردی یافت نشد",
  disabled,
  className,
  clearable,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
}: ComboboxProps) {
  const generatedId = React.useId();
  const inputId = id ?? generatedId;
  const listboxId = `${inputId}-listbox`;
  const wrapperRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [activeIndex, setActiveIndex] = React.useState(-1);

  const selected = React.useMemo(
    () => options.find((option) => option.value === value) ?? null,
    [options, value],
  );

  const filtered = React.useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return options;
    return options.filter((option) =>
      `${option.label} ${option.description ?? ""} ${option.keywords ?? ""}`.toLowerCase().includes(needle),
    );
  }, [options, query]);

  const firstEnabled = React.useCallback(
    (list: ComboboxOption[]) => list.findIndex((option) => !option.disabled),
    [],
  );

  const close = React.useCallback(() => {
    setOpen(false);
    setQuery("");
    setActiveIndex(-1);
  }, []);

  const openList = React.useCallback(
    (initialQuery = "") => {
      if (disabled) return;
      setQuery(initialQuery);
      setOpen(true);
      const needle = initialQuery.trim().toLowerCase();
      const list = needle
        ? options.filter((option) =>
            `${option.label} ${option.description ?? ""} ${option.keywords ?? ""}`
              .toLowerCase()
              .includes(needle),
          )
        : options;
      const selectedIndex = list.findIndex((option) => option.value === value && !option.disabled);
      setActiveIndex(selectedIndex >= 0 ? selectedIndex : firstEnabled(list));
    },
    [disabled, firstEnabled, options, value],
  );

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) close();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open, close]);

  React.useEffect(() => {
    if (disabled && open) close();
  }, [disabled, open, close]);

  const move = (delta: number) => {
    if (!filtered.length) {
      setActiveIndex(-1);
      return;
    }
    let next = activeIndex;
    for (let step = 0; step < filtered.length; step += 1) {
      next = (next + delta + filtered.length) % filtered.length;
      if (!filtered[next]!.disabled) {
        setActiveIndex(next);
        return;
      }
    }
  };

  const choose = (option: ComboboxOption | undefined) => {
    if (!option || option.disabled) return;
    onChange(option.value);
    close();
    inputRef.current?.focus();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) openList();
      else move(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) openList();
      else move(-1);
    } else if (event.key === "Enter") {
      if (open) {
        event.preventDefault();
        choose(filtered[activeIndex]);
      } else {
        event.preventDefault();
        openList();
      }
    } else if (event.key === "Escape") {
      if (open) {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    } else if (event.key === "Tab") {
      if (open) close();
    }
  };

  const activeOption = open ? filtered[activeIndex] : undefined;
  const activeOptionId =
    activeOption && activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined;
  const showClear = clearable && Boolean(value) && !disabled;

  return (
    <div ref={wrapperRef} className={cn("relative", className)}>
      <Search
        className="pointer-events-none absolute start-3 top-1/2 z-[1] size-3.5 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <input
        ref={inputRef}
        id={inputId}
        name={name}
        type="text"
        role="combobox"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        aria-invalid={ariaInvalid || undefined}
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={activeOptionId}
        aria-haspopup="listbox"
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        placeholder={open ? searchPlaceholder : selected?.label || placeholder}
        value={open ? query : selected?.label ?? ""}
        onChange={(event) => {
          const next = event.target.value;
          setQuery(next);
          if (!open) setOpen(true);
          const needle = next.trim().toLowerCase();
          const list = !needle
            ? options
            : options.filter((option) =>
                `${option.label} ${option.description ?? ""} ${option.keywords ?? ""}`
                  .toLowerCase()
                  .includes(needle),
              );
          setActiveIndex(firstEnabled(list));
        }}
        onFocus={() => {
          if (!open) openList();
        }}
        onClick={() => {
          if (!open) openList();
        }}
        onKeyDown={onKeyDown}
        className={cn(
          "h-10 w-full rounded-field border-line-field border-input bg-field ps-9 text-sm text-foreground shadow-field transition-colors",
          "placeholder:text-muted-foreground",
          showClear ? "pe-16" : "pe-9",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:border-transparent",
          "disabled:cursor-not-allowed disabled:opacity-50",
          ariaInvalid && "border-destructive/60",
        )}
      />
      {showClear && (
        <button
          type="button"
          aria-label="پاک کردن انتخاب"
          className="absolute end-8 top-1/2 grid size-6 -translate-y-1/2 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            onChange("");
            close();
            inputRef.current?.focus();
          }}
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      )}
      <ChevronsUpDown
        className="pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      {open && (
        <div className="absolute inset-x-0 top-full z-50 mt-1 overflow-hidden rounded-surface border border-border bg-popover text-popover-foreground shadow-overlay">
          {filtered.length === 0 ? (
            <p className="px-3 py-4 text-center text-xs text-muted-foreground">{emptyLabel}</p>
          ) : (
            <ul
              id={listboxId}
              role="listbox"
              aria-label={ariaLabelledBy ? undefined : ariaLabel ?? placeholder}
              aria-labelledby={ariaLabelledBy}
              className="scrollbar-thin max-h-64 overflow-y-auto p-1"
            >
              {filtered.map((option, index) => {
                const isSelected = option.value === value;
                const isActive = index === activeIndex;
                return (
                  <li
                    key={option.value}
                    id={`${listboxId}-opt-${index}`}
                    role="option"
                    aria-selected={isSelected}
                    aria-disabled={option.disabled || undefined}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => {
                      if (!option.disabled) setActiveIndex(index);
                    }}
                    onClick={() => choose(option)}
                    className={cn(
                      "flex cursor-pointer items-center gap-2 rounded-control px-2.5 py-2 text-sm",
                      isActive && "bg-accent text-accent-foreground",
                      option.disabled && "cursor-not-allowed opacity-50",
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{option.label}</span>
                      {option.description && (
                        <span className="block truncate text-[11px] text-muted-foreground">{option.description}</span>
                      )}
                    </span>
                    {isSelected && <Check className="size-4 shrink-0 text-brand" aria-hidden="true" />}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

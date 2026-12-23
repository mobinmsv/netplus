import * as React from "react";
import { ImageUp, Trash2, Upload } from "lucide-react";
import { Button, Field } from "@netplus/ui";

const ACCEPTED_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
const DEFAULT_MAX_BYTES = 1024 * 1024;

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("خواندن فایل تصویر ناموفق بود"));
    reader.readAsDataURL(file);
  });
}

function normalizedType(file: File): string {
  if (file.type) return file.type.toLowerCase();
  const name = file.name.toLowerCase();
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
  if (name.endsWith(".webp")) return "image/webp";
  return "";
}

/**
 * File-backed image control. It never asks an administrator to paste a URL or
 * base64 by hand: the selected PNG/JPEG/WebP is validated, previewed and
 * converted to an inert data URL for the existing settings fields.
 */
export function ImageUploadField({
  id,
  label,
  hint,
  value,
  onChange,
  disabled = false,
  maxBytes = DEFAULT_MAX_BYTES,
  previewAlt = "پیش‌نمایش تصویر",
}: {
  id: string;
  label: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  maxBytes?: number;
  previewAlt?: string;
}) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [reading, setReading] = React.useState(false);

  const selectFile = async (file: File | undefined) => {
    setError(null);
    if (!file) return;
    const type = normalizedType(file);
    if (!(ACCEPTED_TYPES as readonly string[]).includes(type)) {
      setError("فقط تصویر PNG، JPEG یا WebP پذیرفته می‌شود.");
      return;
    }
    if (file.size <= 0) {
      setError("فایل تصویر خالی است.");
      return;
    }
    if (file.size > maxBytes) {
      setError(`حجم تصویر نباید بیشتر از ${Math.round(maxBytes / 1024)} کیلوبایت باشد.`);
      return;
    }
    setReading(true);
    try {
      const dataUrl = await readAsDataUrl(file);
      if (!dataUrl.startsWith(`data:${type};base64,`)) {
        setError("خواندن فایل تصویر ناموفق بود.");
        return;
      }
      onChange(dataUrl);
      setFileName(file.name.slice(0, 120));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "خواندن فایل تصویر ناموفق بود");
    } finally {
      setReading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <Field label={label} htmlFor={id} hint={hint}>
      <div className="space-y-2">
        {value ? (
          <div className="flex flex-wrap items-center gap-3 rounded-control border border-border bg-muted/30 p-2.5">
            <span className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-control border border-border bg-background">
              <img src={value} alt={previewAlt} className="size-full object-contain p-1" />
            </span>
            <span className="min-w-0 flex-1 text-xs leading-5 text-muted-foreground">
              {fileName ? (
                <span className="block truncate font-medium text-foreground" dir="auto">{fileName}</span>
              ) : (
                <span className="block">تصویر فعلی</span>
              )}
              آماده‌ی نمایش در صفحه‌های عمومی و مدیریتی
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled || reading}
                onClick={() => inputRef.current?.click()}
              >
                <Upload className="size-4" aria-hidden="true" /> تغییر فایل
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={disabled || reading}
                onClick={() => {
                  setFileName(null);
                  setError(null);
                  onChange("");
                  if (inputRef.current) inputRef.current.value = "";
                }}
              >
                <Trash2 className="size-4" aria-hidden="true" /> حذف
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3 rounded-control border border-dashed border-border bg-muted/20 p-3">
            <span className="grid size-12 shrink-0 place-items-center rounded-control border border-border bg-background text-muted-foreground">
              <ImageUp className="size-5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">فایل تصویر را انتخاب کنید</p>
              <p className="text-xs leading-5 text-muted-foreground">PNG، JPEG یا WebP تا {Math.round(maxBytes / 1024)} کیلوبایت</p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled || reading}
              onClick={() => inputRef.current?.click()}
            >
              {reading ? <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" /> : <Upload className="size-4" aria-hidden="true" />}
              انتخاب فایل
            </Button>
          </div>
        )}
        <input
          ref={inputRef}
          id={id}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="sr-only"
          disabled={disabled || reading}
          aria-label={label}
          onChange={(event) => void selectFile(event.target.files?.[0])}
        />
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </div>
    </Field>
  );
}

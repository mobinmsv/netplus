import * as React from "react";
import {
  AppWindow,
  Clipboard,
  Expand,
  Files,
  Grid2X2,
  Keyboard,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  PanelLeft,
  PanelRight,
  Power,
  X,
} from "lucide-react";
import { Separator, cn } from "@netplus/ui";
import type { RemoteWindowState } from "@netplus/shared";
import { formatBytes } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { AppIcon } from "./AppIcon";
import { DesktopFileExplorer } from "./DesktopFileExplorer";
import { useBranding } from "./BrandingFooter";

export type RemoteAppWindowMode = "normal" | "maximized" | "snapped-left" | "snapped-right";

export interface DesktopApp {
  id: string;
  name: string;
  icon: string;
  category: string;
  kind: string;
}

export interface RemoteAppMetrics {
  fps: number;
  latency: number | null;
  bandwidth: number;
  codec?: "jpeg" | "webp" | "h264" | null;
}

interface RemoteAppDesktopProps {
  appId: string;
  appName: string;
  appCategory?: string;
  appIcon?: string | null;
  connected: boolean;
  statusLabel: string;
  statusTone: "ok" | "warn" | "danger";
  metrics: RemoteAppMetrics;
  quality: string;
  qualityOptions: { value: string; label: string }[];
  onQualityChange: (quality: string) => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onBackToPortal: () => void;
  onOpenClipboard: () => void;
  onOpenFiles: () => void;
  keyboardOpen: boolean;
  onToggleKeyboard: () => void;
  onExit: () => void;
  /** Actual dimensions of the last captured frame, in physical pixels. */
  frame: { width: number; height: number };
  /** Capture scale applied by the quality preset (0.25–1); frame pixels = window pixels × scale. */
  captureScale: number;
  /** Request a resize of the remote application window. Width/height are physical pixels. */
  onRemoteResize: (width: number, height: number) => void;
  /** Real Windows apps already expose their own min/max/close controls in the frame. */
  nativeWindowControls?: boolean;
  /** Assigned applications shown on the Windows 10-style desktop. */
  desktopApps?: DesktopApp[];
  /** Switch the single session to another assigned app (no multi-window). */
  onLaunchApp?: (appId: string) => void;
  /** Native window state reported by the host agent. */
  remoteWindowState?: RemoteWindowState | null;
  /** Send a native window control action to the host. */
  onWindowAction?: (action: "minimize" | "maximize" | "restore" | "close") => void;
  /** False while the first captured frame is still black/loading. */
  firstFrameReady?: boolean;
  children: React.ReactNode;
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface StoredWindow {
  mode?: RemoteAppWindowMode;
  rect?: Partial<Rect>;
  normalRect?: Partial<Rect>;
}

type ResizeDirection = "n" | "s" | "e" | "w" | "nw" | "ne" | "sw" | "se";
type SnapTarget = "maximized" | "snapped-left" | "snapped-right";

const TITLEBAR_HEIGHT = 36;
const FRAME_BORDER = 1;
/**
 * Clear window frame around the remote pixels. Resize handles live in this
 * frame, so they can never intercept pointer input aimed at the remote edges.
 * The CSS `.remoteapp-content` margin must match this value.
 */
const CONTENT_FRAME = 8;
const TASKBAR_HEIGHT = 48;
const MIN_WIDTH = 360;
const MIN_HEIGHT = 300;
const SNAP_EDGE = 22;
const REMOTE_TOLERANCE = 8;
const RESIZE_GRACE_MS = 2_500;
// Automatic fit-to-frame only runs on initial launch, before the user has
// adjusted the window, and is skipped while a resize is in flight. This keeps
// fixed-size applications free of letterboxing without ever fighting a
// user-chosen window size.
const AUTO_FIT_TO_FRAME = true;

const COPY = {
  fa: {
    desktopName: "دسکتاپ برنامه",
    assignedOnly: "فقط برنامه‌ی تخصیص‌یافته",
    startMenu: "منوی برنامه‌ها",
    apps: "برنامه‌ها",
    currentApp: "برنامه‌ی در حال اجرا",
    portal: "پرتال برنامه‌ها",
    portalHint: "برای برنامه‌ی دیگر، از پرتال اجرا کنید",
    oneAppNote: "در این نسخه هر نشست فقط یک برنامه‌ی منتشرشده را نمایش می‌دهد. چند پنجره‌ی هم‌زمان در یک نشست پشتیبانی نمی‌شود.",
    quality: "کیفیت تصویر",
    endSession: "پایان نشست",
    fullscreen: "تمام‌صفحه",
    exitFullscreen: "خروج از تمام‌صفحه",
    clipboard: "کلیپ‌بورد",
    files: "انتقال فایل",
    keyboard: "صفحه‌کلید",
    minimize: "کوچک کردن پنجره",
    maximize: "بزرگ کردن پنجره",
    restore: "بازگردانی اندازه‌ی پنجره",
    close: "بستن برنامه و پایان نشست",
    snapMenu: "چیدمان پنجره",
    snapLeft: "نیمه‌ی چپ",
    snapRight: "نیمه‌ی راست",
    snapMax: "تمام‌صفحه",
    windowLabel: "پنجره‌ی برنامه",
    titlebar: "نوار عنوان پنجره",
    titlebarHint: "برای جابه‌جایی بکشید؛ با دوبار کلیک بزرگ یا بازگردانی می‌شود. با کلیدهای جهت جابه‌جا کنید.",
    resize: (direction: string) => `تغییر اندازه از لبه‌ی ${direction}`,
    dirs: { n: "بالا", s: "پایین", e: "راست", w: "چپ", nw: "بالا-چپ", ne: "بالا-راست", sw: "پایین-چپ", se: "پایین-راست" },
    fixedSize: "اندازه‌ی ثابت",
    fixedSizeHint: "این برنامه اندازه‌ی پنجره را نمی‌پذیرد؛ قالب به اندازه‌ی واقعی تصویر هماهنگ شد.",
    sizing: "هماهنگ‌سازی اندازه…",
    windowOpened: "پنجره‌ی برنامه باز است",
    maximizedLive: "پنجره بزرگ شد",
    restoredLive: "پنجره به اندازه‌ی قبلی بازگشت",
    minimizedLive: "پنجره کوچک شد",
    leftLive: "پنجره در نیمه‌ی چپ چیده شد",
    rightLive: "پنجره در نیمه‌ی راست چیده شد",
    adaptedLive: "اندازه‌ی پنجره با اندازه‌ی واقعی برنامه هماهنگ شد",
    resizedLive: "اندازه‌ی پنجره تغییر کرد",
    active: "فعال",
    inactive: "غیرفعال",
    minimized: "کمینه‌شده",
    taskbarApp: "برنامه‌ی در حال اجرا در نوار وظیفه",
    connection: "وضعیت اتصال",
    clock: "ساعت",
    fps: "فریم بر ثانیه",
    latency: "تأخیر",
    bandwidth: "پهنای باند",
    codec: "کدک جریان تصویر",
    keyboardHint: "ورودی متنی برای صفحه‌های لمسی و صفحه‌کلید مجازی",
    closeKeyboard: "بستن",
  },
  en: {
    desktopName: "Application desktop",
    assignedOnly: "Assigned application only",
    startMenu: "Applications menu",
    apps: "Apps",
    currentApp: "Running application",
    portal: "Application portal",
    portalHint: "Open another app from the portal",
    oneAppNote: "This build shows one published application per session. Multiple windows in one session are not supported.",
    quality: "Image quality",
    endSession: "End session",
    fullscreen: "Fullscreen",
    exitFullscreen: "Exit fullscreen",
    clipboard: "Clipboard",
    files: "File transfer",
    keyboard: "Keyboard",
    minimize: "Minimize window",
    maximize: "Maximize window",
    restore: "Restore window size",
    close: "Close application and end session",
    snapMenu: "Window layout",
    snapLeft: "Left half",
    snapRight: "Right half",
    snapMax: "Maximize",
    windowLabel: "Application window",
    titlebar: "Window title bar",
    titlebarHint: "Drag to move; double-click to maximize or restore. Use arrow keys to move.",
    resize: (direction: string) => `Resize from the ${direction} edge`,
    dirs: { n: "top", s: "bottom", e: "right", w: "left", nw: "top-left", ne: "top-right", sw: "bottom-left", se: "bottom-right" },
    fixedSize: "Fixed size",
    fixedSizeHint: "This application refused the resize request; the shell was fitted to the real captured frame.",
    sizing: "Fitting size…",
    windowOpened: "Application window is open",
    maximizedLive: "Window maximized",
    restoredLive: "Window restored",
    minimizedLive: "Window minimized",
    leftLive: "Window snapped to the left half",
    rightLive: "Window snapped to the right half",
    adaptedLive: "Window fitted to the application's real frame size",
    resizedLive: "Window resized",
    active: "active",
    inactive: "inactive",
    minimized: "minimized",
    taskbarApp: "Running application on the taskbar",
    connection: "Connection status",
    clock: "Clock",
    fps: "frames per second",
    latency: "latency",
    bandwidth: "bandwidth",
    codec: "video stream codec",
    keyboardHint: "Text input for touch screens and virtual keyboards",
    closeKeyboard: "Close",
  },
} as const;

const RESIZE_HANDLES: { direction: ResizeDirection; className: string; corner: boolean }[] = [
  { direction: "n", className: "inset-x-3 top-0 h-2 cursor-n-resize", corner: false },
  { direction: "s", className: "inset-x-3 bottom-0 h-2 cursor-s-resize", corner: false },
  { direction: "w", className: "inset-y-3 left-0 w-2 cursor-w-resize", corner: false },
  { direction: "e", className: "inset-y-3 right-0 w-2 cursor-e-resize", corner: false },
  { direction: "nw", className: "left-0 top-0 size-2 cursor-nw-resize", corner: true },
  { direction: "ne", className: "right-0 top-0 size-2 cursor-ne-resize", corner: true },
  { direction: "sw", className: "left-0 bottom-0 size-2 cursor-sw-resize", corner: true },
  { direction: "se", className: "right-0 bottom-0 size-2 cursor-se-resize", corner: true },
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function isFiniteRect(value: Partial<Rect> | undefined): value is Rect {
  return Boolean(
    value &&
      Number.isFinite(value.x) &&
      Number.isFinite(value.y) &&
      Number.isFinite(value.width) &&
      Number.isFinite(value.height),
  );
}

function clampRect(rect: Rect, work: Rect): Rect {
  const maxWidth = Math.max(160, work.width - 8);
  const maxHeight = Math.max(120, work.height - 8);
  const width = Math.min(Math.max(MIN_WIDTH, rect.width), maxWidth);
  const height = Math.min(Math.max(MIN_HEIGHT, rect.height), maxHeight);
  return {
    x: clamp(Math.round(rect.x), 0, Math.max(0, work.width - width)),
    y: clamp(Math.round(rect.y), 0, Math.max(0, work.height - height)),
    width: Math.round(width),
    height: Math.round(height),
  };
}

function defaultRect(work: Rect): Rect {
  const width = clamp(Math.round(work.width * 0.74), Math.min(MIN_WIDTH, work.width - 16), Math.min(1180, work.width - 16));
  const height = clamp(Math.round(work.height * 0.72), Math.min(MIN_HEIGHT, work.height - 16), Math.min(820, work.height - 16));
  return clampRect(
    {
      width,
      height,
      x: Math.round((work.width - width) / 2),
      y: Math.round((work.height - height) / 2),
    },
    work,
  );
}

function snapRect(target: SnapTarget, work: Rect): Rect {
  if (target === "maximized") return { x: 0, y: 0, width: work.width, height: work.height };
  const width = Math.max(160, Math.round(work.width / 2));
  return {
    x: target === "snapped-left" ? 0 : Math.max(0, work.width - width),
    y: 0,
    width,
    height: work.height,
  };
}

function resizeRect(start: Rect, direction: ResizeDirection, dx: number, dy: number, work: Rect): Rect {
  let x = start.x;
  let y = start.y;
  let width = start.width;
  let height = start.height;
  const right = start.x + start.width;
  const bottom = start.y + start.height;
  if (direction.includes("e")) width = clamp(start.width + dx, MIN_WIDTH, Math.max(MIN_WIDTH, work.width - start.x));
  if (direction.includes("s")) height = clamp(start.height + dy, MIN_HEIGHT, Math.max(MIN_HEIGHT, work.height - start.y));
  if (direction.includes("w")) {
    x = clamp(start.x + dx, 0, Math.max(0, right - MIN_WIDTH));
    width = right - x;
  }
  if (direction.includes("n")) {
    y = clamp(start.y + dy, 0, Math.max(0, bottom - MIN_HEIGHT));
    height = bottom - y;
  }
  return { x, y, width, height };
}

function readStored(key: string): StoredWindow | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredWindow;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function parseMode(value: unknown): RemoteAppWindowMode | null {
  return value === "normal" || value === "maximized" || value === "snapped-left" || value === "snapped-right" ? value : null;
}

export function RemoteAppDesktop({
  appId,
  appName,
  appCategory = "",
  appIcon,
  connected,
  statusLabel,
  statusTone,
  metrics,
  quality,
  qualityOptions,
  onQualityChange,
  isFullscreen,
  onToggleFullscreen,
  onBackToPortal,
  onOpenClipboard,
  onOpenFiles,
  keyboardOpen,
  onToggleKeyboard,
  onExit,
  frame,
  captureScale,
  onRemoteResize,
  nativeWindowControls = false,
  desktopApps = [],
  onLaunchApp,
  remoteWindowState = null,
  onWindowAction,
  firstFrameReady = true,
  children,
}: RemoteAppDesktopProps) {
  const { locale, digits } = useI18n();
  const copy = COPY[locale];
  const branding = useBranding();
  const storageKey = React.useMemo(
    () => `np.remoteapp.window.v3.${appId || appName.trim() || "session"}`,
    [appId, appName],
  );

  const stageRef = React.useRef<HTMLDivElement>(null);
  const windowRef = React.useRef<HTMLElement>(null);
  const contentRef = React.useRef<HTMLDivElement>(null);
  const startButtonRef = React.useRef<HTMLButtonElement>(null);
  const startPanelRef = React.useRef<HTMLDivElement>(null);
  const taskbarAppRef = React.useRef<HTMLButtonElement>(null);
  const snapButtonRef = React.useRef<HTMLButtonElement>(null);
  const snapPanelRef = React.useRef<HTMLDivElement>(null);
  const liveRef = React.useRef<HTMLDivElement>(null);

  const [geometry, setGeometry] = React.useState<Rect>({ x: 40, y: 32, width: 920, height: 620 });
  const [mode, setMode] = React.useState<RemoteAppWindowMode>("normal");
  const [minimized, setMinimized] = React.useState(false);
  const [windowFocused, setWindowFocused] = React.useState(true);
  const [dragging, setDragging] = React.useState(false);
  const [resizing, setResizing] = React.useState(false);
  const [snapCandidate, setSnapCandidate] = React.useState<SnapTarget | null>(null);
  const [startOpen, setStartOpen] = React.useState(false);
  const [explorerOpen, setExplorerOpen] = React.useState(false);
  const [snapOpen, setSnapOpen] = React.useState(false);
  const [ready, setReady] = React.useState(false);
  const [remoteSizing, setRemoteSizing] = React.useState(false);
  const [fixedSize, setFixedSize] = React.useState(false);
  const [announcement, setAnnouncement] = React.useState<string>(copy.windowOpened);
  const [now, setNow] = React.useState(() => new Date());

  const geometryRef = React.useRef(geometry);
  const modeRef = React.useRef(mode);
  const minimizedRef = React.useRef(minimized);
  const connectedRef = React.useRef(connected);
  const frameRef = React.useRef(frame);
  const captureScaleRef = React.useRef(captureScale);
  const focusedRef = React.useRef(true);
  const taskbarClickWasActiveRef = React.useRef(false);
  const readyRef = React.useRef(ready);
  const onRemoteResizeRef = React.useRef(onRemoteResize);
  const normalRectRef = React.useRef<Rect>(geometry);
  const initializedRef = React.useRef(false);
  const interactingRef = React.useRef(false);
  const dragRef = React.useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startRect: Rect;
    target: HTMLElement;
  } | null>(null);
  const resizeRef = React.useRef<{
    pointerId: number;
    direction: ResizeDirection;
    startX: number;
    startY: number;
    startRect: Rect;
    target: HTMLElement;
  } | null>(null);
  const measureRef = React.useRef<(() => void) | null>(null);
  const pendingRef = React.useRef<{
    width: number;
    height: number;
    timer: number;
    attempts: number;
    startedWidth: number;
    startedHeight: number;
    startedAt: number;
  } | null>(null);
  const lastSentRef = React.useRef<{ width: number; height: number } | null>(null);
  // A user-initiated resize/maximize must never be undone by a late frame.
  // Automatic fit-to-frame is only allowed once, on initial launch, before the
  // user has touched the window.
  const userAdjustedRef = React.useRef(false);
  const initialFitDoneRef = React.useRef(false);
  const autoFitDoneRef = React.useRef(false);
  const remoteWindowStateRef = React.useRef<RemoteWindowState | null>(null);
  const nativeMaximizedRef = React.useRef(false);
  remoteWindowStateRef.current = remoteWindowState;

  geometryRef.current = geometry;
  modeRef.current = mode;
  minimizedRef.current = minimized;
  connectedRef.current = connected;
  frameRef.current = frame;
  captureScaleRef.current = Number.isFinite(captureScale) && captureScale > 0 ? captureScale : 1;
  readyRef.current = ready;
  onRemoteResizeRef.current = onRemoteResize;

  const workArea = React.useCallback((): Rect => {
    const stage = stageRef.current;
    return { x: 0, y: 0, width: stage?.clientWidth ?? 0, height: stage?.clientHeight ?? 0 };
  }, []);

  const announce = React.useCallback(
    (message: string) => {
      setAnnouncement("");
      window.setTimeout(() => setAnnouncement(message), 20);
    },
    [],
  );

  /**
   * Fits the shell window to the frame the host actually produced. Used when an
   * application refuses a resize and when the captured frame settles at a
   * different aspect ratio than the requested content (native titlebar/border
   * changes, late window layout, clamped windows). Without this the canvas
   * letterboxes even though the shell believes it is "fitted".
   */
  const fitWindowToFrame = React.useCallback(
    (frameWidth: number, frameHeight: number) => {
      const work = workArea();
      const dpr = window.devicePixelRatio || 1;
      const scale = captureScaleRef.current;
      const fitted = clampRect(
        {
          x: geometryRef.current.x,
          y: geometryRef.current.y,
          width: Math.round(frameWidth / (dpr * scale)) + FRAME_BORDER * 2 + CONTENT_FRAME * 2,
          height:
            Math.round(frameHeight / (dpr * scale)) +
            TITLEBAR_HEIGHT +
            FRAME_BORDER * 2 +
            CONTENT_FRAME * 2,
        },
        work,
      );
      normalRectRef.current = fitted;
      // The remote window is already at the captured size; remember it so the
      // ResizeObserver does not immediately ask for another (oscillating)
      // resize after the shell fits itself.
      lastSentRef.current = {
        width: Math.round(frameWidth / (dpr * scale)),
        height: Math.round(frameHeight / (dpr * scale)),
      };
      setMode("normal");
      setGeometry(fitted);
      setFixedSize(true);
      initialFitDoneRef.current = true;
      autoFitDoneRef.current = true;
      announce(copy.adaptedLive);
    },
    [announce, copy.adaptedLive, nativeWindowControls, workArea],
  );

  // Restore window geometry once the stage has a measured size. Stored bounds
  // are validated against the current viewport so a smaller browser window or
  // a different device cannot place the window off-screen.
  React.useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage || initializedRef.current) return;

    const initialize = () => {
      if (initializedRef.current) return true;
      const work = { x: 0, y: 0, width: stage.clientWidth, height: stage.clientHeight };
      if (work.width < 2 || work.height < 2) return false;
      initializedRef.current = true;
      const stored = readStored(storageKey);
      // New sessions open edge-to-edge. Users can still restore to the saved
      // normal rectangle; this avoids a small floating window on first launch.
      const storedMode = parseMode(stored?.mode) ?? "maximized";
      const storedRectCandidate = isFiniteRect(stored?.rect) ? clampRect(stored.rect, work) : null;
      const storedNormal = isFiniteRect(stored?.normalRect)
        ? clampRect(stored.normalRect, work)
        : storedRectCandidate ?? defaultRect(work);
      const storedRect =
        storedMode === "maximized" || storedMode === "snapped-left" || storedMode === "snapped-right"
          ? snapRect(storedMode, work)
          : storedRectCandidate ?? storedNormal;
      normalRectRef.current = storedNormal;
      setMode(storedMode);
      setGeometry(clampRect(storedRect, work));
      setReady(true);
      return true;
    };

    if (initialize()) return;
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (initialize()) observer.disconnect();
    });
    observer.observe(stage);
    return () => observer.disconnect();
  }, [storageKey]);

  // Keep maximized/snapped windows aligned with browser resizes and fullscreen.
  React.useEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (!initializedRef.current) return;
      const work = workArea();
      if (work.width < 2 || work.height < 2) return;
      if (interactingRef.current) return;
      if (modeRef.current === "maximized") {
        setGeometry(snapRect("maximized", work));
      } else if (modeRef.current === "snapped-left" || modeRef.current === "snapped-right") {
        setGeometry(snapRect(modeRef.current, work));
      } else {
        setGeometry((current) => clampRect(current, work));
      }
    });
    observer.observe(stage);
    return () => observer.disconnect();
  }, [workArea]);

  // A browser/fullscreen resize can leave a normal window partly outside the
  // stage. Re-clamp on both events, not only when the stage observer fires.
  React.useEffect(() => {
    if (!ready) return;
    const clampToStage = () => {
      if (interactingRef.current) return;
      const work = workArea();
      if (work.width < 2 || work.height < 2) return;
      if (modeRef.current === "maximized") setGeometry(snapRect("maximized", work));
      else if (modeRef.current === "snapped-left" || modeRef.current === "snapped-right") setGeometry(snapRect(modeRef.current, work));
      else setGeometry((current) => clampRect(current, work));
    };
    window.addEventListener("resize", clampToStage);
    document.addEventListener("fullscreenchange", clampToStage);
    return () => {
      window.removeEventListener("resize", clampToStage);
      document.removeEventListener("fullscreenchange", clampToStage);
    };
  }, [ready, workArea]);

  // Persist the latest window placement. Writing on a debounce keeps drags and
  // resizes (which update geometry every frame) off the synchronous storage path.
  React.useEffect(() => {
    if (!ready) return;
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(
          storageKey,
          JSON.stringify({ mode, rect: geometry, normalRect: normalRectRef.current }),
        );
      } catch {
        /* storage can be unavailable in private browsing; the shell still works */
      }
    }, 220);
    return () => window.clearTimeout(timer);
  }, [geometry, mode, ready, storageKey]);

  // One application per session: the remote agent can resize only the window it
  // launched. When the shell geometry settles, ask for the same client area and
  // wait for real frame dimensions. Fixed-size dialogs refuse the request, so
  // after a grace period the shell is fitted to the frame instead of leaving
  // unexplained black letterboxing.
  React.useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content || typeof ResizeObserver === "undefined") return;

    const scheduleResolve = (width: number, height: number) => {
      const pending = pendingRef.current;
      if (!pending || pending.width !== width || pending.height !== height) return;
      pending.timer = window.setTimeout(() => {
        const current = pendingRef.current;
        if (!current || current.width !== width || current.height !== height) return;
        const latest = frameRef.current;
        if (!connectedRef.current) {
          pendingRef.current = null;
          setRemoteSizing(false);
          return;
        }
        if (!latest.width || !latest.height) {
          current.attempts += 1;
          if (current.attempts <= 6) {
            scheduleResolve(width, height);
            return;
          }
          pendingRef.current = null;
          setRemoteSizing(false);
          return;
        }
        const scale = captureScaleRef.current;
        const expectedWidth = width * scale;
        const expectedHeight = height * scale;
        const elapsed = Date.now() - current.startedAt;
        const frameUnchanged =
          latest.width === current.startedWidth && latest.height === current.startedHeight;
        if (frameUnchanged && elapsed < 9000) {
          // The host has not produced a new frame yet (slow WGC encoder,
          // minimized/occluded app, 1 fps dialog). Do not revert a resize the
          // user just made just because the old frame is still on screen.
          current.attempts += 1;
          if (current.attempts <= 6) {
            scheduleResolve(width, height);
            return;
          }
        }
        pendingRef.current = null;
        setRemoteSizing(false);
        if (
          Math.abs(latest.width - expectedWidth) <= REMOTE_TOLERANCE &&
          Math.abs(latest.height - expectedHeight) <= REMOTE_TOLERANCE
        ) {
          initialFitDoneRef.current = true;
          return;
        }
        if (AUTO_FIT_TO_FRAME && !userAdjustedRef.current && !initialFitDoneRef.current) {
          fitWindowToFrame(latest.width, latest.height);
          return;
        }
        // The user chose this window size. Keep it; the canvas may letterbox
        // until the app accepts the new size, but never snap the window back.
        setFixedSize(true);
      }, RESIZE_GRACE_MS);
    };

    const measure = () => {
      if (!initializedRef.current || !readyRef.current || !connectedRef.current) return;
      if (minimizedRef.current) return;
      // A natively maximized/minimized/closed window is controlled by Windows.
      // Sending a shell resize here would call resizeWindow(), which restores a
      // maximized window before applying the size and makes maximize bounce
      // straight back to normal.
      if (nativeMaximizedRef.current || remoteWindowStateRef.current === "minimized" || remoteWindowStateRef.current === "closed") return;
      if (interactingRef.current) return;
      const width = content.clientWidth;
      const height = content.clientHeight;
      if (width < 160 || height < 100) return;
      const dpr = window.devicePixelRatio || 1;
      const scale = captureScaleRef.current;
      const remoteWidth = clamp(Math.round(width * dpr), 320, 3840);
      const remoteHeight = clamp(Math.round(height * dpr), 240, 2160);
      const last = lastSentRef.current;
      if (last && Math.abs(last.width - remoteWidth) <= 2 && Math.abs(last.height - remoteHeight) <= 2) return;

      const latest = frameRef.current;
      if (
        latest.width &&
        latest.height &&
        Math.abs(latest.width - remoteWidth * scale) <= REMOTE_TOLERANCE &&
        Math.abs(latest.height - remoteHeight * scale) <= REMOTE_TOLERANCE
      ) {
        const pending = pendingRef.current;
        if (pending) window.clearTimeout(pending.timer);
        pendingRef.current = null;
        lastSentRef.current = { width: remoteWidth, height: remoteHeight };
        setRemoteSizing(false);
        return;
      }

      const previous = pendingRef.current;
      if (previous) window.clearTimeout(previous.timer);
      lastSentRef.current = { width: remoteWidth, height: remoteHeight };
      const started = frameRef.current;
      pendingRef.current = {
        width: remoteWidth,
        height: remoteHeight,
        timer: 0,
        attempts: 0,
        startedWidth: started.width,
        startedHeight: started.height,
        startedAt: Date.now(),
      };
      setRemoteSizing(true);
      onRemoteResizeRef.current(remoteWidth, remoteHeight);
      scheduleResolve(remoteWidth, remoteHeight);
    };
    measureRef.current = measure;

    const observer = new ResizeObserver(measure);
    observer.observe(content);
    measure();
    return () => {
      observer.disconnect();
      measureRef.current = null;
      const pending = pendingRef.current;
      if (pending) window.clearTimeout(pending.timer);
      pendingRef.current = null;
    };
    // The callback reads live values through refs; one observer for the mount is enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => {
    const pending = pendingRef.current;
    if (!pending || !connected) return;
    const scale = captureScaleRef.current;
    if (
      Math.abs(frame.width - pending.width * scale) <= REMOTE_TOLERANCE &&
      Math.abs(frame.height - pending.height * scale) <= REMOTE_TOLERANCE
    ) {
      window.clearTimeout(pending.timer);
      pendingRef.current = null;
      lastSentRef.current = { width: pending.width, height: pending.height };
      setRemoteSizing(false);
      setFixedSize(false);
      initialFitDoneRef.current = true;
    }
  }, [connected, frame.height, frame.width]);

  // A frame can settle at a different aspect ratio than the content we asked
  // for (native titlebar/border layout, an application that clamps its window,
  // or a late size change after a resize was already acknowledged). The content
  // ResizeObserver cannot see that change, so fit to the actual frame instead
  // of leaving pillarbox/letterbox bars. The delay and the pending check keep
  // an intermediate frame from causing a visible jump while a resize is in
  // flight.
  React.useEffect(() => {
    if (!connected || !ready || minimized) return;
    if (!AUTO_FIT_TO_FRAME) return;
    if (userAdjustedRef.current || autoFitDoneRef.current) return;
    if (frame.width < 32 || frame.height < 32) return;
    const content = contentRef.current;
    if (!content) return;
    if (pendingRef.current || interactingRef.current) return;
    const contentWidth = content.clientWidth;
    const contentHeight = content.clientHeight;
    if (contentWidth < 160 || contentHeight < 100) return;
    const scale = captureScaleRef.current;
    const sizeMismatch =
      Math.abs(frame.width - contentWidth * scale) > REMOTE_TOLERANCE ||
      Math.abs(frame.height - contentHeight * scale) > REMOTE_TOLERANCE;
    const aspectMismatch = Math.abs(frame.width / frame.height - contentWidth / contentHeight) > 0.005;
    if (!sizeMismatch && !aspectMismatch) return;
    const timer = window.setTimeout(() => {
      if (!connectedRef.current || minimizedRef.current || interactingRef.current) return;
      if (pendingRef.current) return;
      const latest = frameRef.current;
      if (latest.width !== frame.width || latest.height !== frame.height) return;
      const current = contentRef.current;
      if (!current) return;
      const currentAspect = current.clientWidth / current.clientHeight;
      if (Math.abs(latest.width / latest.height - currentAspect) <= 0.005) return;
      fitWindowToFrame(latest.width, latest.height);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [connected, fitWindowToFrame, frame.height, frame.width, minimized, ready]);

  // A reconnect gets a fresh WebSocket/agent state; force a new resize request
  // even when the shell geometry did not change.
  React.useEffect(() => {
    if (connected) return;
    const pending = pendingRef.current;
    if (pending) window.clearTimeout(pending.timer);
    pendingRef.current = null;
    lastSentRef.current = null;
    setRemoteSizing(false);
  }, [connected]);

  React.useEffect(() => {
    if (!ready) return;
    const timer = window.setTimeout(() => measureRef.current?.(), 60);
    return () => window.clearTimeout(timer);
  }, [connected, minimized, ready]);

  React.useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = window.setInterval(tick, 15_000);
    return () => window.clearInterval(timer);
  }, []);

  React.useEffect(() => {
    if (!startOpen && !snapOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (startOpen && !startPanelRef.current?.contains(target) && !startButtonRef.current?.contains(target)) {
        setStartOpen(false);
      }
      if (snapOpen && !snapPanelRef.current?.contains(target) && !snapButtonRef.current?.contains(target)) {
        setSnapOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (snapOpen) {
        setSnapOpen(false);
        snapButtonRef.current?.focus();
      } else {
        setStartOpen(false);
        startButtonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [snapOpen, startOpen]);

  React.useEffect(() => {
    if (!startOpen) return;
    const timer = window.setTimeout(() => {
      startPanelRef.current?.querySelector<HTMLElement>("button, [tabindex='0']")?.focus();
    }, 20);
    return () => window.clearTimeout(timer);
  }, [startOpen]);

  const focusWindow = React.useCallback(() => {
    setMinimized(false);
    focusedRef.current = true;
    setWindowFocused(true);
    window.requestAnimationFrame(() => {
      const canvas = contentRef.current?.querySelector<HTMLElement>("canvas");
      (canvas ?? windowRef.current)?.focus({ preventScroll: true });
    });
  }, []);

  const restoreWindow = React.useCallback(() => {
    userAdjustedRef.current = true;
    const work = workArea();
    const normal = clampRect(normalRectRef.current, work);
    normalRectRef.current = normal;
    setMinimized(false);
    setMode("normal");
    setGeometry(normal);
    announce(copy.restoredLive);
  }, [announce, copy.restoredLive, workArea]);

  const maximizeWindow = React.useCallback(() => {
    userAdjustedRef.current = true;
    onWindowAction?.("maximize");
    if (modeRef.current === "maximized") {
      restoreWindow();
      return;
    }
    if (modeRef.current === "normal") normalRectRef.current = geometryRef.current;
    const work = workArea();
    setMinimized(false);
    setMode("maximized");
    setGeometry(snapRect("maximized", work));
    announce(copy.maximizedLive);
  }, [announce, copy.maximizedLive, restoreWindow, workArea]);

  // Native Windows controls are authoritative. The host agent reports the real
  // window state; mirror it onto the virtual desktop instead of drawing a
  // second set of shell buttons.
  React.useEffect(() => {
    if (!remoteWindowState) return;
    if (remoteWindowState === "closed") {
      onExit();
      return;
    }
    if (remoteWindowState === "minimized") {
      nativeMaximizedRef.current = false;
      setMinimized(true);
      return;
    }
    if (remoteWindowState === "maximized") {
      nativeMaximizedRef.current = true;
      if (modeRef.current === "normal") normalRectRef.current = geometryRef.current;
      setMinimized(false);
      setMode("maximized");
      setGeometry(snapRect("maximized", workArea()));
      return;
    }
    nativeMaximizedRef.current = false;
    setMinimized(false);
    if (modeRef.current !== "normal") {
      setGeometry(clampRect(normalRectRef.current, workArea()));
      setMode("normal");
    }
  }, [onExit, remoteWindowState, workArea]);

  const applySnap = React.useCallback(
    (target: SnapTarget) => {
      userAdjustedRef.current = true;
      if (modeRef.current === "normal") normalRectRef.current = geometryRef.current;
      const work = workArea();
      setMinimized(false);
      setMode(target);
      setGeometry(snapRect(target, work));
      setSnapCandidate(null);
      setSnapOpen(false);
      announce(
        target === "maximized" ? copy.maximizedLive : target === "snapped-left" ? copy.leftLive : copy.rightLive,
      );
    },
    [announce, copy.leftLive, copy.maximizedLive, copy.rightLive, workArea],
  );

  const minimizeWindow = React.useCallback(() => {
    onWindowAction?.("minimize");
    setMinimized(true);
    focusedRef.current = false;
    setWindowFocused(false);
    setStartOpen(false);
    announce(copy.minimizedLive);
    window.requestAnimationFrame(() => taskbarAppRef.current?.focus());
  }, [announce, copy.minimizedLive, onWindowAction]);

  const activateTaskbarApp = React.useCallback(() => {
    const wasActive = taskbarClickWasActiveRef.current;
    taskbarClickWasActiveRef.current = false;
    if (!minimizedRef.current && wasActive) {
      minimizeWindow();
      return;
    }
    if (minimizedRef.current) {
      onWindowAction?.("restore");
      focusWindow();
      measureRef.current?.();
      return;
    }
    if (focusedRef.current) {
      minimizeWindow();
      return;
    }
    focusWindow();
  }, [focusWindow, minimizeWindow]);

  const finishInteraction = React.useCallback((finalRect?: Rect) => {
    const current = finalRect ?? geometryRef.current;
    normalRectRef.current = current;
    interactingRef.current = false;
    window.requestAnimationFrame(() => measureRef.current?.());
  }, []);

  const startDrag = (event: React.PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    userAdjustedRef.current = true;
    const target = event.target;
    if (target instanceof Element && target.closest("button, a, input, textarea, select, [data-window-control]")) return;
    if (minimizedRef.current) setMinimized(false);
    event.preventDefault();
    let base = geometryRef.current;
    if (modeRef.current !== "normal") {
      const work = workArea();
      const normal = clampRect(normalRectRef.current, work);
      const ratio = base.width > 0 ? (event.clientX - base.x) / base.width : 0.5;
      base = clampRect(
        {
          ...normal,
          x: event.clientX - normal.width * ratio,
          y: event.clientY - TITLEBAR_HEIGHT / 2,
        },
        work,
      );
      normalRectRef.current = normal;
      setMode("normal");
      setGeometry(base);
    } else {
      normalRectRef.current = base;
    }
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startRect: base,
      target: event.currentTarget,
    };
    interactingRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    setWindowFocused(true);
  };

  const moveDrag = (event: React.PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const work = workArea();
    const next = clampRect(
      {
        ...drag.startRect,
        x: drag.startRect.x + (event.clientX - drag.startX),
        y: drag.startRect.y + (event.clientY - drag.startY),
      },
      work,
    );
    setGeometry(next);
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    if (y <= SNAP_EDGE) setSnapCandidate("maximized");
    else if (x <= SNAP_EDGE) setSnapCandidate("snapped-left");
    else if (x >= rect.width - SNAP_EDGE) setSnapCandidate("snapped-right");
    else setSnapCandidate(null);
  };

  const endDrag = (event: React.PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    if (drag.target.hasPointerCapture(event.pointerId)) drag.target.releasePointerCapture(event.pointerId);
    const stage = stageRef.current;
    const rect = stage?.getBoundingClientRect();
    // Recompute from the release point instead of reading React state, which
    // may still hold the previous pointermove's candidate.
    let candidate: SnapTarget | null = null;
    if (rect) {
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      if (y <= SNAP_EDGE) candidate = "maximized";
      else if (x <= SNAP_EDGE) candidate = "snapped-left";
      else if (x >= rect.width - SNAP_EDGE) candidate = "snapped-right";
    }
    setSnapCandidate(null);
    const finalRect = clampRect(
      {
        ...drag.startRect,
        x: drag.startRect.x + (event.clientX - drag.startX),
        y: drag.startRect.y + (event.clientY - drag.startY),
      },
      workArea(),
    );
    setGeometry(finalRect);
    if (candidate) {
      normalRectRef.current = finalRect;
      interactingRef.current = false;
      applySnap(candidate);
      window.requestAnimationFrame(() => measureRef.current?.());
    } else {
      finishInteraction(finalRect);
    }
  };

  const startResize = (direction: ResizeDirection) => (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    userAdjustedRef.current = true;
    // Dragging an edge of a maximized/snapped window restores it to a normal
    // window as it resizes, matching Windows behaviour and keeping the edge
    // affordance usable in every state.
    if (modeRef.current !== "normal") {
      nativeMaximizedRef.current = false;
      onWindowAction?.("restore");
      setMode("normal");
      setMinimized(false);
    }
    normalRectRef.current = geometryRef.current;
    resizeRef.current = {
      pointerId: event.pointerId,
      direction,
      startX: event.clientX,
      startY: event.clientY,
      startRect: geometryRef.current,
      target: event.currentTarget,
    };
    interactingRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    setResizing(true);
    setWindowFocused(true);
  };

  const moveResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const resize = resizeRef.current;
    if (!resize || resize.pointerId !== event.pointerId) return;
    setGeometry(
      resizeRect(
        resize.startRect,
        resize.direction,
        event.clientX - resize.startX,
        event.clientY - resize.startY,
        workArea(),
      ),
    );
  };

  const endResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const resize = resizeRef.current;
    if (!resize || resize.pointerId !== event.pointerId) return;
    resizeRef.current = null;
    setResizing(false);
    if (resize.target.hasPointerCapture(event.pointerId)) resize.target.releasePointerCapture(event.pointerId);
    const finalRect = resizeRect(
      resize.startRect,
      resize.direction,
      event.clientX - resize.startX,
      event.clientY - resize.startY,
      workArea(),
    );
    setGeometry(finalRect);
    finishInteraction(finalRect);
    announce(copy.resizedLive);
  };

  const resizeWithKeyboard = (direction: ResizeDirection, event: React.KeyboardEvent<HTMLDivElement>) => {
    userAdjustedRef.current = true;
    const delta = event.shiftKey ? 64 : 16;
    let dx = 0;
    let dy = 0;
    if (event.key === "ArrowLeft") dx = -delta;
    else if (event.key === "ArrowRight") dx = delta;
    else if (event.key === "ArrowUp") dy = -delta;
    else if (event.key === "ArrowDown") dy = delta;
    else return;
    event.preventDefault();
    const next = resizeRect(geometryRef.current, direction, dx, dy, workArea());
    normalRectRef.current = next;
    setMode("normal");
    setMinimized(false);
    setGeometry(next);
    announce(copy.resizedLive);
    window.requestAnimationFrame(() => measureRef.current?.());
  };

  const moveWithKeyboard = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget) return;
    userAdjustedRef.current = true;
    const delta = event.shiftKey ? 64 : 16;
    let dx = 0;
    let dy = 0;
    if (event.key === "ArrowLeft") dx = -delta;
    else if (event.key === "ArrowRight") dx = delta;
    else if (event.key === "ArrowUp") dy = -delta;
    else if (event.key === "ArrowDown") dy = delta;
    else return;
    event.preventDefault();
    if (modeRef.current !== "normal") {
      const restored = clampRect(normalRectRef.current, workArea());
      normalRectRef.current = restored;
      setMode("normal");
      setGeometry(restored);
      return;
    }
    const work = workArea();
    const next = clampRect({ ...geometryRef.current, x: geometryRef.current.x + dx, y: geometryRef.current.y + dy }, work);
    normalRectRef.current = next;
    setGeometry(next);
    window.requestAnimationFrame(() => measureRef.current?.());
  };

  const toggleTaskbarStart = () => {
    setStartOpen((open) => !open);
    setSnapOpen(false);
  };

  const timeFormatter = React.useMemo(
    () => new Intl.DateTimeFormat(locale === "fa" ? "fa-IR" : "en-US", { hour: "2-digit", minute: "2-digit" }),
    [locale],
  );
  const dateFormatter = React.useMemo(
    () => new Intl.DateTimeFormat(locale === "fa" ? "fa-IR" : "en-US", { weekday: "short", day: "numeric", month: "long" }),
    [locale],
  );

  const statusDot = statusTone === "ok" ? "bg-success" : statusTone === "warn" ? "bg-warning" : "bg-destructive";
  const active = !minimized && windowFocused;
  const taskbarState = minimized ? copy.minimized : active ? copy.active : copy.inactive;
  const snapPreview = snapCandidate ? snapRect(snapCandidate, workArea()) : null;
  const titlebarBadge = fixedSize ? copy.fixedSize : remoteSizing ? copy.sizing : null;
  const showWindow = ready && firstFrameReady;
  const desktopEntries: DesktopApp[] = desktopApps.length
    ? desktopApps
    : [{ id: appId, name: appName, icon: appIcon ?? "", category: appCategory, kind: "application" }];

  return (
    <div
      className="remoteapp-desktop win10-desktop"
      dir={locale === "fa" ? "rtl" : "ltr"}
      data-testid="remoteapp-desktop"
    >
      <div className="remoteapp-wallpaper win10-wallpaper" aria-hidden="true" />

      <div className="win10-desktop-icons" role="list" aria-label={copy.apps}>
        {desktopEntries.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="listitem"
            className={cn("win10-desktop-icon", entry.id === appId && "win10-desktop-icon--current")}
            title={entry.name}
            onClick={() => {
              if (entry.id === appId) {
                onWindowAction?.("restore");
                setMinimized(false);
                window.requestAnimationFrame(() => windowRef.current?.focus({ preventScroll: true }));
              } else {
                onLaunchApp?.(entry.id);
              }
            }}
          >
            <AppIcon icon={entry.icon} name={entry.name} kind={entry.kind} category={entry.category} size="xl" />
            <span>{entry.name}</span>
          </button>
        ))}
      </div>

      <div ref={stageRef} className="remoteapp-stage" data-testid="remoteapp-stage">
        {!firstFrameReady && (
          <div className="win10-boot" data-testid="win10-boot" role="status" aria-live="polite">
            {branding?.logoUrl && (
              <img src={branding.logoUrl} alt="" className="mx-auto mb-3 size-12 max-w-32 object-contain" />
            )}
            <span className="win10-boot-spinner" aria-hidden="true" />
            <p>{branding?.bootTitle?.trim() || (locale === "fa" ? "در حال آماده‌سازی ویندوز…" : "Starting Windows…")}</p>
            {branding?.bootSubtitle?.trim() && <p className="mt-1 text-xs opacity-70">{branding.bootSubtitle}</p>}
            {branding?.copyrightText?.trim() && <p className="mt-2 text-xs opacity-50">{branding.copyrightText}</p>}
          </div>
        )}
        {snapPreview && (
          <div
            className="remoteapp-snap-preview"
            style={{ left: snapPreview.x, top: snapPreview.y, width: snapPreview.width, height: snapPreview.height }}
            aria-hidden="true"
          />
        )}

        <section
          ref={windowRef}
          role="dialog"
          aria-labelledby="remoteapp-window-title"
          aria-describedby="remoteapp-window-help"
          aria-hidden={minimized || !showWindow}
          tabIndex={-1}
          data-testid="remoteapp-window"
          data-window-state={mode}
          className={cn(
            "remoteapp-window",
            dragging || resizing ? "remoteapp-window--interacting" : "remoteapp-window--settled",
            minimized && "remoteapp-window--minimized",
            !windowFocused && "remoteapp-window--inactive",
          )}
          style={{
            left: geometry.x,
            top: geometry.y,
            width: geometry.width,
            height: geometry.height,
            visibility: showWindow && !minimized ? "visible" : "hidden",
          }}
          onFocusCapture={() => {
            focusedRef.current = true;
            setWindowFocused(true);
          }}
          onBlurCapture={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              focusedRef.current = false;
              setWindowFocused(false);
            }
          }}
        >
          <h2 id="remoteapp-window-title" className="sr-only">{appName}</h2>
          <div id="remoteapp-window-help" className="sr-only">
            {copy.titlebarHint}
          </div>
          {!nativeWindowControls && (
          <div
            className="remoteapp-titlebar"
            data-testid="remoteapp-titlebar"
            role="group"
            aria-label={copy.titlebar}
            tabIndex={0}
            onPointerDown={startDrag}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onDoubleClick={(event) => {
              if (event.target instanceof Element && event.target.closest("button")) return;
              if (modeRef.current === "maximized") restoreWindow();
              else maximizeWindow();
            }}
            onKeyDown={moveWithKeyboard}
          >
            <AppIcon
              icon={appIcon}
              name={appName}
              category={appCategory}
              size="sm"
              className="size-4 rounded-[4px] border-0 text-xs"
            />
            <span className="truncate text-xs font-medium">{appName}</span>
            {titlebarBadge && (
              <span className="rounded-full bg-accent px-2 py-0.5 text-xs text-muted-foreground">
                {titlebarBadge}
              </span>
            )}
            <div className="remoteapp-titlebar-controls ms-auto flex items-center gap-1">
              <div className="relative">
                <button
                  ref={snapButtonRef}
                  type="button"
                  data-window-control
                  className="remoteapp-titlebar-button"
                  aria-label={copy.snapMenu}
                  aria-haspopup="menu"
                  aria-expanded={snapOpen}
                  onClick={(event) => {
                    event.stopPropagation();
                    setSnapOpen((open) => !open);
                    setStartOpen(false);
                  }}
                >
                  <Grid2X2 className="size-3.5" aria-hidden="true" />
                </button>
                {snapOpen && (
                  <div
                    ref={snapPanelRef}
                    role="menu"
                    aria-label={copy.snapMenu}
                    className="remoteapp-popover end-0 top-8 w-44"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      className="remoteapp-popover-item"
                      onClick={() => applySnap("snapped-left")}
                    >
                      <PanelLeft className="size-4" aria-hidden="true" />
                      {copy.snapLeft}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="remoteapp-popover-item"
                      onClick={() => applySnap("snapped-right")}
                    >
                      <PanelRight className="size-4" aria-hidden="true" />
                      {copy.snapRight}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="remoteapp-popover-item"
                      onClick={() => applySnap("maximized")}
                    >
                      <Maximize2 className="size-4" aria-hidden="true" />
                      {copy.snapMax}
                    </button>
                  </div>
                )}
              </div>
              {!nativeWindowControls && (
                <button
                  type="button"
                  data-window-control
                  className="remoteapp-titlebar-button"
                  aria-label={copy.minimize}
                  onClick={minimizeWindow}
                >
                  <Minus className="size-3.5" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                data-window-control
                data-testid="window-maximize"
                className="remoteapp-titlebar-button"
                aria-label={mode === "maximized" ? copy.restore : copy.maximize}
                onClick={maximizeWindow}
              >
                {mode === "maximized" ? (
                  <Minimize2 className="size-3.5" aria-hidden="true" />
                ) : (
                  <Maximize2 className="size-3.5" aria-hidden="true" />
                )}
              </button>
              {!nativeWindowControls && (
                <button
                  type="button"
                  data-window-control
                  className="remoteapp-titlebar-button remoteapp-titlebar-button--close"
                  aria-label={copy.close}
                  onClick={onExit}
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
          )}
          {nativeWindowControls && (
            <div className="sr-only" role="group" aria-label={copy.titlebar} tabIndex={0}>
              <button
                type="button"
                data-testid="window-minimize-native"
                onClick={() => (onWindowAction ? onWindowAction("minimize") : minimizeWindow())}
              >
                {copy.minimize}
              </button>
              <button
                type="button"
                data-testid="window-maximize-native"
                onClick={() => (onWindowAction ? onWindowAction(remoteWindowState === "maximized" ? "restore" : "maximize") : maximizeWindow())}
              >
                {remoteWindowState === "maximized" ? copy.restore : copy.maximize}
              </button>
              <button type="button" onClick={onExit}>
                {copy.close}
              </button>
            </div>
          )}
          <div ref={contentRef} className="remoteapp-content" data-testid="remoteapp-content">
            {children}
          </div>
          <span className="remoteapp-resize-grip" aria-hidden="true" />

          {RESIZE_HANDLES.map((handle) => (
            <div
              key={handle.direction}
              role="separator"
              tabIndex={0}
              aria-label={copy.resize(copy.dirs[handle.direction])}
              aria-orientation={handle.direction === "n" || handle.direction === "s" ? "horizontal" : "vertical"}
              aria-valuemin={handle.direction === "n" || handle.direction === "s" ? MIN_HEIGHT : MIN_WIDTH}
              aria-valuemax={
                handle.direction === "n" || handle.direction === "s"
                  ? Math.max(MIN_HEIGHT, workArea().height)
                  : Math.max(MIN_WIDTH, workArea().width)
              }
              aria-valuenow={
                handle.direction === "n" || handle.direction === "s"
                  ? Math.round(geometry.height)
                  : Math.round(geometry.width)
              }
              className={cn(
                "remoteapp-resize-handle",
                handle.className,
                handle.corner ? "z-40" : "z-30",
              )}
              onPointerDown={startResize(handle.direction)}
              onPointerMove={moveResize}
              onPointerUp={endResize}
              onPointerCancel={endResize}
              onKeyDown={(event) => resizeWithKeyboard(handle.direction, event)}
            />
          ))}

          {!ready && (
            <div className="absolute inset-0 z-50 grid place-items-center bg-card">
              <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={copy.sizing} />
            </div>
          )}
        </section>
      </div>

      <DesktopFileExplorer open={explorerOpen} onClose={() => setExplorerOpen(false)} onOpenTransfers={onOpenFiles} />

      <footer className="remoteapp-taskbar" aria-label={copy.startMenu} style={{ height: TASKBAR_HEIGHT }}>
        <div className="relative">
          <button
            ref={startButtonRef}
            type="button"
            className="remoteapp-taskbar-button remoteapp-taskbar-start"
            onClick={toggleTaskbarStart}
            aria-haspopup="dialog"
            aria-expanded={startOpen}
            data-testid="remoteapp-start"
          >
            <span className="win10-logo" aria-hidden="true"><i /><i /><i /><i /></span>
            <span className="hidden sm:inline">{copy.apps}</span>
            <span className="sr-only"> — {copy.startMenu}</span>
          </button>
        </div>

        <Separator orientation="vertical" className="mx-1 h-6 bg-white/15" />

        <span className="win10-search" aria-hidden="true">
          {locale === "fa" ? "جستجو در ویندوز" : "Search Windows"}
        </span>

        <button
          ref={taskbarAppRef}
          type="button"
          className="remoteapp-taskbar-app"
          data-testid="remoteapp-taskbar-app"
          data-state={minimized ? "minimized" : active ? "active" : "inactive"}
          title={`${appName} — ${taskbarState}`}
          onPointerDown={() => {
            taskbarClickWasActiveRef.current = !minimizedRef.current && focusedRef.current;
          }}
          onClick={activateTaskbarApp}
        >
          <AppIcon icon={appIcon} name={appName} category={appCategory} size="sm" className="size-6 rounded-[5px] border-0 text-xs" />
          <span className="hidden max-w-44 truncate text-xs sm:inline">{appName}</span>
          <span className="sr-only"> — {copy.taskbarApp}, {taskbarState}</span>
          <span className={cn("absolute bottom-0 h-[2px] rounded-full transition-all", active ? "w-6 bg-brand" : minimized ? "w-2 bg-muted-foreground/60" : "w-3 bg-muted-foreground/40")} aria-hidden="true" />
        </button>

        <div className="ms-auto flex min-w-0 items-center gap-1">
          <div className="hidden items-center gap-2 pe-2 text-xs text-muted-foreground xl:flex">
            <span className="mono">{digits(Math.round(metrics.fps))} FPS</span>
            {metrics.codec && (
              <span className="mono" data-testid="session-codec" title={copy.codec}>
                {metrics.codec === "h264" ? "H.264" : metrics.codec.toUpperCase()}
              </span>
            )}
            <span className="mono">{metrics.latency === null ? "—" : `${digits(metrics.latency)} ms`}</span>
            <span className="mono">{formatBytes(metrics.bandwidth)}/s</span>
          </div>

          <span
            className="hidden items-center gap-1.5 rounded-full border border-border/70 px-2 py-1 text-xs text-muted-foreground sm:flex"
            role="status"
            aria-live="polite"
            aria-label={`${copy.connection}: ${statusLabel}`}
            title={`${copy.connection}: ${statusLabel}`}
          >
            <span className={cn("size-1.5 rounded-full", statusDot, statusTone === "ok" ? "" : "animate-pulse")} aria-hidden="true" />
            <span className="max-w-24 truncate">{statusLabel}</span>
          </span>

          <button type="button" className="remoteapp-tray-button" data-testid="session-clipboard" onClick={onOpenClipboard} aria-label={copy.clipboard} title={copy.clipboard}>
            <Clipboard className="size-4" aria-hidden="true" />
          </button>
          <button type="button" className="remoteapp-tray-button" onClick={() => setExplorerOpen(true)} aria-label={copy.files} title={copy.files}>
            <Files className="size-4" aria-hidden="true" />
          </button>
          <button
            id="session-keyboard-toggle"
            type="button"
            className="remoteapp-tray-button"
            onClick={onToggleKeyboard}
            aria-label={copy.keyboard}
            aria-expanded={keyboardOpen}
            title={copy.keyboard}
          >
            <Keyboard className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="remoteapp-tray-button"
            onClick={onToggleFullscreen}
            aria-label={isFullscreen ? copy.exitFullscreen : copy.fullscreen}
            aria-pressed={isFullscreen}
            title={isFullscreen ? copy.exitFullscreen : copy.fullscreen}
          >
            {isFullscreen ? <Minimize2 className="size-4" aria-hidden="true" /> : <Expand className="size-4" aria-hidden="true" />}
          </button>
          <button
            type="button"
            className="remoteapp-tray-button remoteapp-tray-button--end"
            onClick={onExit}
            aria-label={copy.endSession}
            title={copy.endSession}
          >
            <Power className="size-4" aria-hidden="true" />
          </button>

          <time
            className="remoteapp-clock ms-1 hidden text-end text-xs leading-tight text-muted-foreground sm:block"
            dateTime={now.toISOString()}
            aria-label={`${copy.clock}: ${dateFormatter.format(now)} ${timeFormatter.format(now)}`}
          >
            <span className="block font-mono text-xs text-foreground/90">{timeFormatter.format(now)}</span>
            <span className="block">{dateFormatter.format(now)}</span>
          </time>
        </div>

        {startOpen && (
          <div
            ref={startPanelRef}
            role="dialog"
            aria-modal="false"
            aria-label={copy.startMenu}
            className="remoteapp-start-panel"
            data-testid="remoteapp-start-panel"
          >
            <div className="flex items-center gap-2 border-b border-border/70 px-3 py-2.5">
              <span className="win10-logo" aria-hidden="true"><i /><i /><i /><i /></span>
              <div className="min-w-0">
                <p className="text-xs font-semibold">Windows</p>
                <p className="text-xs opacity-70">NetPlus</p>
              </div>
            </div>

            <div className="p-2">
              <p className="px-2 pb-1.5 text-xs font-medium opacity-70">{copy.apps}</p>
              {desktopEntries.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className="flex w-full items-center gap-2 rounded-control px-2 py-2 text-start hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white"
                  onClick={() => {
                    setStartOpen(false);
                    if (entry.id === appId) {
                      onWindowAction?.("restore");
                      setMinimized(false);
                      focusWindow();
                      measureRef.current?.();
                    } else {
                      onLaunchApp?.(entry.id);
                    }
                  }}
                >
                  <AppIcon icon={entry.icon} name={entry.name} kind={entry.kind} category={entry.category} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium">{entry.name}</span>
                    <span className="block text-xs opacity-70">
                      {entry.id === appId ? statusLabel : locale === "fa" ? "اجرا" : "Open"}
                    </span>
                  </span>
                  {entry.id === appId && active && <span className="text-xs text-success" aria-hidden="true">●</span>}
                </button>
              ))}
            </div>

            <div className="border-t border-border/70 p-2">
              <p className="px-2 pb-1.5 text-xs font-medium text-muted-foreground">{copy.quality}</p>
              <div className="flex gap-1" role="group" aria-label={copy.quality}>
                {qualityOptions.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={quality === option.value}
                    className={cn(
                      "flex-1 rounded-control px-2 py-1.5 text-xs transition-colors",
                      quality === option.value ? "bg-brand/15 text-brand" : "text-muted-foreground hover:bg-accent",
                    )}
                    onClick={() => onQualityChange(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="border-t border-border/70 p-2">
              <button type="button" className="remoteapp-popover-item" onClick={() => { setStartOpen(false); onBackToPortal(); }}>
                <AppWindow className="size-4" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block">{copy.portal}</span>
                  <span className="block text-xs text-muted-foreground">{copy.portalHint}</span>
                </span>
              </button>
              <button type="button" className="remoteapp-popover-item text-destructive" onClick={onExit}>
                <Power className="size-4" aria-hidden="true" />
                {copy.endSession}
              </button>
            </div>

            <p className="border-t border-border/70 px-3 py-2 text-xs leading-5 text-muted-foreground">{copy.oneAppNote}</p>
          </div>
        )}
      </footer>

      <div ref={liveRef} className="sr-only" role="status" aria-live="polite">
        {announcement}
      </div>
    </div>
  );
}

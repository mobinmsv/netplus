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
import { formatBytes } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { AppIcon } from "./AppIcon";

export type RemoteAppWindowMode = "normal" | "maximized" | "snapped-left" | "snapped-right";

export interface RemoteAppMetrics {
  fps: number;
  latency: number | null;
  bandwidth: number;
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
const TASKBAR_HEIGHT = 48;
const MIN_WIDTH = 360;
const MIN_HEIGHT = 260;
const SNAP_EDGE = 22;
const REMOTE_TOLERANCE = 8;
const RESIZE_GRACE_MS = 1_600;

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
    keyboardHint: "Text input for touch screens and virtual keyboards",
    closeKeyboard: "Close",
  },
} as const;

const RESIZE_HANDLES: { direction: ResizeDirection; className: string; corner: boolean }[] = [
  { direction: "n", className: "inset-x-3 top-0 h-2 cursor-n-resize", corner: false },
  { direction: "s", className: "inset-x-3 bottom-0 h-2 cursor-s-resize", corner: false },
  { direction: "w", className: "inset-y-3 left-0 w-2 cursor-w-resize", corner: false },
  { direction: "e", className: "inset-y-3 right-0 w-2 cursor-e-resize", corner: false },
  { direction: "nw", className: "left-0 top-0 size-3 cursor-nw-resize", corner: true },
  { direction: "ne", className: "right-0 top-0 size-3 cursor-ne-resize", corner: true },
  { direction: "sw", className: "left-0 bottom-0 size-3 cursor-sw-resize", corner: true },
  { direction: "se", className: "right-0 bottom-0 size-3 cursor-se-resize", corner: true },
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
  const width = Math.min(Math.max(160, rect.width), Math.max(160, work.width - 8));
  const height = Math.min(Math.max(120, rect.height), Math.max(120, work.height - 8));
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
  children,
}: RemoteAppDesktopProps) {
  const { locale, digits } = useI18n();
  const copy = COPY[locale];
  const storageKey = React.useMemo(
    () => `np.remoteapp.window.v2.${appId || appName.trim() || "session"}`,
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
  } | null>(null);
  const lastSentRef = React.useRef<{ width: number; height: number } | null>(null);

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
        pendingRef.current = null;
        setRemoteSizing(false);
        if (Math.abs(latest.width - expectedWidth) <= REMOTE_TOLERANCE && Math.abs(latest.height - expectedHeight) <= REMOTE_TOLERANCE) return;

        const stage = stageRef.current;
        if (!stage) return;
        const work = workArea();
        const dpr = window.devicePixelRatio || 1;
        const fitted = clampRect(
          {
            x: geometryRef.current.x,
            y: geometryRef.current.y,
            width: Math.round(latest.width / (dpr * scale)) + FRAME_BORDER * 2,
            height: Math.round(latest.height / (dpr * scale)) + TITLEBAR_HEIGHT + FRAME_BORDER * 2,
          },
          work,
        );
        normalRectRef.current = fitted;
        // The remote window is already at the captured size; remember it so the
        // ResizeObserver does not immediately ask for another (oscillating)
        // resize after the shell fits itself.
        lastSentRef.current = {
          width: Math.round(latest.width / (dpr * scale)),
          height: Math.round(latest.height / (dpr * scale)),
        };
        setMode("normal");
        setGeometry(fitted);
        setFixedSize(true);
        announce(copy.adaptedLive);
      }, RESIZE_GRACE_MS);
    };

    const measure = () => {
      if (!initializedRef.current || !readyRef.current || !connectedRef.current) return;
      if (minimizedRef.current) return;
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
      pendingRef.current = {
        width: remoteWidth,
        height: remoteHeight,
        timer: 0,
        attempts: 0,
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
    }
  }, [connected, frame.height, frame.width]);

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
    const work = workArea();
    const normal = clampRect(normalRectRef.current, work);
    normalRectRef.current = normal;
    setMinimized(false);
    setMode("normal");
    setGeometry(normal);
    announce(copy.restoredLive);
  }, [announce, copy.restoredLive, workArea]);

  const maximizeWindow = React.useCallback(() => {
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

  const applySnap = React.useCallback(
    (target: SnapTarget) => {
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
    setMinimized(true);
    focusedRef.current = false;
    setWindowFocused(false);
    setStartOpen(false);
    announce(copy.minimizedLive);
    window.requestAnimationFrame(() => taskbarAppRef.current?.focus());
  }, [announce, copy.minimizedLive]);

  const activateTaskbarApp = React.useCallback(() => {
    const wasActive = taskbarClickWasActiveRef.current;
    taskbarClickWasActiveRef.current = false;
    if (!minimizedRef.current && wasActive) {
      minimizeWindow();
      return;
    }
    if (minimizedRef.current) {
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
    if (event.button !== 0 || modeRef.current !== "normal") return;
    event.preventDefault();
    event.stopPropagation();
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

  return (
    <div
      className="remoteapp-desktop"
      dir={locale === "fa" ? "rtl" : "ltr"}
      data-testid="remoteapp-desktop"
    >
      <div className="remoteapp-wallpaper" aria-hidden="true" />
      <div className="remoteapp-desktop-brand" aria-hidden="true">
        <span className="remoteapp-desktop-brand-mark">N</span>
        <span>
          <strong>{appName}</strong>
          <span>{copy.desktopName} · {copy.assignedOnly}</span>
        </span>
      </div>

      <div ref={stageRef} className="remoteapp-stage" data-testid="remoteapp-stage">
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
          aria-hidden={minimized || !ready}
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
            visibility: ready ? "visible" : "hidden",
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
          <header
            className="remoteapp-titlebar"
            data-testid="remoteapp-titlebar"
            tabIndex={0}
            aria-label={copy.titlebar}
            aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown"
            title={copy.titlebarHint}
            onPointerDown={startDrag}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onDoubleClick={(event) => {
              const target = event.target;
              if (target instanceof Element && target.closest("button, a, [data-window-control]")) return;
              maximizeWindow();
            }}
            onKeyDown={moveWithKeyboard}
          >
            <AppIcon icon={appIcon} name={appName} category={appCategory} size="sm" className="size-6 rounded-[5px] border-0 text-[11px]" />
            <span id="remoteapp-window-title" className="min-w-0 flex-1 truncate text-xs font-medium">
              {appName}
            </span>
            {titlebarBadge && (
              <span
                className="hidden shrink-0 items-center gap-1 rounded-full border border-border/70 px-2 py-0.5 text-[10px] text-muted-foreground sm:flex"
                title={fixedSize ? copy.fixedSizeHint : undefined}
              >
                {remoteSizing && !fixedSize && <Loader2 className="size-2.5 animate-spin" aria-hidden="true" />}
                {titlebarBadge}
              </span>
            )}
            {!nativeWindowControls && <div className="remoteapp-titlebar-controls flex items-center gap-0.5" data-window-control>
              <div className="relative">
                <button
                  ref={snapButtonRef}
                  type="button"
                  className="remoteapp-titlebar-button"
                  onClick={() => {
                    setSnapOpen((open) => !open);
                    setStartOpen(false);
                  }}
                  aria-label={copy.snapMenu}
                  aria-haspopup="menu"
                  aria-expanded={snapOpen}
                  title={copy.snapMenu}
                >
                  <Grid2X2 className="size-3.5" aria-hidden="true" />
                </button>
                {snapOpen && (
                  <div
                    ref={snapPanelRef}
                    role="menu"
                    aria-label={copy.snapMenu}
                    className="remoteapp-popover end-0 top-[calc(100%+4px)] w-44"
                  >
                    <button type="button" role="menuitem" className="remoteapp-popover-item" onClick={() => applySnap("snapped-left")}>
                      <PanelLeft className="size-4" aria-hidden="true" /> {copy.snapLeft}
                    </button>
                    <button type="button" role="menuitem" className="remoteapp-popover-item" onClick={() => applySnap("snapped-right")}>
                      <PanelRight className="size-4" aria-hidden="true" /> {copy.snapRight}
                    </button>
                    <button type="button" role="menuitem" className="remoteapp-popover-item" onClick={() => applySnap("maximized")}>
                      <Maximize2 className="size-4" aria-hidden="true" /> {copy.snapMax}
                    </button>
                  </div>
                )}
              </div>
              <button type="button" className="remoteapp-titlebar-button" onClick={minimizeWindow} aria-label={copy.minimize} title={copy.minimize}>
                <Minus className="size-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="remoteapp-titlebar-button"
                onClick={maximizeWindow}
                aria-label={mode === "maximized" ? copy.restore : copy.maximize}
                title={mode === "maximized" ? copy.restore : copy.maximize}
              >
                {mode === "maximized" ? <Minimize2 className="size-3.5" aria-hidden="true" /> : <Maximize2 className="size-3.5" aria-hidden="true" />}
              </button>
              <button
                type="button"
                className="remoteapp-titlebar-button remoteapp-titlebar-button--close"
                onClick={onExit}
                aria-label={copy.close}
                title={copy.close}
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </div>}
          </header>

          <div id="remoteapp-window-help" className="sr-only">
            {copy.titlebarHint}
          </div>
          <div ref={contentRef} className="remoteapp-content" data-testid="remoteapp-content">
            {children}
          </div>
          <span className="remoteapp-resize-grip" aria-hidden="true" />

          {RESIZE_HANDLES.map((handle) => (
            <div
              key={handle.direction}
              role="separator"
              tabIndex={mode === "normal" ? 0 : -1}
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
                mode !== "normal" && "pointer-events-none",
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
            <span className="remoteapp-taskbar-logo" aria-hidden="true">N</span>
            <span className="hidden sm:inline">{copy.apps}</span>
            <span className="sr-only"> — {copy.startMenu}</span>
          </button>
        </div>

        <Separator orientation="vertical" className="mx-1 h-6 bg-border/70" />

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
          <AppIcon icon={appIcon} name={appName} category={appCategory} size="sm" className="size-6 rounded-[5px] border-0 text-[11px]" />
          <span className="hidden max-w-44 truncate text-xs sm:inline">{appName}</span>
          <span className="sr-only"> — {copy.taskbarApp}, {taskbarState}</span>
          <span className={cn("absolute bottom-0 h-[2px] rounded-full transition-all", active ? "w-6 bg-brand" : minimized ? "w-2 bg-muted-foreground/60" : "w-3 bg-muted-foreground/40")} aria-hidden="true" />
        </button>

        <div className="ms-auto flex min-w-0 items-center gap-1">
          <div className="hidden items-center gap-2 pe-2 text-[10px] text-muted-foreground xl:flex">
            <span className="mono">{digits(Math.round(metrics.fps))} FPS</span>
            <span className="mono">{metrics.latency === null ? "—" : `${digits(metrics.latency)} ms`}</span>
            <span className="mono">{formatBytes(metrics.bandwidth)}/s</span>
          </div>

          <span
            className="hidden items-center gap-1.5 rounded-full border border-border/70 px-2 py-1 text-[10px] text-muted-foreground sm:flex"
            role="status"
            aria-live="polite"
            aria-label={`${copy.connection}: ${statusLabel}`}
            title={`${copy.connection}: ${statusLabel}`}
          >
            <span className={cn("size-1.5 rounded-full", statusDot, statusTone === "ok" ? "" : "animate-pulse")} aria-hidden="true" />
            <span className="max-w-24 truncate">{statusLabel}</span>
          </span>

          <button type="button" className="remoteapp-tray-button" onClick={onOpenClipboard} aria-label={copy.clipboard} title={copy.clipboard}>
            <Clipboard className="size-4" aria-hidden="true" />
          </button>
          <button type="button" className="remoteapp-tray-button" onClick={onOpenFiles} aria-label={copy.files} title={copy.files}>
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
            className="remoteapp-clock ms-1 hidden text-end text-[10px] leading-tight text-muted-foreground sm:block"
            dateTime={now.toISOString()}
            aria-label={`${copy.clock}: ${dateFormatter.format(now)} ${timeFormatter.format(now)}`}
          >
            <span className="block font-mono text-[12px] text-foreground/90">{timeFormatter.format(now)}</span>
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
              <span className="remoteapp-taskbar-logo" aria-hidden="true">N</span>
              <div className="min-w-0">
                <p className="text-xs font-semibold">NetPlus</p>
                <p className="text-[10px] text-muted-foreground">{copy.assignedOnly}</p>
              </div>
            </div>

            <div className="p-2">
              <p className="px-2 pb-1.5 text-[10px] font-medium text-muted-foreground">{copy.currentApp}</p>
              <button
                type="button"
                className="flex w-full items-center gap-2 rounded-control px-2 py-2 text-start hover:bg-accent focus-visible:outline-2 focus-visible:outline-brand"
                onClick={() => {
                  setStartOpen(false);
                  focusWindow();
                  measureRef.current?.();
                }}
              >
                <AppIcon icon={appIcon} name={appName} category={appCategory} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium">{appName}</span>
                  <span className="block text-[10px] text-muted-foreground">{statusLabel}</span>
                </span>
                {active && <span className="text-[9px] text-success" aria-hidden="true">●</span>}
              </button>
            </div>

            <div className="border-t border-border/70 p-2">
              <p className="px-2 pb-1.5 text-[10px] font-medium text-muted-foreground">{copy.quality}</p>
              <div className="flex gap-1" role="group" aria-label={copy.quality}>
                {qualityOptions.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={quality === option.value}
                    className={cn(
                      "flex-1 rounded-control px-2 py-1.5 text-[11px] transition-colors",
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
                  <span className="block text-[10px] text-muted-foreground">{copy.portalHint}</span>
                </span>
              </button>
              <button type="button" className="remoteapp-popover-item text-destructive" onClick={onExit}>
                <Power className="size-4" aria-hidden="true" />
                {copy.endSession}
              </button>
            </div>

            <p className="border-t border-border/70 px-3 py-2 text-[10px] leading-5 text-muted-foreground">{copy.oneAppNote}</p>
          </div>
        )}
      </footer>

      <div ref={liveRef} className="sr-only" role="status" aria-live="polite">
        {announcement}
      </div>
    </div>
  );
}

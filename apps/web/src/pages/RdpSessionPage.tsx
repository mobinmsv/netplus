import * as React from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Expand, KeyRound, Languages, Loader2, MessageSquare, Mic, MicOff, Minus, Minimize2, Monitor, Plus, Printer, RefreshCw, RotateCcw, Send, ShieldCheck, Video, X } from "lucide-react";
import { Badge, Button, Dialog, Field, Input, useToast } from "@netplus/ui";
import { finalizeRdpRecording, get, post, uploadRdpRecordingChunk, wsUrl } from "../lib/api";
import type { RdpLaunchResponse } from "../../../../packages/shared/src/rdp";
import { AppIcon } from "../components/AppIcon";
import { audioDeviceErrorCode, startMicCapture, type MicCapture } from "../lib/pcm-audio";
import { bytesToBase64, RdpPcmAudioPlayer } from "../lib/rdp-media";
import { drawCaptureFrame } from "../lib/capture-canvas";
import { RdpDriveProvider } from "../lib/rdp-drive";
import {
  detectInputLanguageFromBrowser,
  inputLanguageLabel,
  keyboardLayoutId,
  otherInputLanguage,
  type InputLanguage,
} from "../lib/input-language";
import { useAuth } from "../lib/auth";
import {
  forgetPortalPassword,
  forgetWindowsPassword,
  recallPortalPassword,
  recallWindowsPassword,
  rememberWindowsPassword,
  windowsCredentialKey,
} from "../lib/session-credentials";
import { VideoCallDialog } from "../components/VideoCallDialog";
import type {
  RemoteAppExecuteResult,
  RemoteAppWindow,
  RemoteAppWindowCommand,
} from "../vendor/ironrdp-master/index";

interface ChatMessage {
  id: string;
  from: "user" | "admin";
  text: string;
  actorLabel: string | null;
  createdAt: string;
}

type Phase = "loading" | "credentials" | "connecting" | "connected" | "ended" | "error";

type IronUserInteraction = import("@devolutions/iron-remote-desktop").UserInteraction;
type IronRemoteDesktopElement = HTMLElement & { module?: unknown };
type IronRdpModule = typeof import("../vendor/ironrdp-master/index");

let ironInit: Promise<IronRdpModule> | null = null;

async function loadIronRdp() {
  const [, rdp] = await Promise.all([
    import("@devolutions/iron-remote-desktop"),
    import("../vendor/ironrdp-master/index"),
  ]);
  if (!ironInit) {
    ironInit = rdp
      .init("ERROR")
      .then(() => rdp)
      .catch((error) => {
        ironInit = null;
        throw error;
      });
  }
  const backend = await ironInit;
  return { rdp: backend };
}

function describeRailResult(result: RemoteAppExecuteResult): string | null {
  switch (result.result) {
    case "ok":
      return null;
    case "fileNotFound":
      return `برنامهٔ RemoteApp روی میزبان پیدا نشد (${result.program}).`;
    case "notInAllowList":
      return "این برنامه در فهرست مجاز RemoteApp میزبان نیست.";
    case "hookNotLoaded":
      return "سرویس RemoteApp میزبان آماده نیست (hook بارگذاری نشد).";
    case "sessionLocked":
      return "نشست ویندوز قفل است.";
    default:
      return `اجرای RemoteApp ناموفق بود (کد ${result.code}).`;
  }
}

function describeError(error: unknown): string {
  let raw = "";
  if (error instanceof Error) raw = error.message;
  else if (typeof error === "string") raw = error;
  else if (error && typeof error === "object") {
    const record = error as {
      message?: unknown;
      kind?: () => unknown;
      backtrace?: () => unknown;
      rdcleanpathDetails?: () => { errorCode?: number; httpStatusCode?: number } | undefined;
      code?: unknown;
    };
    if (typeof record.kind === "function") {
      const kind = Number(record.kind());
      if (kind === 1 || kind === 2) {
        return "ورود ویندوز ناموفق بود. رمز عبور حساب ویندوز را بررسی کنید.";
      }
      if (kind === 3) return "دسترسی به میزبان RDP رد شد.";
      if (kind === 4) {
        const details = record.rdcleanpathDetails?.();
        const errorCode = details?.errorCode;
        if (errorCode === 16384 || errorCode === 16386 || errorCode === 100 || errorCode === 102) {
          return "بلیت اتصال منقضی یا نامعتبر است؛ دوباره تلاش کنید.";
        }
        if (errorCode === 16385) return "مقصد RDP مجاز نیست.";
        if (errorCode === 103 || errorCode === 104) return "میزبان RDP در دسترس نیست.";
        if (errorCode === 105) return "اعتبارسنجی TLS یا گواهی میزبان RDP ناموفق بود.";
        return `دروازهٔ RDP خطا برگرداند${errorCode !== undefined ? ` (کد ${errorCode})` : ""}.`;
      }
      if (kind === 5) return "ارتباط با دروازهٔ RDP برقرار نشد. وضعیت شبکه را بررسی و دوباره تلاش کنید.";
      if (kind === 6) {
        let detail = "";
        try {
          if (typeof record.backtrace === "function") detail = String(record.backtrace());
        } catch {
          detail = "";
        }
        if (/rail|remote.?app|rdperp|alternate/i.test(detail)) {
          return "میزبان از RemoteApp/RAIL پشتیبانی نمی‌کند یا برنامهٔ انتخاب‌شده را نمی‌پذیرد.";
        }
        return "مذاکرهٔ پروتکل RDP با میزبان ناموفق بود.";
      }
    }
    if (typeof record.message === "string") raw = record.message;
    else if (typeof record.code === "string") raw = record.code;
    else if (typeof record.backtrace === "function") {
      try {
        raw = String(record.backtrace());
      } catch {
        raw = "";
      }
    }
  }
  if (/logon|credential|password|nla|STATUS_LOGON|401|unauthor/i.test(raw)) {
    return "ورود ویندوز ناموفق بود. رمز عبور حساب ویندوز را بررسی کنید.";
  }
  if (/ticket|rdcleanpath|proxy_auth|expired|revoked/i.test(raw)) {
    return "بلیت اتصال منقضی یا نامعتبر است؛ دوباره تلاش کنید.";
  }
  if (/read frame|not enough bytes|unexpected eof|\beof\b|connection reset|broken pipe|aborted|disconnected|shutdown/i.test(raw)) {
    return "ارتباط نشست RDP قطع شد؛ دوباره تلاش کنید.";
  }
  if (/tls|certificate|fingerprint/i.test(raw)) {
    return "اعتبارسنجی گواهی میزبان RDP ناموفق بود.";
  }
  if (/rail|remote.?app|rdperp/i.test(raw)) {
    return "میزبان از RemoteApp/RAIL پشتیبانی نمی‌کند یا برنامهٔ انتخاب‌شده را نمی‌پذیرد.";
  }
  if (/websocket|network|connect|timeout|closed|fetch/i.test(raw)) {
    return "ارتباط با دروازهٔ RDP برقرار نشد. وضعیت میزبان و دروازه را بررسی و دوباره تلاش کنید.";
  }
  return raw && raw !== "[object Object]" ? raw : "اتصال RDP ناموفق بود.";
}

function statusLabel(phase: Phase): string {
  switch (phase) {
    case "loading":
      return "در حال دریافت بلیت";
    case "credentials":
      return "نیازمند اعتبارنامهٔ ویندوز";
    case "connecting":
      return "در حال اتصال RDP";
    case "connected":
      return "متصل";
    case "ended":
      return "پایان‌یافته";
    case "error":
      return "خطا";
  }
}

function statusVariant(phase: Phase): "success" | "warning" | "destructive" | "secondary" | "outline" {
  if (phase === "connected") return "success";
  if (phase === "connecting" || phase === "loading" || phase === "credentials") return "warning";
  if (phase === "error") return "destructive";
  return "secondary";
}

export function RdpSessionPage() {
  const { applicationId = "" } = useParams<{ applicationId: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { user } = useAuth();
  const [phase, setPhase] = React.useState<Phase>("loading");
  const [launch, setLaunch] = React.useState<RdpLaunchResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [password, setPassword] = React.useState("");
  const [autoLoginActive, setAutoLoginActive] = React.useState(false);
  const autoLoginMarkerRef = React.useRef<string | null>(null);
  const [railWindows, setRailWindows] = React.useState<RemoteAppWindow[]>([]);
  const [railMessage, setRailMessage] = React.useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = React.useState(false);
  const [inputLanguage, setInputLanguage] = React.useState<InputLanguage>("en");

  const pageRef = React.useRef<HTMLDivElement | null>(null);
  const altShiftLatchRef = React.useRef(false);
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const elementRef = React.useRef<IronRemoteDesktopElement | null>(null);
  const interactionRef = React.useRef<IronUserInteraction | null>(null);
  const rdpModuleRef = React.useRef<IronRdpModule | null>(null);
  const credentialsRef = React.useRef({ username: "", domain: "", password: "" });
  const attemptRef = React.useRef(0);
  const [recordingState, setRecordingState] = React.useState<"idle" | "recording" | "error">("idle");
  const recorderRef = React.useRef<{
    recorder: MediaRecorder;
    stream: MediaStream;
    interval: number;
    launchId: string;
    startedAt: number;
  } | null>(null);
  const recordSeqRef = React.useRef(0);
  const recordQueueRef = React.useRef<Promise<void>>(Promise.resolve());
  const audioPlayerRef = React.useRef<RdpPcmAudioPlayer | null>(null);
  const driveProviderRef = React.useRef<RdpDriveProvider | null>(null);
  const printJobsRef = React.useRef<Map<number, Uint8Array[]>>(new Map());
  const [printOutputs, setPrintOutputs] = React.useState<{ id: string; name: string; url: string; bytes: number }[]>([]);
  const sideSocketRef = React.useRef<WebSocket | null>(null);
  const micCaptureRef = React.useRef<MicCapture | null>(null);
  const micSeqRef = React.useRef(0);
  const [micState, setMicState] = React.useState<"idle" | "starting" | "active" | "error">("idle");
  const [sideNotice, setSideNotice] = React.useState<string | null>(null);
  const [chatOpen, setChatOpen] = React.useState(false);
  const chatOpenRef = React.useRef(false);
  const [chatMessages, setChatMessages] = React.useState<ChatMessage[]>([]);
  const [chatText, setChatText] = React.useState("");
  const [chatBusy, setChatBusy] = React.useState(false);
  const [chatError, setChatError] = React.useState<string | null>(null);
  const [unreadChat, setUnreadChat] = React.useState(0);
  const lastChatCountRef = React.useRef(0);
  const [callOpen, setCallOpen] = React.useState(false);

  const closeMedia = React.useCallback(() => {
    const capture = micCaptureRef.current;
    micCaptureRef.current = null;
    capture?.stop();
    const socket = sideSocketRef.current;
    sideSocketRef.current = null;
    if (socket && socket.readyState === WebSocket.OPEN) {
      try {
        socket.send(JSON.stringify({ type: "mic.stop" }));
        socket.close(1000, "session_closed");
      } catch {
        /* already closing */
      }
    }
    audioPlayerRef.current?.close();
    audioPlayerRef.current = null;
    driveProviderRef.current = null;
    printJobsRef.current.clear();
    setMicState("idle");
    setSideNotice(null);
    setChatOpen(false);
    setChatMessages([]);
    setUnreadChat(0);
    lastChatCountRef.current = 0;
    setCallOpen(false);
  }, []);

  React.useEffect(() => {
    const onChange = () => setIsFullscreen(document.fullscreenElement === pageRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  React.useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
    });
    observer.observe(container);
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frame);
    };
  }, []);

  React.useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void document.exitFullscreen().catch(() => undefined);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isFullscreen]);

  React.useEffect(() => {
    if (phase !== "connected" && document.fullscreenElement === pageRef.current) {
      void document.exitFullscreen().catch(() => undefined);
    }
  }, [phase]);

  const toggleFullscreen = React.useCallback(async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
      const root = pageRef.current;
      if (!root || typeof root.requestFullscreen !== "function") {
        toast({ title: "مرورگر از حالت تمام‌صفحه پشتیبانی نمی‌کند.", variant: "error" });
        return;
      }
      setChatOpen(false);
      setCallOpen(false);
      await root.requestFullscreen();
    } catch {
      toast({ title: "ورود به حالت تمام‌صفحه ناموفق بود.", variant: "error" });
    }
  }, [toast]);

  React.useEffect(() => {
    if (phase !== "connected") return;
    let disposed = false;
    const onKeyDown = (event: KeyboardEvent) => {
      if (disposed || event.repeat) return;
      const isAlt = event.code === "AltLeft" || event.code === "AltRight";
      const isShift = event.code === "ShiftLeft" || event.code === "ShiftRight";
      if (!((isShift && event.altKey) || (isAlt && event.shiftKey))) return;
      if (altShiftLatchRef.current) return;
      altShiftLatchRef.current = true;
      setInputLanguage((current) => otherInputLanguage(current));
    };
    const onKeyUp = (event: KeyboardEvent) => {
      const isAlt = event.code === "AltLeft" || event.code === "AltRight";
      const isShift = event.code === "ShiftLeft" || event.code === "ShiftRight";
      if ((isAlt && !event.shiftKey) || (isShift && !event.altKey)) altShiftLatchRef.current = false;
    };
    const onBlur = () => {
      altShiftLatchRef.current = false;
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onBlur);
    return () => {
      disposed = true;
      altShiftLatchRef.current = false;
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [phase]);

  const openSideChannel = React.useCallback((launchData: RdpLaunchResponse) => {
    if (!launchData.wsToken || sideSocketRef.current) return;
    try {
      const socket = new WebSocket(
        wsUrl(`/ws/session/${encodeURIComponent(launchData.sessionId)}`),
        [`npv1.${launchData.wsToken}`],
      );
      sideSocketRef.current = socket;
      socket.onmessage = (event) => {
        if (typeof event.data !== "string") return;
        try {
          const message = JSON.parse(event.data) as { type?: string; state?: string; code?: string; message?: string };
          if (message.type === "mic.state") {
            if (message.state === "active") setMicState("active");
            else if (message.state === "failed") {
              setMicState("error");
              setSideNotice(
                message.code === "MIC_DENIED"
                  ? "میکروفون برای این برنامه مجاز نیست."
                  : message.code === "SECURE_CONTEXT_REQUIRED"
                    ? "میکروفون فقط روی HTTPS یا localhost در دسترس است."
                    : "راه‌اندازی میکروفون روی میزبان ناموفق بود.",
              );
            } else if (message.state === "stopped") setMicState("idle");
          } else if ((message.type === "notice" || message.type === "error") && message.message) {
            setSideNotice(message.message);
          }
        } catch {
          /* ignore malformed side-channel message */
        }
      };
      socket.onclose = () => {
        if (sideSocketRef.current === socket) sideSocketRef.current = null;
      };
    } catch {
      /* side-channel is optional for media/chat notifications */
    }
  }, []);

  const toggleMic = React.useCallback(async () => {
    if (!launch?.policy?.microphone) return;
    if (micState === "active" || micState === "starting" || micCaptureRef.current) {
      micCaptureRef.current?.stop();
      micCaptureRef.current = null;
      const socket = sideSocketRef.current;
      if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "mic.stop" }));
      setMicState("idle");
      return;
    }
    const socket = sideSocketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      setSideNotice("ارتباط جانبی نشست هنوز آماده نیست؛ چند لحظه بعد دوباره تلاش کنید.");
      return;
    }
    try {
      setMicState("starting");
      setSideNotice(null);
      const capture = await startMicCapture(
        (pcm) => {
          if (socket.readyState !== WebSocket.OPEN) return;
          socket.send(
            JSON.stringify({
              type: "mic.chunk",
              seq: micSeqRef.current++,
              sampleRate: 48_000,
              channels: 1,
              data: bytesToBase64(pcm),
            }),
          );
        },
        {
          onEnded: () => {
            micCaptureRef.current = null;
            setMicState("idle");
            try {
              socket.send(JSON.stringify({ type: "mic.stop" }));
            } catch {
              /* socket closed */
            }
          },
        },
      );
      micCaptureRef.current = capture;
      socket.send(JSON.stringify({ type: "mic.start" }));
    } catch (cause) {
      micCaptureRef.current?.stop();
      micCaptureRef.current = null;
      setMicState("error");
      const code = audioDeviceErrorCode(cause);
      setSideNotice(
        code === "SECURE_CONTEXT_REQUIRED"
          ? "میکروفون فقط روی HTTPS یا localhost در دسترس است."
          : "دسترسی به میکروفون ممکن نشد؛ مجوز مرورگر را بررسی کنید.",
      );
    }
  }, [launch, micState]);

  const loadChat = React.useCallback(async (sessionId: string) => {
    try {
      const result = await get<{ messages: ChatMessage[] }>(`/portal/sessions/${encodeURIComponent(sessionId)}/chat`);
      setChatMessages(result.messages);
      const previous = lastChatCountRef.current;
      if (result.messages.length > previous) {
        const added = result.messages.slice(previous);
        if (!chatOpenRef.current) {
          const incoming = added.filter((message) => message.from === "admin").length;
          if (incoming > 0) setUnreadChat((count) => count + incoming);
        }
      }
      lastChatCountRef.current = result.messages.length;
      setChatError(null);
    } catch (cause) {
      if (chatOpenRef.current) setChatError(cause instanceof Error ? cause.message : "دریافت گفتگو ناموفق بود");
    }
  }, []);

  React.useEffect(() => {
    chatOpenRef.current = chatOpen;
    if (chatOpen) {
      setUnreadChat(0);
      if (launch?.sessionId) void loadChat(launch.sessionId);
    }
  }, [chatOpen, launch?.sessionId, loadChat]);

  React.useEffect(() => {
    if (!launch?.sessionId || phase !== "connected") return;
    lastChatCountRef.current = 0;
    void loadChat(launch.sessionId);
    const timer = window.setInterval(() => void loadChat(launch.sessionId), 4000);
    return () => window.clearInterval(timer);
  }, [launch?.sessionId, phase, loadChat]);

  const sendChat = React.useCallback(async () => {
    if (!launch || !chatText.trim() || chatBusy) return;
    setChatBusy(true);
    setChatError(null);
    try {
      const result = await post<{ message: ChatMessage }>(
        `/portal/sessions/${encodeURIComponent(launch.sessionId)}/chat`,
        { text: chatText.trim() },
      );
      setChatText("");
      setChatMessages((current) => [...current, result.message]);
      lastChatCountRef.current += 1;
    } catch (cause) {
      setChatError(cause instanceof Error ? cause.message : "ارسال پیام ناموفق بود");
    } finally {
      setChatBusy(false);
    }
  }, [chatBusy, chatText, launch]);

  const stopRecording = React.useCallback(async () => {
    const current = recorderRef.current;
    if (!current) return;
    recorderRef.current = null;
    const durationMs = Math.max(100, Math.round(performance.now() - current.startedAt));
    window.clearInterval(current.interval);
    const stopped = new Promise<void>((resolve) => {
      if (current.recorder.state === "inactive") {
        resolve();
        return;
      }
      const timer = window.setTimeout(resolve, 2500);
      current.recorder.addEventListener(
        "stop",
        () => {
          window.clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      try {
        current.recorder.stop();
      } catch {
        window.clearTimeout(timer);
        resolve();
      }
    });
    await stopped;
    for (const track of current.stream.getTracks()) track.stop();
    await recordQueueRef.current.catch(() => undefined);
    try {
      await finalizeRdpRecording(current.launchId, durationMs);
    } catch {
      setRecordingState("error");
    }
  }, []);

  const startRecording = React.useCallback(async (launchId: string) => {
    if (recorderRef.current || typeof MediaRecorder === "undefined") return;
    const element = elementRef.current;
    if (!element) return;
    const startedAttempt = attemptRef.current;
    let remoteCanvas: HTMLCanvasElement | null = null;
    for (let index = 0; index < 120; index++) {
      if (attemptRef.current !== startedAttempt || elementRef.current !== element) return;
      const found = element.shadowRoot?.querySelector("canvas") as HTMLCanvasElement | null;
      if (found && found.width > 0 && found.height > 0) {
        remoteCanvas = found;
        break;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 50));
    }
    if (!remoteCanvas || recorderRef.current || attemptRef.current !== startedAttempt) return;
    const scale = Math.min(1, 1280 / remoteCanvas.width);
    const width = Math.max(2, Math.floor((remoteCanvas.width * scale) / 2) * 2);
    const height = Math.max(2, Math.floor((remoteCanvas.height * scale) / 2) * 2);
    const capture = document.createElement("canvas");
    capture.width = width;
    capture.height = height;
    const context = capture.getContext("2d");
    if (!context) return;
    const draw = () => {
      try {
        // The remote canvas can contain transparent pixels (RAIL); painting
        // over an uncleared capture canvas would leave the previous frame
        // visible as ghosting, so always start from an opaque black frame.
        drawCaptureFrame(context, remoteCanvas!, width, height);
      } catch {
        /* canvas not ready for this tick */
      }
    };
    draw();
    const interval = window.setInterval(draw, 200);
    let stream: MediaStream;
    try {
      stream = capture.captureStream(5);
    } catch {
      window.clearInterval(interval);
      return;
    }
    const mimeType = ["video/webm;codecs=vp8", "video/webm;codecs=vp9", "video/webm"].find((type) =>
      MediaRecorder.isTypeSupported(type),
    );
    if (!mimeType) {
      window.clearInterval(interval);
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 1_200_000 });
    const startedAt = performance.now();
    recorderRef.current = { recorder, stream, interval, launchId, startedAt };
    recorder.addEventListener("dataavailable", (event) => {
      const data = event.data;
      if (!data || data.size === 0) return;
      const seq = recordSeqRef.current++;
      recordQueueRef.current = recordQueueRef.current.then(async () => {
        try {
          await uploadRdpRecordingChunk(launchId, seq, data);
        } catch {
          if (recorderRef.current?.recorder === recorder) setRecordingState("error");
        }
      });
    });
    recorder.addEventListener("error", () => setRecordingState("error"));
    recorder.start(4000);
    setRecordingState("recording");
  }, []);

  const disposeSession = React.useCallback(() => {
    void stopRecording();
    closeMedia();
    setRecordingState("idle");
    const interaction = interactionRef.current;
    interactionRef.current = null;
    if (interaction) {
      try {
        interaction.shutdown();
      } catch {
        /* already disconnected */
      }
    }
    const element = elementRef.current;
    elementRef.current = null;
    element?.remove();
    containerRef.current?.replaceChildren();
  }, [closeMedia, stopRecording]);

  const loadLaunch = React.useCallback(async () => {
    if (!applicationId) {
      setPhase("error");
      setError("شناسهٔ برنامه در نشانی وجود ندارد.");
      return;
    }
    attemptRef.current += 1;
    disposeSession();
    setLaunch(null);
    setError(null);
    setRailWindows([]);
    setRailMessage(null);
    setPrintOutputs((current) => {
      for (const output of current) URL.revokeObjectURL(output.url);
      return [];
    });
    setPhase("loading");
    try {
      const response = await post<RdpLaunchResponse>(
        `/portal/applications/${encodeURIComponent(applicationId)}/launch`,
        {},
      );
      setLaunch(response);
      setPassword("");
      setPhase("credentials");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "دریافت بلیت RDP ناموفق بود.");
      setPhase("error");
    }
  }, [applicationId, disposeSession]);

  React.useEffect(() => {
    void loadLaunch();
    return () => {
      attemptRef.current += 1;
      disposeSession();
    };
  }, [disposeSession, loadLaunch]);

  const connectWithCredential = async (credentialPassword: string, autoLogin: boolean) => {
    if (!launch?.destination || phase === "connecting" || phase === "connected") return;
    if (launch.mode === "remoteapp" && !launch.remoteApp?.program) {
      setError("پیکربندی RemoteApp برای این برنامه کامل نیست.");
      setPhase("credentials");
      return;
    }
    if (!launch.credentialHint?.username || !credentialPassword) {
      setError("رمز عبور حساب ویندوز لازم است.");
      setPhase("credentials");
      return;
    }
    const accountKey = windowsCredentialKey(
      launch.credentialHint.domain ?? "",
      launch.credentialHint.username,
    );
    const ownAccount = launch.credentialHint.isOwnAccount !== false;
    const attempt = attemptRef.current + 1;
    attemptRef.current = attempt;
    setAutoLoginActive(autoLogin);
    setError(null);
    setRailWindows([]);
    setRailMessage(null);
    setSideNotice(null);
    setPhase("connecting");
    if (launch.policy?.audio) {
      if (!audioPlayerRef.current) audioPlayerRef.current = new RdpPcmAudioPlayer();
      void audioPlayerRef.current.resume().catch(() => undefined);
    }
    credentialsRef.current = {
      username: launch.credentialHint.username,
      domain: launch.credentialHint.domain ?? "",
      password: credentialPassword,
    };
    try {
      const { rdp } = await loadIronRdp();
      if (attemptRef.current !== attempt) return;
      rdpModuleRef.current = rdp;
      const element = document.createElement("iron-remote-desktop") as IronRemoteDesktopElement;
      element.setAttribute("scale", "fit");
      element.setAttribute("flexcenter", "true");
      element.setAttribute("verbose", "false");
      element.setAttribute("debugwasm", "ERROR");
      element.style.display = "block";
      element.style.width = "100%";
      element.style.height = "100%";
      element.module = rdp.Backend;
      elementRef.current = element;
      const container = containerRef.current;
      if (!container) throw new Error("محفظهٔ نمایشگر RDP آماده نیست");
      container.replaceChildren(element);
      const interaction = await new Promise<IronUserInteraction>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error("آماده‌سازی نمایشگر RDP طول کشید")), 20_000);
        element.addEventListener(
          "ready",
          (readyEvent) => {
            window.clearTimeout(timer);
            const detail = (readyEvent as CustomEvent<{ irgUserInteraction?: IronUserInteraction }>).detail;
            if (!detail?.irgUserInteraction) {
              reject(new Error("نمایشگر RDP آماده نشد"));
              return;
            }
            resolve(detail.irgUserInteraction);
          },
          { once: true },
        );
      });
      if (attemptRef.current !== attempt) {
        element.remove();
        return;
      }
      interactionRef.current = interaction;
      interaction.setEnableClipboard(true);
      const detectedLanguage = (await detectInputLanguageFromBrowser()) ?? "en";
      if (attemptRef.current !== attempt) return;
      setInputLanguage(detectedLanguage);
      const proxyAddress = `${wsUrl(launch.wsPath)}?launch=${encodeURIComponent(launch.launchId)}&ticket=${encodeURIComponent(launch.ticket)}`;
      let builder = interaction
        .configBuilder()
        .withDestination(launch.destination)
        .withProxyAddress(proxyAddress)
        .withAuthToken(launch.ticket)
        .withExtension(
          rdp.credentialsCallback(() => {
            const saved = credentialsRef.current;
            return {
              username: saved.username,
              password: saved.password,
              ...(saved.domain ? { domain: saved.domain } : {}),
            };
          }),
        )
        .withExtension(rdp.gfxH264(true))
        .withExtension(rdp.keyboardLayout(keyboardLayoutId(detectedLanguage)))
        .withExtension(rdp.clientName("NetPlus"));
      if (launch.mode === "remoteapp" && launch.remoteApp) {
        const remoteApp = launch.remoteApp;
        builder = builder
          .withExtension(
            rdp.remoteApp({
              program: remoteApp.program,
              ...(remoteApp.arguments ? { arguments: remoteApp.arguments } : {}),
              ...(remoteApp.workingDirectory
                ? { workingDirectory: remoteApp.workingDirectory }
                : {}),
            }),
          )
          .withExtension(
            rdp.railWindowsCallback((windows) => {
              if (attemptRef.current !== attempt) return;
              setRailWindows(
                Array.isArray(windows)
                  ? windows.map((window) => ({
                      id: Number(window.id),
                      title: String(window.title ?? ""),
                      state:
                        window.state === "minimized" || window.state === "maximized"
                          ? window.state
                          : "normal",
                      active: Boolean(window.active),
                    }))
                  : [],
              );
            }),
          )
          .withExtension(
            rdp.railExecuteResultCallback((result) => {
              if (attemptRef.current !== attempt) return;
              setRailMessage(describeRailResult(result));
            }),
          );
      }
      if (launch.policy?.audio) {
        if (!audioPlayerRef.current) audioPlayerRef.current = new RdpPcmAudioPlayer();
        builder = builder.withExtension(
          rdp.audioPlayback((message) => audioPlayerRef.current?.handle(message)),
        );
      }
      if (launch.policy?.printing) {
        builder = builder
          .withExtension(
            rdp.printers([
              {
                name: "NetPlus PDF",
                driverName: "Microsoft Print to PDF",
                deviceId: 2,
                isDefault: true,
                network: true,
              },
            ]),
          )
          .withExtension(
            rdp.printJobStreamCallbacks({
              onJobStart: (fileId) => {
                printJobsRef.current.set(fileId, []);
              },
              onJobData: (fileId, chunk) => {
                const parts = printJobsRef.current.get(fileId) ?? [];
                parts.push(chunk.slice());
                printJobsRef.current.set(fileId, parts);
              },
              onJobComplete: (fileId) => {
                const parts = printJobsRef.current.get(fileId) ?? [];
                printJobsRef.current.delete(fileId);
                if (!parts.length) return;
                const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
                const merged = new Uint8Array(total);
                let offset = 0;
                for (const part of parts) {
                  merged.set(part, offset);
                  offset += part.byteLength;
                }
                const isPdf =
                  merged.length >= 5 &&
                  merged[0] === 0x25 &&
                  merged[1] === 0x50 &&
                  merged[2] === 0x44 &&
                  merged[3] === 0x46;
                const blob = new Blob([merged.buffer as ArrayBuffer], {
                  type: isPdf ? "application/pdf" : "application/octet-stream",
                });
                const url = URL.createObjectURL(blob);
                const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
                const output = {
                  id: `print-${Date.now()}-${fileId}`,
                  name: `print-${stamp}.${isPdf ? "pdf" : "bin"}`,
                  url,
                  bytes: merged.byteLength,
                };
                setPrintOutputs((current) => [...current, output]);
                toast({
                  title: "سند چاپ از برنامه دریافت شد",
                  description: `${output.name} · ${Math.max(1, Math.round(output.bytes / 1024))} کیلوبایت`,
                  variant: "success",
                });
              },
              onJobError: (fileId) => {
                printJobsRef.current.delete(fileId);
                toast({ title: "دریافت سند چاپ ناموفق بود", variant: "error" });
              },
              onPrinterAnnounced: (_deviceId, accepted) => {
                if (!accepted) setSideNotice("چاپگر ریدایرکت‌شده توسط میزبان پذیرفته نشد.");
              },
            }),
          );
      }
      const driveProvider = new RdpDriveProvider((reply) => {
        const activeInteraction = interactionRef.current;
        const activeModule = rdpModuleRef.current;
        if (!activeInteraction || !activeModule) return;
        try {
          activeInteraction.invokeExtension(activeModule.driveReply(reply));
        } catch {
          /* session closed while answering a drive request */
        }
      });
      driveProviderRef.current = driveProvider;
      builder = builder
        .withExtension(rdp.drives([{ deviceId: 3, name: "NetPlus Shared" }]))
        .withExtension(rdp.driveRequestCallback((request) => driveProvider.handle(request)));
      const config = builder.build();
      const session = await interaction.connect(config);
      if (attemptRef.current !== attempt) {
        interaction.shutdown();
        return;
      }
      credentialsRef.current.password = "";
      setPassword("");
      setAutoLoginActive(false);
      interaction.setVisibility(true);
      setPhase("connected");
      if (launch.recording) {
        window.setTimeout(() => {
          if (attemptRef.current === attempt) void startRecording(launch.launchId);
        }, 100);
      }
      window.setTimeout(() => {
        if (attemptRef.current === attempt) openSideChannel(launch);
      }, 250);
      void session
        .run()
        .then((termination) => {
          if (attemptRef.current !== attempt) return;
          void stopRecording();
          interactionRef.current = null;
          setError(`نشست RDP پایان یافت (${termination.reason()}).`);
          setPhase("ended");
        })
        .catch((cause: unknown) => {
          if (attemptRef.current !== attempt) return;
          void stopRecording();
          interactionRef.current = null;
          setError(describeError(cause));
          setPhase("error");
        });
    } catch (cause) {
      if (attemptRef.current !== attempt) return;
      credentialsRef.current.password = "";
      disposeSession();
      setAutoLoginActive(false);
      if (autoLogin) {
        forgetWindowsPassword(accountKey);
        if (ownAccount && user?.id) forgetPortalPassword(user.id);
        setError(describeError(cause));
        setPhase("credentials");
        return;
      }
      setError(describeError(cause));
      setPhase("error");
    }
  };

  const connect = (event: React.FormEvent) => {
    event.preventDefault();
    if (!password || !launch?.credentialHint?.username) {
      setError("رمز عبور حساب ویندوز لازم است.");
      setPhase("credentials");
      return;
    }
    rememberWindowsPassword(
      windowsCredentialKey(launch.credentialHint.domain ?? "", launch.credentialHint.username),
      password,
    );
    void connectWithCredential(password, false);
  };

  React.useEffect(() => {
    if (phase !== "credentials" || !launch) return;
    const hint = launch.credentialHint;
    if (!hint?.username) return;
    if (autoLoginMarkerRef.current === launch.launchId) return;
    const ownAccount = hint.isOwnAccount !== false;
    const accountKey = windowsCredentialKey(hint.domain ?? "", hint.username);
    const cached =
      (ownAccount && user?.id ? recallPortalPassword(user.id) : null) ??
      recallWindowsPassword(accountKey);
    if (!cached) return;
    autoLoginMarkerRef.current = launch.launchId;
    void connectWithCredential(cached, true);
    // connectWithCredential is intentionally read from the current render; the
    // phase/launch guard above makes this run once per launch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, launch, user?.id]);

  const disconnect = () => {
    attemptRef.current += 1;
    disposeSession();
    setRailWindows([]);
    setRailMessage(null);
    setError("اتصال نشست قطع شد.");
    setPhase("ended");
  };

  const focusRemoteCanvas = () => {
    const canvas = elementRef.current?.shadowRoot?.querySelector("canvas");
    canvas?.focus?.();
  };

  const sendRailCommand = (windowId: number, command: RemoteAppWindowCommand) => {
    const interaction = interactionRef.current;
    const rdp = rdpModuleRef.current;
    if (!interaction || !rdp) return;
    try {
      interaction.invokeExtension(rdp.railWindowCommand(windowId, command));
      focusRemoteCanvas();
    } catch (cause) {
      setRailMessage(cause instanceof Error ? cause.message : "فرمان پنجرهٔ RemoteApp ناموفق بود.");
    }
  };

  const relaunchRemoteApp = () => {
    const interaction = interactionRef.current;
    const rdp = rdpModuleRef.current;
    const remoteApp = launch?.remoteApp;
    if (!interaction || !rdp || !remoteApp) return;
    setRailMessage(null);
    try {
      interaction.invokeExtension(
        rdp.railExecute({
          program: remoteApp.program,
          ...(remoteApp.arguments ? { arguments: remoteApp.arguments } : {}),
          ...(remoteApp.workingDirectory
            ? { workingDirectory: remoteApp.workingDirectory }
            : {}),
        }),
      );
      focusRemoteCanvas();
    } catch (cause) {
      setRailMessage(cause instanceof Error ? cause.message : "اجرای دوبارهٔ RemoteApp ناموفق بود.");
    }
  };

  const busy = phase === "loading" || phase === "connecting";

  return (
    <div
      ref={pageRef}
      data-testid="rdp-page"
      className="rdp-root flex h-[100dvh] min-h-0 flex-col overflow-hidden bg-[oklch(0.1_0.02_268)] text-foreground"
      dir="rtl"
    >
      {!isFullscreen && (
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-card/80 px-3 py-2 backdrop-blur">
        <Button variant="ghost" size="sm" onClick={() => navigate("/")} data-testid="rdp-back">
          <ArrowLeft className="size-4 rtl:rotate-180" /> بازگشت به پرتال
        </Button>
        {launch && (
          <AppIcon
            icon={launch.application.icon}
            name={launch.application.name}
            kind={launch.application.kind}
            size="sm"
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-sm font-semibold" data-testid="rdp-application-name">
              {launch?.application.name ?? "نشست RDP"}
            </h1>
            <Badge variant="outline">{launch?.mode === "remoteapp" ? "RemoteApp" : "دسکتاپ RDP"}</Badge>
          </div>
          <p className="terminal-label truncate">
            {launch?.destination
              ? launch.mode === "remoteapp" && launch.remoteApp
                ? `RemoteApp · ${launch.remoteApp.program} · ${launch.destination}`
                : `RDP · ${launch.destination}`
              : "RDP · IronRDP"}
          </p>
        </div>
        <Badge
          variant={statusVariant(phase)}
          className="gap-1"
          role="status"
          aria-live="polite"
          data-testid="rdp-status"
        >
          {busy ? <Loader2 className="size-3 animate-spin" /> : <ShieldCheck className="size-3" />}
          {statusLabel(phase)}
        </Badge>
        {phase === "connected" && (
          <Badge
            variant="outline"
            className="gap-1.5"
            role="status"
            aria-live="polite"
            title="زبان صفحه‌کلید (Alt+Shift)"
            data-testid="rdp-input-language"
          >
            <Languages className="size-3" aria-hidden="true" />
            {inputLanguageLabel(inputLanguage)}
          </Badge>
        )}
        {recordingState === "recording" && (
          <Badge variant="warning" className="gap-1" data-testid="rdp-recording-state">
            در حال ضبط
          </Badge>
        )}
        {recordingState === "error" && (
          <Badge variant="destructive" className="gap-1" data-testid="rdp-recording-state">
            خطای ضبط
          </Badge>
        )}
        {phase === "connected" && launch?.policy?.microphone && (
          <Button
            variant={micState === "active" ? "default" : "outline"}
            size="sm"
            onClick={() => void toggleMic()}
            disabled={micState === "starting"}
            aria-pressed={micState === "active"}
            data-testid="rdp-mic-toggle"
          >
            {micState === "active" ? <Mic className="size-4" /> : <MicOff className="size-4" />}
            {micState === "starting"
              ? "آماده‌سازی میکروفون…"
              : micState === "active"
                ? "میکروفون روشن"
                : "میکروفون"}
          </Button>
        )}
        {phase === "connected" && launch && (
          <Button variant="outline" size="sm" onClick={() => setChatOpen(true)} data-testid="rdp-chat-open">
            <MessageSquare className="size-4" /> گفتگو{unreadChat > 0 ? ` (${unreadChat})` : ""}
          </Button>
        )}
        {phase === "connected" && launch && (
          <Button variant="outline" size="sm" onClick={() => setCallOpen(true)} data-testid="rdp-video-call">
            <Video className="size-4" /> تماس تصویری
          </Button>
        )}
        {phase === "connected" && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void toggleFullscreen()}
            aria-label={isFullscreen ? "خروج از تمام‌صفحه" : "تمام‌صفحه"}
            aria-pressed={isFullscreen}
            title={isFullscreen ? "خروج از تمام‌صفحه" : "تمام‌صفحه"}
            data-testid="rdp-fullscreen"
          >
            {isFullscreen ? <Minimize2 className="size-4" /> : <Expand className="size-4" />}
            {isFullscreen ? "خروج از تمام‌صفحه" : "تمام‌صفحه"}
          </Button>
        )}
        {phase === "connected" && (
          <Button variant="outline" size="sm" onClick={disconnect} data-testid="rdp-disconnect">
            قطع اتصال
          </Button>
        )}
      </header>
      )}

      {!isFullscreen && sideNotice && (
        <div
          role="status"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-warning/10 px-3 py-1.5 text-xs leading-6 text-warning"
        >
          <span>{sideNotice}</span>
          <button
            type="button"
            aria-label="بستن پیام"
            className="rounded p-1 hover:bg-warning/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => setSideNotice(null)}
          >
            <X className="size-3" />
          </button>
        </div>
      )}

      {!isFullscreen && printOutputs.length > 0 && (
        <div
          data-testid="rdp-print-outputs"
          className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-card/70 px-3 py-1.5 text-xs"
        >
          <Printer className="size-3.5 text-brand" aria-hidden="true" />
          <span className="font-medium">سندهای چاپ دریافتی از برنامه:</span>
          {printOutputs.map((output) => (
            <a
              key={output.id}
              href={output.url}
              download={output.name}
              target="_blank"
              rel="noreferrer"
              className="rounded-control border border-border bg-background/60 px-2 py-0.5 text-primary underline"
            >
              {output.name} ({Math.max(1, Math.round(output.bytes / 1024))} KB)
            </a>
          ))}
        </div>
      )}

      {!isFullscreen && launch?.mode === "remoteapp" && phase === "connected" && (
        <nav
          aria-label="پنجره‌های RemoteApp"
          data-testid="rdp-rail-toolbar"
          className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border bg-card/70 px-3 py-1.5 text-xs"
        >
          <span className="terminal-label">پنجره‌های برنامه</span>
          {railWindows.length === 0 ? (
            <span className="text-muted-foreground" data-testid="rdp-rail-empty">
              در انتظار پنجرهٔ برنامه…
            </span>
          ) : (
            railWindows.map((window) => (
              <div
                key={window.id}
                data-testid={`rdp-rail-window-${window.id}`}
                className={`flex items-center gap-0.5 rounded-control border px-1 py-0.5 ${
                  window.active ? "border-brand/70 bg-brand/10" : "border-line bg-background/40"
                }`}
              >
                <button
                  type="button"
                  className="max-w-56 truncate px-1.5 py-0.5 text-start font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  title={window.title || "پنجرهٔ برنامه"}
                  onClick={() =>
                    sendRailCommand(window.id, window.state === "minimized" ? "restore" : "activate")
                  }
                >
                  {window.title || "پنجرهٔ برنامه"}
                  {window.state === "minimized" ? " (کمینه)" : ""}
                </button>
                <button
                  type="button"
                  aria-label={`کمینه کردن ${window.title || "پنجره"}`}
                  className="rounded p-1 hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() =>
                    sendRailCommand(window.id, window.state === "minimized" ? "restore" : "minimize")
                  }
                >
                  <Minus className="size-3" />
                </button>
                <button
                  type="button"
                  aria-label={`بزرگ‌نمایی ${window.title || "پنجره"}`}
                  className="rounded p-1 hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => sendRailCommand(window.id, "maximize")}
                >
                  <Plus className="size-3" />
                </button>
                <button
                  type="button"
                  aria-label={`بستن ${window.title || "پنجره"}`}
                  className="rounded p-1 hover:bg-destructive/15 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => sendRailCommand(window.id, "close")}
                >
                  <X className="size-3" />
                </button>
              </div>
            ))
          )}
          {launch.remoteApp && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={relaunchRemoteApp}
              data-testid="rdp-rail-relaunch"
            >
              <RotateCcw className="size-3" /> اجرای دوباره
            </Button>
          )}
          {railMessage && (
            <span role="alert" className="text-destructive" data-testid="rdp-rail-message">
              {railMessage}
            </span>
          )}
        </nav>
      )}

      <main data-rdp-stage className="relative min-h-0 flex-1 overflow-hidden bg-black">
        {launch?.mode === "remoteapp" && launch.wallpaperUrl && (
          <img
            src={launch.wallpaperUrl}
            alt=""
            aria-hidden="true"
            data-testid="rdp-wallpaper"
            className="pointer-events-none absolute inset-0 size-full object-cover"
            onError={(event) => {
              event.currentTarget.style.display = "none";
            }}
          />
        )}
        <div
          ref={containerRef}
          className="absolute inset-0"
          data-testid="rdp-stage"
          aria-label="مرحلهٔ نمایشگر RDP"
        />

        {phase !== "connected" && (
          <div className="absolute inset-0 z-10 grid place-items-center overflow-y-auto bg-background/85 p-4 backdrop-blur-sm">
            <div className="w-full max-w-md rounded-surface border border-border bg-card p-5 text-card-foreground shadow-overlay">
              {phase === "loading" && (
                <div className="flex items-center gap-3 text-sm text-muted-foreground" role="status">
                  <Loader2 className="size-4 animate-spin" /> در حال دریافت بلیت امن RDP…
                </div>
              )}

              {phase === "credentials" && launch && (
                <form onSubmit={(event) => void connect(event)} className="space-y-4" data-testid="rdp-credential-form">
                  <div>
                    <h2 className="flex items-center gap-2 text-base font-semibold">
                      <KeyRound className="size-4 text-brand" /> ورود به ویندوز
                    </h2>
                    <p className="mt-1 text-xs leading-6 text-muted-foreground">
                      {launch.credentialHint?.isOwnAccount === false
                        ? `دسکتاپ روی میزبان «${launch.hostName || "میزبان"}» با حساب ویندوزی تخصیص‌یافته اجرا می‌شود؛ رمز عبور همان حساب ویندوزی را وارد کنید. حساب‌های دیگر از این رمز استفاده نمی‌کنند.`
                        : `${launch.mode === "remoteapp" ? "برنامه" : "دسکتاپ"} روی میزبان «${launch.hostName || "میزبان"}» اجرا می‌شود. حساب ویندوزی شما از قبل مشخص است؛ فقط رمز عبور ویندوز را وارد کنید.`}
                    </p>
                  </div>
                  <div
                    className="space-y-1.5 rounded-control border-line border-border bg-secondary/40 p-3 text-xs"
                    data-testid="rdp-account-summary"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-muted-foreground">حساب ویندوزی</span>
                      <span className="mono font-medium text-foreground" dir="ltr" data-testid="rdp-fixed-username">
                        {launch.credentialHint?.domain ? `${launch.credentialHint.domain}\\` : ""}
                        {launch.credentialHint?.username ?? "—"}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-muted-foreground">میزبان</span>
                      <span className="font-medium text-foreground" data-testid="rdp-fixed-host">
                        {launch.hostName || "—"}
                      </span>
                    </div>
                  </div>
                  <Field label="رمز عبور ویندوز" htmlFor="rdp-password">
                    <Input
                      id="rdp-password"
                      type="password"
                      dir="ltr"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      autoComplete="current-password"
                      required
                      autoFocus
                      data-testid="rdp-password"
                    />
                  </Field>
                  {error && (
                    <p role="alert" className="text-xs leading-6 text-destructive" data-testid="rdp-error">
                      {error}
                    </p>
                  )}
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button type="button" variant="outline" onClick={() => void loadLaunch()} data-testid="rdp-retry">
                      <RefreshCw className="size-4" /> دریافت بلیت جدید
                    </Button>
                    <Button type="submit" disabled={!password} data-testid="rdp-connect">
                      <Monitor className="size-4" /> اتصال به {launch.mode === "remoteapp" ? "برنامه" : "دسکتاپ"}
                    </Button>
                  </div>
                </form>
              )}

              {phase === "connecting" && (
                <div className="space-y-3 text-center" role="status">
                  <Loader2 className="mx-auto size-8 animate-spin text-brand" />
                  <p className="text-sm font-medium">
                    {autoLoginActive ? "ورود خودکار با حساب ویندوزی…" : "در حال برقراری اتصال RDP (TLS / NLA)…"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {launch?.mode === "remoteapp"
                      ? "طی چند ثانیه پنجرهٔ برنامه (RemoteApp) نمایش داده می‌شود."
                      : "طی چند ثانیه پنجرهٔ دسکتاپ نمایش داده می‌شود."}
                  </p>
                  {autoLoginActive && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        attemptRef.current += 1;
                        disposeSession();
                        setAutoLoginActive(false);
                        setPassword("");
                        setError(null);
                        setPhase("credentials");
                      }}
                      data-testid="rdp-manual-login"
                    >
                      <KeyRound className="size-4" /> ورود دستی با رمز
                    </Button>
                  )}
                </div>
              )}

              {(phase === "ended" || phase === "error") && (
                <div className="space-y-3 text-center" data-testid="rdp-error-panel">
                  <Monitor className="mx-auto size-8 text-muted-foreground" />
                  <h2 className="text-base font-semibold">
                    {phase === "ended" ? "نشست RDP پایان یافت" : "اتصال RDP برقرار نشد"}
                  </h2>
                  {error && (
                    <p role="alert" className="text-xs leading-6 text-destructive" data-testid="rdp-error">
                      {error}
                    </p>
                  )}
                  <div className="flex justify-center gap-2">
                    <Button variant="outline" onClick={() => void loadLaunch()} data-testid="rdp-retry">
                      <RefreshCw className="size-4" /> تلاش دوباره
                    </Button>
                    <Button onClick={() => navigate("/")}>بازگشت به پرتال</Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      <Dialog
        open={chatOpen}
        onOpenChange={(open) => {
          if (!chatBusy) setChatOpen(open);
        }}
        title="گفتگوی نشست"
        description={launch ? `${launch.application.name} · ${launch.hostName}` : undefined}
        className="max-w-lg"
        footer={
          <Button variant="outline" onClick={() => setChatOpen(false)} disabled={chatBusy}>
            بستن
          </Button>
        }
      >
        <div className="space-y-3">
          {chatError && (
            <p role="alert" className="text-xs text-destructive">
              {chatError}
            </p>
          )}
          <div
            data-testid="rdp-chat-messages"
            className="scrollbar-thin max-h-72 min-h-32 space-y-2 overflow-y-auto rounded-control border border-border bg-muted/20 p-3"
          >
            {chatMessages.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                هنوز پیامی رد و بدل نشده است. پیام شما برای پشتیبانی/مدیر نشست ثبت می‌شود.
              </p>
            ) : (
              chatMessages.map((message) => (
                <div
                  key={message.id}
                  className={`flex ${message.from === "user" ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-[85%] rounded-control px-3 py-2 text-xs leading-6 ${
                      message.from === "user"
                        ? "bg-primary text-primary-foreground"
                        : "border border-border bg-card text-card-foreground"
                    }`}
                  >
                    <p className="whitespace-pre-wrap break-words" dir="auto">
                      {message.text}
                    </p>
                    <p
                      className={`mt-1 text-[11px] ${
                        message.from === "user" ? "opacity-75" : "text-muted-foreground"
                      }`}
                    >
                      {message.from === "admin" ? message.actorLabel || "پشتیبانی" : "شما"} ·{" "}
                      {new Date(message.createdAt).toLocaleTimeString("fa-IR", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
          <form
            className="flex items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void sendChat();
            }}
          >
            <Input
              value={chatText}
              onChange={(event) => setChatText(event.target.value)}
              placeholder="پیام خود را بنویسید…"
              aria-label="متن پیام گفتگو"
              maxLength={2000}
              disabled={chatBusy}
              data-testid="rdp-chat-input"
            />
            <Button type="submit" disabled={chatBusy || !chatText.trim()} data-testid="rdp-chat-send">
              {chatBusy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
              ارسال
            </Button>
          </form>
        </div>
      </Dialog>

      <VideoCallDialog
        open={callOpen && Boolean(launch?.sessionId)}
        onOpenChange={setCallOpen}
        sessionId={launch?.sessionId ?? ""}
        role="user"
        sessionLabel={launch ? `${launch.application.name} · ${launch.hostName}` : undefined}
      />
    </div>
  );
}

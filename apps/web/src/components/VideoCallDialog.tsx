import * as React from "react";
import { Camera, CameraOff, Loader2, Mic, MicOff, MonitorUp, PhoneOff } from "lucide-react";
import { Badge, Button, Dialog } from "@netplus/ui";
import { wsUrl } from "../lib/api";

type CallStatus = "starting" | "waiting" | "connecting" | "connected" | "ended" | "error";

interface SignalMessage {
  kind?: string;
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
}

export function VideoCallDialog({
  open,
  onOpenChange,
  sessionId,
  role,
  sessionLabel,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionId: string;
  role: "user" | "admin";
  sessionLabel?: string;
}) {
  const [status, setStatus] = React.useState<CallStatus>("starting");
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [localStream, setLocalStream] = React.useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = React.useState<MediaStream | null>(null);
  const [muted, setMuted] = React.useState(false);
  const [cameraOn, setCameraOn] = React.useState(true);
  const localVideoRef = React.useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = React.useRef<HTMLVideoElement | null>(null);
  const socketRef = React.useRef<WebSocket | null>(null);
  const pcRef = React.useRef<RTCPeerConnection | null>(null);
  const localStreamRef = React.useRef<MediaStream | null>(null);
  const makingOfferRef = React.useRef(false);
  const openRef = React.useRef(open);
  openRef.current = open;

  React.useEffect(() => {
    if (!localVideoRef.current) return;
    localVideoRef.current.srcObject = localStream;
  }, [localStream]);
  React.useEffect(() => {
    if (!remoteVideoRef.current) return;
    remoteVideoRef.current.srcObject = remoteStream;
  }, [remoteStream]);

  React.useEffect(() => {
    if (!open) return;
    let disposed = false;
    const state = { status: "starting" as CallStatus };
    const updateStatus = (next: CallStatus) => {
      state.status = next;
      if (!disposed) setStatus(next);
    };
    setError(null);
    setNotice(null);
    setMuted(false);
    setCameraOn(true);
    setRemoteStream(null);
    updateStatus("starting");

    const cleanup = () => {
      const socket = socketRef.current;
      socketRef.current = null;
      if (socket && socket.readyState === WebSocket.OPEN) {
        try {
          socket.send(JSON.stringify({ type: "call.leave" }));
        } catch {
          /* already closing */
        }
        socket.close(1000, "call_ended");
      }
      const pc = pcRef.current;
      pcRef.current = null;
      if (pc) {
        try {
          pc.onicecandidate = null;
          pc.ontrack = null;
          pc.onconnectionstatechange = null;
          pc.close();
        } catch {
          /* already closed */
        }
      }
      const stream = localStreamRef.current;
      localStreamRef.current = null;
      if (stream) {
        for (const track of stream.getTracks()) track.stop();
      }
      setLocalStream(null);
      setRemoteStream(null);
    };

    const sendSignal = (signal: SignalMessage) => {
      const socket = socketRef.current;
      if (!socket || socket.readyState !== WebSocket.OPEN) return;
      socket.send(JSON.stringify({ type: "call.signal", signal }));
    };

    const makeOffer = async () => {
      const pc = pcRef.current;
      if (!pc || makingOfferRef.current || disposed) return;
      makingOfferRef.current = true;
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        sendSignal({ kind: "offer", sdp: pc.localDescription ?? offer });
        updateStatus("connecting");
      } catch {
        if (!disposed) setError("آماده‌سازی تماس تصویری ناموفق بود");
      } finally {
        makingOfferRef.current = false;
      }
    };

    const run = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        updateStatus("error");
        setError("مرورگر یا صفحه‌ی فعلی اجازه‌ی دسترسی به دوربین و میکروفون را نمی‌دهد (HTTPS یا localhost لازم است).");
        return;
      }
      let stream: MediaStream | null = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      } catch {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          if (!disposed) setNotice("دوربین در دسترس نیست؛ تماس صوتی WebRTC برقرار می‌شود.");
        } catch {
          if (!disposed) {
            updateStatus("error");
            setError("دسترسی به دوربین/میکروفون ممکن نشد؛ مجوز مرورگر یا وجود دستگاه را بررسی کنید.");
          }
          return;
        }
      }
      if (disposed) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      localStreamRef.current = stream;
      setLocalStream(stream);
      const pc = new RTCPeerConnection({ iceServers: [] });
      pcRef.current = pc;
      for (const track of stream.getTracks()) pc.addTrack(track, stream);
      pc.onicecandidate = (event) => {
        if (event.candidate) sendSignal({ kind: "candidate", candidate: event.candidate.toJSON() });
      };
      pc.ontrack = (event) => {
        const remote = event.streams[0] ?? new MediaStream([event.track]);
        setRemoteStream(remote);
        updateStatus("connected");
        if (event.track.kind === "video" && remote.getVideoTracks().length === 0) setCameraOn(false);
      };
      pc.onconnectionstatechange = () => {
        if (disposed) return;
        if (pc.connectionState === "connected") updateStatus("connected");
        else if (pc.connectionState === "failed") {
          updateStatus("error");
          setError("اتصال WebRTC برقرار نشد؛ هر دو طرف باید به شبکه‌ی در دسترس متصل باشند.");
        }
      };

      const socket = new WebSocket(`${wsUrl("/ws/call")}?session=${encodeURIComponent(sessionId)}`);
      socketRef.current = socket;
      socket.onopen = () => {
        if (!disposed) updateStatus("waiting");
      };
      socket.onerror = () => {
        if (!disposed) {
          updateStatus("error");
          setError("ارتباط سیگنالینگ تماس برقرار نشد.");
        }
      };
      socket.onclose = () => {
        if (!disposed && state.status !== "ended" && state.status !== "error") {
          updateStatus("waiting");
        }
      };
      socket.onmessage = (event) => {
        if (typeof event.data !== "string") return;
        try {
          const message = JSON.parse(event.data) as {
            type?: string;
            joined?: boolean;
            signal?: SignalMessage;
          };
          if (message.type === "call.peer") {
            if (message.joined) {
              updateStatus("connecting");
              if (role === "admin") void makeOffer();
            } else {
              updateStatus("waiting");
              setRemoteStream(null);
            }
            return;
          }
          if (message.type !== "call.signal" || !message.signal) return;
          const signal = message.signal;
          if (signal.kind === "hangup") {
            updateStatus("ended");
            setNotice("تماس تصویری پایان یافت.");
            return;
          }
          void (async () => {
            const current = pcRef.current;
            if (!current) return;
            if (signal.kind === "offer" && signal.sdp) {
              await current.setRemoteDescription(signal.sdp);
              const answer = await current.createAnswer();
              await current.setLocalDescription(answer);
              sendSignal({ kind: "answer", sdp: current.localDescription ?? answer });
            } else if (signal.kind === "answer" && signal.sdp) {
              await current.setRemoteDescription(signal.sdp);
            } else if (signal.kind === "candidate" && signal.candidate) {
              await current.addIceCandidate(signal.candidate).catch(() => undefined);
            }
          })().catch(() => {
            if (!disposed) setError("تبادل اطلاعات اتصال WebRTC ناموفق بود.");
          });
        } catch {
          /* ignore malformed signal */
        }
      };
    };
    void run();
    return () => {
      disposed = true;
      cleanup();
    };
  }, [open, sessionId, role]);

  const hangup = () => {
    const socket = socketRef.current;
    if (socket && socket.readyState === WebSocket.OPEN) {
      try {
        socket.send(JSON.stringify({ type: "call.signal", signal: { kind: "hangup" } }));
      } catch {
        /* ignore */
      }
    }
    onOpenChange(false);
  };

  const toggleMute = () => {
    const stream = localStreamRef.current;
    const audio = stream?.getAudioTracks()[0];
    if (!audio) return;
    audio.enabled = !audio.enabled;
    setMuted(!audio.enabled);
  };

  const toggleCamera = () => {
    const stream = localStreamRef.current;
    const video = stream?.getVideoTracks()[0];
    if (!video) return;
    video.enabled = !video.enabled;
    setCameraOn(video.enabled);
  };

  const statusLabel =
    status === "starting"
      ? "در حال آماده‌سازی دوربین و میکروفون…"
      : status === "waiting"
        ? "در انتظار پیوستن طرف مقابل…"
        : status === "connecting"
          ? "در حال برقراری ارتباط WebRTC…"
          : status === "connected"
            ? "تماس متصل است"
            : status === "ended"
              ? "تماس پایان یافت"
              : "خطای تماس";

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onOpenChange(false);
      }}
      title="تماس تصویری WebRTC"
      description={sessionLabel ? `${sessionLabel} · اتصال مستقیم WebRTC (شبکه‌ی محلی/همین دستگاه؛ TURN پیکربندی نشده)` : undefined}
      className="max-w-3xl"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            بستن
          </Button>
          <Button variant="destructive" onClick={hangup} data-testid="video-call-hangup">
            <PhoneOff className="size-4" /> پایان تماس
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Badge
            variant={
              status === "connected" ? "success" : status === "error" ? "destructive" : "warning"
            }
            className="gap-1"
            data-testid="video-call-status"
          >
            {(status === "starting" || status === "connecting") && <Loader2 className="size-3 animate-spin" />}
            <MonitorUp className="size-3" aria-hidden="true" />
            {statusLabel}
          </Badge>
          {role === "admin" && status === "waiting" && (
            <span className="text-muted-foreground">
              کاربر در صفحه‌ی نشست اعلان دریافت می‌کند؛ با زدن «تماس تصویری» به تماس می‌پیوندد.
            </span>
          )}
        </div>

        <div className="relative overflow-hidden rounded-surface border border-border bg-black">
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            className="aspect-video max-h-[52vh] w-full bg-black object-contain"
            aria-label="ویدئوی طرف مقابل"
            data-testid="video-call-remote"
          />
          {!remoteStream && (
            <div className="pointer-events-none absolute inset-0 grid place-items-center px-4 text-center text-xs leading-6 text-white/80">
              {status === "waiting"
                ? "در انتظار طرف مقابل…"
                : status === "connecting" || status === "starting"
                  ? "در حال اتصال…"
                  : status === "error"
                    ? error || "تماس برقرار نشد."
                    : "تماس پایان یافت."}
            </div>
          )}
          <div className="absolute bottom-2 end-2 w-28 overflow-hidden rounded-control border border-white/25 bg-black shadow-overlay sm:w-36">
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className="aspect-video w-full bg-neutral-900 object-cover"
              aria-label="پیش‌نمایش دوربین شما"
              data-testid="video-call-local"
            />
          </div>
        </div>

        {notice && (
          <p role="status" className="rounded-control border border-warning/40 bg-warning/10 p-2.5 text-xs leading-6 text-warning">
            {notice}
          </p>
        )}
        {error && (
          <p role="alert" className="rounded-control border border-destructive/40 bg-destructive/10 p-2.5 text-xs leading-6 text-destructive">
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant={muted ? "destructive" : "outline"}
            size="sm"
            onClick={toggleMute}
            disabled={!localStream}
            aria-pressed={muted}
            data-testid="video-call-mute"
          >
            {muted ? <MicOff className="size-4" /> : <Mic className="size-4" />}
            {muted ? "میکروفون بسته" : "میکروفون باز"}
          </Button>
          <Button
            type="button"
            variant={cameraOn ? "outline" : "destructive"}
            size="sm"
            onClick={toggleCamera}
            disabled={!localStream || !localStream.getVideoTracks().length}
            aria-pressed={cameraOn}
            data-testid="video-call-camera"
          >
            {cameraOn ? <Camera className="size-4" /> : <CameraOff className="size-4" />}
            {cameraOn ? "دوربین روشن" : "دوربین بسته"}
          </Button>
        </div>
        <p className="text-xs leading-6 text-muted-foreground">
          صدا و تصویر به‌صورت مستقیم بین دو مرورگر (WebRTC) رد و بدل می‌شوند و روی سرور ذخیره نمی‌شوند. برای کار در شبکه‌های
          مختلف به TURN عمومی نیاز است که در این نصب پیکربندی نشده است.
        </p>
      </div>
    </Dialog>
  );
}

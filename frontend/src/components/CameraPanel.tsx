"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError, detectFrame, type Detection } from "@/lib/api";

type CameraState = "off" | "starting" | "on" | "stopping";
type DetectionPhase = "idle" | "sending" | "live" | "error";

const FPS_OPTIONS = [
  { value: 0.5, label: "1 frame / 2s" },
  { value: 1, label: "1 fps" },
  { value: 2, label: "2 fps" },
  { value: 4, label: "4 fps" },
] as const;

const BOX_COLOR = "#34d399";

function describeCameraError(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError") {
      return "Camera access was denied. Allow camera permission and try again.";
    }
    if (error.name === "NotFoundError") {
      return "No camera was found on this device.";
    }
    if (error.name === "NotReadableError") {
      return "The camera is already in use by another application.";
    }
  }
  return "Could not start the camera.";
}

function describeDetectionError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.kind === "network") {
      return "Backend unreachable — detections are paused until the API is back.";
    }
    return error.message;
  }
  return "Detection failed on an unknown error.";
}

export default function CameraPanel() {
  const [cameraState, setCameraState] = useState<CameraState>("off");
  const [detectionPhase, setDetectionPhase] = useState<DetectionPhase>("idle");
  const [detections, setDetections] = useState<Detection[]>([]);
  const [inferenceMs, setInferenceMs] = useState<number | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [detectionError, setDetectionError] = useState<string | null>(null);
  const [fps, setFps] = useState<number>(1);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const captureRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const inFlightRef = useRef(false);
  const stoppedRef = useRef(false);

  const drawDetections = useCallback((boxes: Detection[]) => {
    const video = videoRef.current;
    const canvas = overlayRef.current;
    if (!video || !canvas) return;

    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) return;

    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext("2d");
    if (!context) return;

    context.clearRect(0, 0, width, height);
    context.lineWidth = Math.max(2, Math.round(width / 480));
    context.font = `${Math.max(12, Math.round(width / 50))}px Arial, sans-serif`;

    for (const detection of boxes) {
      const { x1, y1, x2, y2 } = detection.box;
      const boxWidth = Math.max(0, x2 - x1);
      const boxHeight = Math.max(0, y2 - y1);

      context.strokeStyle = BOX_COLOR;
      context.strokeRect(x1, y1, boxWidth, boxHeight);

      const label = `${detection.label} ${(detection.confidence * 100).toFixed(0)}%`;
      const textWidth = context.measureText(label).width;
      const labelHeight = context.font ? parseInt(context.font, 10) + 8 : 20;
      const labelY = Math.max(0, y1 - labelHeight);

      context.fillStyle = BOX_COLOR;
      context.fillRect(x1, labelY, textWidth + 10, labelHeight);
      context.fillStyle = "#04110a";
      context.fillText(label, x1 + 5, labelY + labelHeight - 6);
    }
  }, []);

  const clearOverlay = useCallback(() => {
    const canvas = overlayRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
  }, []);

  const captureAndDetect = useCallback(async () => {
    if (inFlightRef.current || stoppedRef.current) return;

    const video = videoRef.current;
    if (!video || video.readyState < 2 || !video.videoWidth) return;

    inFlightRef.current = true;
    setDetectionPhase("sending");

    const capture = captureRef.current ?? document.createElement("canvas");
    captureRef.current = capture;
    capture.width = video.videoWidth;
    capture.height = video.videoHeight;

    const context = capture.getContext("2d");
    if (!context) {
      inFlightRef.current = false;
      setDetectionPhase("error");
      setDetectionError("Could not capture a frame from the camera.");
      return;
    }

    context.drawImage(video, 0, 0, capture.width, capture.height);

    const blob = await new Promise<Blob | null>((resolve) =>
      capture.toBlob(resolve, "image/jpeg", 0.8),
    );

    if (!blob || stoppedRef.current) {
      inFlightRef.current = false;
      return;
    }

    try {
      const result = await detectFrame(blob);
      if (stoppedRef.current) return;
      setDetections(result.detections);
      setInferenceMs(result.inferenceMs);
      setDetectionError(null);
      setDetectionPhase("live");
      drawDetections(result.detections);
    } catch (error) {
      if (stoppedRef.current) return;
      setDetectionError(describeDetectionError(error));
      setDetectionPhase("error");
    } finally {
      inFlightRef.current = false;
    }
  }, [drawDetections]);

  const startDetectionLoop = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    void captureAndDetect();
    timerRef.current = setInterval(() => {
      void captureAndDetect();
    }, Math.round(1000 / fps));
  }, [captureAndDetect, fps]);

  const stopDetectionLoop = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const startCamera = useCallback(async () => {
    if (cameraState === "starting" || cameraState === "on") return;

    setCameraState("starting");
    setCameraError(null);
    setDetectionError(null);
    stoppedRef.current = false;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: false,
      });
      streamRef.current = stream;

      const video = videoRef.current;
      if (!video) throw new Error("Video element is unavailable.");
      video.srcObject = stream;
      await video.play();

      setCameraState("on");
      setDetectionPhase("sending");
    } catch (error) {
      stopDetectionLoop();
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setCameraError(describeCameraError(error));
      setCameraState("off");
      setDetectionPhase("idle");
    }
  }, [cameraState, stopDetectionLoop]);

  const stopCamera = useCallback(() => {
    stoppedRef.current = true;
    setCameraState("stopping");
    stopDetectionLoop();

    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;

    const video = videoRef.current;
    if (video) {
      video.pause();
      video.srcObject = null;
    }

    inFlightRef.current = false;
    clearOverlay();
    setDetections([]);
    setInferenceMs(null);
    setDetectionError(null);
    setDetectionPhase("idle");
    setCameraState("off");
  }, [clearOverlay, stopDetectionLoop]);

  useEffect(() => {
    if (cameraState !== "on") return;
    startDetectionLoop();
    return stopDetectionLoop;
  }, [fps, cameraState, startDetectionLoop, stopDetectionLoop]);

  useEffect(() => {
    return () => {
      stoppedRef.current = true;
      stopDetectionLoop();
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, [stopDetectionLoop]);

  const cameraRunning = cameraState === "on" || cameraState === "stopping";
  const busy = cameraState === "starting" || cameraState === "stopping";

  const statusDotClass =
    cameraError || detectionPhase === "error"
      ? "bg-rose-400"
      : detectionPhase === "sending"
        ? "bg-amber-400 animate-pulse"
        : detectionPhase === "live"
          ? "bg-emerald-400"
          : "bg-slate-500";

  const statusLabel = cameraError
    ? "Camera error"
    : detectionPhase === "error"
      ? "Detection error"
      : cameraState === "starting"
        ? "Starting camera"
        : cameraState === "stopping"
          ? "Stopping"
          : detectionPhase === "sending"
            ? "Detecting (sending frame)"
            : detectionPhase === "live"
              ? "Live detection"
              : "Camera off";

  return (
    <div className="w-full rounded-2xl border border-white/[0.09] bg-[#0d111b]/90 p-5 shadow-2xl shadow-black/20 sm:p-7">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-white">Live detection</p>
          <p className="mt-1 text-xs text-slate-500">
            Camera frames · YOLO via FastAPI
          </p>
        </div>
        <span
          className="flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] font-medium text-slate-300"
          role="status"
          aria-live="polite"
        >
          <span className={`h-2 w-2 rounded-full ${statusDotClass}`} />
          {statusLabel}
        </span>
      </div>

      <div className="relative mt-5 overflow-hidden rounded-xl border border-white/[0.07] bg-black/60">
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          className={`h-full w-full object-cover ${cameraRunning ? "aspect-video" : "hidden"}`}
        />
        <canvas
          ref={overlayRef}
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 h-full w-full ${
            cameraRunning ? "" : "hidden"
          }`}
        />
        {!cameraRunning && (
          <div className="grid aspect-video place-items-center px-6 text-center">
            <div>
              <p className="text-sm font-medium text-slate-300">
                {cameraState === "starting"
                  ? "Requesting camera access…"
                  : "Camera is off"}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {cameraState === "starting"
                  ? "Approve the browser prompt to continue."
                  : "Start the camera to begin real-time detection."}
              </p>
            </div>
          </div>
        )}
      </div>

      {cameraError && (
        <p
          className="mt-3 rounded-lg border border-rose-400/20 bg-rose-400/[0.07] px-3 py-2 text-xs text-rose-300"
          role="alert"
        >
          {cameraError}
        </p>
      )}

      {detectionError && (
        <p
          className="mt-3 rounded-lg border border-rose-400/20 bg-rose-400/[0.07] px-3 py-2 text-xs text-rose-300"
          role="alert"
        >
          {detectionError}
        </p>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => {
            if (cameraRunning) {
              stopCamera();
            } else {
              void startCamera();
            }
          }}
          disabled={busy}
          className={
            cameraRunning
              ? "rounded-lg border border-rose-400/30 bg-rose-400/10 px-4 py-2.5 text-sm font-medium text-rose-200 transition hover:bg-rose-400/20 disabled:opacity-50"
              : "rounded-lg border border-blue-400/30 bg-blue-500/15 px-4 py-2.5 text-sm font-medium text-blue-200 transition hover:bg-blue-500/25 disabled:opacity-50"
          }
        >
          {cameraState === "starting"
            ? "Starting…"
            : cameraState === "stopping"
              ? "Stopping…"
              : cameraRunning
                ? "Stop camera"
                : "Start camera"}
        </button>

        <label className="flex items-center gap-2 text-xs text-slate-400">
          Frame rate
          <select
            value={fps}
            onChange={(event) => setFps(Number(event.target.value))}
            disabled={!cameraRunning}
            className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-2 text-xs text-slate-200 outline-none transition focus:border-blue-400/40 disabled:opacity-50"
          >
            {FPS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>

        {inferenceMs !== null && (
          <span className="text-xs text-slate-500">
            Last inference: {inferenceMs.toFixed(1)} ms
          </span>
        )}
      </div>

      <div className="mt-5 border-t border-white/[0.07] pt-4">
        <div className="flex items-center justify-between">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
            Detections
          </p>
          {detectionPhase === "sending" && (
            <span className="flex items-center gap-1.5 text-xs text-amber-300">
              <span className="h-1.5 w-1.5 animate-ping rounded-full bg-amber-400" />
              Analyzing frame…
            </span>
          )}
        </div>

        {!cameraRunning && detectionPhase === "idle" && (
          <p className="mt-3 text-xs text-slate-500">
            No results. Predictions appear only after the backend analyzes a
            live frame.
          </p>
        )}

        {cameraRunning && detections.length === 0 && detectionPhase === "live" && (
          <p className="mt-3 text-xs text-slate-500">
            No objects detected in the current frame.
          </p>
        )}

        {detections.length > 0 && (
          <ul className="mt-3 space-y-2">
            {detections.map((detection, index) => (
              <li
                key={`${detection.label}-${index}`}
                className="flex items-center justify-between rounded-lg border border-white/[0.07] bg-white/[0.025] px-3 py-2"
              >
                <span className="text-sm font-medium capitalize text-slate-200">
                  {detection.label}
                </span>
                <span className="text-xs text-emerald-300">
                  {(detection.confidence * 100).toFixed(1)}%
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

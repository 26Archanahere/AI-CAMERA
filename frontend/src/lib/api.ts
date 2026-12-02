const apiBaseUrl =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";

export type BoundingBox = {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
};

export type Detection = {
  label: string;
  confidence: number;
  box: BoundingBox;
};

export type DetectResult = {
  detections: Detection[];
  frameWidth: number;
  frameHeight: number;
  inferenceMs: number;
};

export type ApiErrorKind = "network" | "http" | "invalid-response";

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status?: number;

  constructor(kind: ApiErrorKind, message: string, status?: number) {
    super(message);
    this.name = "ApiError";
    this.kind = kind;
    this.status = status;
  }
}

function isRecord(payload: unknown): payload is Record<string, unknown> {
  return typeof payload === "object" && payload !== null;
}

async function readErrorDetail(response: Response): Promise<string | null> {
  try {
    const payload: unknown = await response.json();
    if (isRecord(payload) && typeof payload.detail === "string") {
      return payload.detail;
    }
  } catch {
    return null;
  }
  return null;
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl}${path}`, {
      cache: "no-store",
      ...init,
    });
  } catch {
    throw new ApiError(
      "network",
      "Cannot reach the backend. Is the FastAPI server running?",
    );
  }

  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw new ApiError(
      "http",
      detail ?? `Backend returned HTTP ${response.status}.`,
      response.status,
    );
  }

  return response;
}

export async function fetchHealth(signal?: AbortSignal): Promise<void> {
  const response = await request("/api/health", { signal });
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ApiError("invalid-response", "Backend returned invalid JSON.");
  }

  if (
    !isRecord(payload) ||
    payload.status !== "ok" ||
    payload.service !== "visionai-api"
  ) {
    throw new ApiError(
      "invalid-response",
      "Backend returned an unexpected health response.",
    );
  }
}

function isBoundingBox(payload: unknown): payload is BoundingBox {
  return (
    isRecord(payload) &&
    typeof payload.x1 === "number" &&
    typeof payload.y1 === "number" &&
    typeof payload.x2 === "number" &&
    typeof payload.y2 === "number"
  );
}

function isDetection(payload: unknown): payload is Detection {
  return (
    isRecord(payload) &&
    typeof payload.label === "string" &&
    typeof payload.confidence === "number" &&
    isBoundingBox(payload.box)
  );
}

type DetectResponseWire = {
  detections: Detection[];
  frame_width: number;
  frame_height: number;
  inference_ms: number;
};

function isDetectResponseWire(payload: unknown): payload is DetectResponseWire {
  return (
    isRecord(payload) &&
    Array.isArray(payload.detections) &&
    payload.detections.every(isDetection) &&
    typeof payload.frame_width === "number" &&
    typeof payload.frame_height === "number" &&
    typeof payload.inference_ms === "number"
  );
}

function toDetectResult(wire: DetectResponseWire): DetectResult {
  return {
    detections: wire.detections,
    frameWidth: wire.frame_width,
    frameHeight: wire.frame_height,
    inferenceMs: wire.inference_ms,
  };
}

export async function detectFrame(
  frame: Blob,
  signal?: AbortSignal,
): Promise<DetectResult> {
  const body = new FormData();
  body.append("frame", frame, "frame.jpg");

  const response = await request("/api/detect", {
    method: "POST",
    body,
    signal,
  });

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ApiError("invalid-response", "Backend returned invalid JSON.");
  }

  if (!isDetectResponseWire(payload)) {
    throw new ApiError(
      "invalid-response",
      "Backend returned an unexpected detection response.",
    );
  }

  return toDetectResult(payload);
}

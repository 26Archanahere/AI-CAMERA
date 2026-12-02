import os
import threading
import time
from typing import Literal

import cv2
import numpy as np
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel


class HealthResponse(BaseModel):
    status: Literal["ok"]
    service: Literal["visionai-api"]


class BoundingBox(BaseModel):
    x1: float
    y1: float
    x2: float
    y2: float


class Detection(BaseModel):
    label: str
    confidence: float
    box: BoundingBox


class DetectResponse(BaseModel):
    detections: list[Detection]
    frame_width: int
    frame_height: int
    inference_ms: float


app = FastAPI(title="VisionAI API", version="0.2.0")

frontend_origin = os.getenv("FRONTEND_ORIGIN", "http://localhost:3000")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[frontend_origin],
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)

MAX_FRAME_BYTES = 8 * 1024 * 1024
ALLOWED_FRAME_TYPES = {"image/jpeg", "image/png", "image/webp"}
YOLO_MODEL_NAME = os.getenv("YOLO_MODEL", "yolo11s.pt")
YOLO_CONFIDENCE = float(os.getenv("YOLO_CONF", "0.25"))
YOLO_IMAGE_SIZE = int(os.getenv("YOLO_IMGSZ", "640"))

_model = None
_model_lock = threading.Lock()
_inference_lock = threading.Lock()


def get_model():
    global _model
    with _model_lock:
        if _model is None:
            from ultralytics import YOLO

            _model = YOLO(YOLO_MODEL_NAME)
        return _model


@app.get("/api/health", response_model=HealthResponse)
def health_check() -> HealthResponse:
    return HealthResponse(status="ok", service="visionai-api")


@app.post("/api/detect", response_model=DetectResponse)
def detect(frame: UploadFile = File(...)) -> DetectResponse:
    if frame.content_type not in ALLOWED_FRAME_TYPES:
        raise HTTPException(
            status_code=415,
            detail="Frame must be a JPEG, PNG, or WebP image.",
        )

    data = frame.file.read()
    if not data:
        raise HTTPException(status_code=400, detail="Frame is empty.")
    if len(data) > MAX_FRAME_BYTES:
        raise HTTPException(
            status_code=413,
            detail="Frame exceeds the 8 MB size limit.",
        )

    image = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise HTTPException(
            status_code=400,
            detail="Frame could not be decoded as an image.",
        )

    height, width = image.shape[:2]

    try:
        model = get_model()
    except Exception as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Detection model failed to load: {exc}",
        ) from exc

    started = time.perf_counter()
    with _inference_lock:
        results = model.predict(
            image,
            imgsz=YOLO_IMAGE_SIZE,
            conf=YOLO_CONFIDENCE,
            verbose=False,
        )
    elapsed_ms = (time.perf_counter() - started) * 1000.0

    detections: list[Detection] = []
    for result in results:
        boxes = result.boxes
        if boxes is None:
            continue
        for box in boxes:
            x1, y1, x2, y2 = (float(value) for value in box.xyxy[0].tolist())
            detections.append(
                Detection(
                    label=str(result.names[int(box.cls[0])]),
                    confidence=round(float(box.conf[0]), 3),
                    box=BoundingBox(
                        x1=round(x1, 1),
                        y1=round(y1, 1),
                        x2=round(x2, 1),
                        y2=round(y2, 1),
                    ),
                )
            )

    return DetectResponse(
        detections=detections,
        frame_width=width,
        frame_height=height,
        inference_ms=round(elapsed_ms, 1),
    )

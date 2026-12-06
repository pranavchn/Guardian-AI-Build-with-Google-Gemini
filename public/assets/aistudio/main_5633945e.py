import asyncio
import hmac
import os
import time
import threading
from typing import Optional

from fastapi import FastAPI, HTTPException, Request, Header
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response, StreamingResponse


# --------------------------------------------------
# CONFIGURATION
# --------------------------------------------------

CAMERA_DEVICE_TOKEN = os.getenv("CAMERA_DEVICE_TOKEN", "")

MAX_FRAME_SIZE = 150 * 1024       # 150 KB
FRAME_TTL_SECONDS = 5.0           # Consider frame stale after 5 seconds
STREAM_WAIT_SECONDS = 0.05        # Check for new frames every 50 ms

latest_frame: Optional[bytes] = None
latest_frame_time = 0.0
latest_device_id = "unknown"

frame_lock = threading.Lock()


# --------------------------------------------------
# FASTAPI APPLICATION
# --------------------------------------------------

app = FastAPI(
    title="Guardian AI Camera API",
    description="Independent ESP32-CAM frame relay service",
    version="2.0.0"
)


# --------------------------------------------------
# CORS CONFIGURATION
# --------------------------------------------------

allowed_origins = [
    "https://guardianrakshakrobot.ai.studio",
    "https://guardianrakshakrobot-8789951438.us-west1.run.app",

    # Google AI Studio preview and development origins
    "https://ais-dev-565fwe7upqxkmuqwhtpxwk-341464014035.asia-southeast1.run.app",
    "https://ais-pre-565fwe7upqxkmuqwhtpxwk-341464014035.asia-southeast1.run.app",

    # Local development
    "http://localhost:3000",
    "http://localhost:5173",
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=[
        "Content-Type",
        "X-Device-Token",
        "X-Device-ID",
        "Cache-Control",
        "Pragma",
    ],
)


# --------------------------------------------------
# ROOT ENDPOINT
# --------------------------------------------------

@app.get("/")
async def root():
    return {
        "service": "Guardian AI Camera API",
        "version": "2.0.0",
        "status": "running"
    }


# --------------------------------------------------
# HEALTH CHECK
# --------------------------------------------------

@app.get("/health")
async def health():
    with frame_lock:
        frame_available = latest_frame is not None
        frame_age = (
            round(time.time() - latest_frame_time, 2)
            if frame_available else None
        )

    return {
        "status": "healthy",
        "camera_frame_available": frame_available,
        "frame_age_seconds": frame_age
    }


# --------------------------------------------------
# LIMITED REQUEST BODY READER
# Prevents oversized uploads from consuming memory.
# --------------------------------------------------

async def read_limited_body(request: Request, max_bytes: int) -> bytes:
    content_length = request.headers.get("content-length")

    if content_length:
        try:
            declared_size = int(content_length)
        except ValueError:
            raise HTTPException(
                status_code=400,
                detail="Invalid Content-Length"
            )

        if declared_size > max_bytes:
            raise HTTPException(
                status_code=413,
                detail="Image exceeds maximum allowed size"
            )

    chunks = []
    total_size = 0

    async for chunk in request.stream():
        total_size += len(chunk)

        if total_size > max_bytes:
            raise HTTPException(
                status_code=413,
                detail="Image exceeds maximum allowed size"
            )

        chunks.append(chunk)

    return b"".join(chunks)


# --------------------------------------------------
# CAMERA FRAME UPLOAD
# ESP32-CAM POSTs JPEG frames here.
# --------------------------------------------------

@app.post("/camera/frame")
async def upload_camera_frame(
    request: Request,
    x_device_token: Optional[str] = Header(default=None),
    x_device_id: Optional[str] = Header(default=None)
):

    if not CAMERA_DEVICE_TOKEN:
        raise HTTPException(
            status_code=500,
            detail="Camera authentication is not configured"
        )

    if not x_device_token or not hmac.compare_digest(
        x_device_token,
        CAMERA_DEVICE_TOKEN
    ):
        raise HTTPException(
            status_code=401,
            detail="Invalid device token"
        )

    body = await read_limited_body(request, MAX_FRAME_SIZE)

    if not body:
        raise HTTPException(
            status_code=400,
            detail="Empty image received"
        )

    # ESP32-CAM may append zero padding after JPEG data.
    jpeg_data = body.rstrip(b"\x00")

    # Validate JPEG start and end markers.
    if not (
        jpeg_data.startswith(b"\xff\xd8")
        and jpeg_data.endswith(b"\xff\xd9")
    ):
        raise HTTPException(
            status_code=400,
            detail="Invalid JPEG image"
        )

    if len(jpeg_data) > MAX_FRAME_SIZE:
        raise HTTPException(
            status_code=413,
            detail="JPEG exceeds maximum allowed size"
        )

    global latest_frame
    global latest_frame_time
    global latest_device_id

    response_device_id = x_device_id or "unknown"

    with frame_lock:
        latest_frame = jpeg_data
        latest_frame_time = time.time()
        latest_device_id = response_device_id

    return {
        "status": "success",
        "message": "Camera frame received",
        "device_id": response_device_id,
        "frame_size": len(jpeg_data)
    }


# --------------------------------------------------
# GET LATEST CAMERA IMAGE
# --------------------------------------------------

@app.get("/camera/latest.jpg")
async def get_latest_frame():

    with frame_lock:
        frame = latest_frame
        frame_time = latest_frame_time

    if frame is None:
        raise HTTPException(
            status_code=404,
            detail="No camera frame available yet"
        )

    if time.time() - frame_time > FRAME_TTL_SECONDS:
        raise HTTPException(
            status_code=404,
            detail="Camera frame is stale"
        )

    return Response(
        content=frame,
        media_type="image/jpeg",
        headers={
            "Cache-Control": "no-store, no-cache, must-revalidate",
            "Pragma": "no-cache"
        }
    )


# --------------------------------------------------
# LIVE MJPEG CAMERA STREAM
# --------------------------------------------------

@app.get("/camera/stream")
async def camera_stream(request: Request):

    async def generate_frames():

        last_sent_time = 0.0

        while not await request.is_disconnected():

            with frame_lock:
                frame = latest_frame
                frame_time = latest_frame_time

            current_time = time.time()

            if (
                frame is not None
                and frame_time != last_sent_time
                and current_time - frame_time <= FRAME_TTL_SECONDS
            ):

                last_sent_time = frame_time

                yield (
                    b"--frame\r\n"
                    b"Content-Type: image/jpeg\r\n"
                    b"Content-Length: " + str(len(frame)).encode() + b"\r\n"
                    b"\r\n" + frame + b"\r\n"
                )

            await asyncio.sleep(STREAM_WAIT_SECONDS)

    return StreamingResponse(
        generate_frames(),
        media_type="multipart/x-mixed-replace; boundary=frame",
        headers={
            "Cache-Control": "no-cache, no-store, must-revalidate",
            "Pragma": "no-cache",
            "X-Accel-Buffering": "no"
        }
    )
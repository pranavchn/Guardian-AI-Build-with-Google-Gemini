import os
import threading
import time
from fastapi import FastAPI, HTTPException, Request, Response, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

app = FastAPI(title="Robot FastAPI Communication")

# Allowed frontend origins for CORS (exact deployment and preview origins)
ALLOWED_ORIGINS = [
    "https://ais-dev-565fwe7upqxkmuqwhtpxwk-341464014035.asia-southeast1.run.app",
    "https://ais-pre-565fwe7upqxkmuqwhtpxwk-341464014035.asia-southeast1.run.app",
    "https://guardianrakshakrobot.ai.studio",
    "https://guardianrakshakrobot-8789951438.us-west1.run.app",
    "http://localhost:3000",
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)

command_lock = threading.Lock()
pending_command = None

# Camera frame storage with timestamp and TTL
frame_lock = threading.Lock()
latest_frame: bytes = None
last_frame_timestamp: float = 0.0
FRAME_TTL_SECONDS = 3.5  # Frames older than 3.5s are considered stale/disconnected
MAX_FRAME_SIZE_BYTES = 150 * 1024  # 150 KB max frame size limit

# Device token: configured via Cloud Run environment variable (no hardcoded fallback)
EXPECTED_DEVICE_TOKEN = os.getenv("ROBOT_DEVICE_TOKEN")


class CommandRequest(BaseModel):
    command: str


@app.get("/")
def home():
    return {"message": "Robot FastAPI Communication is running"}


# Exact original lock-free health check (100% backward-compatible with all probes)
@app.get("/health")
def health():
    return {"status": "healthy"}


@app.post("/robot/command")
def set_command(request: CommandRequest):
    global pending_command

    command = request.command.strip().upper()

    with command_lock:
        pending_command = command

    return {
        "status": "accepted",
        "command": command
    }


@app.get("/robot/command")
def get_command():
    global pending_command

    with command_lock:
        command = pending_command
        pending_command = None

    return {"command": command or "NONE"}


# ==========================================
# CAMERA STREAM & SNAPSHOT RELAY ENDPOINTS
# ==========================================

@app.post("/camera/frame")
async def upload_camera_frame(request: Request):
    global latest_frame, last_frame_timestamp

    # 1. Strict Device Token Authentication
    # Rejects camera uploads whenever ROBOT_DEVICE_TOKEN is missing or invalid
    auth_token = request.headers.get("X-Device-Token")
    if not EXPECTED_DEVICE_TOKEN or not auth_token or auth_token != EXPECTED_DEVICE_TOKEN:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Unauthorized: ROBOT_DEVICE_TOKEN is not configured or X-Device-Token is invalid",
        )

    # 2. Content Length / Payload Size Limit Check
    content_length = request.headers.get("Content-Length")
    if content_length and int(content_length) > MAX_FRAME_SIZE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"Frame exceeds maximum allowed size of {MAX_FRAME_SIZE_BYTES} bytes",
        )

    body = await request.body()
    if not body:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Empty frame body")

    if len(body) > MAX_FRAME_SIZE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"Frame payload exceeds {MAX_FRAME_SIZE_BYTES} bytes",
        )

    # 3. JPEG Magic Bytes Verification (Start 0xFF 0xD8, End 0xFF 0xD9)
    if not (body.startswith(b"\xff\xd8") and b"\xff\xd9" in body[-32:]):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid JPEG data: SOI/EOI magic marker missing",
        )

    # 4. Atomic Frame Storage
    with frame_lock:
        latest_frame = body
        last_frame_timestamp = time.time()

    return {
        "status": "accepted",
        "bytes": len(body),
        "timestamp": last_frame_timestamp,
    }


@app.get("/camera/latest.jpg")
def get_latest_jpeg():
    with frame_lock:
        frame = latest_frame
        ts = last_frame_timestamp

    if not frame or (time.time() - ts) > FRAME_TTL_SECONDS:
        return Response(
            status_code=status.HTTP_404_NOT_FOUND,
            content=b"No live frame available or camera disconnected",
            media_type="text/plain",
            headers={"Cache-Control": "no-cache, no-store, must-revalidate"},
        )

    return Response(
        content=frame,
        media_type="image/jpeg",
        headers={
            "Cache-Control": "no-cache, no-store, must-revalidate",
            "X-Frame-Timestamp": str(ts),
        },
    )


@app.get("/camera/stream")
def stream_mjpeg():
    def mjpeg_generator():
        last_sent_ts = 0.0
        while True:
            with frame_lock:
                frame = latest_frame
                ts = last_frame_timestamp

            # Only yield when a fresh new frame has arrived (avoids duplicate transmission)
            if frame and ts != last_sent_ts and (time.time() - ts) <= FRAME_TTL_SECONDS:
                last_sent_ts = ts
                yield (
                    b"--frame\r\n"
                    b"Content-Type: image/jpeg\r\n"
                    b"Content-Length: " + str(len(frame)).encode("ascii") + b"\r\n\r\n"
                    + frame + b"\r\n"
                )
            time.sleep(0.04)  # Poll for new frame arrival (~25 checks/sec, non-blocking)

    return StreamingResponse(
        mjpeg_generator(),
        media_type="multipart/x-mixed-replace; boundary=frame",
        headers={"Cache-Control": "no-cache, no-store, must-revalidate"},
    )

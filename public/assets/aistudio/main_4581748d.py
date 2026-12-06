
import os
import time
import threading
from fastapi import FastAPI, Request, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response, StreamingResponse

app = FastAPI(title="Guardian AI Camera API")

# --------------------------------------------------
# CONFIGURATION
# --------------------------------------------------

CAMERA_DEVICE_TOKEN = os.getenv("CAMERA_DEVICE_TOKEN", "")

MAX_FRAME_SIZE = 150 * 1024       # 150 KB
FRAME_TTL_SECONDS = 5             # Frame freshness limit
STREAM_WAIT_SECONDS = 0.10

ALLOWED_ORIGINS = [
    "https://guardianrakshakrobot.ai.studio",
    "https://guardianrakshakrobot-8789951438.us-west1.run.app",
    "http://localhost:3000",
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "X-Device-Token", "X-Device-ID"],
)

# --------------------------------------------------
# FRAME STORAGE
# --------------------------------------------------

frame_lock = threading.Lock()

latest_frame = None
latest_frame_time = 0.0
latest_device_id = ""

# --------------------------------------------------
# AUTHENTICATION
# --------------------------------------------------

def verify_camera_token(token: str | None):
    if not CAMERA_DEVICE_TOKEN:
        raise HTTPException(
            status_code=503,
            detail="Camera authentication is not configured"
        )

    if not token or token != CAMERA_DEVICE_TOKEN:
        raise HTTPException(
            status_code=401,
            detail="Invalid camera device token"
        )

# --------------------------------------------------
# HEALTH CHECK
# --------------------------------------------------

@app.get("/")
def home():
    return {
        "service": "Guardian AI Camera API",
        "status": "running"
    }

@app.get("/health")
def health():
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
# RECEIVE CAMERA FRAME FROM ESP32
# --------------------------------------------------

@app.post("/camera/frame")
async def receive_camera_frame(
    request: Request,
    x_device_token: str | None = Header(default=None),
    x_device_id: str | None = Header(default=None)
):
    global latest_frame
    global latest_frame_time
    global latest_device_id

    verify_camera_token(x_device_token)

    content_length = request.headers.get("content-length")

    if content_length:
        try:
            if int(content_length) > MAX_FRAME_SIZE:
                raise HTTPException(
                    status_code=413,
                    detail="Image exceeds maximum allowed size"
                )
        except ValueError:
            raise HTTPException(
                status_code=400,
                detail="Invalid Content-Length"
            )

    body = await request.body()

    if not body:
        raise HTTPException(status_code=400, detail="Empty image")

    if len(body) > MAX_FRAME_SIZE:
        raise HTTPException(
            status_code=413,
            detail="Image exceeds maximum allowed size"
        )

    # Validate JPEG signature and ending marker.
    if not body.startswith(b"\xff\xd8") or not body.endswith(b"\xff\xd9"):
        raise HTTPException(
            status_code=400,
            detail="Invalid JPEG image"
        )

    with frame_lock:
        latest_frame = body
        latest_frame_time = time.time()
        latest_device_id = x_device_id or "unknown"

    return {
        "status": "accepted",
        "device_id": latest_device_id,
        "frame_size": len(body),
        "message": "Camera frame received successfully"
    }

# --------------------------------------------------
# GET LATEST CAMERA IMAGE
# --------------------------------------------------

@app.get("/camera/latest.jpg")
def latest_camera_image():
    with frame_lock:
        if latest_frame is None:
            raise HTTPException(
                status_code=404,
                detail="No camera frame available"
            )

        age = time.time() - latest_frame_time

        if age > FRAME_TTL_SECONDS:
            raise HTTPException(
                status_code=404,
                detail="Camera frame is stale or disconnected"
            )

        image_data = latest_frame

    return Response(
        content=image_data,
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
def camera_stream():

    def generate_frames():
        last_sent_time = 0.0

        while True:
            with frame_lock:
                frame = latest_frame
                frame_time = latest_frame_time

            if frame is not None and frame_time != last_sent_time:
                age = time.time() - frame_time

                if age <= FRAME_TTL_SECONDS:
                    last_sent_time = frame_time

                    yield (
                        b"--frame\r\n"
                        b"Content-Type: image/jpeg\r\n"
                        b"Content-Length: " +
                        str(len(frame)).encode() +
                        b"\r\n\r\n" +
                        frame +
                        b"\r\n"
                    )

            time.sleep(STREAM_WAIT_SECONDS)

    return StreamingResponse(
        generate_frames(),
        media_type="multipart/x-mixed-replace; boundary=frame",
        headers={
            "Cache-Control": "no-cache, no-store, must-revalidate",
            "Pragma": "no-cache",
            "Connection": "keep-alive"
        }
    )
import asyncio
import hmac
import os
from contextlib import asynccontextmanager

import cv2
import httpx
import numpy as np
from fastapi import Depends, FastAPI, HTTPException, Request
from insightface.app import FaceAnalysis
from pydantic import BaseModel


@asynccontextmanager
async def lifespan(app: FastAPI):
    api_key = os.environ.get("FACE_EXTRACTOR_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("FACE_EXTRACTOR_API_KEY must be set")
    app.state.api_key = api_key.encode()
    app.state.face_app = FaceAnalysis(name="buffalo_l", providers=["CPUExecutionProvider"])
    app.state.face_app.prepare(ctx_id=-1, det_size=(640, 640))
    app.state.inference_semaphore = asyncio.Semaphore(2)

    async with httpx.AsyncClient(timeout=10.0) as client:
        app.state.http_client = client
        yield

app = FastAPI(lifespan=lifespan)


class ExtractRequest(BaseModel):
    image_url: str

@app.get("/health")
async def health_check():
    return {"status": "healthy"}

async def require_api_key(request: Request):
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not hmac.compare_digest(
        token.encode(), request.app.state.api_key
    ):
        raise HTTPException(
            status_code=401,
            detail="Invalid extractor credentials",
            headers={"WWW-Authenticate": "Bearer"},
        )


@app.post("/extract", dependencies=[Depends(require_api_key)])
async def extract_faces(request: Request, payload: ExtractRequest):
    resp = await request.app.state.http_client.get(payload.image_url)
    if resp.status_code != 200:
        raise HTTPException(status_code=resp.status_code, detail="Failed to fetch image from URL")

    img_array = np.frombuffer(resp.content, np.uint8)
    img = cv2.imdecode(img_array, cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(status_code=400, detail="Failed to decode image")

    async with request.app.state.inference_semaphore:
        faces = await asyncio.to_thread(request.app.state.face_app.get, img)

    results = []
    for face in faces:
        results.append({
            "bbox": face.bbox.astype(int).tolist(),
            "det_score": float(face.det_score),
            "embedding": face.normed_embedding.tolist(),
        })

    return {"faces": results}


"""Single-process WebRTC rendezvous. Shared content travels over browser data channels."""
import asyncio
import json
import os
import secrets
import time
from collections import deque
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles

PASSWORD = os.environ['RELAY_PASSWORD'].encode()
if len(PASSWORD) < 12:
    raise RuntimeError('Choose a RELAY_PASSWORD of at least 12 characters.')

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
peers = {}
failures = deque(maxlen=20)


@app.middleware('http')
async def headers(request, call_next):
    response = await call_next(request)
    response.headers.update({
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' wss: ws:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    })
    return response


@app.get('/health')
def health():
    return {'ok': True}


async def send(ws, message):
    try:
        await asyncio.wait_for(ws.send_json(message), 5)
    except (WebSocketDisconnect, OSError, RuntimeError, asyncio.TimeoutError):
        pass


@app.websocket('/live')
async def live(ws: WebSocket):
    origin = urlsplit(ws.headers.get('origin', ''))
    if origin.netloc != ws.headers.get('host') or (os.getenv('RENDER') and origin.scheme != 'https'):
        return await ws.close()
    await ws.accept()
    uid = secrets.token_hex(12)
    try:
        if len(failures) == failures.maxlen and failures[0] > time.monotonic()-60:
            return await ws.close(code=4429)
        supplied = await asyncio.wait_for(ws.receive_text(), 10)
        if not secrets.compare_digest(supplied.encode(), PASSWORD):
            failures.append(time.monotonic())
            return await ws.close(code=4401)
        del supplied
        if len(peers) >= 8:
            return await ws.close(code=4408)
        others = list(peers)
        peers[uid] = ws
        await ws.send_json(dict(kind='welcome', uid=uid, others=others))
        while True:
            message = await ws.receive_json()
            if not isinstance(message, dict):
                break
            kind = message.get('kind')
            target = message.get('target')
            sdp = message.get('sdp')
            if (kind in ('offer','answer') and isinstance(target,str) and target in peers
                    and isinstance(sdp,str) and len(sdp)<60000 and sdp.startswith('v=0')
                    and 'm=application' in sdp and 'm=audio' not in sdp and 'm=video' not in sdp):
                await send(peers[target],dict(kind=kind, uid=uid, sdp=sdp))
    except (WebSocketDisconnect, asyncio.TimeoutError, json.JSONDecodeError, KeyError):
        pass
    finally:
        if peers.pop(uid,None):
            await asyncio.gather(*(send(peer,dict(kind='left',uid=uid)) for peer in list(peers.values())))


app.mount('/',StaticFiles(directory=Path(__file__).parent/'public',html=True))

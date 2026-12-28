"""Start devorganizer:  .venv/bin/python backend/main.py  → http://localhost:4321"""
import os

import uvicorn

if __name__ == "__main__":
    # 127.0.0.1 keeps it reachable from this computer only; there is no login.
    # In Docker, HOST is 0.0.0.0 and compose.yaml does the limiting instead.
    uvicorn.run("app.main:app", host=os.environ.get("HOST", "127.0.0.1"), port=int(os.environ.get("PORT", 4321)), log_level="warning")

FROM python:3.14-slim
WORKDIR /srv
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 HOST=0.0.0.0
COPY backend/requirements.txt backend/
RUN pip install --no-cache-dir -r backend/requirements.txt
COPY backend backend
COPY frontend frontend
COPY db/schema.sql db/
RUN useradd --uid 1000 app && mkdir db/data && chown app db/data
USER app
EXPOSE 4321
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://localhost:4321/api/state?healthcheck', timeout=2)"]
CMD ["python", "backend/main.py"]

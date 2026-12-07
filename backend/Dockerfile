FROM python:3.15-slim-trixie

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

# Debian security updates for packages already present in the base image; no
# new packages are installed.
#   libzstd1        CVE-2026-124851
#   libssl3t64 /    CVE-2026-107494, CVE-2026-124709
#   openssl         (3.5.9-1~deb13u1 -> 3.5.10-1~deb13u1, trixie-security)
RUN apt-get update \
    && apt-get install -y --no-install-recommends --only-upgrade \
        libzstd1 libssl3t64 openssl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

# Run as an unprivileged user. The data directory is writable by that user.
RUN useradd --create-home --uid 10001 oz \
    && mkdir -p /app/data/reports \
    && chown -R oz:oz /app
USER oz

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8000/healthz')"

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers"]

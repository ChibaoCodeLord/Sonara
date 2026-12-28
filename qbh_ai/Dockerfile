FROM python:3.11-slim

ARG TORCH_INDEX_URL=https://download.pytorch.org/whl/cu126

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    libsndfile1 \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app/qbh_ai

COPY requirements.txt ./requirements.txt
RUN pip install --no-cache-dir --index-url "${TORCH_INDEX_URL}" torch==2.8.0 && \
    grep -vE '^torch([=<>!~].*)?$' requirements.txt > /tmp/req-deps.txt && \
    pip install --no-cache-dir -r /tmp/req-deps.txt && \
    rm -f /tmp/req-deps.txt

COPY run_demo.py install_dependencies.py ./
COPY src ./src
COPY static ./static

RUN mkdir -p checkpoints catalog_library stems .cache feedback library

EXPOSE 7860
CMD ["python", "-u", "run_demo.py", "--no-browser", "--host", "0.0.0.0", "--port", "7860", "--search-mode", "v8_sota", "--checkpoint", "checkpoints/qbh_final_v8_finetune_best.pth", "--corpus", "catalog"]

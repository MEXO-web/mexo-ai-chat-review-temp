FROM python:3.12-slim
ARG BRAIN_COMMIT=ed4281d964f0eea87bd3087ee1f1ddba2cdc797e
ARG MEXO_BRAIN_CONTEXT_COMMIT=8a1fe851c751c765e1c7c3ccd212d4f6dd9bc4ac
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && git clone https://github.com/MEXO-web/ENGINEERING-BRAIN-100K.git /opt/engineering-brain \
 && git -C /opt/engineering-brain checkout "$BRAIN_COMMIT" \
 && git clone https://github.com/MEXO-web/brain.git /opt/mexo-brain-context \
 && git -C /opt/mexo-brain-context checkout "$MEXO_BRAIN_CONTEXT_COMMIT"
ENV PYTHONPATH=/opt/engineering-brain:/app \
    MEXO_BRAIN_CONTEXT_DIR=/opt/mexo-brain-context \
    MEXO_BRAIN_CONTEXT_COMMIT=8a1fe851c751c765e1c7c3ccd212d4f6dd9bc4ac
WORKDIR /app
COPY backend/ /app/
ENV PORT=8000 MEXO_DATA_DIR=/data
EXPOSE 8000
CMD ["python", "server.py"]

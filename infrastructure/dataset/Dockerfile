# Nightly training-dataset export (docs/DATASET.md). Built and run by export-cron.sh on the server.
FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY export.py README.md ./
USER 65534
ENTRYPOINT ["python", "-I", "/app/export.py"]

FROM node:24-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates git unzip python3 python3-venv openjdk-17-jdk-headless maven build-essential \
    && rm -rf /var/lib/apt/lists/*
COPY network.js /opt/rcode/network.js
WORKDIR /workspace
USER 1000:1000

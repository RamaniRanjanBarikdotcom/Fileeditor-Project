FROM pandoc/core:3.8.3@sha256:c7127705b9d84c1b4acbbe411a86e3a6d67ac57870654dc378b6fe636ab747df AS pandoc-binary
RUN mkdir /pandoc-runtime \
    && cp -L /lib/ld-musl-*.so.1 /usr/lib/libz.so.1 /usr/lib/liblua-5.4.so.0 \
      /usr/lib/libgmp.so.10 /usr/lib/libffi.so.8 /pandoc-runtime/

FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS engines

WORKDIR /app

ENV PUPPETEER_SKIP_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
      openssl chromium poppler-utils python3 python3-venv \
      tesseract-ocr tesseract-ocr-hin tesseract-ocr-deu tesseract-ocr-fra tesseract-ocr-spa \
      tesseract-ocr-ita tesseract-ocr-por tesseract-ocr-ara tesseract-ocr-chi-sim \
      libreoffice-core libreoffice-writer libreoffice-calc libreoffice-impress libreoffice-draw \
      fontconfig fonts-dejavu-core fonts-liberation2 fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji \
    && fc-cache -f \
    && rm -rf /var/lib/apt/lists/* \
    && corepack enable

# Pinned Python environment for the PDF scripts and the pdf2docx CLI.
COPY apps/worker/requirements-pdf2docx.txt /tmp/requirements-pdf2docx.txt
RUN python3 -m venv /opt/pdf2docx \
    && /opt/pdf2docx/bin/pip install --no-cache-dir -r /tmp/requirements-pdf2docx.txt \
    && /opt/pdf2docx/bin/python -c "import pymupdf, docx, pdf2docx" \
    && ln -s /opt/pdf2docx/bin/pdf2docx /usr/local/bin/pdf2docx \
    && rm /tmp/requirements-pdf2docx.txt

# Embedded data keeps the DOCX writer usable with Pandoc's I/O sandbox.
# Keep the pinned binary's Alpine runtime separate from Debian's libraries.
COPY --from=pandoc-binary /usr/local/bin/pandoc /opt/pandoc/bin/pandoc
COPY --from=pandoc-binary /pandoc-runtime/ /opt/pandoc/lib/
RUN printf '%s\n' '#!/bin/sh' 'set -- /opt/pandoc/lib/ld-musl-*.so.1 "$@"' \
      'loader="$1"' 'shift' 'exec "$loader" --library-path /opt/pandoc/lib /opt/pandoc/bin/pandoc "$@"' \
      > /usr/local/bin/pandoc \
    && chmod 0755 /usr/local/bin/pandoc
RUN printf '<p>Sandbox check</p>' | pandoc --sandbox -f html -t docx -o /tmp/pandoc-check.docx \
    && test -s /tmp/pandoc-check.docx \
    && rm /tmp/pandoc-check.docx

FROM engines AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json turbo.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY packages ./packages
RUN --mount=type=cache,id=toolsuite-pnpm-store,target=/root/.local/share/pnpm/store,sharing=locked \
    corepack pnpm install --frozen-lockfile --filter @docconv/worker... --filter @docconv/api

COPY apps/api/prisma ./apps/api/prisma
COPY apps/api/prisma.config.ts apps/api/prisma.config.ts
COPY apps/worker ./apps/worker
RUN corepack pnpm db:generate \
    && corepack pnpm --filter @docconv/worker... run build

FROM engines AS runtime
COPY --from=build --chown=node:node /app /app
USER node
CMD ["node", "apps/worker/dist/index.js"]

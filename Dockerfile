# Afterimage: one image for the scheduler (`run`) and the dashboard (`dashboard`).
# Node runs the TypeScript directly, so there is no build stage.
FROM node:24-bookworm-slim

ENV NODE_ENV=production \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    AFTERIMAGE_DATA_DIR=/data \
    AFTERIMAGE_CLIENTS_DIR=/config/clients

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts \
 && npx playwright install --with-deps chromium \
 && npm cache clean --force \
 && rm -rf /var/lib/apt/lists/*

COPY bin ./bin
COPY src ./src
COPY LICENSE README.md* ./

# Runs as the unprivileged `node` user; only /data is writable.
RUN mkdir -p /data /config/clients && chown node:node /data
USER node
VOLUME ["/data"]

ENTRYPOINT ["node", "--disable-warning=ExperimentalWarning", "/app/src/cli.ts", "--settings", "/config/afterimage.yaml"]
CMD ["run"]

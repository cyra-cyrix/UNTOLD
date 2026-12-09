# UNTOLD BRAIN v0.1 — single container: Node server + built PWA + Chromium for PDF rendering.
FROM mcr.microsoft.com/playwright:v1.63.0-noble
WORKDIR /app
COPY server/package*.json server/
COPY web/package*.json web/
RUN npm ci --prefix server --omit=dev && npm ci --prefix web
COPY server server
COPY web web
RUN npm run build --prefix web
ENV NODE_ENV=production PORT=8787
EXPOSE 8787
CMD ["node", "server/src/index.js"]

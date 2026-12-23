FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json* ./
COPY scripts ./scripts

RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi && \
    npm cache clean --force

COPY lib ./lib
COPY server.js ./
COPY public ./public

RUN mkdir -p /data && chown -R node:node /app /data
USER node

ENV NODE_ENV=production
ENV DATA_DIR=/data
EXPOSE 18440

CMD ["node", "server.js"]

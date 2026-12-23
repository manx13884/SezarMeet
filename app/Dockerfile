FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json* ./
COPY scripts ./scripts

RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi && \
    npm cache clean --force

COPY server.js ./
COPY public ./public

RUN chown -R node:node /app
USER node

ENV NODE_ENV=production
EXPOSE 18440

CMD ["node", "server.js"]

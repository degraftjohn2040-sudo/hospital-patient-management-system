FROM node:22-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --chown=node:node server.js migrate.js ./
COPY --chown=node:node migrations ./migrations
COPY --chown=node:node public ./public

USER node
EXPOSE 3000
CMD ["npm", "start"]

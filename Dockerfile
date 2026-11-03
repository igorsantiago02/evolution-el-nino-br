# Imagem para qualquer hospedagem com Docker (Render, Railway, Fly.io, VPS).
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8080 DATA_DIR=/var/data
COPY package.json ./
COPY server ./server
COPY public ./public
RUN mkdir -p /var/data && chown -R node:node /var/data /app
USER node
EXPOSE 8080
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://localhost:8080/healthz || exit 1
CMD ["node", "server/index.js"]

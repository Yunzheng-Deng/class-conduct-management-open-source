FROM node:24-bookworm-slim
WORKDIR /app
COPY --chown=node:node . .
RUN mkdir -p /app/data && chown node:node /app/data
USER node
ENV HOST=0.0.0.0 PORT=3000 DATABASE_PATH=/app/data/class-10001.sqlite
EXPOSE 3000
VOLUME ["/app/data"]
CMD ["node", "server.mjs"]

FROM node:24-bookworm-slim
WORKDIR /app
COPY server.mjs store.mjs support.mjs spec.mjs index.html docs.html package.json ./
RUN mkdir /data && chown node:node /data
ENV PORT=3000 DB=/data/tomato.db
USER node
EXPOSE 3000
CMD ["node","server.mjs"]

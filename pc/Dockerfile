FROM node:24-alpine
WORKDIR /app
COPY server.mjs ./
COPY lib ./lib
COPY web ./web
ENV PORT=8080 DATA_DIR=/data
EXPOSE 8080
VOLUME ["/data"]
HEALTHCHECK --interval=30s CMD wget -qO- http://127.0.0.1:8080/api/health || exit 1
CMD ["node","server.mjs"]

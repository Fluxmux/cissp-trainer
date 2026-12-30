FROM node:24-alpine
# SQLite needs the time zone data to count study days in your own time zone.
RUN apk add --no-cache tzdata && mkdir /data && chown node:node /data
WORKDIR /app
COPY package.json server.mjs ./
COPY public ./public
ENV NODE_ENV=production PORT=8790 DATA_DIR=/data
USER node
VOLUME /data
EXPOSE 8790
HEALTHCHECK --interval=60s --timeout=5s --start-period=10s --start-interval=1s CMD ["node", "-e", "fetch('http://127.0.0.1:8790/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server.mjs"]

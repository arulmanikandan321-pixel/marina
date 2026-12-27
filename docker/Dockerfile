# Marina container image - Marina's own MIT code plus the bundled skills library
# (resources/, each skill under its own license - see NOTICE.md).
# Third-party MCP servers (GPL/all others) are NOT bundled; install permissive adapter packages
# into a mounted MARINA_HOME volume at runtime with `marina install-adapters` if desired.
# GPL adapters (serena) stay opt-in and are never copied into the image.
# SECURITY: the default CMD binds 0.0.0.0, and the dashboard REFUSES to start on a
# non-loopback host without a token (fail-closed). Run it with a token, e.g.:
#   docker run -e MARINA_DASHBOARD_TOKEN=<secret> -p 4310:4310 marina
FROM node:20-alpine
WORKDIR /workspace
COPY bin /app/bin
COPY src /app/src
COPY adapters /app/adapters
COPY resources /app/resources
COPY package.json LICENSE README.md PERMISSIONS.md /app/
ENV NODE_ENV=production
ENV MARINA_CONFIG=/config/marina.config.json
EXPOSE 4310
VOLUME ["/workspace", "/config"]
ENTRYPOINT ["node", "/app/bin/marina.js"]
CMD ["start", "--host", "0.0.0.0", "--port", "4310", "--config", "/config/marina.config.json"]

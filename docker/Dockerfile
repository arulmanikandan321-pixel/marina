# Marina container image - contains ONLY Marina's own MIT code.
# Third-party MCP servers (GPL/all others) are NOT bundled; install permissive adapter packages
# into a mounted MARINA_HOME volume at runtime with `marina install-adapters` if desired.
# GPL adapters (serena) stay opt-in and are never copied into the image.
FROM node:20-alpine
WORKDIR /workspace
COPY bin /app/bin
COPY src /app/src
COPY adapters /app/adapters
COPY package.json LICENSE README.md PERMISSIONS.md /app/
ENV NODE_ENV=production
ENV MARINA_CONFIG=/config/marina.config.json
EXPOSE 4310
VOLUME ["/workspace", "/config"]
ENTRYPOINT ["node", "/app/bin/marina.js"]
CMD ["start", "--host", "0.0.0.0", "--port", "4310", "--config", "/config/marina.config.json"]

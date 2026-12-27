FROM node:24-alpine
WORKDIR /app
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --include=optional --omit=dev --no-fund --no-audit && node -e "require('sharp')" && npm cache clean --force
RUN mkdir /app/data /app/dist && chown node:node /app/data /app/dist
COPY --chown=node:node index.html accounts.js management.js accounts.mjs app.js export.js contact.js style.css worker.js feedback.js feedback.css feedback-api.mjs database.mjs mail.mjs quota.mjs sender.mjs server.mjs build.mjs ./
COPY --chown=node:node drizzle/ ./drizzle/
COPY --chown=node:node guide.mjs ./
COPY --chown=node:node guide/ ./guide/
USER node
ENV HOST=0.0.0.0 PORT=3000
EXPOSE 3000
CMD ["node","server.mjs"]

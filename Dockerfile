FROM node:24-alpine
WORKDIR /app
RUN mkdir /app/data /app/dist && chown node:node /app/data /app/dist
COPY --chown=node:node index.html app.js export.js contact.js style.css worker.js database.mjs mail.mjs quota.mjs sender.mjs server.mjs build.mjs package.json ./
COPY --chown=node:node drizzle/ ./drizzle/
USER node
ENV HOST=0.0.0.0 PORT=3000
EXPOSE 3000
CMD ["node","server.mjs"]

FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY src/ ./src/
RUN mkdir -p data uploads
EXPOSE 5000
CMD ["sh", "-c", "node src/db/seed.js && node src/server.js"]

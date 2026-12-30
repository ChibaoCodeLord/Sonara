FROM node:20-alpine
WORKDIR /app/Backend

COPY package*.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY scripts ./scripts

RUN mkdir -p /app/Backend/uploads /app/Backend/temp \
    /app/qbh_ai/checkpoints /app/qbh_ai/library \
    /app/qbh_ai/catalog_library /app/qbh_ai/.cache

EXPOSE 5000
CMD ["npm", "start"]

FROM node:22-alpine AS frontend-build
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM node:22-alpine
WORKDIR /app
COPY server/fonts/NotoSansCJK-Regular.ttc /usr/share/fonts/noto/NotoSansCJK-Regular.ttc
COPY server/fonts/NotoSansCJK-Bold.ttc /usr/share/fonts/noto/NotoSansCJK-Bold.ttc
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server/ ./server/
COPY --from=frontend-build /app/frontend/dist ./frontend/dist
ENV NODE_ENV=production PORT=3000 PDF_FONT=/usr/share/fonts/noto/NotoSansCJK-Regular.ttc
EXPOSE 3000
VOLUME ["/app/data"]
CMD ["node", "server/index.js"]

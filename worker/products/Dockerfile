FROM node:22-alpine

RUN apk add --no-cache ffmpeg
WORKDIR /app
COPY package.json render-worker.js ./
ENV NODE_ENV=production
CMD ["npm", "start"]

# VIP MAMUN Bot — Docker image (also usable on Render via Docker runtime)
FROM node:20-slim

# python3 + ffmpeg + yt-dlp[default] (ejs challenge solver; node runtime is passed via --js-runtimes) for .song/.video/.sticker/.tomp3
# fonts-dejavu-core: .ephoto/.ttp/.attp drawtext needs a real font file
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-pip ffmpeg ca-certificates git fonts-dejavu-core \
  && pip3 install --break-system-packages -U 'yt-dlp[default]' \
  && apt-get clean && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY . .

ENV PORT=3000
EXPOSE 3000
CMD ["node", "index.js"]

FROM node:20-alpine

WORKDIR /app

COPY package.json server.js ./
COPY index.html admin.html ./
COPY assets ./assets

ENV NODE_ENV=production
ENV PORT=8080

EXPOSE 8080

# 成绩数据目录，运行时请挂载卷：-v ./data:/app/data
VOLUME ["/app/data"]

CMD ["node", "server.js"]

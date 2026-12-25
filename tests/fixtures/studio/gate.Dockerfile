FROM node:24-bookworm-slim
WORKDIR /workshop
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
WORKDIR /project

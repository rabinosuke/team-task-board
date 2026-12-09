FROM node:24-bookworm-slim

WORKDIR /workspace

# プロジェクト直下のpackage.jsonを読み、指定された版のpnpmを入れる
COPY package.json ./
RUN npm install --global "$(node -p 'require("./package.json").packageManager')"

CMD ["bash"]
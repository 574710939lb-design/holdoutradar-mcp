FROM node:22-alpine

WORKDIR /app
COPY package.json LICENSE README.md ./
COPY bin ./bin
COPY scripts ./scripts

ENTRYPOINT ["node", "./bin/holdoutradar-mcp.mjs"]

# Image de production : build de l'interface, serveur Node, PostgreSQL non inclus
# (fournir DATABASE_URL vers un PostgreSQL géré ; l'embarqué reste possible en
# montant DATA_DIR comme volume).
FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY shared shared
COPY server server
COPY scripts scripts
COPY dist dist

EXPOSE 3000
CMD ["node", "server/main.ts"]

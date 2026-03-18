FROM eclipse-temurin:21-jre-alpine

# Install Node.js 20 + build deps for better-sqlite3 + netcat for RCON health check
RUN apk add --no-cache nodejs npm python3 make g++ curl netcat-openbsd

WORKDIR /app

# --- Minecraft server setup ---
RUN mkdir -p /minecraft
COPY eula.txt /minecraft/eula.txt
COPY server.properties /minecraft/server.properties

# Download Minecraft 1.21.4 server.jar (SHA1: 4707d00eb834b446575d89a61a11b5d548d8c001)
RUN curl -L -o /minecraft/server.jar \
  "https://piston-data.mojang.com/v1/objects/4707d00eb834b446575d89a61a11b5d548d8c001/server.jar" \
  && echo "4707d00eb834b446575d89a61a11b5d548d8c001  /minecraft/server.jar" | sha1sum -c -

# --- Node.js API setup ---
COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

# Data directory for SQLite fallback
RUN mkdir -p /data

COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

EXPOSE 25565 3000

# Run as root (required by EigenCompute TEE)
USER root

CMD ["/entrypoint.sh"]

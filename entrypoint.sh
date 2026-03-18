#!/bin/sh
set -e

echo "=== Minecraft TEE Startup ==="
echo "TEE machine: ${EIGEN_MACHINE_TYPE_PUBLIC:-unknown}"
echo "DB: ${SUPABASE_URL:+supabase}${SUPABASE_URL:-sqlite}"

# Inject RCON password into server.properties
if [ -n "$RCON_PASSWORD" ]; then
  sed -i "s/rcon.password=.*/rcon.password=$RCON_PASSWORD/" /minecraft/server.properties
else
  echo "WARNING: RCON_PASSWORD not set — using default"
fi

# Create data directories
mkdir -p /data 2>/dev/null || true
mkdir -p /minecraft/world 2>/dev/null || true

echo "Starting Minecraft server..."
cd /minecraft
java ${JAVA_OPTS:--Xmx2G -Xms1G} -jar server.jar nogui &
MC_PID=$!

# Wait for Minecraft RCON to be ready
echo "Waiting for Minecraft RCON to be ready..."
for i in $(seq 1 90); do
  if nc -z 127.0.0.1 25575 2>/dev/null; then
    echo "Minecraft RCON is ready (took ${i}s)"
    break
  fi
  if [ $i -eq 90 ]; then
    echo "ERROR: Minecraft RCON not ready after 90s"
    kill $MC_PID 2>/dev/null || true
    exit 1
  fi
  sleep 1
done

echo "Starting Node.js API server..."
cd /app
node dist/index.js &
NODE_PID=$!

# Trap signals to gracefully stop both processes
trap "echo 'Shutting down...'; kill $NODE_PID $MC_PID 2>/dev/null; wait" SIGTERM SIGINT

# Wait for either process to exit
wait -n $MC_PID $NODE_PID
EXIT_CODE=$?

echo "Process exited with code $EXIT_CODE — shutting down"
kill $MC_PID $NODE_PID 2>/dev/null || true
wait
exit $EXIT_CODE

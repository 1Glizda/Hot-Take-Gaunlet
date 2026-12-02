import { createTeeKoServer } from "./app.mjs";

const args = process.argv.slice(2);
function getArg(flag, fallback = null) {
  const idx = args.indexOf(flag);
  if (idx !== -1 && idx + 1 < args.length) return args[idx + 1];
  return fallback;
}

const port = Number(getArg("--port", process.env.PORT || 3001));
const ip = getArg("--ip", null);
const online = args.includes("--online");
const fastTimers = args.includes("--fast");

const srv = createTeeKoServer({ port, lanIp: ip, online, fastTimers });
const info = await srv.start();

console.log(`\n==================================================`);
console.log(`  TEE K.O. (100% OFFLINE LAN EDITION)`);
console.log(`==================================================`);
console.log(`  Room Code : ${info.roomCode}`);
console.log(`  Big Screen: http://127.0.0.1:${info.port}/screen`);
console.log(`  Mobile Play: ${info.publicBaseUrl}/play?room=${info.roomCode}`);
console.log(`  Host Panel: http://127.0.0.1:${info.port}/host`);
if (online) {
  console.log(`  Mode      : --online (Starting Cloudflare Quick Tunnel...)`);
} else {
  console.log(`  Mode      : 100% Offline LAN (0.0.0.0:${info.port})`);
}
console.log(`==================================================\n`);

async function shutdown() {
  console.log("\nShutting down Tee K.O. server...");
  await srv.stop();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

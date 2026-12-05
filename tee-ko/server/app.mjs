import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import QRCode from "qrcode";
import { WebSocketServer } from "ws";
import { TeeKoEngine } from "./engine.mjs";
import { AvatarStore, CheckpointStore, MAX_SELFIE_BYTES } from "./store.mjs";
import { startCloudflareTunnel } from "./tunnel.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEEKO_ROOT = path.resolve(__dirname, "..");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ttf": "font/ttf",
  ".woff2": "font/woff2",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
};

const COMPRESSIBLE = new Set([".html", ".js", ".mjs", ".css", ".json", ".svg"]);

const CSP_HEADER =
  "default-src 'self'; img-src 'self' data: blob:; media-src 'self'; connect-src 'self' ws: wss:; style-src 'self' 'unsafe-inline'";

export function detectLanIp(preferred = null) {
  if (preferred) return preferred;
  const nets = os.networkInterfaces();
  const candidates = [];
  for (const [iface, addrs] of Object.entries(nets)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family !== "IPv4" || addr.internal) continue;
      const ip = addr.address;
      const isPrivate =
        ip.startsWith("192.168.") ||
        ip.startsWith("10.") ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(ip);
      const priority =
        (iface === "en0" ? 100 : iface.startsWith("en") ? 50 : 10) +
        (isPrivate ? 200 : 0);
      candidates.push({ ip, priority });
    }
  }
  candidates.sort((a, b) => b.priority - a.priority);
  return candidates[0]?.ip || "127.0.0.1";
}

function loadJsonSafe(filePath, fallback) {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, "utf8"));
    }
  } catch {
    // ignore
  }
  return fallback;
}

function normalizeBasePath(bp) {
  if (!bp || bp === "/") return "";
  let s = bp.startsWith("/") ? bp : `/${bp}`;
  if (s.endsWith("/")) s = s.slice(0, -1);
  return s;
}

export function createTeeKoServer(options = {}) {
  const host = options.host || "0.0.0.0";
  const port = options.port ?? 3001;
  const basePath = normalizeBasePath(options.basePath || "");
  const assetsDir = options.assetsDir || path.join(TEEKO_ROOT, "assets");
  const webDir = options.webDir || path.join(TEEKO_ROOT, "web");
  const checkpointPath =
    options.checkpointPath !== undefined
      ? options.checkpointPath
      : path.join(TEEKO_ROOT, "state-checkpoint.json");
  const online = Boolean(options.online);
  const hostPin = String(options.hostPin || process.env.HOST_PIN || "2580");
  const lanIp = detectLanIp(options.lanIp || null);

  const characters = loadJsonSafe(path.join(assetsDir, "avatars/manifest.json"), []);
  const cannedData = loadJsonSafe(path.join(assetsDir, "content/canned-drawings.json"), { drawings: [] });
  const templatesData = loadJsonSafe(path.join(assetsDir, "templates/base-templates.json"), { templates: [] });
  const slogans = loadJsonSafe(path.join(assetsDir, "content/slogans.json"), []);
  const suggestions = loadJsonSafe(path.join(assetsDir, "content/suggestions.json"), { drawing: [], slogan: [] });

  const avatarStore = new AvatarStore();
  const checkpointStore = new CheckpointStore(checkpointPath);

  let publicBaseUrl = `http://${lanIp}:${port}${basePath}`;
  let qrSvg = "";
  let qrUrlBuilt = "";

  async function refreshQr() {
    const joinUrl = `${publicBaseUrl}/play?room=${engine.roomCode}`;
    if (joinUrl !== qrUrlBuilt) {
      qrUrlBuilt = joinUrl;
      qrSvg = await QRCode.toString(joinUrl, {
        type: "svg",
        margin: 2,
        width: 260,
        color: { dark: "#0B1220", light: "#FFFFFF" },
      });
    }
  }

  let screenTimer = null;
  let screenDirty = false;
  let playerDirty = false;
  let hostDirty = false;
  const pendingCues = [];

  const screenClients = new Set();
  const hostClients = new Set();
  const playerClients = new Map(); // ws -> playerId

  const engine = new TeeKoEngine({
    characters,
    cannedDrawings: cannedData.drawings || [],
    baseTemplates: templatesData.templates || [],
    slogans,
    suggestions,
    onCue(cue) {
      pendingCues.push(cue);
      scheduleBroadcast(false, false, false);
    },
    onChange({ checkpoint }) {
      if (checkpoint) {
        checkpointStore.save({
          engine: engine.exportCheckpoint(),
          avatars: avatarStore.serialize(),
        });
      }
      scheduleBroadcast(true, true, true);
    },
  });

  if (options.fastTimers) engine.settings.fastTimers = true;

  function flushBroadcast() {
    screenTimer = null;
    const rawCues = pendingCues.splice(0, pendingCues.length);
    // Cap reaction cues per 100ms tick so 150 concurrent players cannot flood Big Screen DOM
    let reactCount = 0;
    const cues = rawCues.filter((c) => {
      if (c?.type === "reaction") {
        reactCount++;
        return reactCount <= 6;
      }
      return true;
    });

    if ((screenDirty || cues.length > 0) && screenClients.size > 0) {
      screenDirty = false;
      const payload = JSON.stringify({
        type: "screen_state",
        state: engine.getScreenView({ joinUrl: `${publicBaseUrl}/play`, qrSvg }),
        cues,
      });
      for (const ws of screenClients) {
        if (ws.readyState === 1) ws.send(payload);
      }
    } else {
      screenDirty = false;
    }

    if (hostDirty && hostClients.size > 0) {
      hostDirty = false;
      const payload = JSON.stringify({ type: "host_state", state: engine.getHostView() });
      for (const ws of hostClients) {
        if (ws.readyState === 1) ws.send(payload);
      }
    } else {
      hostDirty = false;
    }

    if (playerDirty) {
      playerDirty = false;
      for (const [ws, pid] of playerClients.entries()) {
        if (ws.readyState !== 1 || !pid) continue;
        const pView = engine.getPlayerView(pid);
        if (pView) {
          ws.send(JSON.stringify({ type: "player_state", state: pView }));
        }
      }
    }
  }

  function scheduleBroadcast(sDirty, pDirty, hDirty) {
    if (sDirty) screenDirty = true;
    if (pDirty) playerDirty = true;
    if (hDirty) hostDirty = true;
    if (!screenTimer) {
      // 10 Hz coalescing for Big Screen + burst protection
      screenTimer = setTimeout(flushBroadcast, 100);
    }
  }

  // Static cache for small files
  const staticCache = new Map();

  function serveStatic(req, res, rootDir, relPath) {
    const cleanRel = path.posix.normalize("/" + relPath).slice(1);
    let target = path.join(rootDir, cleanRel);
    if (!target.startsWith(rootDir)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }
    if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
      target = path.join(target, "index.html");
    }
    const stat = fs.existsSync(target) ? fs.statSync(target) : null;
    if (!stat || !stat.isFile()) {
      res.writeHead(404);
      res.end("Not Found");
      return;
    }
    const ext = path.extname(target).toLowerCase();
    const mime = MIME_TYPES[ext] || "application/octet-stream";
    let entry = staticCache.get(target);
    // Re-read when the file changed on disk, so edits show up on refresh without a restart
    if (!entry || entry.mtimeMs !== stat.mtimeMs) {
      const raw = fs.readFileSync(target);
      const gz = COMPRESSIBLE.has(ext) ? zlib.gzipSync(raw) : null;
      entry = { raw, gz, mtimeMs: stat.mtimeMs };
      if (raw.length < 2 * 1024 * 1024) staticCache.set(target, entry);
    }

    const headers = {
      "Content-Type": mime,
      "Content-Security-Policy": CSP_HEADER,
      "Cache-Control":
        ext === ".html" || ext === ".css" || ext === ".js" || ext === ".mjs"
          ? "no-cache"
          : "public, max-age=86400",
    };

    const acceptEnc = String(req.headers["accept-encoding"] || "");
    if (entry.gz && acceptEnc.includes("gzip")) {
      headers["Content-Encoding"] = "gzip";
      res.writeHead(200, headers);
      res.end(entry.gz);
    } else {
      res.writeHead(200, headers);
      res.end(entry.raw);
    }
  }

  function handleHttp(req, res) {
    const parsed = new URL(req.url, "http://localhost");
    let pathname = parsed.pathname;

    if (basePath) {
      if (pathname === basePath) pathname = "/";
      else if (pathname.startsWith(basePath + "/")) pathname = pathname.slice(basePath.length);
      else {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }
    }

    if (req.method === "GET" && pathname === "/api/health") {
      res.writeHead(200, { "Content-Type": "application/json", "Content-Security-Policy": CSP_HEADER });
      res.end(
        JSON.stringify({
          ok: true,
          game: "tee-ko",
          roomCode: engine.roomCode,
          phase: engine.phase,
          players: engine.players.size,
          active: engine._activePlayers().length,
          joinUrl: `${publicBaseUrl}/play`,
        })
      );
      return;
    }

    if (req.method === "GET" && pathname.startsWith("/api/avatar/")) {
      const hash = pathname.slice("/api/avatar/".length);
      const item = avatarStore.get(hash);
      if (!item) {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }
      res.writeHead(200, {
        "Content-Type": item.mime,
        "Cache-Control": "public, max-age=3600, immutable",
        "Content-Security-Policy": CSP_HEADER,
      });
      res.end(item.bytes);
      return;
    }

    if (req.method === "POST" && pathname === "/api/avatar") {
      const pid = String(req.headers["x-player-id"] || "");
      const token = String(req.headers["x-reconnect-token"] || "");
      const p = engine.players.get(pid);
      if (!p || p.reconnectToken !== token) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "Unauthorized" }));
        return;
      }
      const chunks = [];
      let total = 0;
      let aborted = false;
      req.on("data", (chunk) => {
        total += chunk.length;
        if (total > MAX_SELFIE_BYTES + 64) {
          aborted = true;
          res.writeHead(413, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Avatar too large (>15 KB)" }));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on("end", () => {
        if (aborted) return;
        const buf = Buffer.concat(chunks);
        const putRes = avatarStore.put(buf);
        if (!putRes.ok) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify(putRes));
          return;
        }
        engine.setPlayerAvatar({ playerId: pid, avatarHash: putRes.hash });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, avatarHash: putRes.hash }));
      });
      return;
    }

    if (pathname === "/" || pathname === "") {
      res.writeHead(302, { Location: `${basePath}/play` });
      res.end();
      return;
    }
    if (pathname === "/play/" || pathname === "/screen/" || pathname === "/host/") {
      const target = `${basePath}${pathname.slice(0, -1)}${parsed.search || ""}`;
      res.writeHead(302, { Location: target });
      res.end();
      return;
    }
    if (pathname === "/play") {
      serveStatic(req, res, webDir, "play/index.html");
      return;
    }
    if (pathname === "/screen") {
      serveStatic(req, res, webDir, "screen/index.html");
      return;
    }
    if (pathname === "/host") {
      serveStatic(req, res, webDir, "host/index.html");
      return;
    }
    if (pathname === "/tutorial") {
      res.writeHead(302, { Location: `${basePath}/tutorial/${parsed.search || ""}` });
      res.end();
      return;
    }
    if (pathname === "/tutorial/") {
      serveStatic(req, res, path.join(TEEKO_ROOT, "tutorial"), "index.html");
      return;
    }
    if (pathname.startsWith("/tutorial/assets/")) {
      serveStatic(req, res, assetsDir, pathname.slice("/tutorial/assets/".length));
      return;
    }
    if (pathname.startsWith("/tutorial/shared/")) {
      serveStatic(req, res, path.join(webDir, "shared"), pathname.slice("/tutorial/shared/".length));
      return;
    }
    if (pathname.startsWith("/tutorial/")) {
      serveStatic(req, res, path.join(TEEKO_ROOT, "tutorial"), pathname.slice("/tutorial/".length));
      return;
    }
    if (pathname.startsWith("/assets/")) {
      serveStatic(req, res, assetsDir, pathname.slice("/assets/".length));
      return;
    }
    if (
      pathname.startsWith("/shared/") ||
      pathname.startsWith("/play/") ||
      pathname.startsWith("/screen/") ||
      pathname.startsWith("/host/")
    ) {
      serveStatic(req, res, webDir, pathname.slice(1));
      return;
    }

    res.writeHead(404);
    res.end("Not Found");
  }

  let wss = null;
  let heartbeatInterval = null;

  function attachWebSocket(httpServer) {
    wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 });

    httpServer.on("upgrade", (req, socket, head) => {
      const parsed = new URL(req.url, "http://localhost");
      const wsPath = `${basePath}/ws`;
      if (parsed.pathname !== wsPath && parsed.pathname !== "/ws") {
        if (!basePath) {
          socket.destroy();
          return;
        }
        return; // allow parent launcher to handle other game paths
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit("connection", ws, req, parsed);
      });
    });

    wss.on("connection", async (ws, _req, parsed) => {
      ws.isAlive = true;
      ws.rateBuckets = new Map();
      ws.hostAuthed = false;
      ws.on("pong", () => {
        ws.isAlive = true;
      });

      const role = parsed.searchParams.get("role") || "play";
      await refreshQr();

      if (role === "screen") {
        screenClients.add(ws);
        ws.send(
          JSON.stringify({
            type: "screen_state",
            state: engine.getScreenView({ joinUrl: `${publicBaseUrl}/play`, qrSvg }),
            cues: [],
          })
        );
      } else if (role === "host") {
        const pinParam = parsed.searchParams.get("pin") || "";
        if (pinParam === hostPin) {
          ws.hostAuthed = true;
          hostClients.add(ws);
          ws.send(JSON.stringify({ type: "host_state", state: engine.getHostView() }));
        } else {
          ws.send(JSON.stringify({ type: "host_auth_required" }));
        }
      } else {
        playerClients.set(ws, null);
        ws.send(
          JSON.stringify({
            type: "welcome",
            roomCode: engine.roomCode,
            phase: engine.phase,
          })
        );
      }

      ws.on("message", (raw) => {
        let msg;
        try {
          msg = JSON.parse(raw.toString("utf8"));
        } catch {
          return;
        }
        if (!msg || typeof msg !== "object") return;

        if (role === "host") {
          if (msg.type === "host_auth") {
            if (String(msg.pin || "") === hostPin) {
              ws.hostAuthed = true;
              hostClients.add(ws);
              ws.send(JSON.stringify({ type: "host_auth_ok" }));
              ws.send(JSON.stringify({ type: "host_state", state: engine.getHostView() }));
            } else {
              ws.send(JSON.stringify({ type: "host_auth_error", error: "Invalid PIN" }));
            }
            return;
          }
          if (!ws.hostAuthed) {
            ws.send(JSON.stringify({ type: "host_auth_required" }));
            return;
          }
          handleHostMessage(ws, msg);
          return;
        }
        if (role === "screen") return;

        const now = Date.now();
        const allowRate = (key, max, winMs) => {
          let b = ws.rateBuckets.get(key);
          if (!b || now - b.t >= winMs) {
            b = { t: now, c: 0 };
            ws.rateBuckets.set(key, b);
          }
          b.c++;
          return b.c <= max;
        };
        // Flood guard only; the real 10-per-burst budget lives in the engine (reaction-limit.mjs)
        if (msg.type === "reaction" && !allowRate("react", 14, 3000)) return;
        if (msg.type !== "reaction" && !allowRate("act", 18, 5000)) return;

        handlePlayerMessage(ws, msg);
      });

      ws.on("close", () => {
        screenClients.delete(ws);
        hostClients.delete(ws);
        const pid = playerClients.get(ws);
        playerClients.delete(ws);
        if (pid) engine.markDisconnected(pid);
      });
    });

    heartbeatInterval = setInterval(() => {
      if (!wss) return;
      for (const ws of wss.clients) {
        if (!ws.isAlive) {
          ws.terminate();
          continue;
        }
        ws.isAlive = false;
        ws.ping();
      }
    }, 8000);
  }

  function handleHostMessage(ws, msg) {
    let res = { ok: true };
    if (msg.type === "start_game") res = engine.startGame(null, true);
    else if (msg.type === "pause_toggle") res = engine.pauseToggle();
    else if (msg.type === "skip_phase") res = engine.skipPhase();
    else if (msg.type === "play_again") res = engine.playAgain();
    else if (msg.type === "censor_shirt") res = engine.censorActiveShirt(msg.side);
    else if (msg.type === "toggle_tutorial") res = engine.setTutorialOverlay(!engine.tutorialOverlay);
    else if (msg.type === "kick_player") {
      res = engine.kickPlayer(msg.playerId);
      if (res.ok) {
        for (const [pws, pid] of playerClients.entries()) {
          if (pid === msg.playerId) {
            playerClients.delete(pws);
            if (pws.readyState === 1) {
              pws.send(JSON.stringify({ type: "session_expired", error: "Removed by Host" }));
            }
          }
        }
      }
    } else if (msg.type === "kick_offline") {
      res = engine.kickOfflinePlayers();
    } else if (msg.type === "transfer_vip") res = engine.transferVip(msg.playerId);
    else if (msg.type === "rename_player") res = engine.renamePlayer(msg.playerId, msg.name);
    else if (msg.type === "reset_avatar") {
      const randChar = characters[Math.floor(Math.random() * Math.max(1, characters.length))];
      res = engine.setPlayerAvatar({ playerId: msg.playerId, avatarId: randChar?.id || "cat" });
    } else if (msg.type === "update_settings" && msg.settings && typeof msg.settings === "object") {
      const s = msg.settings;
      if (typeof s.quickTraining === "boolean") engine.settings.quickTraining = s.quickTraining;
      if (typeof s.extendedTimers === "boolean") engine.settings.extendedTimers = s.extendedTimers;
      if (typeof s.balancedAudience === "boolean") engine.settings.balancedAudience = s.balancedAudience;
      if (typeof s.crowdCutEnabled === "boolean") engine.settings.crowdCutEnabled = s.crowdCutEnabled;
      if (typeof s.stage1GroupSize === "number" && [4, 5, 6].includes(s.stage1GroupSize)) {
        engine.settings.stage1GroupSize = s.stage1GroupSize;
      }
      engine.onChange({ checkpoint: true });
    }
    ws.send(JSON.stringify({ type: "host_ack", action: msg.type, ...res }));
  }

  function handlePlayerMessage(ws, msg) {
    if (msg.type === "join") {
      if (playerClients.get(ws)) {
        ws.send(JSON.stringify({ type: "error", error: "Already joined on this connection" }));
        return;
      }
      const res = engine.joinPlayer({
        name: msg.name,
        roomCode: msg.roomCode,
        avatarId: msg.avatarId,
      });
      if (!res.ok) {
        ws.send(JSON.stringify({ type: "error", error: res.error }));
        return;
      }
      playerClients.set(ws, res.playerId);
      ws.send(
        JSON.stringify({
          type: "joined",
          playerId: res.playerId,
          reconnectToken: res.reconnectToken,
          roomCode: engine.roomCode,
          state: engine.getPlayerView(res.playerId),
        })
      );
      return;
    }

    if (msg.type === "rejoin") {
      const res = engine.rejoinPlayer({
        playerId: msg.playerId,
        reconnectToken: msg.reconnectToken,
        roomCode: msg.roomCode,
      });
      if (!res.ok) {
        ws.send(JSON.stringify({ type: "session_expired", error: res.error }));
        return;
      }
      playerClients.set(ws, msg.playerId);
      ws.send(
        JSON.stringify({
          type: "state_sync",
          playerId: msg.playerId,
          reconnectToken: msg.reconnectToken,
          roomCode: engine.roomCode,
          state: engine.getPlayerView(msg.playerId),
        })
      );
      return;
    }

    const pid = playerClients.get(ws);
    if (!pid) {
      ws.send(JSON.stringify({ type: "error", error: "Not joined" }));
      return;
    }

    let res = { ok: false, error: "Unknown action" };
    switch (msg.type) {
      case "select_avatar":
        res = engine.setPlayerAvatar({ playerId: pid, avatarId: msg.avatarId });
        break;
      case "vip_start":
        res = engine.startGame(pid, false);
        break;
      case "stage1_submit":
        res = engine.submitStage1Shirt(pid, msg.payload);
        break;
      case "stage1_vote":
        res = engine.submitStage1Vote(pid, msg.shirtId);
        break;
      case "stage1_runoff_vote":
        res = engine.submitStage1RunoffVote(pid, msg.shirtId);
        break;
      case "stage2_draw":
        res = engine.submitStage2Drawing(pid, msg.payload);
        break;
      case "stage2_reroll_slogans":
        res = engine.rerollStage2Slogans(pid);
        break;
      case "stage2_slogan":
        res = engine.submitStage2Slogan(pid, { text: msg.text, sloganId: msg.sloganId });
        break;
      case "audience_suggestion":
        res = engine.submitAudienceSuggestion(pid, msg.text);
        break;
      case "stage2_assemble":
        res = engine.submitStage2Shirt(pid, {
          drawingId: msg.drawingId,
          sloganId: msg.sloganId,
          bg: msg.bg,
        });
        break;
      case "stage2_crowdcut_vote":
        res = engine.submitCrowdCutVote(pid, msg.pairIndex, msg.shirtId);
        break;
      case "stage2_battle_vote":
        res = engine.submitBattleVote(pid, msg.side);
        break;
      case "reaction":
        res = engine.sendReaction(pid, msg.emoji);
        break;
      default:
        break;
    }

    if (msg.type === "reaction") {
      // Reactions answer with the budget only: no toast, and no player_state that would rebuild the screen
      if (res.budget && !res.budget.dropped) {
        ws.send(JSON.stringify({ type: "reaction_state", left: res.budget.left, cooldownMs: res.budget.cooldownMs }));
      }
      return;
    }
    if (!res.ok) {
      ws.send(JSON.stringify({ type: "action_error", action: msg.type, error: res.error }));
    } else {
      const pView = engine.getPlayerView(pid);
      if (pView) ws.send(JSON.stringify({ type: "player_state", state: pView }));
    }
  }

  let httpServer = null;
  let tunnel = null;
  let mdnsProc = null;

  async function start() {
    httpServer = http.createServer(handleHttp);
    attachWebSocket(httpServer);

    await new Promise((resolve) => {
      httpServer.listen(port, host, resolve);
    });
    const actualPort = httpServer.address().port;
    publicBaseUrl = `http://${lanIp}:${actualPort}${basePath}`;
    await refreshQr();

    if (online) {
      try {
        tunnel = startCloudflareTunnel(
          actualPort,
          async (url) => {
            publicBaseUrl = `${url}${basePath}`;
            await refreshQr();
            console.log(`  Public Play: ${publicBaseUrl}/play?room=${engine.roomCode}`);
            scheduleBroadcast(true, false, true);
          },
          (chunk) => {
            for (const line of chunk.split(/\r?\n/)) {
              if (line.includes("ERR ") || line.includes("Registered tunnel connection") || line.includes("trycloudflare.com")) {
                console.log(`[tunnel] ${line.trim()}`);
              }
            }
          }
        );
      } catch (err) {
        console.error(`[tunnel] Failed to start Cloudflare Tunnel: ${err.message}`);
      }
    } else if (process.platform === "darwin") {
      try {
        mdnsProc = spawn("dns-sd", ["-R", "Tee K.O. LAN", "_http._tcp", "local", String(actualPort)], {
          stdio: "ignore",
        });
      } catch {
        mdnsProc = null;
      }
    }

    return {
      port: actualPort,
      lanIp,
      publicBaseUrl,
      roomCode: engine.roomCode,
    };
  }

  function attachToHttpServer(parentHttpServer) {
    attachWebSocket(parentHttpServer);
    return { handleHttp, engine };
  }

  async function stop() {
    engine._clearTimers();
    if (screenTimer) clearTimeout(screenTimer);
    if (heartbeatInterval) clearInterval(heartbeatInterval);
    if (tunnel) tunnel.stop();
    if (mdnsProc && !mdnsProc.killed) mdnsProc.kill("SIGTERM");
    if (wss) {
      for (const ws of wss.clients) ws.terminate();
      await new Promise((r) => wss.close(r));
    }
    if (httpServer) {
      await new Promise((r) => httpServer.close(r));
    }
  }

  return {
    start,
    stop,
    attachToHttpServer,
    handleHttp,
    engine,
    avatarStore,
    getStatus: () => ({
      roomCode: engine.roomCode,
      phase: engine.phase,
      players: engine.players.size,
      publicBaseUrl,
    }),
  };
}

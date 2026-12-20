const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 4180);
const rooms = new Map();
const kits = {
  blue: { shirt: "#397ba1", shorts: "#243e68", gloves: "#b52d29" },
  red: { shirt: "#bd4235", shorts: "#772b28", gloves: "#d8aa55" },
  green: { shirt: "#3d8864", shorts: "#265842", gloves: "#c33a30" },
  gold: { shirt: "#d2a33d", shorts: "#775322", gloves: "#4b2520" }
};
const skinTones = {
  light: { base: "#edbd91", shadow: "#c98762" },
  tan: { base: "#bd8059", shadow: "#895237" },
  deep: { base: "#855238", shadow: "#593423" }
};
const hairColors = {
  dark: "#17131b",
  brown: "#593525",
  blond: "#e7bb55",
  red: "#ad4932"
};
const validMaps = new Set(["neon", "dojo", "temple", "rooftop"]);

function send(response, status, value) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  });
  response.end(JSON.stringify(value));
}

function makeFighter(slot, appearance) {
  const team = slot < 2 ? 0 : 1;
  const side = team === 0 ? 1 : -1;
  const kit = kits[appearance.kit] || kits[team === 0 ? "blue" : "red"];
  return {
    slot,
    team,
    side,
    x: team === 0 ? (slot === 0 ? 220 : 285) : (slot === 2 ? 500 : 435),
    y: 355,
    color: kit.shirt,
    shorts: kit.shorts,
    gloves: kit.gloves,
    skin: skinTones[appearance.tone] || skinTones.light,
    face: ["clean", "mustache", "beard", "scar"].includes(appearance.face) ? appearance.face : "clean",
    hairStyle: ["headband", "spikes", "short", "mohawk"].includes(appearance.hair) ? appearance.hair : "short",
    hairColor: hairColors[appearance.hairColor] || hairColors.dark,
    fighterStyle: team === 0 ? "headband" : "spikes",
    health: 100,
    stamina: 100,
    blocking: false,
    punch: null,
    punchTime: 0,
    punchHit: false,
    hitTime: 0,
    knockTime: 0,
    input: { left: false, right: false, block: false, jab: false, hook: false }
  };
}

function startRoom(room) {
  room.status = "playing";
  room.timeLeft = 90;
  room.lastTick = Date.now();
  room.fighters = [...room.players]
    .sort((a, b) => a.slot - b.slot)
    .map((player) => makeFighter(player.slot, player.appearance));
}

function tickRoom(room, now) {
  if (room.status !== "playing") return;
  const dt = Math.min((now - room.lastTick) / 1000, 0.05);
  room.lastTick = now;
  room.timeLeft = Math.max(0, room.timeLeft - dt);

  for (const fighter of room.fighters) {
    const input = fighter.input;
    fighter.blocking = input.block;
    fighter.hitTime = Math.max(0, fighter.hitTime - dt);
    fighter.knockTime = Math.max(0, fighter.knockTime - dt);
    fighter.stamina = Math.min(100, fighter.stamina + 16 * dt);

    if (fighter.health <= 0) continue;
    const direction = Number(input.right) - Number(input.left);
    if (!fighter.blocking && !fighter.punch) {
      fighter.x += direction * 165 * dt;
    }
    fighter.x = fighter.team === 0
      ? Math.max(86, Math.min(355, fighter.x))
      : Math.max(365, Math.min(634, fighter.x));

    if (!fighter.punch && fighter.stamina >= 18 && (input.jab || input.hook)) {
      fighter.punch = input.hook ? "hook" : "jab";
      fighter.punchTime = input.hook ? 0.42 : 0.34;
      fighter.punchHit = false;
      fighter.stamina -= input.hook ? 20 : 14;
    }
  }

  for (const attacker of room.fighters) {
    if (!attacker.punch) continue;
    attacker.punchTime -= dt;
    const hitAt = attacker.punch === "hook" ? 0.24 : 0.19;
    if (!attacker.punchHit && attacker.punchTime <= hitAt) {
      const target = room.fighters
        .filter((fighter) => fighter.team !== attacker.team && fighter.health > 0)
        .sort((a, b) => Math.abs(a.x - attacker.x) - Math.abs(b.x - attacker.x))[0];
      const reach = attacker.punch === "hook" ? 146 : 132;
      if (target && Math.abs(target.x - attacker.x) <= reach) {
        const facingTarget = Math.sign(target.x - attacker.x) === attacker.side;
        if (facingTarget) {
          target.health = Math.max(0, target.health - (target.blocking ? 3 : attacker.punch === "hook" ? 13 : 9));
          target.hitTime = target.blocking ? 0.12 : 0.28;
          if (target.health === 0) target.knockTime = 2.4;
        }
      }
      attacker.punchHit = true;
    }
    if (attacker.punchTime <= 0) attacker.punch = null;
  }

  const teamHealth = [0, 1].map((team) =>
    room.fighters.filter((fighter) => fighter.team === team).reduce((sum, fighter) => sum + fighter.health, 0)
  );
  if (teamHealth[0] === 0 || teamHealth[1] === 0 || room.timeLeft <= 0) {
    room.status = "ended";
    room.winner = teamHealth[0] === teamHealth[1] ? -1 : teamHealth[0] > teamHealth[1] ? 0 : 1;
  }
}

function snapshot(room, playerId) {
  const player = room.players.find((item) => item.id === playerId);
  return {
    roomId: room.id,
    code: room.code,
    status: room.status,
    count: room.players.length,
    slot: player ? player.slot : -1,
    map: room.map,
    timeLeft: room.timeLeft ?? 90,
    winner: room.winner ?? null,
    fighters: room.fighters.map(({ input, punchHit, ...fighter }) => fighter)
  };
}

async function readJson(request) {
  let text = "";
  for await (const chunk of request) {
    text += chunk;
    if (text.length > 8192) throw new Error("Request too large");
  }
  return text ? JSON.parse(text) : {};
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);

  if (url.pathname.startsWith("/api/")) {
    try {
      if (request.method === "GET" && url.pathname === "/api/health") {
        return send(response, 200, { ok: true, service: "arcade-matchmaking" });
      }

      if (request.method === "POST" && url.pathname === "/api/join") {
        const body = await readJson(request);
        const name = String(body.name || "Lutador").slice(0, 20);
        let room = [...rooms.values()].find((item) =>
          item.status === "waiting" && item.players.length < 4 && Date.now() - item.createdAt < 300000
        );
        if (!room) {
          room = {
            id: randomUUID(),
            code: Math.random().toString(36).slice(2, 8).toUpperCase(),
            status: "waiting",
            players: [],
            fighters: [],
            map: validMaps.has(body.map) ? body.map : "neon",
            createdAt: Date.now(),
            timeLeft: 90,
            winner: null
          };
          rooms.set(room.id, room);
        }
        if (room.players.length >= 4) return send(response, 409, { error: "Sala cheia" });
        let slot = 0;
        while (room.players.some((player) => player.slot === slot)) slot++;
        const id = randomUUID();
        const appearance = {
          kit: body.appearance?.kit,
          tone: body.appearance?.tone,
          face: body.appearance?.face,
          hair: body.appearance?.hair,
          hairColor: body.appearance?.hairColor
        };
        room.players.push({ id, name, slot, appearance, lastSeen: Date.now() });
        if (room.players.length === 4) startRoom(room);
        return send(response, 200, { playerId: id, ...snapshot(room, id) });
      }

      if (request.method === "GET" && url.pathname === "/api/state") {
        const room = rooms.get(url.searchParams.get("roomId"));
        if (!room) return send(response, 404, { error: "Sala não encontrada" });
        const playerId = url.searchParams.get("playerId");
        const player = room.players.find((item) => item.id === playerId);
        if (!player) return send(response, 403, { error: "Jogador não pertence a esta sala" });
        player.lastSeen = Date.now();
        return send(response, 200, snapshot(room, playerId));
      }

      if (request.method === "POST" && url.pathname === "/api/input") {
        const body = await readJson(request);
        const room = rooms.get(String(body.roomId));
        if (!room || room.status !== "playing") return send(response, 409, { error: "Partida indisponível" });
        const player = room.players.find((item) => item.id === body.playerId);
        if (!player) return send(response, 403, { error: "Jogador não pertence a esta sala" });
        const fighter = room.fighters[player.slot];
        const input = body.input || {};
        fighter.input = {
          left: input.left === true,
          right: input.right === true,
          block: input.block === true,
          jab: input.jab === true,
          hook: input.hook === true
        };
        player.lastSeen = Date.now();
        return send(response, 200, { ok: true });
      }

      if (request.method === "POST" && url.pathname === "/api/leave") {
        const body = await readJson(request);
        const room = rooms.get(String(body.roomId));
        if (!room) return send(response, 200, { ok: true });
        const playerIndex = room.players.findIndex((item) => item.id === body.playerId);
        const slot = playerIndex >= 0 ? room.players[playerIndex].slot : -1;
        if (playerIndex >= 0) room.players.splice(playerIndex, 1);
        if (room.status === "playing") {
          room.status = "ended";
          room.winner = slot < 0 ? -1 : slot < 2 ? 1 : 0;
          room.reason = "Jogador desconectado";
        } else if (room.players.length === 0) {
          rooms.delete(room.id);
        }
        return send(response, 200, { ok: true });
      }

      return send(response, 404, { error: "Rota não encontrada" });
    } catch (error) {
      return send(response, 400, { error: error.message || "Solicitação inválida" });
    }
  }

  const requestedPath = url.pathname === "/" ? "/jogo.html" : decodeURIComponent(url.pathname);
  const filePath = path.resolve(ROOT, `.${requestedPath}`);
  if (!filePath.startsWith(`${ROOT}${path.sep}`)) {
    response.writeHead(403);
    return response.end("Forbidden");
  }
  fs.readFile(filePath, (error, contents) => {
    if (error) {
      response.writeHead(404);
      return response.end("Not found");
    }
    const extension = path.extname(filePath);
    const types = {
      ".html": "text/html; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".json": "application/json; charset=utf-8",
      ".svg": "image/svg+xml"
    };
    response.writeHead(200, {
      "content-type": types[extension] || "application/octet-stream",
      "cache-control": extension === ".html" ? "no-cache" : "public, max-age=3600"
    });
    response.end(contents);
  });
});

if (require.main === module) {
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Matchmaking server listening on ${PORT}`);
  });
}

module.exports = server;

setInterval(() => {
  const now = Date.now();
  for (const [id, room] of rooms) {
    if (room.status === "waiting" && now - room.createdAt > 300000) rooms.delete(id);
    if (room.status === "playing") {
      tickRoom(room, now);
      const disconnected = room.players.find((player) => now - player.lastSeen > 15000);
      if (disconnected) {
        room.status = "ended";
        room.winner = disconnected.slot < 2 ? 1 : 0;
        room.reason = "Jogador desconectado";
      }
    }
    if (room.status === "ended" && now - room.createdAt > 600000) rooms.delete(id);
  }
}, 50).unref();

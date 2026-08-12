const { Plugin, Notice } = require("obsidian");
const net = require("net");
const fs = require("fs");
const os = require("os");
const path = require("path");

const PORT = 25565;
const MOTD = "Hosted in Obsidian";
const VIEW_DIST = 2;
const NOTE = "Minecraft Server.md";
const REPAINT_MS = 500;

function vi(v) {
  const out = [];
  let u = v >>> 0;
  do {
    let t = u & 0x7f;
    u >>>= 7;
    if (u) t |= 0x80;
    out.push(t);
  } while (u);
  return Buffer.from(out);
}

function readVarInt(buf, off) {
  let r = 0, sh = 0, n = 0;
  while (true) {
    if (off + n >= buf.length || sh > 35) return null;
    const b = buf[off + n];
    n++;
    r |= (b & 0x7f) << sh;
    sh += 7;
    if (!(b & 0x80)) break;
  }
  return { value: r, size: n };
}

function str(s) {
  const b = Buffer.from(s, "utf8");
  return Buffer.concat([vi(b.length), b]);
}

function readStr(buf, off) {
  const l = readVarInt(buf, off);
  if (!l) return { value: "", size: 0 };
  const end = off + l.size + l.value;
  if (end > buf.length) return { value: "", size: buf.length - off };
  return { value: buf.slice(off + l.size, end).toString("utf8"), size: l.size + l.value };
}

function frame(pid, payload) {
  const body = Buffer.concat([vi(pid), payload]);
  return Buffer.concat([vi(body.length), body]);
}

function buildChunkBody() {
  const blocks = Buffer.alloc(8192);
  for (let y = 0; y < 4; y++) {
    const id = [7, 3, 3, 2][y];
    const v = id << 4;
    for (let z = 0; z < 16; z++) {
      for (let x = 0; x < 16; x++) {
        blocks.writeUInt16LE(v, ((y * 256) + (z * 16) + x) * 2);
      }
    }
  }
  return Buffer.concat([
    blocks,
    Buffer.alloc(2048),
    Buffer.alloc(2048, 0xff),
    Buffer.alloc(256, 1),
  ]);
}

function flatChunk(cx, cz, body) {
  const head = Buffer.alloc(11);
  head.writeInt32BE(cx, 0);
  head.writeInt32BE(cz, 4);
  head.writeUInt8(1, 8);
  head.writeUInt16BE(1, 9);
  return frame(0x21, Buffer.concat([head, vi(body.length), body]));
}

module.exports = class MinecraftServerPlugin extends Plugin {
  async onload() {
    this.server = null;
    this.sock = null;
    this.buf = Buffer.alloc(0);
    this.phase = 0;
    this.user = "";
    this.px = 0; this.py = 0; this.pz = 0;
    this.pktIn = 0; this.pktOut = 0;
    this.keepId = 0;
    this.startedAt = 0;
    this.logLines = [];
    this.chunkBody = null;
    this.running = false;
    this.favicon = null;

    this.statusEl = this.addStatusBarItem();
    this.statusEl.setText("MC: stopped");

    this.addRibbonIcon("server", "Toggle Minecraft server", () => {
      this.running ? this.stop() : this.start();
    });

    this.addCommand({
      id: "start-minecraft-server",
      name: "Start Minecraft server",
      callback: () => this.start(),
    });

    this.addCommand({
      id: "stop-minecraft-server",
      name: "Stop Minecraft server",
      callback: () => this.stop(),
    });
  }

  onunload() {
    this.stop();
  }

  log(msg) {
    this.logLines.push(new Date().toTimeString().slice(0, 8) + "  " + msg);
    if (this.logLines.length > 12) this.logLines.shift();
    console.log("[mc] " + msg);
  }

  loadFavicon() {
    try {
      const p = path.join(os.homedir(), "Downloads", "favicon.png");
      this.favicon = fs.readFileSync(p).toString("base64");
    } catch (e) {
      this.favicon = null;
    }
  }

  statusJson() {
    const d = {
      version: { name: "1.8.9", protocol: 47 },
      players: { max: 1, online: this.phase === 3 ? 1 : 0 },
      description: { text: MOTD },
    };
    if (this.favicon) d.favicon = "data:image/png;base64," + this.favicon;
    return JSON.stringify(d);
  }

  send(data) {
    if (!this.sock || this.sock.destroyed) return;
    this.sock.write(data);
    this.pktOut++;
  }

  start() {
    if (this.running) {
      new Notice("Server already running");
      return;
    }

    if (!this.chunkBody) this.chunkBody = buildChunkBody();
    this.loadFavicon();

    this.server = net.createServer((socket) => {
      if (this.sock && !this.sock.destroyed) {
        socket.destroy();
        return;
      }
      this.sock = socket;
      this.buf = Buffer.alloc(0);
      this.phase = 0;
      socket.setNoDelay(true);
      this.log("client connected");

      socket.on("data", (d) => {
        this.buf = Buffer.concat([this.buf, d]);
        this.drain();
      });

      socket.on("close", () => {
        this.log("client disconnected");
        this.sock = null;
        this.phase = 0;
        this.user = "";
      });

      socket.on("error", (e) => {
        this.log("socket error " + e.message);
      });
    });

    this.server.on("error", (e) => {
      new Notice("Minecraft server failed: " + e.message);
      this.log("listen failed " + e.message);
      this.running = false;
      this.statusEl.setText("MC: error");
    });

    this.server.listen(PORT, "0.0.0.0", () => {
      this.running = true;
      this.startedAt = Date.now();
      this.pktIn = 0;
      this.pktOut = 0;
      this.keepId = 0;
      this.log("listening on " + PORT);
      new Notice("Minecraft server listening on " + PORT);
      this.repaintTimer = window.setInterval(() => this.repaint(), REPAINT_MS);
      this.keepTimer = window.setInterval(() => this.keepAlive(), 5000);
      this.registerInterval(this.repaintTimer);
      this.registerInterval(this.keepTimer);
      this.repaint();
    });
  }

  stop() {
    if (this.repaintTimer) window.clearInterval(this.repaintTimer);
    if (this.keepTimer) window.clearInterval(this.keepTimer);
    this.repaintTimer = null;
    this.keepTimer = null;

    if (this.sock) {
      this.sock.destroy();
      this.sock = null;
    }
    if (this.server) {
      this.server.close();
      this.server = null;
    }

    if (this.running) {
      this.running = false;
      this.log("stopped");
      new Notice("Minecraft server stopped");
    }
    this.phase = 0;
    this.user = "";
    this.statusEl.setText("MC: stopped");
    this.repaint();
  }

  keepAlive() {
    if (this.phase !== 3) return;
    this.keepId++;
    this.send(frame(0x00, vi(this.keepId)));
  }

  drain() {
    while (true) {
      if (this.buf.length === 0) return;
      const l = readVarInt(this.buf, 0);
      if (!l) return;
      const total = l.size + l.value;
      if (l.value <= 0 || l.value > 2097152) {
        this.log("bad packet length " + l.value);
        if (this.sock) this.sock.destroy();
        return;
      }
      if (this.buf.length < total) return;
      const body = this.buf.slice(l.size, total);
      this.buf = this.buf.slice(total);
      this.pktIn++;
      try {
        this.handle(body);
      } catch (e) {
        this.log("handler error " + e.message);
      }
      if (!this.sock) return;
    }
  }

  handle(body) {
    const pidv = readVarInt(body, 0);
    if (!pidv) return;
    const pid = pidv.value;
    let off = pidv.size;

    if (this.phase === 0) {
      if (pid === 0) {
        const proto = readVarInt(body, off); off += proto.size;
        const addr = readStr(body, off); off += addr.size;
        off += 2;
        const nxt = readVarInt(body, off);
        this.phase = nxt && nxt.value === 1 ? 1 : 2;
      }
      return;
    }

    if (this.phase === 1) {
      if (pid === 0) {
        this.send(frame(0x00, str(this.statusJson())));
      } else if (pid === 1) {
        this.send(frame(0x01, body.slice(off, off + 8)));
      }
      return;
    }

    if (this.phase === 2) {
      if (pid === 0) {
        const u = readStr(body, off);
        this.user = u.value;
        this.send(frame(0x02, Buffer.concat([
          str("069a79f4-44e9-4726-a5be-fca90e38aaf5"),
          str(this.user),
        ])));
        this.phase = 3;
        this.sendJoinSequence();
        this.log(this.user + " joined");
      }
      return;
    }

    if (this.phase === 3) {
      if (pid === 0x04 || pid === 0x06) {
        if (off + 24 <= body.length) {
          this.px = body.readDoubleBE(off);
          this.py = body.readDoubleBE(off + 8);
          this.pz = body.readDoubleBE(off + 16);
        }
      } else if (pid === 0x01) {
        const m = readStr(body, off);
        this.log("<" + this.user + "> " + m.value);
      }
    }
  }

  sendJoinSequence() {
    const join = Buffer.alloc(9);
    join.writeInt32BE(1, 0);
    join.writeUInt8(1, 4);
    join.writeInt8(0, 5);
    join.writeUInt8(0, 6);
    join.writeUInt8(1, 7);
    this.send(frame(0x01, Buffer.concat([
      join.slice(0, 8), str("flat"), Buffer.from([0]),
    ])));

    const pos = Buffer.alloc(8);
    pos.writeUInt32BE(0, 0);
    pos.writeUInt32BE((5 & 0xfff) << 26, 4);
    this.send(frame(0x05, pos));

    for (let cx = -VIEW_DIST; cx <= VIEW_DIST; cx++) {
      for (let cz = -VIEW_DIST; cz <= VIEW_DIST; cz++) {
        this.send(flatChunk(cx, cz, this.chunkBody));
      }
    }

    this.px = 0.5; this.py = 5.0; this.pz = 0.5;
    const pl = Buffer.alloc(33);
    pl.writeDoubleBE(this.px, 0);
    pl.writeDoubleBE(this.py, 8);
    pl.writeDoubleBE(this.pz, 16);
    pl.writeFloatBE(0, 24);
    pl.writeFloatBE(0, 28);
    pl.writeUInt8(0, 32);
    this.send(frame(0x08, pl));

    this.send(frame(0x02, Buffer.concat([
      str(JSON.stringify({ text: "Served from Obsidian" })),
      Buffer.from([0]),
    ])));
  }

  mapBlock() {
    const gx = Math.floor(this.px / 4) + 10;
    const gz = Math.floor(this.pz / 4) + 10;
    const rows = [];
    for (let r = 0; r < 21; r++) {
      let line = "";
      for (let c = 0; c < 21; c++) {
        if (this.phase === 3 && c === gx && r === gz) line += "██";
        else if (c === 10 && r === 10) line += "┼ ";
        else line += "· ";
      }
      rows.push(line);
    }
    return rows.join("\n");
  }

  noteBody() {
    const up = this.running ? Math.floor((Date.now() - this.startedAt) / 1000) : 0;
    const hh = String(Math.floor(up / 3600)).padStart(2, "0");
    const mm = String(Math.floor(up / 60) % 60).padStart(2, "0");
    const ss = String(up % 60).padStart(2, "0");

    return [
      "# Minecraft Server",
      "",
      "> Hosted in Obsidian. This note is written by the server as it runs.",
      "",
      "| | |",
      "|---|---|",
      "| state | " + (this.running ? "running" : "stopped") + " |",
      "| port | " + PORT + " |",
      "| version | 1.8.9 (protocol 47) |",
      "| uptime | " + hh + ":" + mm + ":" + ss + " |",
      "| player | " + (this.user || "-") + " |",
      "| position | " + this.px.toFixed(1) + ", " + this.py.toFixed(1) + ", " + this.pz.toFixed(1) + " |",
      "| chunk | " + Math.floor(this.px / 16) + ", " + Math.floor(this.pz / 16) + " |",
      "| packets in | " + this.pktIn + " |",
      "| packets out | " + this.pktOut + " |",
      "| keepalives | " + this.keepId + " |",
      "",
      "## World",
      "",
      "```",
      this.mapBlock(),
      "```",
      "",
      "## Log",
      "",
      "```",
      this.logLines.join("\n"),
      "```",
      "",
    ].join("\n");
  }

  async repaint() {
    this.statusEl.setText(
      this.running
        ? "MC: " + (this.user || "waiting") + "  " + this.pktIn + " in"
        : "MC: stopped"
    );

    try {
      const file = this.app.vault.getAbstractFileByPath(NOTE);
      if (file) {
        await this.app.vault.modify(file, this.noteBody());
      } else {
        await this.app.vault.create(NOTE, this.noteBody());
      }
    } catch (e) {
      console.log("[mc] note write failed: " + e.message);
    }
  }
};
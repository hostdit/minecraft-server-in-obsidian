A working Minecraft 1.8.9 server implemented entirely as an Obsidian plugin. Real client with a real protocol and no server software. The process listening on port 25565 is Obsidian.

It writes its own status into a note. Open Minecraft Server.md and leave it open, and you get a live table of state, position and packet counts, an ASCII map of where you're standing, and a running log, all rewritten twice a second by the thing serving the world. The status bar shows the player name and packet count too.

Why

This is the fourth one. Excel, then Outlook, then OBS, now Obsidian.

Nobody had made Obsidian speak the Minecraft protocol.

What it does

Server list ping with MOTD, player count and a favicon. Offline-mode login, no encryption. Flat world, 5x5 chunks of bedrock, dirt and grass. Creative mode, so you can fly and place things. Keep-alives. Live status written into a note and the status bar.

What it doesn't do

Almost everything else. No block updates on the server side, no entities, no mobs, no real physics, no chat commands, no second player. Blocks you place exist only in your client.

It's a server in the sense that a client connects to it and receives a world. Set your expectations accordingly.

Requirements

Obsidian on desktop. Minecraft Java 1.8.9, protocol 47. No build step, it's plain CommonJS.

Setup

Create the folder <your vault>/.obsidian/plugins/minecraft-server/ and put main.js and manifest.json in it. Obsidian doesn't create the plugins folder until a plugin exists, so you may have to make it yourself.

Settings > Community plugins. Turn off Restricted Mode if it's on, reload installed plugins, enable Minecraft Server.

Start it from the ribbon icon or the command palette. It creates Minecraft Server.md at the vault root. Open that note and leave it open, then connect to localhost:25565.

Optional: a 64x64 PNG named favicon.png in your Downloads folder shows as the server icon in the multiplayer list. Must be exactly 64x64 or the client drops it.

Don't type in the status note while the server is running. It gets rewritten twice a second and your edits go with it.

How it works

Obsidian plugins are JavaScript running with Node access, so require("net") gives you a real TCP server in Obsidian's own process. Node handles backpressure, so unlike the earlier builds there's no send queue and no tick pump. Data arrives on an event, gets appended to a buffer, and packets are drained as they complete.

VarInts. The protocol's variable width integer format, used for every packet length and ID.

Packet framing. Length, then packet ID, then payload. TCP is a stream and not a sequence of messages, so packets arrive split across reads or several at once.

Chunks. The reason this targets 1.8.9 and not a current version. In 1.8, a chunk section is a flat array of (id << 4) | meta shorts, then block light, then sky light. 12,544 bytes for one section plus biome data, and you can send it uncompressed. Modern versions use palette-encoded, bit packed longs and expect zlib.

Notes from building four of these

This was the easiest by a distance. Python was my first coding language so OBS wasn't much trouble but this was far easier. The Excel and Outlook versions are VBA, which has no unsigned right shift, no way to see the bytes of a double, no zlib, and an integer division operator that truncates toward zero and silently mangles negative numbers. Both needed a hand-rolled send loop because a 12KB packet doesn't fit a non-blocking socket's buffer, and the Outlook one needed a re-entrancy guard because saving a mail item pumps the message loop.

Node has Buffer. readDoubleBE, writeInt32BE, automatic backpressure. The entire class of bug that ate multiple days in VBA doesn't exist here.

Previous episodes

Excel: github.com/hostdit/minecraft-server-in-excel
Outlook: github.com/hostdit/minecraft-server-in-outlook
OBS: github.com/hostdit/minecraft-server-in-obs

Licence

MIT. Do what you like with it.

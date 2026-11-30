# mcp-uart

Serial Port MCP Server for AI agents. Lets Claude, Cline, Cursor, and other MCP-compatible AI tools talk to UART/serial devices.

## Features

- **Structured output**: critical tools return MCP `structuredContent` + human text, so agents can read exact fields (`verdict`, `frames[i].bytes[j]`, …) without parsing prose
- **Precise extract**: `serial_extract` / `orchestrator_extract` pull one value via a path (`last.raw`, `rx.count`, `frames[1].bytes[2]`)
- **Filters**: `direction` / `matchHex` / `matchText` / `minLength` / `lastOnly` / `offset` on read & wait
- **HTML visualize**: `serial_visualize` (TX/RX timeline) and `serial_visualize_smoke` (PASS/FAIL report)
- **UART Hub host UI**: `mcp-uart-hub` local web app — config sidebar + live SSE monitor on one page
- **12 Encodings**: UTF-8, ASCII, Latin-1, GBK, GB2312, GB18030, Big5, Shift_JIS, EUC-KR, Hex, Base64, Binary
- **6 Protocols**: Raw, Line, Custom delimiter, Modbus RTU, Hex frame, SLIP (RFC 1055)
- **Smart Wait**: `serial_wait` collects a full device response (silence detection), `serial_wait_frame` returns on first frame
- **File Logging**: `serial_start_monitor` logs to a file (no popup by default)
- **Orchestrator Profile-Driven Testing**: chip logic lives in `src/orchestrator/profiles/*.json` (frame-demo etc.)

> `serial_open` / `orchestrator_connect` default `autoMonitor=false` (no terminal popup). Set `autoMonitor=true` for human debugging.

## DeepSeek Harness (DSH) plugin

One bundle, `@local/dsh-uart`, with two rows on the plugin page:

| Row | Provides |
|---|---|
| `@local/dsh-uart` | Panel (sidebar → **串口**): port picker, live TX/RX tape, filters, send box, DTR/RTS/Break, plus the local Hub it starts as a child process |
| `@local/dsh-uart/tools` | Agent tools: `uart_serial`, `uart_orchestrator`, `uart_view` |

The Hub is a `dist/hub.js` child process owned by the panel row and stopped on
unload; `/uart/*` proxies to it, and the tools call the same Hub over HTTP, so
both surfaces drive one serial session. The settings page's **Agent 工具** switch
writes `~/.mcp-uart/agent.json`, which the tool row watches.

While an MCP bridge row is active (`mcp__uart__*` present in the registry) the
tool row withdraws its three tools, so only one surface is ever offered.

```
dsh-plugin/
  index.js             starts the Hub, proxies /uart/*, /uart/agent switch, /uart/tools diagnosis
  hub-host.js          Hub child process: spawn dist/hub.js, parse HUB_URL=, stop on dispose
  tools/index.js       register/withdraw the three tools, watches the preference file
  tools/agent-tools.js the three grouped tools, dispatching to the Hub HTTP API
  client.js            sidebar panel + float orb + dock strip + settings page
  cordis.patch.yml     two rows (`./` and `./tools`)
```

External (non-DSH) users get the standard MCP surface: `mcp-uart` (the native Rust
uartd daemon) is a full MCP server with the same three grouped tools
(`uart_serial` / `uart_orchestrator` / `uart_view`), independent of this bundle.
See `dsh-plugin/DESIGN-dual-mode-tools.md` for the design and its verification.

The console UI itself lives in **one** file, `src/hub/public/uart-ui.js` (framework-free
ESM). The standalone page loads it directly; `npm run build:dsh` inlines it into
`dsh-plugin/client.js`, because the Desktop client cannot import modules over the
`dsh-app://` scheme. One implementation, two carriers — only the palette differs
(DSH theme tokens vs. the module's light/dark fallbacks).

Install (Claude/DSH): **Plugins → Add plugin →** pick `dsh-plugin`, or

```bash
dsh plugin --profile <name> add <abs-path-to>/dsh-plugin
# then add "@local/dsh-uart" to dsh.profile.bundles in the profile package.json
```

Restart DSH Desktop after installing (the desktop app locks its profile's
`node_modules`, so pnpm cannot relink while it runs).

Without DSH nothing changes: the same API and the same browser UI run on the Hub
port, so a plain browser, Claude Code, or any MCP client keeps working:

```bash
mcp-uart                    # MCP server (native Rust daemon)
npx mcp-uart-hub            # standalone Hub only (native Rust daemon)
```

Both front ends are pinned by one contract suite:

```bash
node test/hub-contract-test.mjs http://127.0.0.1:8787/                 # standalone
node test/hub-contract-test.mjs http://127.0.0.1:50031/uart/ <token>   # DSH proxy
node test/fake-hub-server.mjs 8795 %TEMP%/mcp-uart-fake/hub.json       # synthetic frames, no hardware
```

## Install

### From npm

```bash
npm install -g mcp-uart
```

The native daemon ships as one small package per platform
(`mcp-uart-uartd-<os>-<arch>`), declared as `optionalDependencies`; npm installs
only the one matching your machine, so there is nothing to compile:

| Platform | Package |
|---|---|
| Windows x64 | `mcp-uart-uartd-win32-x64` |
| Linux x64 (static/musl) | `mcp-uart-uartd-linux-x64` |
| Linux arm64 | `mcp-uart-uartd-linux-arm64` |
| macOS Intel | `mcp-uart-uartd-darwin-x64` |
| macOS Apple silicon | `mcp-uart-uartd-darwin-arm64` |

If no platform package is installed, `scripts/ensure-uartd.mjs` looks for
`bin/<os>-<arch>/uartd` in the repo, then falls back to building with cargo.

Linux users need serial-port permission: `sudo usermod -aG dialout $USER`
(log out and back in).

### From source

```bash
git clone https://github.com/yourname/mcp-uart.git
cd mcp-uart
npm install
npm run build
npm run build:rust
```

Building the release binaries and the publish staging tree:

```bash
npm run pack:platform     # packages/<os>-<arch>/ for this machine
npm run prepare:publish   # dist-publish/ with optionalDependencies injected
npm publish dist-publish
npm publish packages/win32-x64   # one per platform package
```

### Releasing (GitHub Actions)

Nothing is compiled on a developer machine. Pushing a tag builds all five
targets on GitHub runners, attaches the archives to the GitHub Release and
publishes npm when `NPM_TOKEN` is configured:

```bash
git tag v1.5.1
git push origin v1.5.1
```

| Artifact | Contents |
|---|---|
| `uartd-win32-x64.zip` | static MSVC build + SHA-256 |
| `uartd-linux-x64.tar.gz` | musl static build |
| `uartd-linux-arm64.tar.gz` | musl static build |
| `uartd-darwin-arm64.tar.gz` | Apple silicon |
| `uartd-darwin-x64.tar.gz` | Intel Mac |

The archives are usable on their own (`uartd hub --port 8787`), so people who
do not use Node can download a binary straight from the Release page.

## Setup

### Claude Code

```bash
claude mcp add uart -- mcp-uart
```

Or add to `~/.claude/settings.json`:

```json
{
  "mcpServers": {
    "uart": {
      "command": "mcp-uart"
    }
  }
}
```

### Cline (VS Code)

Open Cline -> MCP Servers -> Edit Configuration, add:

```json
{
  "mcpServers": {
    "uart": {
      "command": "mcp-uart"
    }
  }
}
```

### Cursor

Add to Cursor MCP settings:

```json
{
  "mcpServers": {
    "uart": {
      "command": "mcp-uart"
    }
  }
}
```

### From source (not installed globally)

If running from a local clone instead of `npm install -g`:

```json
{
  "mcpServers": {
    "uart": {
      "command": "mcp-uart",
      "args": []
    }
  }
}
```

## Usage

Once configured, talk to your AI naturally:

```
"List available serial ports"
"Open COM3 at 115200 baud with GBK encoding and Modbus RTU protocol"
"Send 01030000000A in hex"
"Wait for the device to finish responding"
"Read any new data since my last read"
"Switch to 9600 baud"
"Close the connection"
```

## Tools Reference

| Tool | Description |
|------|-------------|
| `serial_list_ports` | Discover available serial ports |
| `serial_open` | Open a port (`autoMonitor` default false) |
| `serial_write` | Write data (text/hex/base64) |
| `serial_read` | Read with filters: direction/matchHex/matchText/lastOnly/offset/sinceLastRead |
| `serial_extract` | Pull one field: `last.raw`, `rx.count`, `rxHex`, `messages[0].length`, … |
| `serial_wait` | Wait for complete device response (silence detection) |
| `serial_wait_frame` | Wait for a single data frame (optional matchHex/matchText) |
| `serial_reconfigure` | Change settings on the fly |
| `serial_status` | View connection status |
| `serial_close` | Close a connection |
| `serial_start_monitor` | Start file logging (no popup) |
| `serial_stop_monitor` | Stop file logging |
| `serial_list_encodings` | List supported encodings |
| `serial_list_protocols` | List supported protocols |
| `serial_set_signals` | Set break/DTR/RTS stimulus lines |
| `serial_visualize` | Write HTML TX/RX timeline report |
| `serial_visualize_smoke` | Write HTML PASS/FAIL smoke report |

Resource: `serial://{connectionId}/frames` — JSON trajectory of buffered frames.

### Agent-precise extraction examples

```
serial_extract({ connectionId, path: "last.raw" })
  → structuredContent.value = "4F4B50494E47"

serial_extract({ connectionId, path: "rx.count" })
  → 12

serial_read({ connectionId, direction: "rx", matchHex: "AA55", lastOnly: true })
  → only the newest RX frame containing AA 55

orchestrator_extract({ connectionId, name: "io_output", path: "frames[-1].bytes[2]" })
  → 85   # 0x55

orchestrator_smoke → structuredContent.steps[i].frames[j].bytes[]
serial_visualize_smoke({ profile, steps, outputPath: "smoke.html" })
```

## Standalone Serial Monitor

Run directly from the terminal (no AI needed):

```bash
# Global install
serial-monitor COM3 115200 utf8

# From source
node dist/monitor.js COM3 115200 utf8
```

Type and press Enter to send. `Ctrl+C` to exit.

## UART Hub (browser host UI)

**Same-process monitor** as the MCP server: one `SerialManager`, one COM port, one frame stream.

```bash
# Preferred workflow — MCP starts Hub UI automatically (stderr prints URL)
# Default http://127.0.0.1:8787 (auto-shifts if busy)
UART_HUB=1 mcp-uart              # or just start via your MCP client

# Standalone Hub only (no MCP): npm run hub
# Disable embedded Hub: UART_HUB=0
```

Open the printed `UART Hub UI:` URL in a browser:

- When Agent uses `serial_open` / `orchestrator_connect`, the page **auto-attaches** and shows the same TX/RX live.
- Page 「断开」 only **stops watching**; it will not close an MCP-owned COM.
- You can also open a port from the page (Hub owns it); Agent tools use the same manager.

Notes:

- Binds **127.0.0.1 only**
- Standalone `npm run hub` still works if you only want the UI without MCP
- `UART_HUB_PORT` / `UART_HUB_SPAN` control preferred port / scan width
- API: `GET /api/health|ports|status|frames`, `POST /api/connect|detach|disconnect|write|config|signals`, `GET /events/stream` (SSE)

Offline tests: `npm run test:hub`

## Supported Encodings

| Encoding | Description |
|----------|-------------|
| `utf8` | UTF-8 (default) |
| `ascii` | 7-bit ASCII |
| `latin1` | ISO-8859-1 Western European |
| `gbk` | GBK Simplified Chinese (Windows) |
| `gb2312` | GB2312 Simplified Chinese (basic) |
| `gb18030` | GB18030 Simplified Chinese (full) |
| `big5` | Big5 Traditional Chinese |
| `shift_jis` | Shift_JIS Japanese |
| `euc-kr` | EUC-KR Korean |
| `hex` | Hexadecimal string |
| `base64` | Base64 encoded |
| `binary` | Raw hex bytes |

## Supported Protocols

| Protocol | Description |
|----------|-------------|
| `raw` | No parsing, raw byte stream |
| `line` | Newline-delimited (`\r\n`) |
| `delimiter` | Custom hex delimiter (e.g. `0D0A`) |
| `modbus-rtu` | Modbus RTU frame detection by silence gap |
| `hex-frame` | Extract between configurable start/end markers |
| `slip` | SLIP RFC 1055 de-framing |

## Orchestrator Profile-Driven Testing (FT/产测)

On top of the generic serial tools, this server ships a **profile-driven Orchestrator test runner**. Chip-specific knowledge lives only in `src/orchestrator/profiles/*.json` (serial params, frame format, checksum algorithm, command table, pass/fail rules, smoke sequence) — the engine is chip-agnostic. Supporting a new chip = drop a new JSON profile, zero core-code changes.

Tools:

| Tool | Description |
|------|-------------|
| `orchestrator_list_profiles` | List profiles + their command tables (entry point) |
| `uart_orchestrator` (action=connect) | Open port AND attach protocol session (e.g. frame-demo: 115200 8N1, 4-byte frames, 0xFF-sum checksum) |
| `orchestrator_test` | Run one named test with auto judgment; `format=structured\|human` |
| `orchestrator_extract` | Run a test then extract one field via path |
| `orchestrator_cmd` | Raw framed command (checksum auto-appended), no judgment |
| `orchestrator_smoke` | Run smoke sequence; structured `steps[]` for visualization |
| `orchestrator_sequence` | Free-form orchestrator: poll / signals / repeat / clear-state + frame ops (25s budget) |
| `orchestrator_status` | Session stats: frames parsed/sent, noise bytes, last frames |
| `orchestrator_send_raw` | Raw bytes without framing (echo bytes, out-of-protocol) |
| `orchestrator_disconnect` | Detach session + close port |

Example flow (frame-demo on FPGA):

```
"列出可用的 Orchestrator profile"          -> orchestrator_list_profiles
"用 COM5 连接 frame-demo"          -> uart_orchestrator(action=connect, path=COM5, profile=frame-demo)
"跑一遍冒烟"                      -> orchestrator_smoke
"导出冒烟报告 HTML"               -> serial_visualize_smoke(profile, steps)
"测 P2 口输出高 0x55"             -> orchestrator_test(io_output, cmd=0x15, p1=0xFF, p2=0x55)
"只要结果帧第3字节"               -> orchestrator_extract(..., path="frames[1].bytes[2]")
"发原始命令 0F 04 00"             -> orchestrator_cmd(cmd=15, p1=4, p2=0)
"IDLE 唤醒延迟"                   -> orchestrator_sequence([send-frame 0x01, wait 8, clear-state, poll twoPhase match 0F00])
"画时序图"                        -> serial_visualize(connectionId)
```

Offline tests:

```bash
npm test              # orchestrator + extract/visualize + hub + sequence
npm run test:orchestrator
npm run test:extract
npm run test:hub
npm run test:sequence
```

## License

MIT

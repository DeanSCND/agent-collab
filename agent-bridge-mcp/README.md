# Agent Bridge MCP

Model Context Protocol server that talks to the local **agent bridge broker**. It gives Claude (or any MCP-capable orchestrator) a clean API for sending tasks to terminal agents and awaiting their replies without scraping tmux panes.

## Available tools

The server exposes the following tools (all requests are proxied to the broker running on `BRIDGE_BROKER_URL`, default `http://127.0.0.1:5050`).

| Tool | Purpose |
| --- | --- |
| `send_message` | Deliver a payload to a registered agent handle. Optionally wait for the reply before returning. |
| `await_reply` | Block on an existing ticket until the agent responds (or timeout elapses). |
| `list_agents` | Return the broker's agent registry (handles, types, metadata such as cwd). |
| `co_workers` | Human-readable summary of the registry, useful for quick status checks. |
| `register_agent` | Convenience hook for registering/refreshing an agent handle from Claude (wrappers should usually call the CLI helper described below). |
| `post_reply` | Post a reply for an existing ticket (handy when the replying agent also has the MCP bridge). |

### `send_message`

Arguments:
- `agentId` *(string, required)* — agent handle (e.g., `"Jerry"`).
- `payload` *(string, required)* — text sent verbatim to the agent.
- `ticketId` *(string, optional)* — provide a custom correlation id instead of an auto-generated UUID.
- `timeoutMs` *(number, optional)* — how long the broker should wait for the reply before marking the ticket as timed out (default `30000`).
- `awaitResponse` *(boolean, optional)* — set to `false` for fire-and-forget; defaults to `true`.
- `metadata` *(object, optional)* — JSON metadata attached to the ticket.

When `awaitResponse` is omitted or `true`, the tool automatically calls `await_reply` and returns both the ticket id and reply payload.

### `await_reply`

Arguments:
- `ticketId` *(string, required)* — correlation id returned by `send_message`.
- `timeoutMs` *(number, optional)* — overall wait budget (defaults to `30000`).
- `pollIntervalMs` *(number, optional)* — cadence for long-poll retries when the broker has not pushed an SSE event yet.

Returns `{ ticketId, status, response }` when the reply arrives. Throws an error when the timeout budget is exceeded.

### `list_agents` / `co_workers`

Use `list_agents` when you need the raw JSON registry. Call `co_workers` for a concise text summary (handle, type, status, cwd, capabilities) that Claude can read aloud to the user.

### `register_agent`

Primarily useful for wrappers or quick experiments. Production usage should rely on the CLI helper `bridge-register` (see below).

### `post_reply`

Equivalent to calling `bridge-reply` but through MCP. Supply `ticketId`, `payload`, and optional `metadata` (e.g., `{ "agent": "Jerry" }`). Useful when the replying agent also loads this MCP server.

## CLI helpers

The npm package also ships two binaries (they read `BRIDGE_BROKER_URL` if set):

- `bridge-register` — register/refresh an agent handle.
  ```bash
  bridge-register --agent Jerry --type codex --cwd "$PWD" --session Session --pane %0 --capability review
  ```
- `bridge-reply` — post a reply for an existing ticket.
  ```bash
  bridge-reply --ticket 1234-uuid --agent Jerry --message "Here is the result"
  # or pipe stdin
  produce_output | bridge-reply --ticket 1234-uuid --agent Jerry
  ```

Install/build (from the repo root):
```bash
cd agent-bridge-mcp
npm install  # if not already done
npm run build
```

The build step emits `build/index.js`, which is the entry referenced by the MCP manifest.

## Broker dependency

The MCP server expects the broker HTTP service to be running locally (default `http://127.0.0.1:5050`). See `agent-bridge-broker/` for the implementation. You can override the URL via the `BRIDGE_BROKER_URL` environment variable or the `--broker-url` flag when starting the MCP server.

Add this server to Claude via `.mcp.json`:

```json
{
  "mcpServers": {
    "agent-bridge": {
      "command": "node",
      "args": ["./agent-bridge-mcp/build/index.js"]
    }
  }
}
```

Run the broker, register your agents with `bridge-register`, then use `send_message` from Claude to delegate work. The reply path is now fully asynchronous and does not depend on tmux pane scraping.

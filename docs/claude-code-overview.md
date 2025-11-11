# Claude Code Workspace Setup

This note captures how Claude Code organises context, where configuration files live, and how we can extend it with Model Context Protocol (MCP) servers such as `tmux-mcp`.

## Claude Code in Brief

Claude Code is Anthropic's terminal-first coding assistant. The binary `claude` runs an interactive CLI that:

- Maintains a *project session* rooted at the current working directory.
- Reads project metadata from files such as `README.md`, `CLAUDE.md`, `docs/`, and `*.md` files to build initial context.
- Applies additional behavioural instructions from `CLAUDE.md` on every turn.
- Supports MCP for tool integrations (`~/.claude/mcp.json` or project overrides).

The CLI streams commands it intends to run, captures output, and can be guided using the files described below.

## `CLAUDE.md`

`CLAUDE.md` is a project-scoped instruction file. Claude ingests it at session start and treats the content as *instructions + background knowledge*.

Typical contents:

- **Project mission** — the "north star" Claude should keep in mind.
- **Coding norms** — style guides, testing expectations, stack-specific conventions.
- **Operational guard-rails** — commands to avoid, approval steps, or environment warnings.
- **Tooling shortcuts** — information about available scripts, task runners, or MCP servers.

Claude re-reads parts of `CLAUDE.md` during the session, so keep it concise, actionable, and up to date. Multiple sections with headings help Claude locate relevant guidance quickly.

## `.claude/mcp.json`

Claude Code discovers MCP servers via JSON manifest files. The default global path is `~/.claude/mcp.json`, but project-specific manifests are supported by placing a file at `<repo>/.claude/mcp.json`.

Structure:

```json
{
  "servers": {
    "<alias>": {
      "command": "<executable>",
      "args": ["arg1", "arg2", "..."],
      "env": {
        "KEY": "VALUE"
      },
      "disabled": false
    }
  }
}
```

- `alias` becomes the MCP server name Claude references in-tool calls.
- `command` + `args` describe how to launch the MCP server.
- Optional `env` injects environment variables.
- `disabled: true` keeps the entry configured but inactive.

Claude launches each enabled server when it starts the session in the project.

## `agent-bridge` MCP Server

To keep inter-agent messaging deterministic and token efficient, this repo includes a purpose-built MCP server under `agent-bridge-mcp/`. It talks to the local **agent bridge broker** and exposes higher-level tools:

- `send_message` — deliver a payload to a named agent handle (optionally wait for the reply).
- `await_reply` — block on an existing ticket if you deferred waiting earlier.
- `list_agents` / `co_workers` — inspect the agent registry (handles, cwd, capabilities, status).
- `register_agent` — convenience hook mirroring the CLI helper for registering/refreshing a handle.
- `post_reply` — mirror of `bridge-reply`, useful when the replying agent also loads this MCP server.

Typical manifest entry:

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

The MCP server expects the broker service from `agent-bridge-broker/` to be running (defaults to `http://127.0.0.1:5050`, configurable via `BRIDGE_BROKER_URL`).

Agents should register themselves with the companion CLI helpers shipped in the npm package:

```bash
bridge-register --agent Jerry --type codex --cwd "$PWD" --session Session --pane %0
# send replies later
bridge-reply --ticket <ticketId> --agent Jerry --message "Done!"
```

Claude can then use `send_message` (and optionally `co_workers` to discover handles) without knowing tmux session/pane identifiers.

## Adding the `tmux` MCP Server

Instead of installing `tmux-mcp` globally, we register it through the manifest:

```json
{
  "servers": {
    "tmux": {
      "command": "npx",
      "args": ["-y", "tmux-mcp", "--shell-type=fish"]
    }
  }
}
```

Key points:

- `npx -y` fetches and runs `tmux-mcp` on demand, ensuring we always get the latest compatible version without polluting the global npm space.
- `--shell-type=fish` sets tmux-mcp's command-parsing expectations; adjust to `bash`/`zsh` if your tmux panes use different shells.
- The tmux server is now a fallback for direct pane automation. Prefer the broker path whenever possible.

## Project Onboarding Steps

1. Ensure `CLAUDE.md` exists with clear project guidance (see the root file in this repo).
2. Keep `.claude/mcp.json` checked into version control so collaborators share the same MCP integrations.
3. When starting Claude Code, run `claude` from the project root so it auto-discovers both files.
4. (Optional) Document workflows—e.g. inter-agent communication—in `CLAUDE.md` to help Claude leverage the tmux MCP server effectively.

With these pieces in place, Claude can orchestrate other CLI tools inside tmux panes without any additional manual installation steps.

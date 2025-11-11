import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface TmuxSession {
  id: string;
  name: string;
  attached: boolean;
  windows: number;
}

export interface TmuxWindow {
  id: string;
  name: string;
  active: boolean;
  sessionId: string;
}

export interface TmuxPane {
  id: string;
  windowId: string;
  title: string;
  active: boolean;
}

export async function runTmux(args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync("tmux", args);
    return stdout.toString();
  } catch (error: any) {
    const stderr = error?.stderr?.toString?.() ?? "";
    throw new Error(`tmux ${args.join(" ")} failed: ${error.message ?? error}\n${stderr}`);
  }
}

export async function listSessions(): Promise<TmuxSession[]> {
  const format = "#{session_id}\t#{session_name}\t#{?session_attached,1,0}\t#{session_windows}";
  const output = (await runTmux(["list-sessions", "-F", format])).trim();
  if (!output) return [];

  return output.split("\n").map((line) => {
    const [id, name, attached, windows] = line.split("\t");
    return {
      id,
      name,
      attached: attached === "1",
      windows: Number.parseInt(windows, 10) || 0,
    };
  });
}

export async function findSession(identifier: string): Promise<TmuxSession | null> {
  const sessions = await listSessions();
  return (
    sessions.find((session) => session.id === identifier || session.name === identifier) ?? null
  );
}

export async function listWindows(sessionId: string): Promise<TmuxWindow[]> {
  const format = "#{window_id}\t#{window_name}\t#{?window_active,1,0}";
  const output = (await runTmux(["list-windows", "-t", sessionId, "-F", format])).trim();
  if (!output) return [];

  return output.split("\n").map((line) => {
    const [id, name, active] = line.split("\t");
    return {
      id,
      name,
      active: active === "1",
      sessionId,
    };
  });
}

export async function findWindow(
  sessionId: string,
  identifier?: string
): Promise<TmuxWindow | null> {
  const windows = await listWindows(sessionId);
  if (!identifier) {
    return windows.find((w) => w.active) ?? windows[0] ?? null;
  }

  return (
    windows.find(
      (window) =>
        window.id === identifier ||
        window.name === identifier ||
        identifier === window.name.replace(/ /g, "_")
    ) ?? null
  );
}

export async function listPanes(windowId: string): Promise<TmuxPane[]> {
  const format = "#{pane_id}\t#{pane_title}\t#{?pane_active,1,0}";
  const output = (await runTmux(["list-panes", "-t", windowId, "-F", format])).trim();
  if (!output) return [];

  return output.split("\n").map((line) => {
    const [id, title, active] = line.split("\t");
    return {
      id,
      windowId,
      title,
      active: active === "1",
    };
  });
}

export async function findPane(windowId: string, identifier?: string): Promise<TmuxPane | null> {
  const panes = await listPanes(windowId);
  if (!identifier) {
    return panes.find((pane) => pane.active) ?? panes[0] ?? null;
  }

  return (
    panes.find(
      (pane) =>
        pane.id === identifier ||
        pane.title === identifier ||
        pane.title.toLowerCase().includes(identifier.toLowerCase())
    ) ?? null
  );
}

export async function capturePane(
  paneId: string,
  lines: number = 200,
  withColors = false
): Promise<string> {
  const args = ["capture-pane", "-p", "-t", paneId, "-S", `-${lines}`];
  if (withColors) {
    args.push("-e");
  }
  const result = await runTmux(args);
  return result.replace(/\r\n/g, "\n");
}

export async function sendLiteral(paneId: string, text: string): Promise<void> {
  await runTmux(["send-keys", "-t", paneId, "-l", "--", text]);
}

export async function sendEnter(paneId: string): Promise<void> {
  await runTmux(["send-keys", "-t", paneId, "Enter"]);
}

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../agents/loader.js", () => ({ loadAgents: vi.fn() }));

import { loadAgents } from "../agents/loader.js";
import { runAgentsCommand } from "../cli/agents-cli.js";

type Agents = Awaited<ReturnType<typeof loadAgents>>;

const agents = [
  { origin: "project", alias: "short", manifest: { name: "long-name", description: "Aliased", enabled: false, env: { TOKEN: "secret" } }, tools: [] },
  { origin: "global", manifest: { name: "jira", description: "Tickets", enabled: true }, tools: [{}, {}] },
  { origin: "bundled", manifest: { name: "reviewer", description: "Reviews code" }, tools: [{}] },
] as unknown as Agents;

describe("cli/agents-cli list", () => {
  let out: string[];
  let err: string[];

  beforeEach(() => {
    out = [];
    err = [];
    vi.spyOn(console, "log").mockImplementation((...a) => { out.push(a.join(" ")); });
    vi.spyOn(console, "error").mockImplementation((...a) => { err.push(a.join(" ")); });
    vi.spyOn(process.stdout, "write").mockImplementation((chunk, encoding, cb) => {
      out.push(String(chunk));
      (cb as () => void)();
      return true;
    });
    vi.mocked(loadAgents).mockReset().mockResolvedValue(agents);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([[["--json"]], [["--json", "--"]]])("%j prints one array in listing order", async (args) => {
    expect(await runAgentsCommand("list", args)).toBe(0);
    expect(JSON.parse(out.join(""))).toEqual([
      { name: "reviewer", origin: "bundled", description: "Reviews code", enabled: true, tools: 1 },
      { name: "jira", origin: "global", description: "Tickets", enabled: true, tools: 2 },
      { name: "short", origin: "project", description: "Aliased", enabled: false, tools: 0 },
    ]);
  });

  it("prints [] when nothing is installed", async () => {
    vi.mocked(loadAgents).mockResolvedValue([]);
    expect(await runAgentsCommand("list", ["--json"])).toBe(0);
    expect(out.join("")).toBe("[]\n");
  });

  it("waits for a slow pipe before resolving", async () => {
    const pending: Array<() => void> = [];
    vi.mocked(process.stdout.write).mockImplementation((chunk, encoding, cb) => {
      pending.push(() => { out.push(String(chunk)); (cb as () => void)(); });
      return false;
    });
    let resolved = false;
    const run = runAgentsCommand("list", ["--json"]).then((code) => { resolved = true; return code; });

    await new Promise((r) => setTimeout(r, 20));
    expect(pending).toHaveLength(1);
    expect(resolved).toBe(false);

    pending[0]!();
    expect(await run).toBe(0);
    expect(JSON.parse(out.join(""))).toHaveLength(3);
  });

  it("reports a failed write", async () => {
    vi.mocked(process.stdout.write).mockImplementation((chunk, encoding, cb) => {
      (cb as (error: Error) => void)(new Error("broken pipe"));
      return false;
    });
    expect(await runAgentsCommand("list", ["--json"])).toBe(1);
    expect(err.join("\n")).toContain("broken pipe");
  });

  it.each([[["--json", "--bogus"], "--bogus"], [["--", "--json"], "--json"], [["--json", "extra"], "extra"]])("rejects %j", async (args, named) => {
    expect(await runAgentsCommand("list", args)).toBe(1);
    expect(err.join("\n")).toContain(`Unexpected argument '${named}'`);
    expect(out).toEqual([]);
    expect(loadAgents).not.toHaveBeenCalled();
  });

  it("keeps the text listing", async () => {
    expect(await runAgentsCommand("list", [])).toBe(0);
    expect(out.join("\n")).toContain("Bundled:\n  • reviewer [enabled]\n    Reviews code\n    Tools: 1");
    expect(out.join("\n")).toContain("Project:\n  • short [disabled]");
  });
});

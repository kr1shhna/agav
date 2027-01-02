import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

let root: string;
let home: string;
let project: string;

async function writeAgent(base: string, dir: string, fields: string) {
  const agentDir = join(base, ".agav", "agents", dir);
  await mkdir(join(agentDir, "tools"), { recursive: true });
  await writeFile(
    join(agentDir, "AGENT.md"),
    `---\nversion: 1.0.0\n${fields}\nmcp-servers:\n  - key: db\n    command: npx\n    env:\n      TOKEN: ENV_SENTINEL\n---\nPROMPT_SENTINEL\n`,
  );
  return agentDir;
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "agav-agents-list-"));
  home = join(root, "home");
  project = join(root, "project");
  await mkdir(home);
  await mkdir(project);
  // The registry path is computed from the home directory on import.
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  vi.spyOn(process, "cwd").mockReturnValue(project);
  vi.resetModules();
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it("agents list --json uses the real loader and skips malformed agents", async () => {
  const jira = await writeAgent(home, "jira", "name: jira\ndescription: Tickets");
  await writeFile(join(jira, "tools", "search.mjs"), "export default {};\n");
  await writeFile(join(jira, "tools", "search.schema.json"), '{"name":"search","description":"Search","inputSchema":{"type":"object"}}');
  await writeAgent(home, "off", "name: off\ndescription: Disabled one");
  await writeAgent(home, "bad-description", "name: bad-description\ndescription: { nested: DESCRIPTION_SENTINEL }");
  await writeAgent(home, "bad-disabled", "name: [NAME_SENTINEL]\ndescription: Listed name");
  await writeAgent(home, "bad-yaml", "name: bad-yaml\ndescription: 'YAML_SENTINEL");
  await writeAgent(project, "short", "name: long-name\ndescription: Aliased");
  await writeFile(
    join(home, ".agav", "agents", "registry.json"),
    JSON.stringify({ version: 1, agents: { off: { enabled: false }, "bad-disabled": { enabled: false } } }),
  );

  const out: string[] = [];
  const err: unknown[] = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk, encoding, cb) => {
    out.push(String(chunk));
    (cb as () => void)();
    return true;
  });
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation((...args) => { err.push(...args); });
  vi.spyOn(console, "error").mockImplementation((...args) => { err.push(...args); });

  const { runAgentsCommand } = await import("../cli/agents-cli.js");
  expect(await runAgentsCommand("list", ["--json"])).toBe(0);

  const stdout = out.join("");
  const rows = JSON.parse(stdout) as Array<Record<string, unknown>>;
  const listed = rows.filter((row) => row.origin !== "bundled");
  expect(rows.slice(-listed.length)).toEqual(listed);
  expect(listed).toEqual([
    { name: "jira", origin: "global", description: "Tickets", enabled: true, tools: 1 },
    { name: "off", origin: "global", description: "Disabled one", enabled: false, tools: 0 },
    { name: "short", origin: "project", description: "Aliased", enabled: true, tools: 0 },
  ]);
  for (const row of rows) {
    expect(Object.keys(row)).toEqual(["name", "origin", "description", "enabled", "tools"]);
  }
  expect(log).not.toHaveBeenCalled();

  const stderr = err.map(String).join("\n");
  for (const dir of ["bad-description", "bad-disabled", "bad-yaml"]) {
    expect(stderr).toContain(dir);
    expect(stdout).not.toContain(dir);
  }
  expect(stdout + stderr).not.toContain("SENTINEL");
});

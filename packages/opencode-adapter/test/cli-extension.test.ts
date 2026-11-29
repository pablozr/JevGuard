import { join } from "node:path";
import type {
  ConfirmationPrompt,
  HostCliContext,
  ProcessRequest,
  ProcessResult,
  ProcessRunner,
  TextFileSystem,
} from "@jevguard/node-infra";
import { describe, expect, test } from "vitest";
import { createOpenCodeCliExtension } from "../src/cli";
import {
  cacheDirNameOf,
  JEVGUARD_PLUGIN_SPEC,
  JEVGUARD_PLUGIN_VERSION,
  type PluginCacheFileSystem,
} from "../src/index";

const CWD = join("C:", "repo");
const HOME = join("C:", "home");
const GLOBAL_PATH = join(HOME, ".config", "opencode", "opencode.json");
const PROJECT_PATH = join(CWD, "opencode.json");
const PLUGIN = "@pablozrrrr/jevguard";
const PLUGIN_SPEC = JEVGUARD_PLUGIN_SPEC;
const CACHE_ROOT = join(HOME, ".cache", "opencode", "npm");

class FakeFiles implements TextFileSystem {
  readonly store = new Map<string, string>();
  readonly writes: string[] = [];

  readText = async (path: string): Promise<string | null> => this.store.get(path) ?? null;

  exists = async (path: string): Promise<boolean> => this.store.has(path);

  writeTextAtomic = async (path: string, text: string): Promise<void> => {
    this.writes.push(path);
    this.store.set(path, text);
  };

  makeDirectory = async (): Promise<void> => {};
}

class FakeProcesses implements ProcessRunner {
  readonly requests: ProcessRequest[] = [];

  constructor(private readonly result: ProcessResult) {}

  async run(request: ProcessRequest): Promise<ProcessResult> {
    this.requests.push(request);

    return this.result;
  }
}

function confirmationOf(status: "CONFIRMED" | "DECLINED" | "NOT_A_TTY"): ConfirmationPrompt {
  return {
    confirm: async () =>
      status === "NOT_A_TTY" ? { status: "FAILED", reason: "NOT_A_TTY" } : { status },
  };
}

function exited(stdout: string): ProcessResult {
  return { kind: "EXITED", exitCode: 0, stdout };
}

function registered(...plugins: readonly string[]): string {
  return JSON.stringify({ plugin: plugins });
}

/** In-memory stand-in for the host's plugin cache. */
class FakeCache implements PluginCacheFileSystem {
  readonly directories = new Map<string, readonly string[]>();
  readonly files = new Map<string, string>();

  async readDirectory(path: string): Promise<readonly string[] | null> {
    return this.directories.get(path) ?? null;
  }

  async readFile(path: string): Promise<string | null> {
    return this.files.get(path) ?? null;
  }
}

function cacheEntry(
  cache: FakeCache,
  spec: string,
  version: string,
  options: { readonly name?: string; readonly timestamp?: string } = {},
): void {
  const timestamp = options.timestamp ?? "1795150043554";
  const name = options.name ?? PLUGIN;
  const directory = join(CACHE_ROOT, cacheDirNameOf(spec));

  cache.directories.set(directory, [...(cache.directories.get(directory) ?? []), timestamp]);
  cache.files.set(
    join(directory, timestamp, "node_modules", name, "package.json"),
    JSON.stringify({ name, version }),
  );
}

interface ContextOptions {
  files?: FakeFiles;
  processes?: ProcessRunner;
  confirmation?: ConfirmationPrompt;
}

function contextOf(options: ContextOptions = {}): HostCliContext {
  return {
    cwd: CWD,
    projectRoot: CWD,
    homedir: HOME,
    environment: { xdgConfigHome: undefined, userProfile: undefined, home: HOME },
    variable: () => undefined,
    processes: options.processes ?? new FakeProcesses(exited("2.2.2\n")),
    files: options.files ?? new FakeFiles(),
    confirmation: options.confirmation ?? confirmationOf("CONFIRMED"),
  };
}

const extension = createOpenCodeCliExtension({ pluginCacheFileSystem: new FakeCache() });

describe("OpenCode CLI extension identity", () => {
  test("declares its host, config file, scopes and remediation rules", () => {
    expect(extension).toMatchObject({
      id: "opencode",
      displayName: "OpenCode",
      userConfigFileName: "opencode.yaml",
      remediationRules: {},
    });
  });
});

describe("OpenCode CLI extension detect", () => {
  test.each([
    ["2.2.2\n", "SUPPORTED", "2.2.2"],
    ["2.1.1", "UNSUPPORTED", "2.1.1"],
    ["2.3.0", "SUPPORTED", "2.3.0"],
    ["2.4.0", "UNSUPPORTED", "2.4.0"],
  ] as const)("classifies %j", async (stdout, status, version) => {
    const processes = new FakeProcesses(exited(stdout));

    const detection = await extension.detect(contextOf({ processes }));

    expect(detection).toMatchObject({ host: "opencode", status, version });
    expect(detection.supportedRange).toContain(">=2.2.2");
    expect(processes.requests).toEqual([
      { command: "opencode", args: ["--version"], timeoutMs: 5_000 },
    ]);
  });

  test("reports a missing command and an unreadable version apart", async () => {
    const missing = await extension.detect(
      contextOf({ processes: new FakeProcesses({ kind: "NOT_FOUND" }) }),
    );
    const unreadable = await extension.detect(
      contextOf({ processes: new FakeProcesses(exited("no version")) }),
    );

    expect(missing).toMatchObject({ status: "NOT_FOUND", version: null });
    expect(unreadable).toMatchObject({ status: "UNKNOWN_VERSION", version: null });
  });
});

describe("OpenCode CLI extension inspectInstall", () => {
  test("maps the registration state and returns the config path", async () => {
    const files = new FakeFiles();
    files.store.set(GLOBAL_PATH, registered(PLUGIN_SPEC));

    const global = await extension.inspectInstall(contextOf({ files }), "global");
    const project = await extension.inspectInstall(contextOf({ files }), "project");

    expect(global).toEqual({ state: "INSTALLED", target: GLOBAL_PATH });
    expect(project).toEqual({ state: "NOT_INSTALLED", target: PROJECT_PATH });
  });

  test("an unpinned or older entry is not installed, so setup offers the re-pin", async () => {
    const unpinned = new FakeFiles();
    unpinned.store.set(GLOBAL_PATH, registered(PLUGIN));
    const older = new FakeFiles();
    older.store.set(PROJECT_PATH, registered(`${PLUGIN}@0.3.0`));

    expect(await extension.inspectInstall(contextOf({ files: unpinned }), "global")).toEqual({
      state: "NOT_INSTALLED",
      target: GLOBAL_PATH,
    });
    expect(await extension.inspectInstall(contextOf({ files: older }), "project")).toEqual({
      state: "NOT_INSTALLED",
      target: PROJECT_PATH,
    });
  });

  test("an unreadable document is UNKNOWN", async () => {
    const files = new FakeFiles();
    files.store.set(PROJECT_PATH, "{");

    expect(await extension.inspectInstall(contextOf({ files }), "project")).toEqual({
      state: "UNKNOWN",
      target: PROJECT_PATH,
    });
  });
});

describe("OpenCode CLI extension install", () => {
  test("registers the pinned plugin and asks the user to restart OpenCode", async () => {
    const files = new FakeFiles();

    const outcome = await extension.install(contextOf({ files }), "global");

    expect(outcome).toMatchObject({ status: "CHANGED", code: "INSTALLED" });
    expect(outcome.lines.join("\n")).toContain(GLOBAL_PATH);
    expect(outcome.lines.join("\n")).toContain(PLUGIN_SPEC);
    expect(files.writes).toHaveLength(1);
    expect(files.store.get(GLOBAL_PATH)).toContain(PLUGIN_SPEC);
  });

  test("leaves an already pinned config unchanged", async () => {
    const files = new FakeFiles();
    files.store.set(PROJECT_PATH, registered(PLUGIN_SPEC));

    const outcome = await extension.install(contextOf({ files }), "project");

    expect(outcome).toMatchObject({ status: "UNCHANGED", code: "ALREADY_INSTALLED" });
    expect(outcome.lines.join("\n")).toContain("already registered");
    expect(files.writes).toEqual([]);
  });

  test("re-pins an unpinned entry and says what changed", async () => {
    const files = new FakeFiles();
    files.store.set(PROJECT_PATH, registered(PLUGIN));

    const outcome = await extension.install(contextOf({ files }), "project");

    expect(outcome).toMatchObject({ status: "CHANGED", code: "UPDATED" });
    expect(outcome.lines.join("\n")).toContain(`from ${PLUGIN} to ${PLUGIN_SPEC}`);
    expect(files.store.get(PROJECT_PATH)).toContain(PLUGIN_SPEC);
  });

  test("a declined confirmation is DECLINED and writes nothing", async () => {
    const files = new FakeFiles();
    files.store.set(PROJECT_PATH, registered("other"));

    const outcome = await extension.install(
      contextOf({ files, confirmation: confirmationOf("DECLINED") }),
      "project",
    );

    expect(outcome).toMatchObject({ status: "DECLINED", code: "ABORTED" });
    expect(outcome.lines.join("\n")).toContain("Install cancelled");
    expect(files.writes).toEqual([]);
  });

  test("prints the manual snippet when no terminal can confirm", async () => {
    const files = new FakeFiles();
    files.store.set(PROJECT_PATH, registered("other"));

    const outcome = await extension.install(
      contextOf({ files, confirmation: confirmationOf("NOT_A_TTY") }),
      "project",
    );

    expect(outcome).toMatchObject({ status: "FAILED", code: "NOT_A_TTY" });
    expect(outcome.lines.join("\n")).toContain(PLUGIN);
    expect(files.writes).toEqual([]);
  });

  test("refuses an unsupported OpenCode version before touching the file", async () => {
    const files = new FakeFiles();
    const before = registered("other");
    files.store.set(PROJECT_PATH, before);

    const outcome = await extension.install(
      contextOf({ files, processes: new FakeProcesses(exited("2.1.0\n")) }),
      "project",
    );

    expect(outcome).toMatchObject({ status: "FAILED", code: "VERSION_UNSUPPORTED" });
    expect(outcome.lines.join("\n")).toContain("OpenCode 2.1.0 is not supported");
    expect(outcome.lines.join("\n")).toContain("Nothing was changed");
    expect(files.writes).toEqual([]);
    expect(files.store.get(PROJECT_PATH)).toBe(before);
  });

  test.each([
    { label: "the binary is absent", result: { kind: "NOT_FOUND" } },
    { label: "the version cannot be read", result: exited("not a version\n") },
  ])("installs with a warning when %s", async ({ result }) => {
    const files = new FakeFiles();

    const outcome = await extension.install(
      contextOf({ files, processes: new FakeProcesses(result as ProcessResult) }),
      "global",
    );

    expect(outcome).toMatchObject({ status: "CHANGED", code: "INSTALLED" });
    expect(outcome.lines.join("\n")).toContain("Could not confirm the OpenCode version");
    expect(files.writes).toHaveLength(1);
  });
});

describe("OpenCode CLI extension doctor", () => {
  async function doctor(files: FakeFiles, processes: ProcessRunner) {
    return extension.doctor(contextOf({ files, processes }));
  }

  test("returns the plugin, runtime and version checks with the documented JSON keys", async () => {
    const files = new FakeFiles();
    files.store.set(PROJECT_PATH, registered(PLUGIN_SPEC));

    const checks = await doctor(files, new FakeProcesses(exited("2.2.2\n")));

    expect(checks.map((check) => check.json.id)).toEqual([
      "opencode-plugin",
      "opencode-plugin-runtime",
      "opencode-version",
    ]);
    expect(Object.keys(checks[0]?.json ?? {})).toEqual(["id", "status", "code", "targets"]);
    expect(checks[0]?.json).toMatchObject({ status: "OK", code: "REGISTERED" });
    expect(checks[0]?.message).toContain(`pinned at ${JEVGUARD_PLUGIN_VERSION}`);
    expect(checks[1]?.json).toMatchObject({
      id: "opencode-plugin-runtime",
      status: "WARN",
      code: "NOT_CACHED",
      package: PLUGIN,
    });
    expect(checks[2]?.json).toEqual({
      id: "opencode-version",
      status: "OK",
      code: "VERSION_SUPPORTED",
      version: "2.2.2",
    });
  });

  test("proves the runtime resolution from the host cache", async () => {
    const files = new FakeFiles();
    files.store.set(PROJECT_PATH, registered(PLUGIN_SPEC));
    const cache = new FakeCache();
    cacheEntry(cache, PLUGIN_SPEC, JEVGUARD_PLUGIN_VERSION);
    const withCache = createOpenCodeCliExtension({ pluginCacheFileSystem: cache });

    const checks = await withCache.doctor(contextOf({ files }));
    const [plugin, runtime] = checks;

    expect(plugin?.json).toMatchObject({ status: "OK", code: "REGISTERED" });
    expect(runtime?.json).toEqual({
      id: "opencode-plugin-runtime",
      status: "OK",
      code: "RESOLVED",
      package: PLUGIN,
      version: JEVGUARD_PLUGIN_VERSION,
    });
    expect(runtime?.message).toContain("resolves at runtime");
    expect(`${runtime?.message}\n${runtime?.annotation}`).not.toContain(HOME);
  });

  test("never reports OK when the cached version is not the pinned one", async () => {
    const files = new FakeFiles();
    files.store.set(PROJECT_PATH, registered(PLUGIN_SPEC));
    const cache = new FakeCache();
    cacheEntry(cache, PLUGIN_SPEC, "0.3.0");
    const withCache = createOpenCodeCliExtension({ pluginCacheFileSystem: cache });

    const [, runtime] = await withCache.doctor(contextOf({ files }));

    expect(runtime?.json).toMatchObject({ status: "WARN", code: "VERSION_MISMATCH" });
    expect(runtime?.message).toContain("0.3.0");
    expect(runtime?.message).toContain(JEVGUARD_PLUGIN_VERSION);
  });

  test("never reports OK when the cached package cannot be read", async () => {
    const files = new FakeFiles();
    files.store.set(PROJECT_PATH, registered(PLUGIN_SPEC));
    const cache = new FakeCache();
    cache.directories.set(join(CACHE_ROOT, cacheDirNameOf(PLUGIN_SPEC)), ["1795150043554"]);
    const withCache = createOpenCodeCliExtension({ pluginCacheFileSystem: cache });

    const [, runtime] = await withCache.doctor(contextOf({ files }));

    expect(runtime?.json).toMatchObject({ status: "WARN", code: "UNREADABLE" });
    expect(runtime?.message).toContain("cannot be proven");
  });

  test("warns when there is no entry to resolve", async () => {
    const [, runtime] = await extension.doctor(contextOf({ files: new FakeFiles() }));

    expect(runtime?.json).toMatchObject({ status: "WARN", code: "NOT_REGISTERED" });
  });

  test("a divergent legacy entry keeps the runtime check from reading OK", async () => {
    const files = new FakeFiles();
    // Both keys are live for the host: `plugins` pins the CLI version, the legacy
    // `plugin` key pins an older one.
    files.store.set(
      PROJECT_PATH,
      JSON.stringify({ plugins: [PLUGIN_SPEC], plugin: [`${PLUGIN}@0.3.0`] }),
    );
    const cache = new FakeCache();
    cacheEntry(cache, PLUGIN_SPEC, JEVGUARD_PLUGIN_VERSION);
    cacheEntry(cache, `${PLUGIN}@0.3.0`, "0.3.0");
    const withCache = createOpenCodeCliExtension({ pluginCacheFileSystem: cache });

    const [, runtime] = await withCache.doctor(contextOf({ files }));

    expect(runtime?.json).toMatchObject({ status: "WARN", code: "DIVERGENT_ENTRIES" });
    expect(runtime?.message).toContain("disagree");
    expect(`${runtime?.message}\n${runtime?.annotation}`).toContain("jevguard install");
  });

  test("a divergent duplicate inside plugins keeps the runtime check from reading OK", async () => {
    const files = new FakeFiles();
    files.store.set(PROJECT_PATH, JSON.stringify({ plugins: [PLUGIN_SPEC, `${PLUGIN}@0.3.0`] }));
    const cache = new FakeCache();
    cacheEntry(cache, PLUGIN_SPEC, JEVGUARD_PLUGIN_VERSION);
    cacheEntry(cache, `${PLUGIN}@0.3.0`, "0.3.0");
    const withCache = createOpenCodeCliExtension({ pluginCacheFileSystem: cache });

    const [, runtime] = await withCache.doctor(contextOf({ files }));

    expect(runtime?.json).toMatchObject({ status: "WARN", code: "DIVERGENT_ENTRIES" });
  });

  test("entries that agree on one version still resolve", async () => {
    const files = new FakeFiles();
    files.store.set(
      PROJECT_PATH,
      JSON.stringify({ plugins: [PLUGIN_SPEC], plugin: [PLUGIN_SPEC] }),
    );
    const cache = new FakeCache();
    cacheEntry(cache, PLUGIN_SPEC, JEVGUARD_PLUGIN_VERSION);
    const withCache = createOpenCodeCliExtension({ pluginCacheFileSystem: cache });

    const [, runtime] = await withCache.doctor(contextOf({ files }));

    expect(runtime?.json).toMatchObject({ status: "OK", code: "RESOLVED" });
  });

  test("warns when the registered entry is unpinned", async () => {
    const files = new FakeFiles();
    files.store.set(PROJECT_PATH, registered(PLUGIN));

    const [plugin] = await doctor(files, new FakeProcesses(exited("2.2.2")));
    const text = `${plugin?.message}\n${plugin?.annotation}`;

    expect(plugin?.json).toMatchObject({ status: "WARN", code: "PIN_MISSING" });
    expect(text).toContain("without a version");
    expect(text).toContain("jevguard install");
  });

  test("warns when the pin diverges from the CLI version, naming both", async () => {
    const files = new FakeFiles();
    files.store.set(GLOBAL_PATH, registered(`${PLUGIN}@0.3.0`));

    const [plugin] = await doctor(files, new FakeProcesses(exited("2.2.2")));
    const text = `${plugin?.message}\n${plugin?.annotation}`;

    expect(plugin?.json).toMatchObject({ status: "WARN", code: "PIN_MISMATCH" });
    expect(text).toContain("pinned at 0.3.0");
    expect(text).toContain(`this CLI pins ${JEVGUARD_PLUGIN_VERSION}`);
    expect(text).toContain("legacy `plugin` key");
  });

  test("a stale entry in the legacy key keeps the doctor from reading OK", async () => {
    const files = new FakeFiles();
    files.store.set(
      PROJECT_PATH,
      JSON.stringify({
        plugins: [`${PLUGIN}@${JEVGUARD_PLUGIN_VERSION}`],
        plugin: [`${PLUGIN}@0.3.0`],
      }),
    );

    const [plugin] = await doctor(files, new FakeProcesses(exited("2.2.2")));
    const text = `${plugin?.message}\n${plugin?.annotation}`;

    expect(plugin?.json).toMatchObject({ status: "WARN", code: "PIN_MISMATCH" });
    expect(text).toContain("pinned at 0.3.0");
  });

  test("a stale project entry keeps a pinned global one from reading OK", async () => {
    const files = new FakeFiles();
    files.store.set(GLOBAL_PATH, registered(PLUGIN_SPEC));
    files.store.set(PROJECT_PATH, registered(PLUGIN));

    const [plugin] = await doctor(files, new FakeProcesses(exited("2.2.2")));
    const text = `${plugin?.message}\n${plugin?.annotation}`;

    expect(plugin?.json).toMatchObject({ status: "WARN", code: "PIN_MISMATCH" });
    expect(text).toContain(`${PROJECT_PATH} (unpinned)`);
  });

  test("warns when no target is registered and shows both paths", async () => {
    const [plugin] = await doctor(new FakeFiles(), new FakeProcesses(exited("2.2.2")));

    expect(plugin?.json).toMatchObject({ status: "WARN", code: "NOT_REGISTERED" });
    expect(`${plugin?.message}\n${plugin?.annotation}`).toContain(GLOBAL_PATH);
    expect(`${plugin?.message}\n${plugin?.annotation}`).toContain(PROJECT_PATH);
  });

  test("warns when a target cannot be inspected", async () => {
    const files = new FakeFiles();
    files.store.set(PROJECT_PATH, "{");

    const [plugin] = await doctor(files, new FakeProcesses(exited("2.2.2")));

    expect(plugin?.json).toMatchObject({ status: "WARN", code: "INSPECTION_FAILED" });
  });

  test.each([
    ["2.2.2\n", "OK", "VERSION_SUPPORTED", "2.2.2"],
    ["2.2.7", "OK", "VERSION_SUPPORTED", "2.2.7"],
    ["2.3.0", "OK", "VERSION_SUPPORTED", "2.3.0"],
    ["2.3.9", "OK", "VERSION_SUPPORTED", "2.3.9"],
    ["2.1.1", "FAIL", "VERSION_UNSUPPORTED", "2.1.1"],
    ["2.4.0", "FAIL", "VERSION_UNSUPPORTED", "2.4.0"],
  ] as const)("classifies the version output %j", async (stdout, status, code, version) => {
    const [, , versionCheck] = await doctor(new FakeFiles(), new FakeProcesses(exited(stdout)));

    expect(versionCheck?.json).toEqual({ id: "opencode-version", status, code, version });
  });

  test.each([
    [{ kind: "NOT_FOUND" } as ProcessResult],
    [{ kind: "TIMED_OUT" } as ProcessResult],
    [{ kind: "EXITED", exitCode: 1, stdout: "2.2.2" } as ProcessResult],
  ])("an unreadable version (%j) is a VERSION_UNKNOWN warning", async (result) => {
    const [, , versionCheck] = await doctor(new FakeFiles(), new FakeProcesses(result));

    expect(versionCheck?.json).toEqual({
      id: "opencode-version",
      status: "WARN",
      code: "VERSION_UNKNOWN",
      version: null,
    });
  });

  test("names the supported range when the version is unsupported", async () => {
    const [, , versionCheck] = await doctor(new FakeFiles(), new FakeProcesses(exited("2.1.1")));

    const text = `${versionCheck?.message}\n${versionCheck?.annotation}`;

    expect(text).toContain("OpenCode 2.1.1 is not supported.");
    expect(text).toContain(">=2.2.2 <2.4");
  });

  test("the unsupported hint names the newest supported line and how to pin it", async () => {
    const [, , versionCheck] = await doctor(new FakeFiles(), new FakeProcesses(exited("2.4.0")));

    const text = `${versionCheck?.message}\n${versionCheck?.annotation}`;

    expect(text).toContain("OpenCode 2.4.0 is not supported.");
    expect(text).toContain("The newest supported line is 2.3.x.");
    expect(text).toContain("To pin it: npm install --global @opencode/cli@2.3.");
  });

  test("a supported 2.3.x host needs no pin advice", async () => {
    const [, , versionCheck] = await doctor(new FakeFiles(), new FakeProcesses(exited("2.3.0")));

    expect(versionCheck?.message).toContain("OpenCode 2.3.0 is supported.");
    expect(versionCheck?.annotation).toBeNull();
  });
});

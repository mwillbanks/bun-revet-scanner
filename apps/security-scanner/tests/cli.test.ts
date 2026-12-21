import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import {
  applyInit,
  colorize,
  configureBunfig,
  createSetupTerminal,
  main,
  prepareInit,
  runCli,
} from "../src/cli.ts";
import { loadConfig } from "../src/config.ts";

const roots: string[] = [];
function project(): string {
  const root = mkdtempSync(join(tmpdir(), "revet-cli-"));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

describe("configureBunfig", () => {
  test("adds the scanner and preserves existing comments and config", () => {
    const input =
      "# comment\r\n[install]\r\nminimumReleaseAge = 86400\r\n" +
      "[install.security] # another comment\r\n";
    const output = configureBunfig(input);
    expect(output).toBe(
      input + 'scanner = "@mwillbanks/bun-revet-scanner"\r\n',
    );
    expect(configureBunfig(output)).toBe(output);
    expect(configureBunfig("# standalone")).toContain(
      "\n\n[install.security]\n",
    );
    expect(configureBunfig("")).toStartWith("[install.security]\n");
  });

  test("refuses another scanner and incompatible tables", () => {
    expect(() =>
      configureBunfig('[install.security]\nscanner = "other"\n'),
    ).toThrow("another scanner");
    expect(() => configureBunfig("install = true")).toThrow("incompatible");
    expect(() => configureBunfig("install = { security = { } }")).toThrow();
    expect(() => configureBunfig("unclosed = [")).toThrow();
  });

  test("rejects misleading table markers inside strings", () => {
    const input = 'sample = """\n[install.security]\n"""\n';
    expect(() => configureBunfig(input)).toThrow("unrelated settings");
    expect(() =>
      configureBunfig(
        'sample = """\n[install.security]\n[install.security]\n"""\n',
      ),
    ).toThrow("unique");
  });

  test("handles an existing scanner table without a trailing newline", () => {
    expect(configureBunfig("[install.security]")).toBe(
      '[install.security]\nscanner = "@mwillbanks/bun-revet-scanner"\n',
    );
  });
});

describe("init", () => {
  test("applies explicit noninteractive choices without opening a terminal", async () => {
    const root = project();
    const noTerminal = () => {
      throw new Error("terminal opened");
    };
    expect(
      await main(
        [
          "init",
          "--dry-run",
          "--adapters=osv,bun-audit",
          "--secret-adapters=betterleaks",
        ],
        root,
        noTerminal,
      ),
    ).toBe(0);
    expect(await Bun.file(join(root, "revet-scanner.toml")).exists()).toBe(
      false,
    );
    expect(
      await main(
        [
          "init",
          "--yes",
          "--adapters=osv,bun-audit",
          "--policy=quorum",
          "--quorum=2",
          "--secret-adapters=betterleaks",
          "--code-adapters=opengrep",
        ],
        root,
        noTerminal,
      ),
    ).toBe(0);
    expect(await loadConfig(root, {})).toMatchObject({
      policy: { mode: "quorum", quorum_min: 2 },
      adapters: {
        socket: { enabled: false },
        osv: { enabled: true },
        npm: { enabled: false },
        "bun-audit": { enabled: true },
      },
      secret_scanning: { adapters: { betterleaks: { enabled: true } } },
      code_scanning: { adapters: { opengrep: { enabled: true } } },
    });
  });

  test("rejects invalid noninteractive choices before writing", async () => {
    const root = project();
    await expect(
      main(["init", "--yes", "--adapters=unknown"], root),
    ).rejects.toThrow("Choose adapter names");
    await expect(
      main(["init", "--yes", "--policy=quorum", "--quorum=0"], root),
    ).rejects.toThrow();
    await expect(
      main(
        ["init", "--yes", "--telemetry-endpoint=http://collector.example"],
        root,
      ),
    ).rejects.toThrow("HTTPS");
    expect(await Bun.file(join(root, "revet-scanner.toml")).exists()).toBe(
      false,
    );
  });

  const queueTerminal = (answers: string[]) => () => ({
    question: async () => answers.shift()!,
    close() {},
  });

  test("creates the project config and updates Bun without changing unrelated content", () => {
    const root = project();
    const bunfig = join(root, "bunfig.toml");
    writeFileSync(bunfig, '# keep this\n[install]\nlinker = "isolated"\n');
    const changes = prepareInit(root);
    expect(changes.map(({ name }) => name)).toEqual([
      "revet-scanner.toml",
      "bunfig.toml",
    ]);
    expect(Bun.TOML.parse(changes[0]?.content ?? "")).toMatchObject({
      policy: { mode: "fallback-tree" },
      adapters: { socket: { enabled: true } },
    });
    expect(readFileSync(bunfig, "utf8")).not.toContain("scanner");
    applyInit(changes);
    expect(readFileSync(bunfig, "utf8")).toContain("# keep this");
    expect(prepareInit(root)).toEqual([]);
  });

  test("generated TOML preserves the package policy and adapter settings", async () => {
    const root = project();
    const overrides = {
      fail_mode: "closed",
      policy: { mode: "quorum" },
      adapters: { socket: { enabled: false } },
    };
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ revetScanner: overrides }),
    );
    expect(
      await main(["init"], root, () => ({
        question: async (prompt) => (prompt.startsWith("Apply") ? "yes" : ""),
        close() {},
      })),
    ).toBe(0);
    expect(await loadConfig(root, {})).toMatchObject(overrides);
  });

  test("rejects changes after preview and refuses symlinked config", () => {
    const root = project();
    const config = join(root, "revet-scanner.toml");
    const pending = prepareInit(root);
    writeFileSync(config, 'fail_mode = "closed"\n');
    expect(() => applyInit(pending)).toThrow("changed after preview");
    expect(prepareInit(root).map(({ name }) => name)).toEqual([
      "revet-scanner.toml",
      "bunfig.toml",
    ]);
    symlinkSync(config, join(root, "bunfig.toml"));
    expect(() => prepareInit(root)).toThrow("regular file");
  });

  test("accepts help and version and rejects unknown arguments or colors", async () => {
    expect(await main(["--help"])).toBe(0);
    expect(await main(["--version"])).toBe(0);
    await expect(main(["bad"])).rejects.toThrow("Usage:");
    await expect(main(["init", "--color=invalid"])).rejects.toThrow("Usage:");
    await expect(main(["--unknown"])).rejects.toThrow();
    await expect(main(["skills", "load", "wrong"], project())).rejects.toThrow(
      "exact Revet skill ID",
    );
  });

  test("previews, declines, applies, and reports no further changes", async () => {
    const root = project();
    const bunfig = () => Bun.file(join(root, "bunfig.toml"));
    expect(await main(["init", "--dry-run"], root)).toBe(0);
    expect(await bunfig().exists()).toBe(false);
    let closed = 0;
    const terminal = (answer: string) => () => ({
      question: async (prompt: string) =>
        prompt.startsWith("Apply") ? answer : "",
      close: () => {
        closed++;
      },
    });
    expect(await main(["init"], root, terminal("no"))).toBe(0);
    expect(await bunfig().exists()).toBe(false);
    expect(await main(["init"], root, terminal(" yes "))).toBe(0);
    expect(await bunfig().text()).toContain("bun-revet-scanner");
    expect(await main(["init"], root, terminal("yes"))).toBe(0);
    expect(closed).toBe(3);
  });

  test("updates only selected keys and preserves comments and unrelated values", async () => {
    const root = project();
    const file = join(root, "revet-scanner.toml");
    writeFileSync(
      file,
      '# custom settings\nfail_mode = "closed"\n\n[policy] # retained\nmode = "any" # choice\n\n[adapters.socket]\nenabled = true # keep\ntimeout_ms = 1234\n',
    );
    const answers = ["osv,npm", "quorum", "2", "", "", "", "", "yes"];
    await main(["init"], root, () => ({
      question: async () => answers.shift()!,
      close() {},
    }));
    expect(await loadConfig(root, {})).toMatchObject({
      fail_mode: "closed",
      policy: { mode: "quorum", quorum_min: 2 },
      adapters: { socket: { enabled: false, timeout_ms: 1234 } },
    });
    const result = readFileSync(file, "utf8");
    expect(result).toContain('mode = "quorum" # choice');
    expect(result).toContain("enabled = false # keep");
    expect(result).toContain("[policy] # retained");
  });

  test("preserves explicit fallback trees and rejects incompatible selections", async () => {
    const root = project();
    const file = join(root, "revet-scanner.toml");
    const original = `[policy]
mode = "fallback-tree"

[[policy.tree]]
id = "custom-primary" # retain
adapters = ["socket"]

[[adapters.custom]]
name = "internal"
module = "./internal.ts"
enabled = false
`;
    writeFileSync(file, original);
    const incompatible = ["osv", "fallback-tree", "", "", "", ""];
    await expect(
      main(["init"], root, () => ({
        question: async () => incompatible.shift()!,
        close() {},
      })),
    ).rejects.toThrow("Stage references a missing or disabled adapter");
    expect(readFileSync(file, "utf8")).toBe(original);

    const compatible = ["socket", "all-required", "", "", "", "", "", "yes"];
    await main(["init"], root, () => ({
      question: async () => compatible.shift()!,
      close() {},
    }));
    const updated = readFileSync(file, "utf8");
    expect(updated).toContain('id = "custom-primary" # retain');
    expect(updated).toContain('module = "./internal.ts"\nenabled = false');
  });

  test("hides the token and does not retain it in terminal history", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    let transcript = "";
    output.on("data", (chunk) => {
      transcript += chunk.toString();
    });
    const terminal = createSetupTerminal(input, output);
    try {
      const token = terminal.question("Token: ", true);
      input.write("fixture-token\n");
      expect(await token).toBe("fixture-token");
      const confirm = terminal.question("Confirm: ");
      input.write("\x1b[Ayes\n");
      expect(await confirm).toBe("yes");
      expect(transcript).toContain("Token: ");
      expect(transcript).not.toContain("fixture-token");
    } finally {
      terminal.close();
    }
  });

  test("stores the confirmed Socket token without writing it to project files", async () => {
    const root = project();
    const credentials: unknown[] = [];
    const save = async (credential: unknown) => {
      credentials.push(credential);
    };
    const ask = (answer: string) => () => ({
      question: async (prompt: string, hidden?: boolean) => {
        if (prompt.startsWith("Socket API token")) {
          expect(hidden).toBe(true);
          return "fixture-token";
        }
        if (prompt.startsWith("Apply")) return answer;
        return "";
      },
      close() {},
    });
    await main(["init", "--dry-run"], root, ask("yes"), save);
    await main(["init"], root, ask("no"), save);
    expect(credentials).toEqual([]);
    expect(await Bun.file(join(root, "revet-scanner.toml")).exists()).toBe(
      false,
    );

    await main(["init"], root, ask("yes"), save);
    expect(credentials).toEqual([
      {
        service: "bun-revet-scanner",
        name: "socket_token",
        value: "fixture-token",
      },
    ]);
    const config = await Bun.file(join(root, "revet-scanner.toml")).text();
    expect(config).not.toContain("fixture-token");
    expect(await Bun.file(join(root, "bunfig.toml")).text()).not.toContain(
      "fixture-token",
    );
    expect((await loadConfig(root, {})).adapters.socket.secret_key).toBe(
      "socket_token",
    );
  });

  test("preserves an existing Socket key reference and handles keychain failure safely", async () => {
    const root = project();
    const file = join(root, "revet-scanner.toml");
    const original = '[adapters.socket]\nsecret_key = "team-socket"\n';
    writeFileSync(file, original);
    const terminal = () => ({
      question: async (prompt: string) =>
        prompt.startsWith("Socket API token")
          ? "updated-secret"
          : prompt.startsWith("Apply")
            ? "yes"
            : "",
      close() {},
    });
    await expect(
      main(["init"], root, terminal, async () => {
        throw new Error("updated-secret");
      }),
    ).rejects.toThrow("Could not save the Socket API token");
    expect(readFileSync(file, "utf8")).toBe(original);
    expect(await Bun.file(join(root, "bunfig.toml")).exists()).toBe(false);

    const names: string[] = [];
    await main(["init"], root, terminal, async ({ name }) => {
      names.push(name);
    });
    expect(names).toEqual(["team-socket"]);
    expect(readFileSync(file, "utf8")).not.toContain("updated-secret");
  });

  test("rejects invalid choices without writing either file", async () => {
    const root = project();
    for (const [answers, message] of [
      [["bad"], "Choose adapter names"],
      [["osv", "bad"], "Choose fallback-tree"],
      [["osv", "quorum", "2", "", "", "", ""], "Impossible quorum"],
    ] as const) {
      const input = [...answers];
      await expect(
        main(["init"], root, () => ({
          question: async () => input.shift()!,
          close() {},
        })),
      ).rejects.toThrow(message);
    }
    expect(await Bun.file(join(root, "revet-scanner.toml")).exists()).toBe(
      false,
    );
    expect(await Bun.file(join(root, "bunfig.toml")).exists()).toBe(false);
  });

  test("asks for an HTTPS collector only when telemetry is enabled", async () => {
    const root = project();
    const questions: string[] = [];
    const terminal = (telemetry: string, endpoint: string) => () => ({
      question: async (prompt: string) => {
        questions.push(prompt);
        if (prompt.startsWith("Enable OTLP")) return telemetry;
        if (prompt.startsWith("HTTPS OTLP")) return endpoint;
        return prompt.startsWith("Apply") ? "yes" : "";
      },
      close() {},
    });
    await main(["init"], root, terminal("", ""));
    expect(questions.some((prompt) => prompt.startsWith("HTTPS OTLP"))).toBe(
      false,
    );
    expect((await loadConfig(root, {})).telemetry.enabled).toBe(false);
    await expect(main(["init"], root, terminal("yes", ""))).rejects.toThrow(
      "Telemetry requires an HTTPS endpoint",
    );
    await expect(
      main(["init"], root, terminal("yes", "http://collector.example")),
    ).rejects.toThrow("Telemetry requires an HTTPS endpoint");
    await expect(main(["init"], root, terminal("maybe", ""))).rejects.toThrow(
      "Answer yes or no",
    );
    await main(["init"], root, terminal("yes", "https://collector.example"));
    expect((await loadConfig(root, {})).telemetry).toMatchObject({
      enabled: true,
      endpoint: "https://collector.example/",
    });
    await main(["init"], root, terminal("", ""));
    questions.length = 0;
    await main(["init"], root, terminal("no", ""));
    expect(questions.some((prompt) => prompt.startsWith("HTTPS OTLP"))).toBe(
      false,
    );
    expect((await loadConfig(root, {})).telemetry.enabled).toBe(false);
  });

  test("opts in to exact Revet skills without removing existing permissions", async () => {
    const root = project();
    const packageFile = join(root, "package.json");
    const agentsFile = join(root, "AGENTS.md");
    const existing = {
      name: "consumer-fixture",
      intent: { skills: ["other#approved"], exclude: ["other#blocked"] },
    };
    writeFileSync(packageFile, JSON.stringify(existing));
    writeFileSync(agentsFile, "# Keep existing instructions\n");
    const terminal = (answer: string) => () => ({
      question: async (prompt: string) => {
        if (prompt.startsWith("Set up Revet Agent Skills")) return "yes";
        return prompt.startsWith("Apply") ? answer : "";
      },
      close() {},
    });
    let installs = 0;
    const setup = (answer: string) =>
      main(["init"], root, terminal(answer), undefined, async () => {
        installs++;
        const cli = join(root, "node_modules/@tanstack/intent/dist/cli.mjs");
        await Bun.write(cli, "");
      });
    await setup("no");
    expect(installs).toBe(0);
    expect(await Bun.file(packageFile).json()).toEqual(existing);
    await setup("yes");
    expect(installs).toBe(1);
    expect(await Bun.file(packageFile).json()).toEqual({
      name: existing.name,
      devDependencies: { "@tanstack/intent": "0.5.7" },
      intent: {
        skills: [
          "other#approved",
          "@mwillbanks/bun-revet-scanner#configure-revet",
          "@mwillbanks/bun-revet-scanner#troubleshoot-revet",
        ],
        exclude: existing.intent.exclude,
      },
    });
    const guidance = readFileSync(agentsFile, "utf8");
    expect(guidance).toStartWith("# Keep existing instructions\n");
    expect(guidance).toContain(
      "skills load @mwillbanks/bun-revet-scanner#configure-revet",
    );
    await setup("yes");
    expect(installs).toBe(1);
    expect(readFileSync(agentsFile, "utf8")).toBe(guidance);
  });

  test("a failed Intent install leaves the manifest and scanner setup unchanged", async () => {
    const root = project();
    const packageFile = join(root, "package.json");
    const source = '{"name":"consumer"}\n';
    writeFileSync(packageFile, source);
    const terminal = () => ({
      question: async (prompt: string) =>
        /^(Set up Revet Agent Skills|Apply)/.test(prompt) ? "yes" : "",
      close() {},
    });
    await expect(
      main(["init"], root, terminal, undefined, async () => {
        throw new Error("fixture install failed");
      }),
    ).rejects.toThrow("fixture install failed");
    expect(readFileSync(packageFile, "utf8")).toBe(source);
    for (const file of ["AGENTS.md", "bunfig.toml", "revet-scanner.toml"])
      expect(await Bun.file(join(root, file)).exists()).toBe(false);
  });

  test("returns nonzero for CLI errors without changing the project", async () => {
    expect(await runCli(async () => 0)).toBe(0);
    expect(
      await runCli(async () => {
        throw new Error("fixture");
      }),
    ).toBe(1);
    expect(
      await runCli(async () => {
        throw "fixture";
      }),
    ).toBe(1);
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      const root = project();
      await expect(main(["init"], root)).rejects.toThrow(
        "interactive terminal",
      );
      expect(await Bun.file(join(root, "bunfig.toml")).exists()).toBe(false);
    }
  });

  test("configures only secret scanning with a selected adapter subset", async () => {
    const root = project();
    const answers = ["", "", "yes", "kingfisher", "", "", "", "", "yes"];
    await main(["init"], root, queueTerminal(answers));
    const text = readFileSync(join(root, "revet-scanner.toml"), "utf8");
    expect(text).toContain("[secret_scanning.adapters.kingfisher]");
    expect(Bun.TOML.parse(text)).toMatchObject({
      secret_scanning: {
        adapters: {
          betterleaks: { enabled: false },
          kingfisher: { enabled: true },
          trufflehog: { enabled: false },
        },
      },
    });
    expect(text).not.toContain("code_scanning");
  });

  test("configures only code scanning with a selected adapter subset", async () => {
    const root = project();
    const answers = ["", "", "", "yes", "semgrep", "", "", "", "yes"];
    await main(["init"], root, queueTerminal(answers));
    const text = readFileSync(join(root, "revet-scanner.toml"), "utf8");
    expect(text).toContain("[code_scanning.adapters.semgrep]");
    expect(Bun.TOML.parse(text)).toMatchObject({
      code_scanning: {
        adapters: {
          opengrep: { enabled: false },
          semgrep: { enabled: true },
          bearer: { enabled: false },
          "codex-security": { enabled: false },
        },
      },
    });
    expect(text).not.toContain("secret_scanning");
  });

  test("keeps current defaults for both kinds when adapters are left blank", async () => {
    const root = project();
    const answers = ["", "", "yes", "", "yes", "", "", "", "", "yes"];
    await main(["init"], root, queueTerminal(answers));
    const text = readFileSync(join(root, "revet-scanner.toml"), "utf8");
    expect(Bun.TOML.parse(text)).toMatchObject({
      secret_scanning: {
        adapters: {
          betterleaks: { enabled: true },
          kingfisher: { enabled: false },
          trufflehog: { enabled: false },
        },
      },
      code_scanning: {
        adapters: {
          opengrep: { enabled: true },
          semgrep: { enabled: false },
          bearer: { enabled: false },
          "codex-security": { enabled: false },
        },
      },
    });
  });

  test("rejects unknown secret and code adapter names", async () => {
    const root = project();
    await expect(
      main(["init"], root, queueTerminal(["", "", "yes", "nope"])),
    ).rejects.toThrow(
      "Choose adapter names from betterleaks, kingfisher, and trufflehog.",
    );
    await expect(
      main(["init"], root, queueTerminal(["", "", "", "yes", "nope"])),
    ).rejects.toThrow(
      "Choose adapter names from opengrep, semgrep, bearer, and codex-security.",
    );
    expect(await Bun.file(join(root, "revet-scanner.toml")).exists()).toBe(
      false,
    );
    expect(await Bun.file(join(root, "bunfig.toml")).exists()).toBe(false);
  });

  test("rejects invalid yes/no answers for kind scanning setup", async () => {
    const root = project();
    await expect(
      main(["init"], root, queueTerminal(["", "", "maybe"])),
    ).rejects.toThrow("Answer yes or no for secret scanning.");
    await expect(
      main(["init"], root, queueTerminal(["", "", "", "maybe"])),
    ).rejects.toThrow("Answer yes or no for code scanning.");
    expect(await Bun.file(join(root, "revet-scanner.toml")).exists()).toBe(
      false,
    );
  });

  test("dry-run and prepareInit leave kind-scanning sections untouched", async () => {
    const root = project();
    const file = join(root, "revet-scanner.toml");
    const original = "[secret_scanning.adapters.kingfisher]\nenabled = true\n";
    writeFileSync(file, original);
    const changes = prepareInit(root);
    const content = changes.find(
      (edit) => edit.name === "revet-scanner.toml",
    )?.content;
    expect(content).toContain("[secret_scanning.adapters.kingfisher]");
    expect(content).not.toContain("betterleaks");
    expect(content).not.toContain("code_scanning");
    expect(await main(["init", "--dry-run"], root)).toBe(0);
    expect(readFileSync(file, "utf8")).toBe(original);
  });

  test("preserves an existing secret-scanning policy when configuring secrets", async () => {
    const root = project();
    const file = join(root, "revet-scanner.toml");
    writeFileSync(
      file,
      '[secret_scanning.policy]\nmode = "all-required"\n\n[secret_scanning.adapters.betterleaks]\nenabled = true\n',
    );
    const answers = ["", "", "yes", "kingfisher", "", "", "", "", "yes"];
    await main(["init"], root, queueTerminal(answers));
    const text = readFileSync(file, "utf8");
    expect(text).toContain("[secret_scanning.policy]");
    expect(text).toContain('mode = "all-required"');
    expect(Bun.TOML.parse(text)).toMatchObject({
      secret_scanning: {
        policy: { mode: "all-required" },
        adapters: {
          betterleaks: { enabled: false },
          kingfisher: { enabled: true },
        },
      },
    });
  });

  test("supports no color, forced color, and automatic color", () => {
    expect(colorize("sample", "never", true, undefined)).toBe("sample");
    expect(colorize("sample", "always", false, "")).toContain("\x1b[");
    expect(colorize("sample", "auto", false, undefined)).toBe("sample");
    expect(colorize("sample", "auto", true, "")).toBe("sample");
    expect(colorize("sample", "auto", true, undefined)).toContain("\x1b[");
  });
});

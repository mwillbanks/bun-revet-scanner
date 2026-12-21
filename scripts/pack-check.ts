import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import manifest from "../apps/security-scanner/package.json" with { type: "json" };

const scannerWorkspace = new URL("../apps/security-scanner/", import.meta.url)
  .pathname;

async function bun(args: string[], cwd: string) {
  const child = Bun.spawn([process.execPath, ...args], {
    cwd,
    env: {
      ...Object.fromEntries(
        Object.entries(process.env).filter(
          ([name]) => !name.startsWith("REVET_SCANNER_"),
        ),
      ),
      CI: "1",
      FORCE_COLOR: "0",
      NO_COLOR: "1",
    },
    stdout: "pipe",
    stderr: "pipe",
    timeout: 15000,
    stdin: "ignore",
  });
  const [status, stdout, stderr] = await Promise.all([
    child.exited,
    child.stdout.text(),
    child.stderr.text(),
  ]);
  return { status, output: stdout + stderr };
}

async function successful(args: string[], cwd: string): Promise<string> {
  const result = await bun(args, cwd);
  assert.equal(result.status, 0, result.output);
  return result.output;
}

const config = String.raw`[policy]
mode = "any"

[adapters.socket]
enabled = false

[adapters.osv]
enabled = false

[adapters.npm]
enabled = false

[[adapters.custom]]
name = "fixture"
enabled = true
module = "./fixture.ts"
`;

async function qualify(directory: string, archive: string) {
  await Bun.write(
    join(directory, "package.json"),
    JSON.stringify({
      name: "disposable-revet-consumer",
      private: true,
      intent: { exclude: ["@mwillbanks/bun-revet-scanner#troubleshoot-revet"] },
      workspaces: ["apps/*"],
      devDependencies: {
        [manifest.name]: "file:" + archive,
        "is-number": "7.0.0",
      },
    }),
  );
  await Bun.write(
    join(directory, "apps/fixture/package.json"),
    '{"name":"workspace-fixture","private":true}',
  );
  await successful(["install", "--ignore-scripts"], directory);

  const intentManifest = join(
    directory,
    "node_modules/@tanstack/intent/package.json",
  );
  assert.equal(await Bun.file(intentManifest).exists(), false);
  const cli = join(directory, "node_modules", manifest.name, "src", "cli.ts");
  const preview = await successful(
    [cli, "init", "--dry-run"],
    join(directory, "apps/fixture"),
  );
  assert.match(preview, /Create revet-scanner\.toml/);
  assert.match(preview, /\[install\.security\]/);
  assert.equal(await Bun.file(join(directory, "bunfig.toml")).exists(), false);
  let output = "";
  const prompts = [
    ["Enabled adapters:", "osv,npm"],
    ["Policy:", "quorum"],
    ["Required providers", "2"],
    ["Configure secret scanning?", "yes"],
    ["Enabled secret-scanning adapters:", ""],
    ["Configure code scanning?", "no"],
    ["Enable OTLP telemetry?", "no"],
    ["Set up Revet Agent Skills", "yes"],
    ["Apply these changes?", "yes"],
  ] as const;
  let answered = 0;
  const child = Bun.spawn(
    [process.execPath, "run", "bun-revet-scanner", "init", "--color=never"],
    {
      cwd: join(directory, "apps/fixture"),
      timeout: 4000,
      terminal: {
        data(terminal, data) {
          output += data.toString();
          const next = prompts[answered];
          if (next && output.includes(next[0])) {
            answered++;
            terminal.write(next[1] + "\n");
          }
        },
      },
    },
  );
  try {
    assert.equal(await child.exited, 0, output);
  } finally {
    child.terminal?.close();
  }
  assert.equal(answered, prompts.length);
  assert.equal(await Bun.file(intentManifest).exists(), true);
  const project = await Bun.file(join(directory, "package.json")).json();
  assert.equal(project.devDependencies["@tanstack/intent"], "0.5.7");
  assert.equal(project.dependencies?.["@tanstack/intent"], undefined);
  const scannerConfig = Bun.TOML.parse(
    await Bun.file(join(directory, "revet-scanner.toml")).text(),
  );
  assert.deepEqual(scannerConfig, {
    policy: { mode: "quorum", quorum_min: 2 },
    adapters: {
      socket: { enabled: false },
      osv: { enabled: true },
      npm: { enabled: true },
      "bun-audit": { enabled: false },
    },
    secret_scanning: {
      adapters: {
        betterleaks: { enabled: true },
        kingfisher: { enabled: false },
        trufflehog: { enabled: false },
      },
    },
  });
  assert.equal(
    await Bun.file(join(directory, "apps/fixture/bunfig.toml")).exists(),
    false,
  );
  const bunfig = Bun.TOML.parse(
    await Bun.file(join(directory, "bunfig.toml")).text(),
  );
  assert.deepEqual(bunfig, {
    install: { security: { scanner: manifest.name } },
  });

  const catalog = await successful([cli, "skills", "list"], directory);
  assert.ok(catalog.includes("@mwillbanks/bun-revet-scanner#configure-revet"));
  assert.ok(
    !catalog.includes("@mwillbanks/bun-revet-scanner#troubleshoot-revet"),
  );
  const guidance = await successful(
    [cli, "skills", "load", "@mwillbanks/bun-revet-scanner#configure-revet"],
    directory,
  );
  assert.match(guidance, /# Configure Bun Revet Scanner/);
  assert.notEqual(
    (
      await bun(
        [
          cli,
          "skills",
          "load",
          "@mwillbanks/bun-revet-scanner#troubleshoot-revet",
        ],
        directory,
      )
    ).status,
    0,
  );

  for (const mode of ["clean", "warn", "fatal", "outage"] as const) {
    await Bun.write(
      join(directory, "revet-scanner.toml"),
      'fail_mode = "' +
        (mode === "outage" ? "closed" : "open") +
        '"\n' +
        config,
    );
    await Bun.write(
      join(directory, "fixture.ts"),
      String.raw`
      const mode = __MODE__;
      export const adapter = {
        async scan(packages) {
          const pkg = packages.find((entry) => entry.name === "is-number");
          if (!pkg) throw new Error("Fixture requires the public npm package.");
          await Bun.write(import.meta.dir + "/scan-marker", mode);
          if (mode === "outage") throw new Error("Fixture outage.");
          const findings = mode === "clean" ? [] : [{
            package: pkg, id: "FIXTURE-1", level: mode, description: "Fixture advisory",
          }];
          return { complete: true, findings };
        },
      };
    `.replace("__MODE__", JSON.stringify(mode)),
    );
    const result = await bun(["install", "--ignore-scripts"], directory);
    if (mode === "clean") {
      assert.equal(result.status, 0, result.output);
      assert.equal(
        await Bun.file(join(directory, "scan-marker")).text(),
        "clean",
      );
    } else {
      assert.notEqual(result.status, 0, result.output);
      if (mode !== "outage") assert.match(result.output, /Fixture advisory/);
      else assert.match(result.output, /coverage/i);
    }
  }
}

const temporary = await mkdtemp(join(tmpdir(), "revet-pack-"));
try {
  await successful(
    ["pm", "pack", "--destination", temporary],
    scannerWorkspace,
  );
  const packed = (await readdir(temporary)).filter((name) =>
    name.endsWith(".tgz"),
  );
  assert.equal(packed.length, 1);
  const filename = packed[0];
  assert.ok(filename);
  const archive = join(temporary, filename);
  const packedFiles = await new Bun.Archive(
    await Bun.file(archive).arrayBuffer(),
  ).files();
  const packagedManifest = packedFiles.get("package/package.json");
  assert.ok(packagedManifest, "Missing package manifest");
  assert.equal(
    (await packagedManifest.json()).dependencies?.["@tanstack/intent"],
    undefined,
  );
  for (const key of [
    "src/index.ts",
    "src/worker.ts",
    "src/cli.ts",
    "src/adapter.ts",
    "skills/configure-revet/SKILL.md",
    "skills/configure-revet/references/configuration.md",
    "skills/troubleshoot-revet/SKILL.md",
    "skills/troubleshoot-revet/references/troubleshooting.md",
    "README.md",
    "LICENSE",
  ]) {
    const entry = packedFiles.get("package/" + key);
    assert.ok(entry, "Missing from package: " + key);
    if (key.endsWith("/SKILL.md")) {
      const frontmatter = (await entry.text()).split("---", 3)[1] ?? "";
      const skill = Bun.YAML.parse(frontmatter) as {
        metadata?: { library_version?: string };
      };
      assert.equal(skill.metadata?.library_version, manifest.version);
    }
  }
  await qualify(join(temporary, "consumer"), archive);
  const output = Bun.env.REVET_PACK_OUTPUT;
  if (output) await Bun.write(resolve(output), Bun.file(archive));
} finally {
  await rm(temporary, { recursive: true, force: true });
}

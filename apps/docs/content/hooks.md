---
title: "Install Git hooks"
description: "Add staged secret scans and push-range code checks with hk, lefthook, Husky, pre-commit, prek, or core Git hooks."
---

# Install Git hooks

Run secrets against the staged index before commit. Run code scanning against the commits you push. Git hooks are local checks; keep CI scanning enabled.

## Built-in Git hooks

The CLI can install one scanner per hook slot. It refuses to overwrite a hook owned by another tool.

```sh
bun run bun-revet-scanner hook install --kind secrets --mode pre-commit
bun run bun-revet-scanner hook install --kind code --mode pre-push
```

If another manager owns the hook slot, use its recipe below instead. Uninstall only hooks created by this CLI with `hook uninstall`.

## hk

This repository uses [hk](https://hk.jdx.dev/getting_started.html). Install hk 2.16.0, then run `hk install`. Add these steps to your existing `hk.pkl` hooks; do not replace unrelated steps:

```pkl
hooks {
  ["pre-commit"] {
    steps {
      ["revet-secrets"] {
        check = "bun run bun-revet-scanner scan --kind secrets --staged --download-binaries"
      }
    }
  }
  ["pre-push"] {
    steps {
      ["revet-code"] {
        requires_ref_range = true
        check = "bun run bun-revet-scanner scan --kind code --changed {{from_ref}} --changed-head {{to_ref}} --download-binaries"
      }
    }
  }
}
```

Use `hk check --all` in CI for shared checks. Use `hk run pre-push --from-ref <base> --to-ref HEAD` for push-range checks. hk's pre-commit file selection is staged, while the scanner's `--staged` reads staged _contents_.

## lefthook

Run `bun add --dev lefthook`. Add commands to the matching hooks in `lefthook.yml`, then run `bun run lefthook install`:

```yaml
pre-commit:
  commands:
    revet-secrets:
      run: bun run bun-revet-scanner scan --kind secrets --staged --download-binaries
pre-push:
  commands:
    revet-code:
      run: bun run bun-revet-scanner scan --kind code --changed origin/main --download-binaries
```

Replace `origin/main` with your target branch.

## Husky

Run `bun add --dev husky` and `bun run husky init`. Replace the generated pre-commit command, then add these commands to `.husky/pre-commit` and `.husky/pre-push`, respectively:

```sh
bun run bun-revet-scanner scan --kind secrets --staged --download-binaries
bun run bun-revet-scanner scan --kind code --changed origin/main --download-binaries
```

Run `bun add --dev simple-git-hooks`. Use the same commands with `simple-git-hooks` in `package.json`:

```json
{
  "simple-git-hooks": {
    "pre-commit": "bun run bun-revet-scanner scan --kind secrets --staged --download-binaries",
    "pre-push": "bun run bun-revet-scanner scan --kind code --changed origin/main --download-binaries"
  }
}
```

Run `bun run simple-git-hooks` after changing that configuration.

## pre-commit and prek

Both tools read `.pre-commit-config.yaml`. Merge these local hooks into your existing `repos` list:

```yaml
repos:
  - repo: local
    hooks:
      - id: revet-secrets
        name: Revet secrets
        entry: bun run bun-revet-scanner scan --kind secrets --staged --download-binaries
        language: system
        pass_filenames: false
        stages: [pre-commit]
      - id: revet-code
        name: Revet code
        entry: bun run bun-revet-scanner scan --kind code --changed origin/main --download-binaries
        language: system
        pass_filenames: false
        stages: [pre-push]
```

Run `pre-commit install --hook-type pre-commit --hook-type pre-push`, or `prek install --hook-type pre-commit --hook-type pre-push`.

## core.hooksPath and lint-staged

If your repository uses `core.hooksPath`, the built-in installer resolves Git's configured hook directory. It will not overwrite another hook. Add the scanner commands above to the existing hook scripts when needed.

Run `bun add --dev lint-staged`. `lint-staged` selects files but does not install Git hooks. Pair it with a manager that invokes `bun run lint-staged` on pre-commit. Run the scanner once without appended file arguments:

```js
export default {
  "*": () =>
    "bun run bun-revet-scanner scan --kind secrets --staged --download-binaries",
};
```

A lint-staged command runs during pre-commit only. Keep the pre-push code command in the owning hook manager.

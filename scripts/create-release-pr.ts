import {
  GitHub,
  Manifest,
  registerPlugin,
  type PluginBuilder,
} from "release-please";
import { ManifestPlugin } from "release-please/build/src/plugin.js";

const changelogPath = "CHANGELOG.md";
const docsPath = "apps/docs/content/releases.md";
const packagePath = "apps/security-scanner";
const draftHeading = "## [Unreleased]";

export function stampUnreleased(
  markdown: string,
  version: string,
  date: string,
): string {
  const draft = /^## \[Unreleased\][ \t]*\r?\n/m.exec(markdown);
  if (!draft || markdown.includes(`\n## [${version}]`)) {
    throw new Error(
      `Expected an Unreleased section and no existing ${version} heading`,
    );
  }
  const tail = markdown.slice(draft.index + draft[0].length);
  const historyStart = tail.search(/^## \[/m);
  const notes = (historyStart < 0 ? tail : tail.slice(0, historyStart)).trim();
  const history = historyStart < 0 ? "" : "\n" + tail.slice(historyStart);
  const body =
    notes || `See the GitHub release for the changes in this version.`;
  return (
    markdown.slice(0, draft.index) +
    `${draftHeading}\n\n## [${version}] - ${date}\n\n${body}\n` +
    history
  );
}

export function authoredNotes(markdown: string): string {
  const draft = /^## \[Unreleased\][ \t]*\r?\n/m.exec(markdown);
  if (!draft) return "";
  const tail = markdown.slice(draft.index + draft[0].length);
  const historyStart = tail.search(/^## \[/m);
  return (historyStart < 0 ? tail : tail.slice(0, historyStart)).trim();
}

export function bunRevetReleaseNotes(date: string): PluginBuilder {
  return ({ github, targetBranch, repositoryConfig, logger }) =>
    new (class extends ManifestPlugin {
      override async run(candidates: Parameters<ManifestPlugin["run"]>[0]) {
        for (const { path, pullRequest } of candidates) {
          if (path !== packagePath || !pullRequest.version) continue;

          const version = pullRequest.version.toString();
          const updates = [];
          for (const filePath of [changelogPath, docsPath]) {
            const { parsedContent } = await github.getFileContentsOnBranch(
              filePath,
              targetBranch,
            );
            const stamped = stampUnreleased(parsedContent, version, date);
            updates.push({
              path: filePath,
              createIfMissing: false,
              updater: {
                updateContent(previous: string | undefined) {
                  if (previous !== parsedContent) {
                    throw new Error(
                      `The release draft changed during generation: ${filePath}`,
                    );
                  }
                  return stamped;
                },
              },
            });
          }

          const { parsedContent } = await github.getFileContentsOnBranch(
            changelogPath,
            targetBranch,
          );
          const notes = authoredNotes(parsedContent);
          if (notes) {
            const release = pullRequest.body.releaseData[0];
            if (release) {
              release.notes = release.notes.split("\n", 1)[0] + "\n\n" + notes;
            }
          }

          pullRequest.updates.push(...updates);
        }
        return candidates;
      }
    })(github, targetBranch, repositoryConfig, logger);
}

if (import.meta.main) {
  const [owner, repo] = process.env.GITHUB_REPOSITORY?.split("/") ?? [];
  const token = process.env.GH_TOKEN;
  if (!owner || !repo || !token) {
    throw new Error("Set GITHUB_REPOSITORY and GH_TOKEN");
  }

  const github = await GitHub.create({ owner, repo, token });
  const plugin = "bun-revet-release-notes";
  registerPlugin(
    plugin,
    bunRevetReleaseNotes(new Date().toISOString().slice(0, 10)),
  );
  const manifest = await Manifest.fromManifest(
    github,
    github.repository.defaultBranch,
    undefined,
    undefined,
    {
      plugins: [plugin],
    },
  );
  await manifest.createPullRequests();
}

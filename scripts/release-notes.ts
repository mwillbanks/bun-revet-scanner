import manifest from "../apps/security-scanner/package.json" with { type: "json" };

import releaseConfig from "../release-please-config.json" with { type: "json" };

const component = releaseConfig.packages["apps/security-scanner"].component;
const tag = Bun.argv[2];
if (tag !== component + "-v" + manifest.version) {
  throw new Error(
    "Tag does not match the scanner release component and version.",
  );
}
const changelog = await Bun.file(
  new URL("../CHANGELOG.md", import.meta.url),
).text();
const headings = [...changelog.matchAll(/^## (.+)$/gm)];
const index = headings.findIndex(
  (heading) => heading[1]?.trim() === manifest.version,
);
const heading = headings[index];
if (!heading)
  throw new Error("Add reviewed release notes to CHANGELOG.md before release.");
const notes = changelog
  .slice(heading.index + heading[0].length, headings[index + 1]?.index)
  .trim();
if (!notes) throw new Error("Release notes must not be empty.");
console.log(notes);

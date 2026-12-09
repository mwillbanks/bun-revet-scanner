import { createAndUploadReport } from "@codecov/bundle-analyzer";

const [mode, assets, sha] = Bun.argv.slice(2);
if (!assets || (mode !== "--dry-run" && mode !== "--upload")) {
  throw new Error("Usage: bun bundle.ts --dry-run|--upload <assets> [commit]");
}
if (mode === "--upload" && !sha) throw new Error("Missing commit SHA");

const dryRun = mode === "--dry-run";
const report = await createAndUploadReport(
  [assets],
  {
    bundleName: "docs-web",
    enableBundleAnalysis: true,
    dryRun,
    telemetry: false,
    oidc: { useGitHubOIDC: !dryRun },
    uploadOverrides: { sha },
  },
  { ignorePatterns: ["*.map"] },
);

if (dryRun) console.log(report);

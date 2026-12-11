export const site = {
  name: "Bun Revet Scanner",
  url: "https://mwillbanks.github.io/bun-revet-scanner/",
  repository: "https://github.com/mwillbanks/bun-revet-scanner",
  npm: "https://www.npmjs.com/package/@mwillbanks/bun-revet-scanner",
  description:
    "Bun-native security scanner for install-time npm dependency checks, secret detection, and static code analysis. Run scans locally or in CI and export SARIF.",
} as const;

export interface DocsPage {
  slug: string;
  title: string;
  description: string;
  file: string;
  section: string;
}

export const pages: readonly DocsPage[] = [
  {
    slug: "",
    title: "Overview",
    file: "index.md",
    section: "Start",
    description: site.description,
  },
  {
    slug: "setup",
    title: "Installation",
    file: "setup.md",
    section: "Start",
    description:
      "Install and configure Bun Revet Scanner for npm dependency checks, secret scanning, and code scanning with Bun, git hooks, or GitHub Actions.",
  },
  {
    slug: "scanning/dependencies",
    title: "Dependency scanning",
    description:
      "Screen public npm packages during Bun installs or scan a lockfile on demand. Configure which dependency findings block installation.",
    file: "scanning/dependencies.md",
    section: "Scanning",
  },
  {
    slug: "providers",
    title: "Dependency providers",
    description:
      "Choose Socket, OSV, and npm audit for Bun dependency screening. Configure provider ordering, fallback, coverage requirements, and timeouts.",
    file: "providers.md",
    section: "Scanning",
  },
  {
    slug: "scanning/secrets",
    title: "Secret scanning",
    description:
      "Find exposed credentials with Bun Revet Scanner and Betterleaks. Scan a repository, staged files, or pull request changes and export SARIF.",
    file: "scanning/secrets.md",
    section: "Scanning",
  },
  {
    slug: "scanning/code",
    title: "Code scanning",
    description:
      "Run static application security testing (SAST) with OpenGrep, configure an alternative adapter, and report findings in SARIF for GitHub code scanning.",
    file: "scanning/code.md",
    section: "Scanning",
  },
  {
    slug: "configuration",
    title: "Configuration",
    description:
      "Configure Bun Revet Scanner with revet-scanner.toml, package.json, and environment variables for dependency, secret, and code scans.",
    file: "configuration.md",
    section: "Configuration",
  },
  {
    slug: "policy",
    title: "Policy and CI",
    description:
      "Choose which security findings fail a scan, configure dependency provider coverage, and enforce scanning policy in Bun installs and CI.",
    file: "policy.md",
    section: "Configuration",
  },
  {
    slug: "privacy",
    title: "Privacy",
    description:
      "See which dependency metadata goes to providers, how code and secret scans handle repository data, and what optional telemetry records.",
    file: "privacy.md",
    section: "Configuration",
  },
  {
    slug: "cache",
    title: "Cache",
    file: "cache.md",
    section: "Configuration",
    description:
      "Configure the SQLite cache for dependency advisory results, including cache location, freshness, and the behavior of expired entries.",
  },
  {
    slug: "telemetry",
    title: "Telemetry",
    description:
      "Configure opt-in OpenTelemetry export for scanner diagnostics and review which attributes the scanner includes.",
    file: "telemetry.md",
    section: "Configuration",
  },
  {
    slug: "plugins",
    title: "Plugins",
    description:
      "Extend Bun Revet Scanner with a trusted dependency provider or code and secret scan adapter using the documented plugin interfaces.",
    file: "plugins.md",
    section: "Extending",
  },
  {
    slug: "troubleshooting",
    title: "Troubleshooting",
    description:
      "Diagnose Bun Revet Scanner setup, dependency coverage, provider errors, and missing secret or code scanner binaries.",
    file: "troubleshooting.md",
    section: "Support",
  },
  {
    slug: "releases",
    title: "Releases",
    description:
      "Review Bun Revet Scanner release notes, new features, and compatibility changes across package and GitHub Action releases.",
    file: "releases.md",
    section: "Support",
  },
];

export function normalizeBase(value: string): string {
  if (!/^\/(?:[a-zA-Z0-9_-]+\/)*$/.test(value)) {
    throw new Error(
      "Docs base must start and end with / and contain only path segments.",
    );
  }
  return value;
}

export function pagePath(base: string, slug: string): string {
  return `${base}${slug ? `${slug}/` : ""}`;
}

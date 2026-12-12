export const site = {
  name: "Bun Revet Scanner",
  url: "https://mwillbanks.github.io/bun-revet-scanner/",
  repository: "https://github.com/mwillbanks/bun-revet-scanner",
  npm: "https://www.npmjs.com/package/@mwillbanks/bun-revet-scanner",
  description:
    "Scan Bun dependencies before installation, find exposed secrets and risky code, and export SARIF for local and CI security checks.",
} as const;

export interface DocsPage {
  slug: string;
  title: string;
  file: string;
  section: string;
}

export const pages: readonly DocsPage[] = [
  {
    slug: "",
    title: "Bun Revet Scanner | Dependency, Secret & Code Scanning",
    file: "index.md",
    section: "Start",
  },
  {
    slug: "setup",
    title: "Install Bun Revet Scanner | Setup & First Scan",
    file: "setup.md",
    section: "Tutorial",
  },
  {
    slug: "hooks",
    title: "Git Hooks for Secret & Code Scanning | Revet Scanner",
    file: "hooks.md",
    section: "How-to",
  },
  {
    slug: "scanning/dependencies",
    title: "Bun Dependency Scanning | Revet Scanner",
    file: "scanning/dependencies.md",
    section: "How-to",
  },
  {
    slug: "providers",
    title: "Dependency Providers & Fallbacks | Revet Scanner",
    file: "providers.md",
    section: "Reference",
  },
  {
    slug: "scanning/secrets",
    title: "Secret Scanning for Git & CI | Revet Scanner",
    file: "scanning/secrets.md",
    section: "How-to",
  },
  {
    slug: "scanning/code",
    title: "SAST & Code Scanning | Revet Scanner",
    file: "scanning/code.md",
    section: "How-to",
  },
  {
    slug: "configuration",
    title: "Scanner Configuration & CLI Options | Revet Scanner",
    file: "configuration.md",
    section: "Reference",
  },
  {
    slug: "policy",
    title: "Security Scan Policy & CI Gates | Revet Scanner",
    file: "policy.md",
    section: "Reference",
  },
  {
    slug: "privacy",
    title: "Privacy & Data Handling | Revet Scanner",
    file: "privacy.md",
    section: "Explanation",
  },
  {
    slug: "cache",
    title: "Dependency Advisory Cache | Revet Scanner",
    file: "cache.md",
    section: "Reference",
  },
  {
    slug: "telemetry",
    title: "Opt-in OpenTelemetry | Revet Scanner",
    file: "telemetry.md",
    section: "Reference",
  },
  {
    slug: "plugins",
    title: "Scanner Plugin API | Revet Scanner",
    file: "plugins.md",
    section: "Reference",
  },
  {
    slug: "troubleshooting",
    title: "Scanner Troubleshooting | Revet Scanner",
    file: "troubleshooting.md",
    section: "Troubleshooting",
  },
  {
    slug: "releases",
    title: "Revet Scanner Release Notes",
    file: "releases.md",
    section: "Releases",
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

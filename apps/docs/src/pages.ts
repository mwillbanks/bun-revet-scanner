export const pages = [
  { slug: "", title: "Overview", file: "index.md", section: "Start" },
  { slug: "setup", title: "Installation", file: "setup.md", section: "Start" },
  {
    slug: "scanning/dependencies",
    title: "Dependency scanning",
    file: "scanning/dependencies.md",
    section: "Scanning",
  },
  {
    slug: "providers",
    title: "Dependency providers",
    file: "providers.md",
    section: "Scanning",
  },
  {
    slug: "scanning/secrets",
    title: "Secret scanning",
    file: "scanning/secrets.md",
    section: "Scanning",
  },
  {
    slug: "scanning/code",
    title: "Code scanning",
    file: "scanning/code.md",
    section: "Scanning",
  },
  {
    slug: "configuration",
    title: "Configuration",
    file: "configuration.md",
    section: "Configuration",
  },
  {
    slug: "policy",
    title: "Policy and CI",
    file: "policy.md",
    section: "Configuration",
  },
  {
    slug: "privacy",
    title: "Privacy",
    file: "privacy.md",
    section: "Configuration",
  },
  { slug: "cache", title: "Cache", file: "cache.md", section: "Configuration" },
  {
    slug: "telemetry",
    title: "Telemetry",
    file: "telemetry.md",
    section: "Configuration",
  },
  {
    slug: "plugins",
    title: "Plugins",
    file: "plugins.md",
    section: "Extending",
  },
  {
    slug: "troubleshooting",
    title: "Troubleshooting",
    file: "troubleshooting.md",
    section: "Support",
  },
  {
    slug: "releases",
    title: "Releases",
    file: "../../CHANGELOG.md",
    section: "Support",
  },
] as const;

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

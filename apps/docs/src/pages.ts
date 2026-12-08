export const pages = [
  { slug: "", title: "Overview", file: "index.md" },
  { slug: "setup", title: "Installation", file: "setup.md" },
  { slug: "configuration", title: "Configuration", file: "configuration.md" },
  { slug: "policy", title: "Policy and CI", file: "policy.md" },
  { slug: "providers", title: "Providers", file: "providers.md" },
  { slug: "privacy", title: "Privacy", file: "privacy.md" },
  { slug: "cache", title: "Cache", file: "cache.md" },
  { slug: "telemetry", title: "Telemetry", file: "telemetry.md" },
  { slug: "plugins", title: "Plugins", file: "plugins.md" },
  {
    slug: "troubleshooting",
    title: "Troubleshooting",
    file: "troubleshooting.md",
  },
  { slug: "releases", title: "Releases", file: "../../CHANGELOG.md" },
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

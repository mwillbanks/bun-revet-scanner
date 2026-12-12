import { HomeLayout } from "fumadocs-ui/layouts/home";
import { site, sitePath } from "../lib/site.ts";

const scans = [
  {
    path: "/scanning/dependencies/",
    title: "Dependencies",
    detail: "Check packages during installation.",
  },
  {
    path: "/scanning/secrets/",
    title: "Secrets",
    detail: "Find exposed credentials.",
  },
  {
    path: "/scanning/code/",
    title: "Code",
    detail: "Review security findings.",
  },
];

export function Home() {
  return (
    <HomeLayout
      nav={{
        title: (
          <span className="brand">
            <img
              src={sitePath("/assets/logo.svg")}
              width="36"
              height="27"
              alt=""
            />
            {site.name}
          </span>
        ),
        url: sitePath("/"),
      }}
      githubUrl={site.repository}
      links={[{ text: "Documentation", url: sitePath("/setup/") }]}
    >
      <main className="landing">
        <section className="hero" aria-labelledby="hero-title">
          <div className="hero-copy">
            <p className="eyebrow">Catch risk before it lands</p>
            <h1 id="hero-title">Bun dependency, secret, and code scanning.</h1>
            <p>
              Check vulnerable dependencies during installation. Find exposed
              secrets and risky code before merge.
            </p>
            <div className="hero-actions">
              <a className="primary-action" href={sitePath("/setup/")}>
                Get started
              </a>
              <a
                className="secondary-action"
                href={sitePath("/configuration/")}
              >
                CLI reference
              </a>
            </div>
          </div>
          <img
            className="hero-art"
            src={sitePath("/assets/hero.svg")}
            width="740"
            height="590"
            alt="A scan crosses a recessed dependency between two interlocking blocks."
          />
        </section>
        <nav className="feature-grid" aria-label="Choose a scan">
          {scans.map(({ path, title, detail }) => (
            <a href={sitePath(path)} key={path}>
              <strong>{title}</strong>
              <span>{detail}</span>
              <span aria-hidden="true">↗</span>
            </a>
          ))}
        </nav>
      </main>
    </HomeLayout>
  );
}

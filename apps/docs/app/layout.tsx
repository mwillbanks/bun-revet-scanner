import type { ReactNode } from "react";
import { Providers } from "./providers.tsx";
import { site, sitePath } from "../lib/site.ts";

export function Layout({
  children,
  pathname,
  title,
  description,
  canonical,
}: {
  children: ReactNode;
  pathname: string;
  title: string;
  description: string;
  canonical: string;
}) {
  const image = new URL("assets/social-preview.png", site.url).href;
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title}</title>
        <meta name="description" content={description} />
        <meta name="robots" content="max-image-preview:large" />
        <link rel="canonical" href={canonical} />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content={site.name} />
        <meta property="og:title" content={title} />
        <meta property="og:description" content={description} />
        <meta property="og:url" content={canonical} />
        <meta property="og:image" content={image} />
        <meta
          property="og:image:alt"
          content="Bun Revet Scanner dependency, secret, and code scanning"
        />
        <meta property="og:image:width" content="1280" />
        <meta property="og:image:height" content="640" />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content={title} />
        <meta name="twitter:description" content={description} />
        <meta name="twitter:image" content={image} />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(
              pathname === sitePath("/")
                ? {
                    "@context": "https://schema.org",
                    "@graph": [
                      {
                        "@type": "WebSite",
                        name: site.name,
                        url: site.url,
                        description: site.description,
                      },
                      {
                        "@type": "SoftwareApplication",
                        name: site.name,
                        url: site.url,
                        description: site.description,
                        applicationCategory: "DeveloperApplication",
                        operatingSystem: "Cross-platform",
                      },
                    ],
                  }
                : {
                    "@context": "https://schema.org",
                    "@type": "BreadcrumbList",
                    itemListElement: [
                      {
                        "@type": "ListItem",
                        position: 1,
                        name: site.name,
                        item: site.url,
                      },
                      {
                        "@type": "ListItem",
                        position: 2,
                        name: title,
                        item: canonical,
                      },
                    ],
                  },
            ).replaceAll("<", "\\u003c"),
          }}
        />
        <link
          rel="icon"
          href={sitePath("/assets/logo.svg")}
          type="image/svg+xml"
        />
        <link rel="manifest" href={sitePath("/manifest.webmanifest")} />
        <link rel="stylesheet" href={sitePath("/assets/style.css")} />
      </head>
      <body>
        <Providers pathname={pathname}>{children}</Providers>
        <script type="module" src={sitePath("/assets/client.js")} />
      </body>
    </html>
  );
}

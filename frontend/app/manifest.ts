import type { MetadataRoute } from "next";

/** Lets phones add the catalogue to the home screen, with a shortcut to the camera. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Antique Catalogue",
    short_name: "Antiques",
    description: "Catalogue and preserve antique collections with custom metadata.",
    start_url: "/dashboard",
    display: "standalone",
    background_color: "#fafaf9",
    theme_color: "#fafaf9",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }
    ],
    shortcuts: [
      { name: "Speed Capture", url: "/speed-capture", icons: [{ src: "/icon-192.png", sizes: "192x192" }] }
    ]
  };
}

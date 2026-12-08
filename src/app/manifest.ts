import type { MetadataRoute } from "next";
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Qazaq Balyq — складской учёт",
    short_name: "QB Склад",
    description: "Приход, расход, перемещения и остатки Navoi и Esenjan",
    start_url: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#3b1d10",
    theme_color: "#3b1d10",
    lang: "ru",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}

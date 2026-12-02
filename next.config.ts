import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Le script de l'interface doit toujours être revalidé : sinon le navigateur garde une ancienne version après une mise en ligne.
  async headers() {
    return [{ source: "/app.js", headers: [{ key: "Cache-Control", value: "no-cache, must-revalidate" }] }];
  },
};

export default nextConfig;

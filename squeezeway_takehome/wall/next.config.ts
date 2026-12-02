import type { NextConfig } from "next";

// The wall is a static, client-rendered page. `npm run build` writes it to `out/`,
// and the site server serves that directory at /app/ (see README.md). Keep these
// three settings; everything else in here is yours.
const nextConfig: NextConfig = {
  output: "export",
  basePath: "/app",
  trailingSlash: true,
  images: { unoptimized: true },
};

export default nextConfig;

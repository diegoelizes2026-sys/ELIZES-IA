import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Imagens de promoção do totem são enviadas pelo painel (até 3 MB).
  experimental: { serverActions: { bodySizeLimit: "4.5mb" } },
};

export default nextConfig;

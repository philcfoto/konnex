import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // The build reads the live API, which may run only 10 requests at once on a
  // new AWS account and is serving shoppers too. Two workers with two pages
  // each leave it room.
  experimental: { cpus: 2, staticGenerationMaxConcurrency: 2 },
};

export default nextConfig;

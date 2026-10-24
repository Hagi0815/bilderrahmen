/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    // Native Module nicht bundlen
    serverComponentsExternalPackages: ['better-sqlite3', 'sharp'],
  },
};

export default nextConfig;

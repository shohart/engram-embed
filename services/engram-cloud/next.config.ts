import type { NextConfig } from "next"
import path from "node:path"

const nextConfig: NextConfig = {
  // Pin the workspace root so Next.js does not warn about an inferred root
  // when an unrelated package-lock.json sits in a parent directory. This
  // points at the pnpm workspace root (two levels up from this service).
  turbopack: {
    root: path.resolve(__dirname, "..", ".."),
  },
  serverExternalPackages: ["postgres"],
  async headers() {
    // SEC1 — magic-link tokens travel in the URL of /auth/verify and (when
    // copy-pasted) /login. Cloudflare Zaraz and any other analytics script
    // running on the next page reads document.referrer; without a strict
    // Referrer-Policy the live token leaks to third parties. Set
    // no-referrer on token-bearing routes so navigations FROM them carry
    // no referrer info. The /auth/verify route also sets the same header
    // directly on its HTML response for belt-and-suspenders.
    const noReferrer = [
      { key: "Referrer-Policy", value: "no-referrer" },
    ]
    return [
      { source: "/auth/:path*", headers: noReferrer },
      { source: "/login", headers: noReferrer },
    ]
  },
}

export default nextConfig

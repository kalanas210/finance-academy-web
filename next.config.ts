import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /**
   * S7. The OVHcloud VPS runs this app as a plain `node server.js` inside a
   * container, not on a platform that unpacks the repo itself, so the build
   * has to produce that server. Standalone output traces the actual
   * dependency graph and copies only what `server.js` needs into
   * `.next/standalone`, which is what keeps the production image from
   * shipping the whole of `node_modules`. See LAUNCH.md's deployment section
   * for the Dockerfile that copies `public/` and `.next/static/` alongside
   * it, both of which standalone output deliberately leaves out because a
   * server started this way expects a reverse proxy or its own static
   * handler to serve them.
   *
   * One known, accepted trade-off, not a bug this config fixes: the build
   * already warns (see `src/lib/storage.ts`'s dynamic `fs.open`/`fs.stat`
   * calls for teacher documents and profile photos) that a dynamically
   * constructed file path defeats Next's static tracing and pulls the whole
   * project into the standalone bundle instead of a pruned subset. The
   * server still runs correctly either way; it only means the image is
   * larger than a fully traceable app's would be. Fixing the tracing itself
   * is a `src/lib/storage.ts` change outside S7's scope, flagged here for
   * whoever next has reason to touch that file.
   *
   * Only set this off Vercel. Vercel's own build pipeline assembles its
   * Serverless Functions from `.next/next-server.js.nft.json`, and
   * `output: "standalone"` changes how that file is produced, which makes
   * Vercel's `onBuildComplete` step fail with
   * `ENOENT: .next/next-server.js.nft.json` even though a plain `next build`
   * with this same config succeeds everywhere else. `VERCEL` is set to `"1"`
   * by Vercel's build environment automatically; nothing else needs to set
   * it. This repo is not deployed to Vercel in production (see CLAUDE.md),
   * but a Vercel project stays hooked to this GitHub repo for preview
   * builds, and this keeps those green too.
   */
  output: process.env.VERCEL ? undefined : "standalone",
  /**
   * `/book` was the single-tutor booking wizard. The marketplace replaces it
   * with a teacher list that leads to /checkout/<gigId>, so the old URL has no
   * equivalent page any more.
   *
   * This is a config redirect rather than a page that redirects, for two
   * reasons. Redirects are checked before the filesystem, so `src/app/book`
   * could never be reached again even if it still existed, which is why S4
   * deletes it in the same change. And `permanent: true` emits a 308, so a
   * search engine that has been sending people to /book for months moves its
   * ranking over to /teachers instead of re-crawling a soft redirect forever.
   *
   * `source: "/book"` matches that exact path only, so nothing claims a future
   * /book/... segment by accident.
   */
  async redirects() {
    return [
      {
        source: "/book",
        destination: "/teachers",
        permanent: true,
      },
    ];
  },
};

export default nextConfig;

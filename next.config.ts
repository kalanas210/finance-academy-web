import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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

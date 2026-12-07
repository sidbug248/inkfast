import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader: false,
  devIndicators: false,
  // Stops Next from writing its own AGENTS.md into the repo.
  agentRules: false,
  // Send the title with the page instead of streaming it after. Otherwise a page has no title for a
  // moment on every refresh. The data is local, so there's nothing to wait for.
  htmlLimitedBots: /.*/,
};

export default config;

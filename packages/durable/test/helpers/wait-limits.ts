import { vi } from "vitest";

/**
 * `vi.waitFor` gives up after 1s and has no config option for it, unlike `expect.poll`. Slow CI
 * runners need longer than that for the PGlite scenarios.
 */
const waitFor = vi.waitFor;
vi.waitFor = (callback, options) =>
  waitFor(callback, typeof options === "number" ? options : { timeout: 10_000, ...options });

import { afterEach } from "vitest";

// React components are tested in a browser-like environment (`// @vitest-environment jsdom` at the top of the test file); the
// rendered trees are removed after each test.
if (typeof document !== "undefined") {
  const { cleanup } = await import("@testing-library/react");
  afterEach(cleanup);
}

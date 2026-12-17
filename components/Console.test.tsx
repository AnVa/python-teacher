// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import Console from "./Console";

describe("Console", () => {
  it("tells where the output will appear before anything ran", () => {
    render(<Console result={null} running={false} />);
    expect(screen.getByText("Program output will appear here.")).toBeTruthy();
  });

  it("shows that the program is running, and nothing else", () => {
    render(<Console result={{ stdout: "old", stderr: "", exitCode: 0, timedOut: false }} running />);
    expect(screen.getByText("Running...")).toBeTruthy();
    expect(screen.queryByText("old")).toBeNull();
  });

  it("shows the output and the exit code", () => {
    render(<Console result={{ stdout: "hello", stderr: "", exitCode: 0, timedOut: false }} running={false} />);
    expect(screen.getByText("hello")).toBeTruthy();
    expect(screen.getByText(/exit code: 0/)).toBeTruthy();
  });

  it("shows errors separately, and a dash for an exit code that does not exist", () => {
    render(<Console result={{ stdout: "", stderr: "NameError: x", exitCode: null, timedOut: true }} running={false} />);
    expect(screen.getByText("NameError: x")).toBeTruthy();
    expect(screen.getByText(/exit code: —/)).toBeTruthy();
    expect(screen.getByText(/execution time exceeded/)).toBeTruthy();
  });
});

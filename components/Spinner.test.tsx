// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import Spinner from "./Spinner";

describe("Spinner", () => {
  it("shows the label next to the spinner", () => {
    render(<Spinner label="Loading..." />);
    expect(screen.getByText("Loading...")).toBeTruthy();
  });

  it("shows just the spinner without a label", () => {
    const { container } = render(<Spinner />);
    expect(container.querySelector(".pt-spinner")).toBeTruthy();
    expect(container.textContent).toBe("");
  });
});

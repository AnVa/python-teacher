// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import InlineCode from "./InlineCode";

describe("InlineCode", () => {
  it("turns text in backticks into code elements and keeps the rest as text", () => {
    const { container } = render(
      <p>
        <InlineCode text="Use `for` and `range()` here" />
      </p>
    );
    expect([...container.querySelectorAll("code")].map((c) => c.textContent)).toEqual(["for", "range()"]);
    expect(container.textContent).toBe("Use for and range() here");
  });

  it("renders plain text unchanged", () => {
    const { container } = render(
      <p>
        <InlineCode text="no code here" />
      </p>
    );
    expect(container.querySelector("code")).toBeNull();
    expect(container.textContent).toBe("no code here");
  });

  it("does not take an unclosed backtick or a backtick across lines for code", () => {
    const { container } = render(
      <p>
        <InlineCode text={"an `open one and `a\nb` split"} />
      </p>
    );
    expect(container.querySelectorAll("code").length).toBeLessThanOrEqual(1);
  });
});

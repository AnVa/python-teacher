// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import RunnableCodeBlock from "./RunnableCodeBlock";

const run = vi.hoisted(() => vi.fn());
vi.mock("./CodeEditor", () => ({
  default: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <textarea data-testid="editor" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));
vi.mock("./InteractiveConsole", async () => {
  const React = await import("react");
  return {
    default: React.forwardRef((_props: unknown, ref: React.Ref<unknown>) => {
      React.useImperativeHandle(ref, () => ({ run }));
      return <div data-testid="console" />;
    }),
  };
});

beforeEach(() => run.mockReset().mockResolvedValue({ stdout: "", stderr: "", exitCode: 0, timedOut: false }));

const consoleBox = () => screen.getByTestId("console").parentElement as HTMLElement;

describe("RunnableCodeBlock", () => {
  it("shows the code in an editor and keeps the console hidden before the first run", () => {
    render(<RunnableCodeBlock code="print(1)" />);
    expect((screen.getByTestId("editor") as HTMLTextAreaElement).value).toBe("print(1)");
    expect(consoleBox().style.display).toBe("none");
  });

  it("runs what is in the editor and shows the console", async () => {
    render(<RunnableCodeBlock code="print(1)" />);
    fireEvent.change(screen.getByTestId("editor"), { target: { value: "print(2)" } });
    await userEvent.click(screen.getByRole("button", { name: "▶ Run" }));
    expect(run).toHaveBeenCalledWith("print(2)");
    expect(consoleBox().style.display).toBe("block");
  });

  it("works on the first click, not only on the second", async () => {
    render(<RunnableCodeBlock code="print(1)" />);
    await userEvent.click(screen.getByRole("button", { name: "▶ Run" }));
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("offers to go back to the original code only after it was changed", async () => {
    render(<RunnableCodeBlock code="print(1)" language="Spanish" />);
    expect(screen.queryByRole("button", { name: /original/i })).toBeNull();
    fireEvent.change(screen.getByTestId("editor"), { target: { value: "changed" } });
    await userEvent.click(screen.getByRole("button", { name: /original/i }));
    expect((screen.getByTestId("editor") as HTMLTextAreaElement).value).toBe("print(1)");
  });

  it("is busy while the program runs", async () => {
    let finish: (value: unknown) => void = () => {};
    run.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    render(<RunnableCodeBlock code="print(1)" />);
    await userEvent.click(screen.getByRole("button", { name: "▶ Run" }));
    expect((screen.getAllByRole("button")[0] as HTMLButtonElement).disabled).toBe(true);
    finish({ stdout: "", stderr: "", exitCode: 0, timedOut: false });
    await waitFor(() => expect((screen.getByRole("button", { name: "▶ Run" }) as HTMLButtonElement).disabled).toBe(false));
  });
});

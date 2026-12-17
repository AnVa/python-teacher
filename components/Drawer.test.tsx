// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Drawer from "./Drawer";

const drawer = (props: Partial<React.ComponentProps<typeof Drawer>> = {}) => (
  <Drawer title="Panel" onClose={props.onClose ?? vi.fn()} {...props}>
    <p>inside</p>
  </Drawer>
);

describe("Drawer", () => {
  it("shows the title, the content and a close button with its own label", () => {
    render(drawer({ closeLabel: "Close it" }));
    expect(screen.getByText("Panel")).toBeTruthy();
    expect(screen.getByText("inside")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close it" })).toBeTruthy();
  });

  it("closes with the button", async () => {
    const onClose = vi.fn();
    render(drawer({ onClose }));
    await userEvent.click(screen.getByRole("button"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes with Escape", async () => {
    const onClose = vi.fn();
    render(drawer({ onClose }));
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes by a click on the dimmed background, but not by a click inside the panel", async () => {
    const onClose = vi.fn();
    const { container } = render(drawer({ onClose }));
    await userEvent.click(screen.getByText("inside"));
    expect(onClose).not.toHaveBeenCalled();
    await userEvent.click(container.firstElementChild as Element);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("without the overlay there is no background to click, so selecting text outside never closes it", async () => {
    const onClose = vi.fn();
    const { container } = render(drawer({ onClose, overlay: false }));
    await userEvent.click(container.firstElementChild as Element);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("stays mounted but is hidden, and Escape does not act on a hidden drawer", async () => {
    const onClose = vi.fn();
    const { container } = render(drawer({ onClose, hidden: true }));
    expect(screen.getByText("inside")).toBeTruthy();
    expect((container.firstElementChild as HTMLElement).style.display).toBe("none");
    await userEvent.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("takes the side and the width it is given", () => {
    const { container } = render(drawer({ side: "left", width: "300px", overlay: false }));
    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper.style.left).toBe("0px");
    expect((wrapper.firstElementChild as HTMLElement).style.width).toBe("300px");
  });
});

describe("Drawer resizing", () => {
  const PANEL_WIDTH = 480;
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(PANEL_WIDTH);
    HTMLElement.prototype.setPointerCapture = vi.fn();
  });
  afterEach(() => vi.restoreAllMocks());

  const panelOf = (handle: HTMLElement) => handle.parentElement as HTMLElement;

  it("has no handle without a resizeKey", () => {
    render(drawer());
    expect(screen.queryByRole("separator")).toBeNull();
  });

  it("starts at the stored width", async () => {
    localStorage.setItem("python-teacher:drawerWidth:chat", "600");
    render(drawer({ resizeKey: "chat" }));
    const handle = screen.getByRole("separator");
    await waitFor(() => expect(panelOf(handle).style.width).toBe("600px"));
  });

  it("widens a right-hand drawer with the arrow keys and remembers the width", () => {
    render(drawer({ resizeKey: "chat" }));
    const handle = screen.getByRole("separator");
    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(panelOf(handle).style.width).toBe(`${PANEL_WIDTH + 24}px`);
    expect(localStorage.getItem("python-teacher:drawerWidth:chat")).toBe(String(PANEL_WIDTH + 24));
    fireEvent.keyDown(handle, { key: "Enter" });
    expect(panelOf(handle).style.width).toBe(`${PANEL_WIDTH + 24}px`);
  });

  it("widens a left-hand drawer with ArrowRight", () => {
    render(drawer({ resizeKey: "terminal", side: "left" }));
    const handle = screen.getByRole("separator");
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    expect(panelOf(handle).style.width).toBe(`${PANEL_WIDTH + 24}px`);
  });

  it("follows a drag, clamps it, and stores the final width on release", () => {
    render(drawer({ resizeKey: "chat" }));
    const handle = screen.getByRole("separator");
    fireEvent.pointerDown(handle, { clientX: 500, pointerId: 1 });
    expect(document.body.style.userSelect).toBe("none");
    fireEvent.pointerMove(handle, { clientX: 400, pointerId: 1 });
    expect(panelOf(handle).style.width).toBe(`${PANEL_WIDTH + 100}px`);
    fireEvent.pointerMove(handle, { clientX: -5000, pointerId: 1 });
    expect(panelOf(handle).style.width).toBe(`${Math.round(window.innerWidth * 0.92)}px`);
    fireEvent.pointerMove(handle, { clientX: 400, pointerId: 1 });
    fireEvent.pointerUp(handle, { pointerId: 1 });
    expect(document.body.style.userSelect).toBe("");
    expect(localStorage.getItem("python-teacher:drawerWidth:chat")).toBe(String(PANEL_WIDTH + 100));
    fireEvent.pointerMove(handle, { clientX: 300, pointerId: 1 });
    expect(panelOf(handle).style.width).toBe(`${PANEL_WIDTH + 100}px`);
  });
});

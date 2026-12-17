// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import UpdateButton from "./UpdateButton";

const request = vi.fn();
const alert = vi.fn();
const reply = (ok: boolean, body: unknown) => ({ ok, json: async () => body });

beforeEach(() => {
  request.mockReset();
  alert.mockReset();
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("alert", alert);
});

it("is not there without a new version, or when the check fails", async () => {
  request.mockResolvedValueOnce(reply(true, { status: "none" })).mockRejectedValueOnce(new Error("offline"));
  render(<UpdateButton />);
  render(<UpdateButton />);
  await act(async () => {});
  expect(screen.queryByRole("button")).toBeNull();
});

it("updates on click and tells to restart the server", async () => {
  request.mockResolvedValueOnce(reply(true, { status: "available" })).mockResolvedValueOnce(reply(true, { status: "restart-needed" }));
  render(<UpdateButton />);
  await userEvent.click(await screen.findByRole("button", { name: /Update/ }));
  expect(request).toHaveBeenLastCalledWith("/api/update", { method: "POST" });
  expect(alert).toHaveBeenCalledWith(expect.stringContaining("Restart the server"));
  expect(await screen.findByRole("button", { name: /Restart needed/ })).toBeTruthy();
});

it("shows why an update failed and can be tried again", async () => {
  request.mockResolvedValueOnce(reply(true, { status: "available" })).mockResolvedValueOnce(reply(false, { error: "local changes" }));
  render(<UpdateButton />);
  await userEvent.click(await screen.findByRole("button", { name: /Update/ }));
  expect(alert).toHaveBeenCalledWith(expect.stringContaining("local changes"));
  expect(screen.getByRole("button", { name: /Update/ })).toHaveProperty("disabled", false);
});

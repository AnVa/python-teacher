import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createAutosave } from "./autosave";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function setup(write = vi.fn(async (_path: string, _content: string) => {})) {
  const onState = vi.fn();
  return { write, onState, autosave: createAutosave(write, onState, 100) };
}

it("saves only the last text, a moment after typing stops", async () => {
  const { write, onState, autosave } = setup();
  autosave.edit("a.py", "1");
  await vi.advanceTimersByTimeAsync(60);
  autosave.edit("a.py", "12");
  await vi.advanceTimersByTimeAsync(60);
  expect(write).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(60);
  expect(write.mock.calls).toEqual([["a.py", "12"]]);
  expect(onState).toHaveBeenLastCalledWith("saved");
});

it("never runs two saves at once", async () => {
  let finish = () => {};
  const write = vi.fn((_path: string, _content: string) => new Promise<void>((resolve) => (finish = resolve)));
  const { autosave } = setup(write);
  autosave.edit("a.py", "1");
  const first = autosave.flush();
  await vi.advanceTimersByTimeAsync(0);
  autosave.edit("a.py", "2");
  const second = autosave.flush();
  await vi.advanceTimersByTimeAsync(0);
  expect(write).toHaveBeenCalledTimes(1);
  finish();
  await first;
  await vi.advanceTimersByTimeAsync(0);
  expect(write).toHaveBeenLastCalledWith("a.py", "2");
  finish();
  expect(await second).toBe(true);
});

it("keeps a text that could not be saved for the next attempt", async () => {
  const { write, onState, autosave } = setup();
  write.mockRejectedValueOnce(new Error("offline"));
  autosave.edit("a.py", "1");
  expect(await autosave.flush()).toBe(false);
  expect(onState).toHaveBeenLastCalledWith("failed");
  expect(await autosave.flush()).toBe(true);
  expect(write).toHaveBeenCalledTimes(2);
});

it("does not bring a deleted file back", async () => {
  const { write, autosave } = setup();
  autosave.edit("a.py", "1");
  autosave.forget((path) => path === "a.py");
  await autosave.flush();
  expect(write).not.toHaveBeenCalled();
});

import { beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "./route";

const update = vi.hoisted(() => ({ updateStatus: vi.fn(), applyUpdate: vi.fn() }));
vi.mock("@/lib/update/git-update", () => update);

beforeEach(() => {
  vi.resetAllMocks();
  update.updateStatus.mockResolvedValue("available");
});

it("tells whether there is an update", async () => {
  expect(await (await GET()).json()).toEqual({ status: "available" });
});

it("installs it, or passes on why it could not", async () => {
  update.applyUpdate.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: false, error: "why" });
  expect(await (await POST()).json()).toEqual({ status: "restart-needed" });
  const failed = await POST();
  expect(failed.status).toBe(500);
  expect(await failed.json()).toEqual({ error: "why" });
});

it("does nothing when there is no update", async () => {
  update.updateStatus.mockResolvedValue("none");
  expect((await POST()).status).toBe(409);
  expect(update.applyUpdate).not.toHaveBeenCalled();
});

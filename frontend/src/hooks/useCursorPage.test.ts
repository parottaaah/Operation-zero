import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useCursorPage } from "./useCursorPage";
import type { CursorPage } from "../lib/types";

interface Row {
  id: string;
}

const page = (ids: string[], nextCursor: string | null = null): CursorPage<Row> => ({
  items: ids.map((id) => ({ id })),
  next_cursor: nextCursor,
  has_more: nextCursor !== null,
});

const ids = (row: { id: string }[] | null) => row?.map((item) => item.id) ?? null;

type Loader = (cursor: string | null, signal: AbortSignal) => Promise<CursorPage<Row>>;

describe("useCursorPage", () => {
  it("loads the first page with a null cursor", async () => {
    const load = vi.fn<Loader>(async () => page(["a", "b"], "cursor-2"));

    const { result } = renderHook(() => useCursorPage<Row>(load));

    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(load).toHaveBeenCalledTimes(1);
    expect(load.mock.calls[0][0]).toBeNull();
    expect(ids(result.current.items)).toEqual(["a", "b"]);
    expect(result.current.pageNumber).toBe(1);
    expect(result.current.hasOlder).toBe(true);
    expect(result.current.hasNewer).toBe(false);
  });

  it("uses the returned cursor to go older", async () => {
    const load = vi.fn<Loader>(async (cursor) =>
      cursor === null ? page(["a"], "cursor-2") : page(["b"], null),
    );

    const { result } = renderHook(() => useCursorPage<Row>(load));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.goOlder());
    await waitFor(() => expect(ids(result.current.items)).toEqual(["b"]));

    expect(load).toHaveBeenCalledTimes(2);
    expect(load.mock.calls[1][0]).toBe("cursor-2");
    expect(result.current.pageNumber).toBe(2);
    expect(result.current.hasOlder).toBe(false);
    expect(result.current.hasNewer).toBe(true);
  });

  it("steps back without re-querying a page it already has", async () => {
    const load = vi.fn<Loader>(async (cursor) =>
      cursor === null ? page(["a"], "cursor-2") : page(["b"], null),
    );

    const { result } = renderHook(() => useCursorPage<Row>(load));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.goOlder());
    await waitFor(() => expect(ids(result.current.items)).toEqual(["b"]));

    act(() => result.current.goNewer());
    expect(ids(result.current.items)).toEqual(["a"]);
    expect(result.current.pageNumber).toBe(1);
    expect(result.current.hasNewer).toBe(false);
    expect(load).toHaveBeenCalledTimes(2);

    // Already on the newest page: this must be a no-op, not another fetch.
    act(() => result.current.goNewer());
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("does not offer an older page when the API returns no cursor", async () => {
    const load = vi.fn<Loader>(async () => page(["only"]));

    const { result } = renderHook(() => useCursorPage<Row>(load));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.goOlder());

    expect(result.current.hasOlder).toBe(false);
    expect(result.current.pageNumber).toBe(1);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("reload() clears the cursor so a filter change starts at page 1", async () => {
    const load = vi.fn<Loader>(async (cursor) =>
      cursor === null ? page(["a"], "cursor-2") : page(["b"], null),
    );

    const { result } = renderHook(() => useCursorPage<Row>(load));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.goOlder());
    await waitFor(() => expect(ids(result.current.items)).toEqual(["b"]));

    act(() => result.current.reload());
    // The page counter resets immediately; wait for the refetched page itself.
    await waitFor(() => expect(ids(result.current.items)).toEqual(["a"]));

    // Third call is the reload: page 1 again, and never the stale page-2 cursor.
    expect(load).toHaveBeenCalledTimes(3);
    expect(load.mock.calls[2][0]).toBeNull();
    expect(result.current.pageNumber).toBe(1);
    expect(result.current.hasNewer).toBe(false);
  });

  it("surfaces a load failure and keeps no items", async () => {
    const load = vi.fn<Loader>(async () => {
      throw new Error("queue exploded");
    });

    const { result } = renderHook(() => useCursorPage<Row>(load));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.error).toBeInstanceOf(Error);
    expect(result.current.error?.message).toBe("queue exploded");
    expect(result.current.items).toBeNull();
  });

  it("does not turn an AbortError into a visible load failure", async () => {
    const load = vi.fn<Loader>(async () => {
      throw Object.assign(new Error("aborted"), { name: "AbortError" });
    });

    const { result } = renderHook(() => useCursorPage<Row>(load));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));

    expect(result.current.error).toBeNull();
    expect(result.current.items).toBeNull();
  });
});

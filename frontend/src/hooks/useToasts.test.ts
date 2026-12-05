import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useToasts } from "./useToasts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useToasts", () => {
  it("starts with an empty queue", () => {
    const { result } = renderHook(() => useToasts());
    expect(result.current.toasts).toEqual([]);
  });

  it("appends a toast with the info tone by default", () => {
    const { result } = renderHook(() => useToasts());

    act(() => result.current.notify("Alert acknowledged"));

    expect(result.current.toasts).toHaveLength(1);
    expect(result.current.toasts[0]).toMatchObject({ text: "Alert acknowledged", tone: "info" });
  });

  it("keeps the error tone it was given", () => {
    const { result } = renderHook(() => useToasts());

    act(() => result.current.notify("Vite cannot reach the API", "error"));

    expect(result.current.toasts[0].tone).toBe("error");
  });

  it("queues several toasts in order with distinct ids", () => {
    const { result } = renderHook(() => useToasts());

    act(() => {
      result.current.notify("first");
      result.current.notify("second", "error");
    });

    expect(result.current.toasts.map((toast) => toast.text)).toEqual(["first", "second"]);
    expect(new Set(result.current.toasts.map((toast) => toast.id)).size).toBe(2);
  });

  it("auto-dismisses a toast after 6s, not before", () => {
    const { result } = renderHook(() => useToasts());

    act(() => result.current.notify("Rule paused"));

    act(() => {
      vi.advanceTimersByTime(5_999);
    });
    expect(result.current.toasts).toHaveLength(1);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.toasts).toEqual([]);
  });

  it("dismisses each toast on its own timer", () => {
    const { result } = renderHook(() => useToasts());

    act(() => result.current.notify("early"));
    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    act(() => result.current.notify("late"));

    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(result.current.toasts.map((toast) => toast.text)).toEqual(["late"]);

    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(result.current.toasts).toEqual([]);
  });
});

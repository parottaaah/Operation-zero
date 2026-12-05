import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Toasts } from "./Toasts";
import type { Toast } from "../hooks/useToasts";

const toast = (overrides: Partial<Toast> = {}): Toast => ({
  id: 1,
  text: "Alert acknowledged",
  tone: "info",
  ...overrides,
});

describe("Toasts", () => {
  it("renders the polite live region even when there is nothing to announce", () => {
    const { container } = render(<Toasts toasts={[]} />);

    const stack = container.querySelector(".toast-stack");
    expect(stack).not.toBeNull();
    expect(stack).toHaveAttribute("aria-live", "polite");
    expect(screen.queryAllByText(/acknowledged/i)).toHaveLength(0);
  });

  it("renders one entry per toast, in order", () => {
    render(<Toasts toasts={[toast({ id: 1, text: "first" }), toast({ id: 2, text: "second" })]} />);

    const entries = document.querySelectorAll(".toast");
    expect(entries).toHaveLength(2);
    expect(entries[0]).toHaveTextContent("first");
    expect(entries[1]).toHaveTextContent("second");
  });

  it("marks only error toasts with the error class", () => {
    render(
      <Toasts
        toasts={[
          toast({ id: 1, text: "Alert resolved", tone: "info" }),
          toast({ id: 2, text: "Your role does not permit this action.", tone: "error" }),
        ]}
      />,
    );

    expect(screen.getByText("Alert resolved")).not.toHaveClass("error");
    expect(screen.getByText("Your role does not permit this action.")).toHaveClass("error");
  });
});

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SectionHead } from "./SectionHead";
import { Segmented } from "./Segmented";

describe("Segmented", () => {
  it("marks the chosen option as pressed and reports a different choice", () => {
    const onChange = vi.fn();
    render(
      <Segmented
        label="Basis"
        options={[
          { value: "best", label: "Fastest lap" },
          { value: "median", label: "Clean-lap pace" },
        ]}
        value="best"
        onChange={onChange}
      />,
    );
    expect(screen.getByRole("group", { name: "Basis" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Fastest lap" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Clean-lap pace" })).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(screen.getByRole("button", { name: "Clean-lap pace" }));
    expect(onChange).toHaveBeenCalledWith("median");
  });

  it("works with on/off values", () => {
    const onChange = vi.fn();
    render(
      <Segmented
        label="Acceleration view"
        options={[
          { value: true, label: "Against the field" },
          { value: false, label: "Absolute" },
        ]}
        value={false}
        onChange={onChange}
      />,
    );
    expect(screen.getByRole("button", { name: "Absolute" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Against the field" }));
    expect(onChange).toHaveBeenCalledWith(true);
  });
});

describe("SectionHead", () => {
  it("renders a heading and its note", () => {
    render(<SectionHead title="Tyre wear" note="Seconds lost per lap." />);
    expect(screen.getByRole("heading", { level: 2, name: "Tyre wear" })).toBeInTheDocument();
    expect(screen.getByText("Seconds lost per lap.")).toBeInTheDocument();
  });

  it("puts a control on the heading's row and keeps the note below it", () => {
    render(<SectionHead title="Lap times" action={<button type="button">Show all</button>} note="Each dot is a lap." />);
    const heading = screen.getByRole("heading", { name: "Lap times" });
    const button = screen.getByRole("button", { name: "Show all" });
    expect(heading.parentElement).toBe(button.parentElement);
    expect(heading.parentElement).not.toContainElement(screen.getByText("Each dot is a lap."));
  });

  it("renders only the heading when there is no note", () => {
    const { container } = render(<SectionHead title="Result" />);
    expect(container.querySelector("p")).toBeNull();
  });
});

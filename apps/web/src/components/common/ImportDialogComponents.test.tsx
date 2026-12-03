import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FileDropzone } from "./FileDropzone";
import { ImportTemplateCard } from "./ImportTemplateCard";

function ControlledDropzone({
  uploading = false,
  progress,
}: {
  uploading?: boolean;
  progress?: number;
}) {
  const [file, setFile] = useState<File | null>(null);
  return (
    <FileDropzone
      file={file}
      onFileChange={setFile}
      accept=".csv,.xlsx"
      maxBytes={1024}
      uploading={uploading}
      progress={progress}
    />
  );
}

describe("Import dialog shared components", () => {
  it("renders a semantic dialog header with reserved close-button space", () => {
    render(
      <Dialog open onOpenChange={vi.fn()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Import a long hardware inventory</DialogTitle>
            <DialogDescription>
              Upload a spreadsheet and review its contents before continuing.
            </DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>,
    );

    expect(
      screen.getByRole("heading", {
        name: "Import a long hardware inventory",
      }),
    ).toHaveClass("pr-10");
    expect(
      screen.getByText(
        "Upload a spreadsheet and review its contents before continuing.",
      ),
    ).toHaveClass("min-w-0", "pr-10");
  });

  it("renders and activates the responsive template card action", () => {
    const onAction = vi.fn();
    render(
      <ImportTemplateCard
        title="CSV Import Template"
        description="Standard headers for hardware inventory."
        actionLabel="Download template"
        onAction={onAction}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Download template" }));
    expect(onAction).toHaveBeenCalledOnce();
    expect(screen.getByTestId("import-template-card")).toHaveClass("min-w-0");
  });

  it("shows allowed types, accepts a file, and supports removing it", () => {
    render(<ControlledDropzone />);
    const input = screen.getByLabelText("Select CSV or XLSX file");
    expect(
      screen.getByText(/Allowed types: \.csv, \.xlsx/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Max file size: 1 KB/)).toBeInTheDocument();
    input.focus();
    expect(input).toHaveFocus();

    fireEvent.change(input, {
      target: { files: [new File(["asset"], "hardware.csv")] },
    });
    expect(screen.getByText("hardware.csv")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Remove selected file" }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Remove selected file" }),
    );
    expect(
      screen.getByLabelText("Select CSV or XLSX file"),
    ).toBeInTheDocument();
  });

  it("reports invalid file sizes and file types", () => {
    const { unmount } = render(<ControlledDropzone />);
    const input = screen.getByLabelText("Select CSV or XLSX file");
    fireEvent.change(input, {
      target: {
        files: [new File(["x".repeat(1025)], "large.csv")],
      },
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Choose a file smaller than 1 KB.",
    );

    unmount();
    render(<ControlledDropzone />);
    const nextInput = screen.getByLabelText("Select CSV or XLSX file");
    fireEvent.change(nextInput, {
      target: { files: [new File(["ok"], "hardware.txt")] },
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Choose a supported file type: .csv, .xlsx.",
    );
  });

  it("supports drag-over and drop states", () => {
    render(<ControlledDropzone />);
    const dropzone = screen.getByTestId("file-dropzone");
    const file = new File(["asset"], "hardware.csv");

    fireEvent.dragEnter(dropzone, { dataTransfer: { files: [file] } });
    expect(dropzone).toHaveClass("border-primary");

    fireEvent.drop(dropzone, { dataTransfer: { files: [file] } });
    expect(screen.getByText("hardware.csv")).toBeInTheDocument();
    expect(dropzone).not.toHaveClass("border-primary");
  });

  it("announces upload progress and external errors accessibly", () => {
    const { rerender } = render(<ControlledDropzone uploading progress={65} />);
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "65",
    );
    expect(screen.getByText("Uploading file: 65%")).toBeInTheDocument();

    rerender(
      <FileDropzone
        file={null}
        onFileChange={vi.fn()}
        accept=".csv,.xlsx"
        maxBytes={1024}
        error="The server rejected this file."
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The server rejected this file.",
    );
  });
});

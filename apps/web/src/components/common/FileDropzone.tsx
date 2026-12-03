import { useId, useRef, useState } from "react";
import type { DragEvent } from "react";
import { FileText, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export interface FileDropzoneProps {
  file: File | null;
  onFileChange: (file: File | null) => void;
  accept: string;
  maxBytes: number;
  disabled?: boolean;
  uploading?: boolean;
  progress?: number;
  error?: string;
}

function formatFileSize(bytes: number) {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function formatAllowedTypes(accept: string) {
  return accept
    .split(",")
    .map((type) => type.trim())
    .filter(Boolean)
    .join(", ");
}

function formatMaxSize(maxBytes: number) {
  const megabytes = maxBytes / 1024 / 1024;
  return megabytes >= 1
    ? `${Number.isInteger(megabytes) ? megabytes : megabytes.toFixed(1)} MB`
    : `${Math.max(1, Math.round(maxBytes / 1024))} KB`;
}

export function FileDropzone({
  file,
  onFileChange,
  accept,
  maxBytes,
  disabled = false,
  uploading = false,
  progress,
  error,
}: FileDropzoneProps) {
  const inputId = useId();
  const helpId = useId();
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const allowedTypes = formatAllowedTypes(accept);
  const maxSize = formatMaxSize(maxBytes);
  const displayedError = error ?? validationError;

  const setSelectedFile = (selectedFile: File | undefined) => {
    if (!selectedFile) return;
    if (selectedFile.size > maxBytes) {
      setValidationError(`Choose a file smaller than ${maxSize}.`);
      onFileChange(null);
      return;
    }

    const extensions = accept
      .split(",")
      .map((type) => type.trim().toLowerCase())
      .filter((type) => type.startsWith("."));
    if (
      extensions.length > 0 &&
      !extensions.some((extension) =>
        selectedFile.name.toLowerCase().endsWith(extension),
      )
    ) {
      setValidationError(`Choose a supported file type: ${allowedTypes}.`);
      onFileChange(null);
      return;
    }

    setValidationError(null);
    onFileChange(selectedFile);
  };

  const clearFile = () => {
    setValidationError(null);
    if (inputRef.current) inputRef.current.value = "";
    onFileChange(null);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    if (disabled || uploading) return;
    setSelectedFile(event.dataTransfer.files[0]);
  };

  return (
    <div
      data-testid="file-dropzone"
      className={`min-w-0 w-full space-y-3 rounded-xl border-2 border-dashed p-4 text-center transition-colors sm:p-6 ${
        dragging ? "border-primary bg-primary/5" : "border-border bg-card"
      }`}
      onDragEnter={(event) => {
        event.preventDefault();
        if (!disabled && !uploading) setDragging(true);
      }}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={(event) => {
        if (event.currentTarget === event.target) setDragging(false);
      }}
      onDrop={handleDrop}
      aria-busy={uploading}
    >
      {file ? (
        <FileText aria-hidden="true" className="mx-auto h-8 w-8 text-primary" />
      ) : (
        <Upload
          aria-hidden="true"
          className="mx-auto h-8 w-8 text-muted-foreground"
        />
      )}

      <div className="min-w-0">
        <p
          className="break-words text-sm font-medium [overflow-wrap:anywhere]"
          title={file?.name}
        >
          {file ? file.name : "Choose CSV or XLSX file"}
        </p>
        <p id={helpId} className="text-xs text-muted-foreground">
          {file
            ? formatFileSize(file.size)
            : `Allowed types: ${allowedTypes}. Max file size: ${maxSize}.`}
        </p>
      </div>

      {uploading ? (
        <div className="space-y-2" aria-live="polite">
          <p className="text-xs text-muted-foreground">
            {progress === undefined
              ? "Uploading file…"
              : `Uploading file: ${Math.round(progress)}%`}
          </p>
          <div
            role="progressbar"
            aria-label="File upload progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={
              progress === undefined
                ? undefined
                : Math.max(0, Math.min(100, Math.round(progress)))
            }
            className="h-2 overflow-hidden rounded-full bg-muted"
          >
            <div
              className={`h-full rounded-full bg-primary ${
                progress === undefined ? "w-1/3 animate-pulse" : ""
              }`}
              style={
                progress === undefined
                  ? undefined
                  : {
                      width: `${Math.max(0, Math.min(100, progress))}%`,
                    }
              }
            />
          </div>
        </div>
      ) : file ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="mx-auto"
          aria-label="Remove selected file"
          onClick={clearFile}
          disabled={disabled}
        >
          <X aria-hidden="true" className="h-4 w-4" />
        </Button>
      ) : (
        <label
          htmlFor={inputId}
          className="relative inline-flex h-11 min-w-0 w-full cursor-pointer items-center justify-center overflow-hidden rounded-md border border-input bg-card px-3 text-xs font-medium shadow-sm hover:bg-muted focus-within:outline-none focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background"
        >
          <span>Select file from computer</span>
          <Input
            ref={inputRef}
            id={inputId}
            type="file"
            accept={accept}
            aria-label="Select CSV or XLSX file"
            aria-describedby={displayedError ? `${helpId} ${errorId}` : helpId}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0 focus-visible:ring-0 focus-visible:ring-offset-0"
            onChange={(event) => setSelectedFile(event.target.files?.[0])}
            disabled={disabled || uploading}
          />
        </label>
      )}

      {displayedError && (
        <p id={errorId} role="alert" className="text-xs text-danger">
          {displayedError}
        </p>
      )}
    </div>
  );
}

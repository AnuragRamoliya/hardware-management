import { useState } from "react";
import { Upload, AlertCircle, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { ActionDialogLayout } from "@/components/common/ActionDialogLayout";
import { FileDropzone } from "@/components/common/FileDropzone";
import {
  useImportEmployees,
  type EmployeeImportResult,
} from "@/hooks/queries/employee";

interface EmployeeImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function EmployeeImportDialog({
  open,
  onOpenChange,
}: EmployeeImportDialogProps) {
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<EmployeeImportResult | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);

  const importMutation = useImportEmployees(setUploadProgress);

  const handleClose = () => {
    setFile(null);
    setReport(null);
    setUploadProgress(null);
    onOpenChange(false);
  };

  const handleUpload = async () => {
    if (!file) return;
    setUploadProgress(0);
    try {
      const res = await importMutation.mutateAsync(file);
      setReport(res);
    } catch {
      // toast is already handled by useImportEmployees mutation onError
    } finally {
      setUploadProgress(null);
    }
  };

  return (
    <ActionDialogLayout
      open={open}
      onOpenChange={(next) => {
        if (!next) handleClose();
        else onOpenChange(next);
      }}
      title="Import Employees"
      description="Upload a CSV or XLSX spreadsheet containing employee records."
    >
      <div className="min-w-0 space-y-4">
        {!report ? (
          <div className="min-w-0">
            <FileDropzone
              file={file}
              onFileChange={setFile}
              accept=".csv,.xlsx"
              maxBytes={10 * 1024 * 1024}
              uploading={importMutation.isPending}
              progress={uploadProgress ?? undefined}
            />
            <p className="mt-2 break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">
              Required columns: employee_code, first_name, last_name, email.
              Optional: department, designation, location.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex min-w-0 items-center gap-3 rounded-lg bg-success/10 p-4 text-sm text-success">
              <CheckCircle2 className="h-5 w-5 shrink-0" />
              <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                Successfully imported <strong>{report.imported}</strong>{" "}
                employee records.
              </span>
            </div>

            {report.errors && report.errors.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-sm font-medium text-danger">
                  <AlertCircle className="h-4 w-4" />
                  <span>Validation errors ({report.errors.length}):</span>
                </div>
                <div className="max-h-48 min-w-0 overflow-y-auto overflow-x-hidden rounded-md border p-2 text-xs text-muted-foreground">
                  <ul className="space-y-1">
                    {report.errors.map(
                      (err: { row: number; message: string }, i: number) => (
                        <li
                          key={i}
                          className="break-words text-danger [overflow-wrap:anywhere]"
                        >
                          Row {err.row}: {err.message}
                        </li>
                      ),
                    )}
                  </ul>
                </div>
              </div>
            )}
          </div>
        )}

        {!report && (
          <div className="sticky bottom-0 z-10 space-y-3 border-t bg-card pt-3 pb-[env(safe-area-inset-bottom)]">
            <p
              role="status"
              aria-live="polite"
              className="text-xs text-muted-foreground"
            >
              {importMutation.isPending
                ? "Import is in progress."
                : file
                  ? "File selected. Ready to import."
                  : "Select a file to continue."}
            </p>
            <DialogFooter className="mt-0 gap-2 sm:space-x-0">
              <Button
                variant="outline"
                className="w-full sm:w-auto"
                onClick={handleClose}
              >
                Cancel
              </Button>
              <Button
                className="w-full sm:w-auto"
                disabled={!file || importMutation.isPending}
                loading={importMutation.isPending}
                onClick={handleUpload}
              >
                <Upload aria-hidden="true" className="h-4 w-4 shrink-0" />
                Upload & Import
              </Button>
            </DialogFooter>
          </div>
        )}
        {report && (
          <div className="sticky bottom-0 z-10 border-t bg-card pt-3 pb-[env(safe-area-inset-bottom)]">
            <DialogFooter className="mt-0 sm:space-x-0">
              <Button
                variant="outline"
                className="w-full sm:w-auto"
                onClick={handleClose}
              >
                Close
              </Button>
            </DialogFooter>
          </div>
        )}
      </div>
    </ActionDialogLayout>
  );
}

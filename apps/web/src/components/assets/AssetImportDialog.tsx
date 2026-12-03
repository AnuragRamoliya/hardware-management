import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { importAssetsApi, type AssetImportResult } from "@/api/assets";
import { assetKeys } from "@/hooks/queries/assets";
import { endPoints } from "@/api/endpoint";
import { FileDropzone } from "@/components/common/FileDropzone";
import { ImportTemplateCard } from "@/components/common/ImportTemplateCard";

interface AssetImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function AssetImportDialog({
  open,
  onOpenChange,
}: AssetImportDialogProps) {
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<AssetImportResult | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const queryClient = useQueryClient();

  const importMutation = useMutation({
    mutationFn: async (selectedFile: File) => {
      const response = await importAssetsApi(selectedFile, setUploadProgress);
      if (!response.ok || !response.data)
        throw new Error(response.message || "Import failed");
      return response.data;
    },
    onSuccess: (data) => {
      setUploadProgress(null);
      setReport(data);
      if (data.imported > 0) {
        toast.success(`Successfully imported ${data.imported} assets`);
        void queryClient.invalidateQueries({ queryKey: assetKeys.all });
      }
      if (data.errors.length > 0) {
        toast.warning(`Import completed with ${data.errors.length} row errors`);
      }
    },
    onError: (error: Error) => {
      setUploadProgress(null);
      toast.error(error.message);
    },
  });

  const handleDownloadTemplate = () => {
    const link = document.createElement("a");
    link.href = `${import.meta.env.VITE_HOST_API ?? ""}${endPoints.asset.importTemplate}`;
    link.setAttribute("download", "assets_import_template.csv");
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleClose = () => {
    setFile(null);
    setReport(null);
    setUploadProgress(null);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-xl">
        <DialogHeader data-testid="import-dialog-header">
          <DialogTitle>Import hardware assets</DialogTitle>
          <DialogDescription>
            Bulk-upload inventory from a CSV or XLSX spreadsheet. Download our
            pre-formatted template to ensure valid column names.
          </DialogDescription>
        </DialogHeader>

        <ImportTemplateCard
          title="CSV Import Template"
          description="Standard headers for category, vendor, location, brand, model, and serial number."
          actionLabel="Download template"
          onAction={handleDownloadTemplate}
        />

        {!report ? (
          <div className="min-w-0 space-y-4">
            <FileDropzone
              file={file}
              onFileChange={setFile}
              accept=".csv,.xlsx"
              maxBytes={10 * 1024 * 1024}
              uploading={importMutation.isPending}
              progress={uploadProgress ?? undefined}
            />

            <div
              data-testid="import-dialog-footer"
              className="sticky bottom-0 z-10 space-y-3 border-t bg-card pt-3 pb-[env(safe-area-inset-bottom)]"
            >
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
                  variant="ghost"
                  type="button"
                  className="w-full sm:w-auto"
                  onClick={handleClose}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  className="w-full sm:w-auto"
                  disabled={!file || importMutation.isPending}
                  loading={importMutation.isPending}
                  onClick={() => file && importMutation.mutate(file)}
                >
                  Upload and import
                </Button>
              </DialogFooter>
            </div>
          </div>
        ) : (
          <div className="min-w-0 space-y-4">
            <Card className="p-4 space-y-2">
              <div className="flex min-w-0 items-center gap-2 text-sm font-medium text-success">
                <CheckCircle2 className="h-4 w-4" />
                <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                  {report.imported} items successfully imported
                </span>
              </div>
              {report.errors.length > 0 && (
                <div className="flex min-w-0 items-center gap-2 text-sm font-medium text-warning">
                  <AlertCircle className="h-4 w-4" />
                  <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                    {report.errors.length} rows rejected due to validation
                    errors
                  </span>
                </div>
              )}
            </Card>

            {report.errors.length > 0 && (
              <div className="max-h-48 min-w-0 overflow-y-auto overflow-x-hidden rounded-md border">
                <table className="w-full table-fixed text-left text-xs">
                  <thead className="border-b bg-muted/50 text-muted-foreground sticky top-0">
                    <tr>
                      <th className="py-2 px-3">Row</th>
                      <th className="py-2 px-3">Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.errors.map((err, i) => (
                      <tr key={i} className="border-b last:border-none">
                        <td className="py-1.5 px-3 font-mono">{err.row}</td>
                        <td className="break-words py-1.5 px-3 text-danger [overflow-wrap:anywhere]">
                          {err.message}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div
              data-testid="import-dialog-footer"
              className="sticky bottom-0 z-10 border-t bg-card pt-3 pb-[env(safe-area-inset-bottom)]"
            >
              <DialogFooter className="mt-0 sm:space-x-0">
                <Button
                  type="button"
                  className="w-full sm:w-auto"
                  onClick={handleClose}
                >
                  Done
                </Button>
              </DialogFooter>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

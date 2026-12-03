import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface ImportTemplateCardProps {
  title: string;
  description: string;
  actionLabel: string;
  onAction: () => void;
}

export function ImportTemplateCard({
  title,
  description,
  actionLabel,
  onAction,
}: ImportTemplateCardProps) {
  return (
    <div
      data-testid="import-template-card"
      className="flex min-w-0 flex-col gap-3 rounded-lg border bg-muted/30 p-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex min-w-0 items-start gap-3">
        <Download
          aria-hidden="true"
          className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"
        />
        <div className="min-w-0">
          <p className="break-words text-sm font-medium">{title}</p>
          <p className="break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">
            {description}
          </p>
        </div>
      </div>
      <Button
        variant="outline"
        size="sm"
        type="button"
        className="w-full shrink-0 whitespace-nowrap sm:w-auto"
        onClick={onAction}
      >
        <Download aria-hidden="true" className="h-4 w-4 shrink-0" />
        <span>{actionLabel}</span>
      </Button>
    </div>
  );
}

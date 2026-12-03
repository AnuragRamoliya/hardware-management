import type { ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Card } from "@/components/ui/card";

export interface ActionDialogLayoutProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  summaryCard?: ReactNode;
  children: ReactNode;
  maxWidth?: string;
}

export function ActionDialogLayout({
  open,
  onOpenChange,
  title,
  description,
  summaryCard,
  children,
  maxWidth = "sm:max-w-md",
}: ActionDialogLayoutProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={maxWidth}>
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold">{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {summaryCard && (
          <Card className="min-w-0 bg-muted/30 p-3">{summaryCard}</Card>
        )}
        <div className="mt-2 min-w-0">{children}</div>
      </DialogContent>
    </Dialog>
  );
}

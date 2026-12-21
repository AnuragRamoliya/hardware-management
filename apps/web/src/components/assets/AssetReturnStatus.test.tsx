import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ASSET_RETURN_STATUS,
  ASSET_RETURN_STATUSES,
  type AssetReturnStatus,
} from "@hm/shared";
import type { AssetRecord } from "@/api/assets";
import { BulkReturnAssetDialog } from "./BulkReturnAssetDialog";
import { ReturnAssetDialog } from "./ReturnAssetDialog";
import { bulkReturnAssetSchema, returnAssetSchema } from "./AssetAction.schema";

const mutations = vi.hoisted(() => ({
  single: vi.fn(),
  bulk: vi.fn(),
}));

vi.mock("@/hooks/queries/assets", () => ({
  useReturnAsset: () => ({ mutateAsync: mutations.single, isPending: false }),
  useBulkReturnAssets: () => ({
    mutateAsync: mutations.bulk,
    isPending: false,
  }),
}));

const options: Array<{ value: AssetReturnStatus; label: string }> = [
  {
    value: ASSET_RETURN_STATUS.AVAILABLE,
    label: "Available (Ready for redeployment)",
  },
  {
    value: ASSET_RETURN_STATUS.IN_REPAIR,
    label: "In repair (Requires maintenance)",
  },
  {
    value: ASSET_RETURN_STATUS.RETIRED,
    label: "Retired (Decommission from inventory)",
  },
  {
    value: ASSET_RETURN_STATUS.LOST,
    label: "Lost / Damaged beyond repair",
  },
];

const asset = (id: number): AssetRecord => ({
  id,
  asset_tag: `AST-${String(id).padStart(6, "0")}`,
  condition: "good",
  asset_status: 2,
});

describe("asset return destination status contract", () => {
  beforeAll(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });

  beforeEach(() => {
    mutations.single.mockReset().mockResolvedValue({});
    mutations.bulk.mockReset().mockResolvedValue([]);
  });

  it.each(options)(
    "submits '$value' from the single return dialog",
    async ({ value, label }) => {
      const onOpenChange = vi.fn();
      render(
        <ReturnAssetDialog
          open
          onOpenChange={onOpenChange}
          asset={asset(42)}
        />,
      );

      fireEvent.click(
        screen.getByRole("combobox", {
          name: "Inventory status after return",
        }),
      );
      fireEvent.click(await screen.findByRole("option", { name: label }));
      fireEvent.click(screen.getByRole("button", { name: "Complete return" }));

      await waitFor(() => {
        expect(mutations.single).toHaveBeenCalledWith({
          asset_id: 42,
          return_condition: "good",
          to_status: value,
          notes: undefined,
        });
        expect(onOpenChange).toHaveBeenCalledWith(false);
      });
    },
  );

  it.each(options)(
    "submits '$value' from the bulk return dialog",
    async ({ value, label }) => {
      const onOpenChange = vi.fn();
      render(
        <BulkReturnAssetDialog
          open
          onOpenChange={onOpenChange}
          assets={[asset(42), asset(43)]}
        />,
      );

      fireEvent.click(
        screen.getByRole("combobox", {
          name: "Inventory status after return",
        }),
      );
      fireEvent.click(await screen.findByRole("option", { name: label }));
      fireEvent.click(screen.getByRole("button", { name: "Return 2 items" }));

      await waitFor(() => {
        expect(mutations.bulk).toHaveBeenCalledWith({
          items: [
            {
              asset_id: 42,
              return_condition: "good",
              to_status: value,
              notes: undefined,
            },
            {
              asset_id: 43,
              return_condition: "good",
              to_status: value,
              notes: undefined,
            },
          ],
        });
        expect(onOpenChange).toHaveBeenCalledWith(false);
      });
    },
  );

  it("accepts named statuses and rejects numeric status values in both schemas", async () => {
    for (const to_status of ASSET_RETURN_STATUSES) {
      const singleValues = {
        return_condition: "good",
        to_status,
      };
      expect(await returnAssetSchema.isValid(singleValues)).toBe(true);
      expect(await bulkReturnAssetSchema.isValid(singleValues)).toBe(true);
    }

    const invalidValues = {
      return_condition: "good",
      to_status: "1",
    };
    expect(await returnAssetSchema.isValid(invalidValues)).toBe(false);
    expect(await bulkReturnAssetSchema.isValid(invalidValues)).toBe(false);
  });
});

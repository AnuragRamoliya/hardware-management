export type QuantityStockBalance = {
  totalQuantity: number;
  availableQuantity: number;
  assignedQuantity: number;
  damagedQuantity: number;
  lostQuantity: number;
};

export function applyQuantityMovement(
  balance: QuantityStockBalance,
  movementType: string,
  quantity: number,
  condition: string,
  reference: string,
): QuantityStockBalance {
  if (!Number.isSafeInteger(quantity) || quantity < 1)
    throw new Error(`Stock movement '${reference}' has an invalid quantity.`);

  const next = { ...balance };
  if (movementType === 'opening' || movementType === 'adjustment') {
    next.totalQuantity += quantity;
    next.availableQuantity += quantity;
  } else if (movementType === 'allocate') {
    if (next.availableQuantity < quantity)
      throw new Error(`Stock movement '${reference}' exceeds available stock.`);
    next.availableQuantity -= quantity;
    next.assignedQuantity += quantity;
  } else if (movementType === 'damage') {
    if (next.availableQuantity < quantity)
      throw new Error(`Stock damage '${reference}' exceeds available stock.`);
    next.availableQuantity -= quantity;
    next.damagedQuantity += quantity;
  } else if (movementType === 'lost') {
    if (next.availableQuantity < quantity)
      throw new Error(`Stock loss '${reference}' exceeds available stock.`);
    next.availableQuantity -= quantity;
    next.lostQuantity += quantity;
  } else if (movementType === 'full_return' || movementType === 'partial_return') {
    if (next.assignedQuantity < quantity)
      throw new Error(`Stock return '${reference}' exceeds assigned stock.`);
    next.assignedQuantity -= quantity;
    if (condition === 'poor') next.damagedQuantity += quantity;
    else next.availableQuantity += quantity;
  } else {
    throw new Error(`Stock movement '${movementType}' is not supported.`);
  }
  return next;
}

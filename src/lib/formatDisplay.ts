const gbp = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });
export const formatGbp = (amount: number): string => gbp.format(amount);

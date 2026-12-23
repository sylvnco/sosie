import { PRICES, type PriceBook } from "@/lib/catalog";

/**
 * A second, older price book for tests: estimates must follow whichever book they are
 * given. Round numbers that keep the arithmetic in the tests checkable by hand.
 */
export const OLD_PRICES: PriceBook = {
  ...PRICES,
  asOf: "2026-12-17",
  museReferencePerSecond: 0.04,
  museImagePerSecond: 0.04,
  lipsyncPerSecond: 0.05,
  lipsyncBasis: "per unit, unit assumed = 1 s",
  brollPerSecond: 0.14,
};

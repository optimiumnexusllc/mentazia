/**
 * Ceilings for the numbers a browser sends to a server function. Past them a
 * page or offset only makes the database scan for nothing, or fail on a
 * negative or overflowing OFFSET.
 */
export const MAX_PAGE = 10_000;
export const MAX_OFFSET = 1_000_000;
export const MAX_PAGE_SIZE = 100;

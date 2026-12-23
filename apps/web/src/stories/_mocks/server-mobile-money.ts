/**
 * Mock for @/server/mobile-money-fn used in Storybook stories. The real module
 * reads the payment providers' settings; stories show an instance without one.
 */

export const hasMobileMoneyFn = async () => false;

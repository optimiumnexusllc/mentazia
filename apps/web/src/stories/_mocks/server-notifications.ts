/**
 * Mock for @/server/notifications-fn used in Storybook stories. The real module
 * reaches the database and the digest mailer; the language switcher only saves
 * the reader's choice, which a story has nowhere to keep.
 */

export const saveLocalePreferenceFn = async (_args: { data: { locale: string } }) => ({ ok: true });

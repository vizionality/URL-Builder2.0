// Which product someone signed up for, reported with the sign-up conversion (lib/signup-event.ts). It's one account
// either way: this only says which page brought them. Links from the UTM Builder's pages carry ?product=utm_builder;
// anything else is VizionIQ. An email sign-up keeps it in the account's user metadata (the confirmation link may open
// in another browser); a Google one keeps it in a cookie while Google is open. Pure and unit-tested.

export type SignupProduct = "vizioniq" | "utm_builder";

export const SIGNUP_PRODUCT_COOKIE = "signup_product";
export const SIGNUP_PRODUCT_SECONDS = 60 * 60;

export const UTM_BUILDER_SIGN_UP = "/sign-up?product=utm_builder";

// Only the two known values are ever reported, whatever an address, a cookie or the metadata says.
export function signupProduct(...values: unknown[]): SignupProduct {
  for (const v of values) if (v === "utm_builder" || v === "vizioniq") return v;
  return "vizioniq";
}

import { describe, expect, it } from "vitest";
import { atLeast, canSeeClient, coversClients, parseMemberRole } from "@/lib/roles";

describe("roles", () => {
  it("orders roles", () => {
    expect(atLeast("owner", "admin")).toBe(true);
    expect(atLeast("admin", "analyst")).toBe(true);
    expect(atLeast("analyst", "admin")).toBe(false);
    expect(atLeast("viewer", "analyst")).toBe(false);
    expect(atLeast("viewer", "viewer")).toBe(true);
  });

  it("parses member roles", () => {
    expect(parseMemberRole("analyst")).toBe("analyst");
    expect(parseMemberRole("owner")).toBeNull();
    expect(parseMemberRole(undefined)).toBeNull();
  });

  it("limits clients", () => {
    expect(canSeeClient(null, "acme")).toBe(true);
    expect(canSeeClient(["acme"], "acme")).toBe(true);
    expect(canSeeClient(["acme"], "other")).toBe(false);
  });

  it("lets a limited admin manage access only within their own clients", () => {
    // Access to every client covers anything.
    expect(coversClients(null, null)).toBe(true);
    expect(coversClients(null, ["acme"])).toBe(true);
    // A limited admin can't give or touch "all clients".
    expect(coversClients(["acme"], null)).toBe(false);
    // Lists must sit inside their own.
    expect(coversClients(["acme", "beta"], ["acme"])).toBe(true);
    expect(coversClients(["acme"], ["acme", "beta"])).toBe(false);
    expect(coversClients(["acme"], [])).toBe(true);
  });
});

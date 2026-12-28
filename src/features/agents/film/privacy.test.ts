import { describe, expect, it } from "vitest";
import { isPrivateFile, redact } from "./privacy";

describe("isPrivateFile", () => {
  it.each(["/p/.env", "/p/.env.local", "C:\\p\\server.key", "/p/id_ed25519", "/p/prod.tfvars"])("hides %s", (path) =>
    expect(isPrivateFile(path)).toBe(true),
  );
  it.each(["/p/.env.example", "/p/keyboard.ts", "/p/environment.ts"])("shows %s", (path) =>
    expect(isPrivateFile(path)).toBe(false),
  );
});

describe("redact", () => {
  it.each([
    [`const key = "${"sk-"}abcdefghijklmnop1234"`, 'const key = "••••••••"'],
    ['password: "hunter22"', 'password: "••••••••"'],
    ["postgres://admin:hunter22@db/x", "postgres://admin:••••••••@db/x"],
    ["/Users/leela/shop/a.ts", "/Users/…/shop/a.ts"],
    ["C:\\Users\\leela\\shop", "C:\\Users\\…\\shop"],
  ])("masks %s", (text, masked) => expect(redact(text)).toBe(masked));

  it("leaves ordinary code alone", () => {
    const code = 'const token = readToken(source); const label = "Password";';
    expect(redact(code)).toBe(code);
  });
});

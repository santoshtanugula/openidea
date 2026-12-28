import { expect, stubDesktop, test } from "./fixtures";

const root = "/dev/acme-api";
const files: Record<string, string> = {
  "src/pay.ts":
    'import { bank } from "./bank";\n\n// moved down since the tour was written\nexport const pay = (total: number) => bank.charge(total);\n',
  ".tours/basics.tour": JSON.stringify({
    title: "Basics",
    steps: [
      { title: "Welcome", description: "Two stops." },
      {
        title: "Where money moves",
        file: "src/pay.ts",
        line: 2,
        pattern: "^export const pay",
        description: "Test **this**.",
      },
    ],
  }),
};

test("a tour saved in the project is taken from the keyboard, with its note below the line it is about", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await page.evaluate(
    async ({ root, files }) => {
      const backendPath = "/src/editor/core/backend.ts";
      const actionsPath = "/src/platform/actions.ts";
      const { docBackend } = await import(/* @vite-ignore */ backendPath);
      docBackend().files.set(`${root}/src/pay.ts`, files["src/pay.ts"]);
      const h = window.__ipc.handlers;
      const text = ({ path }: Record<string, unknown>) => files[String(path).slice(root.length + 1)]!;
      h.fs_probe = (args) => ({ binary: false, size: text(args).length, tooLarge: false });
      h.fs_read_text = text;
      h.fs_read_dir = ({ path }) => {
        if (path !== `${root}/.tours`) throw new Error("not found");
        return [{ name: "basics.tour", path: `${path}/basics.tour`, kind: "file" }];
      };
      const { executeAction } = await import(/* @vite-ignore */ actionsPath);
      await executeAction("tour.show");
    },
    { root, files },
  );

  await page.getByRole("listbox", { name: "Tours of this project" }).getByText("Basics").dblclick();
  const welcome = page.getByRole("region", { name: "Tour stop 1: Welcome" });
  await expect(welcome).toContainText("Two stops.");
  await welcome.getByRole("button", { name: "Next Stop" }).focus();
  await page.keyboard.press("Enter");

  const note = page.locator(".cm-content").getByRole("region", { name: "Tour stop 2: Where money moves" });
  await expect(note).toContainText("Test this.");
  await expect(page.locator(".cm-tour-line")).toHaveText(/^export const pay/);
  await expect(note.getByRole("button", { name: "Finish" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(note).toBeHidden();
  await expect(page.locator(".cm-tour-line")).toHaveCount(0);
});

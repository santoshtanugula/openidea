/** Code tours: a guided walk through a project, stop by stop, made by the user's agent or by a teammate. */
import { registerActions } from "@/platform/actions";
import { registerToolWindow, toolWindowService } from "@/workbench/contributions";
import { lazyComponent } from "@/ui";

const WINDOW = "tour";
const store = () => import("./store");

export function activate(): () => void {
  let leave: (() => void) | undefined;
  let active = true;
  const disposers = [
    registerToolWindow({
      id: WINDOW,
      title: "Code Tour",
      icon: "toolwindow-tour",
      anchor: "left",
      order: 60,
      stripe: "onUse",
      component: lazyComponent(async () => {
        const [{ TourView }, { followProject }] = await Promise.all([import("./TourView"), store()]);
        if (active) leave ??= followProject();
        return TourView;
      }),
    }),
    registerActions([
      {
        id: "tour.show",
        title: "Take a Code Tour",
        description: "Walks through the project stop by stop: a tour saved with the code, or one your agent makes.",
        category: "Tools",
        icon: "toolwindow-tour",
        when: "projectOpen",
        keywords: ["onboarding", "new project", "explain", "walkthrough", "guide", "codetour", "learn"],
        run: () => toolWindowService().show(WINDOW, true),
      },
      ...(
        [
          ["tour.next", "Next Tour Stop", 1],
          ["tour.previous", "Previous Tour Stop", -1],
        ] as const
      ).map(([id, title, by]) => ({
        id,
        title,
        category: "Tools",
        when: "projectOpen",
        run: async () => (await store()).step(by),
      })),
      {
        id: "tour.end",
        title: "End Tour",
        category: "Tools",
        when: "projectOpen",
        run: async () => (await store()).endTour(),
      },
    ]),
  ];
  return () => {
    active = false;
    leave?.();
    disposers.reverse().forEach((d) => d());
  };
}

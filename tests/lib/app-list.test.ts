import { describe, expect, it } from "vitest";
import { arrangeApps } from "@/lib/app-list";

const app = (name: string, selfDeploy = false) => ({ name, selfDeploy });
const many = (n: number) => Array.from({ length: n }, (_, i) => app(`App ${i + 1}`));

describe("arrangeApps", () => {
  it("puts the self-deploying app first and keeps the rest in order", () => {
    const { visible } = arrangeApps([app("B"), app("Shipyard", true), app("A")], "");
    expect(visible.map((a) => a.name)).toEqual(["Shipyard", "B", "A"]);
  });

  it("shows the search only above 10 apps", () => {
    expect(arrangeApps(many(10), "").showSearch).toBe(false);
    expect(arrangeApps(many(11), "").showSearch).toBe(true);
  });

  it("filters by name, ignoring case, only when the search is shown", () => {
    const apps = [...many(10), app("Dream Car")];
    expect(arrangeApps(apps, " dream ").visible.map((a) => a.name)).toEqual(["Dream Car"]);
    expect(arrangeApps(many(3), "zzz").visible).toHaveLength(3);
  });

  it("keeps Shipyard first in filtered results", () => {
    const apps = [...many(10), app("Shipyard", true), app("App Z")];
    expect(arrangeApps(apps, "app z").visible.map((a) => a.name)).toEqual(["App Z"]);
    expect(arrangeApps(apps, "").visible[0].name).toBe("Shipyard");
  });
});

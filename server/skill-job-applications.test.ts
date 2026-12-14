import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadBundledSkills, selectBundledSkills } from "./skill-library.ts";
// @ts-expect-error the skill's script is plain JavaScript run by the bot with node
import { scan } from "../skills/job-applications/scan.mjs";

const posting = (id: string, title: string, location: string, description: string) => ({
  id, title, location, descriptionPlain: description, publishedAt: "2026-12-01",
  applyUrl: `https://jobs.ashbyhq.com/acme/${id}1111111-1111-1111-1111-111111111111`,
});

describe("job-applications skill", () => {
  const skills = loadBundledSkills(join(process.cwd(), "skills"));
  const ids = (text: string) => selectBundledSkills(text, [], skills).map((skill) => skill.manifest.id);

  it("mounts for job hunting, and stays out of other work", () => {
    for (const text of ["find me jobs in Sydney", "help me apply for this role", "check the job boards every morning", "write a cover letter"]) {
      expect(ids(text), text).toContain("job-applications");
    }
    for (const text of ["run the background jobs again", "apply the patch", "summarize my inbox"]) {
      expect(ids(text), text).not.toContain("job-applications");
    }
  });

  it("ranks junior roles, leaves out senior ones and roles already in the tracker", async () => {
    const board = { jobs: [
      posting("a", "Graduate Software Engineer", "Sydney", "Python and React."),
      posting("b", "Senior Data Engineer", "Sydney", "Python."),
      posting("c", "Data Analyst", "Melbourne", "SQL. Applications close 30 June."),
    ] };
    const fetcher = async () => ({ ok: true, json: async () => board });
    const config = { maxRoles: 3, boards: [{ company: "Acme", type: "ashby", slug: "acme" }], evidence: [{ name: "Thesis", fact: "Built a Python tool", keywords: ["python"] }] };
    const state = { seen: {}, dismissed: [] };
    const result = await scan(config, "/tmp", state, "2026-12-14", fetcher);
    expect(result.roles.map((role: { title: string }) => role.title)).toEqual(["Graduate Software Engineer", "Data Analyst"]);
    expect(result.roles[1].requirements).toEqual(["SQL. Applications close 30 June."]);

    const dismissed = await scan(config, "/tmp", { ...state, dismissed: [result.roles[0].key] }, "2026-12-15", fetcher);
    expect(dismissed.roles.map((role: { title: string }) => role.title)).toEqual(["Data Analyst"]);
  });
});

/**
 * stadeum/canvas on a strut server, the way it runs on a box: installed from
 * this directory (`file:`) into a strut started in this process from a
 * checkout of stakwork/strut's main (`STRUT_DIR`, default `../strut`, with
 * its install), on a LadybugDB file. Then driven as its users drive it: the
 * Canvas Planning job through the `canvas` workflow (read, write, brainstorm),
 * a person through the app's `ops` workflow (choose, remove, restore), and
 * the app's page through its grants. No model runs: the job agent's decisions
 * are written here as the plans and drafts it would send.
 *
 *   STRUT_DIR=../strut npm test
 *
 * On Neo4j, as a Stadeum box runs it, against a throwaway server:
 *
 *   CANVAS_TEST_NEO4J_URI=bolt://localhost:7689 CANVAS_TEST_NEO4J_PASSWORD=… STRUT_DIR=../strut npm test
 *
 * It writes into the server's default namespace, so give it an empty one.
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const STRUT = resolve(process.env["STRUT_DIR"] ?? "../strut");
for (const k of ["GITHUB_TOKEN", "GH_TOKEN"]) delete process.env[k];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const from = async <T = any>(path: string): Promise<T> => (await import(pathToFileURL(join(STRUT, "src", path)).href)) as T;

const HERE = resolve(".");
const APP = "stadeum/canvas/canvas";
const CANVAS = "stadeum/canvas/canvas";
const OPS = "stadeum/canvas/ops";
const IMPLEMENT = "stadeum/canvas/implement";
const JOB = "job-canvas-test";

describe("stadeum/canvas", () => {
  let root = "";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let strut: any, tools: any, store: any;
  let appIdentity: (name: string, version: string) => string;
  let STEP_RUN = "";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let graph: any;
  let appVersion = "";
  /** What GET /packages says a call on the box records onto. */
  let calls: unknown;

  /** A run of one of the package's workflows, as a person. Its output, or it throws with the run's error. */
  const run = async (workflow: string, input: Record<string, unknown>, actor = "ada") => {
    const r = await strut.run(workflow, input, { actor, principal: actor });
    if (r.status !== "success") throw new Error(String(r.error?.message ?? JSON.stringify(r.error)));
    return r.output.result ?? r.output;
  };
  const canvas = (input: Record<string, unknown>) => run(CANVAS, { job: JOB, ...input }, "ada");
  const ops = (input: Record<string, unknown>) => run(OPS, input, "ada");
  /** A call from the app's page, as its viewer. */
  const page = async (type: string, config: Record<string, unknown>) => {
    const t = tools.buildAppTools({ apps: strut.apps, registry: strut.getRegistry(), services: strut.services, actor: "ada", admin: false, runStepDeps: { store, workspace: strut.workspace } });
    return t[STEP_RUN].execute({ type, config, app: appIdentity(APP, appVersion) }, { toolCallId: "t", messages: [] }) as Promise<{ error?: string; result?: any }>;
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const find = async (type: string): Promise<any[]> => (await page("graph/find", { node_type: type, where: { removed_at: null }, limit: 500 })).result?.nodes ?? [];
  /** A run launched detached, followed to its end: its events. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ended = async (workflow: string, runId: string): Promise<any[]> => {
    for (let i = 0; i < 300; i++) {
      if (await store.getRunSummary(workflow, runId)) return store.getRunEvents(workflow, runId);
      await new Promise((ok) => setTimeout(ok, 100));
    }
    throw new Error(`run ${runId} of ${workflow} did not end`);
  };
  /** A step run over HTTP with the deployment key, as the voice service calls it for the person recording. Its output, or it throws with the step's error. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const server = async (type: string, config: Record<string, unknown>, actor = "ada"): Promise<any> => {
    const key = `key-${randomBytes(8).toString("hex")}`;
    process.env["STRUT_API_KEY"] = key;
    try {
      const res = await strut.app.request(`/steps/${encodeURIComponent(type)}/run`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}`, "x-strut-actor": actor },
        body: JSON.stringify({ config }),
      });
      const body = await res.json();
      if (res.status !== 200 || body.error || body.status === "error") throw new Error(String(body.error?.message ?? body.error ?? JSON.stringify(body)));
      return body.output ?? body;
    } finally {
      delete process.env["STRUT_API_KEY"];
    }
  };

  before(async () => {
    delete process.env["STRUT_API_KEY"];
    root = await mkdtemp(join(tmpdir(), "strut-canvas-test-"));
    store = new (await from("store.ts")).MemoryRunStore();
    const { createStrut } = await from("createStrut.ts");
    const { openGraphBackend } = await from("graph/backend.ts");
    const { PRIVATE_NAMESPACE } = await from("graph/ladybug/namespaces.ts");
    const { GraphWorkspaceStore } = await from("graph/workspace-store.ts");
    const { kitForTests } = await from("test-util/app-kit.ts");
    tools = await from("apps/tools.ts");
    STEP_RUN = tools.STEP_RUN_TOOL;
    appIdentity = (await from("auth.ts")).appIdentity;
    // A LadybugDB file, or a throwaway Neo4j when CANVAS_TEST_NEO4J_URI names one (empty it first: the suite writes into it).
    const neo4j = process.env["CANVAS_TEST_NEO4J_URI"];
    graph = neo4j
      ? await openGraphBackend({ kind: "neo4j", uri: neo4j, user: "neo4j", password: process.env["CANVAS_TEST_NEO4J_PASSWORD"] ?? "", namespace: "default" }, { embeddings: false })
      : await openGraphBackend({ kind: "ladybug", path: join(root, "graph.lbug"), namespace: PRIVATE_NAMESPACE }, { embeddings: false });
    strut = await createStrut({
      workspace: new GraphWorkspaceStore(graph, { materializeDir: join(root, "steps"), appsDir: join(root, "apps") }),
      dataDir: root,
      store,
      kit: await kitForTests(),
      serveUi: false,
      enableChat: false,
      autoResume: false,
      // The app grants these (including system workflow prd-choice-points) and compiles in strut/jamie's chat (which imports strut/views).
      orchestrator: true,
      builder: true,
      browserWorkflows: false,
      privacyWorkflows: false,
      mediaWorkflows: false,
      // Strut's own pages, `Job` among them, which Canvas Planning goes under.
      concepts: { personal: false, claims: false },
      stt: false,
      earnings: false,
      staff: false,
      worker: false,
      git: { local: false },
    });
    // Installed by a person, as a box's admin does: the key, and their actor.
    const key = `key-${randomBytes(8).toString("hex")}`;
    process.env["STRUT_API_KEY"] = key;
    try {
      const res = await strut.app.request("/packages/install", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}`, "x-strut-actor": "root" },
        body: JSON.stringify({ ref: `file:${HERE}` }),
      });
      const body = await res.json();
      assert.equal(res.status, 201, JSON.stringify(body));
      assert.deepEqual(body.warnings, []);
      const listed = await strut.app.request("/packages", { headers: { authorization: `Bearer ${key}`, "x-strut-actor": "root" } });
      calls = ((await listed.json()) as { packages: { package: string; calls?: unknown }[] }).packages.find((p) => p.package === "stadeum/canvas")?.calls;
    } finally {
      delete process.env["STRUT_API_KEY"];
    }
    appVersion = (await strut.apps.manifestOf(APP)).version;
  });
  after(async () => {
    await strut?.close?.().catch(() => {});
    await graph?.close?.().catch(() => {});
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });

  // Filled in as the plan is written, read by the tests after.
  const ids: Record<string, string> = {};

  it("installs its app, built against this strut's kit, and its pages under Job", async () => {
    assert.match(appVersion, /^v\d+$/);
    // A recorded group call is a Call Canvas job, shown in the call as the canvas.
    assert.deepEqual(calls, { kind: "Call Canvas", app: APP });
    const found = await run("stadeum/canvas/canvas", { mode: "read" });
    assert.equal(found.level, "top");
  });

  it("writes a plan the job decided: an initiative, its why, its road", async () => {
    const out = await canvas({
      prompt: "Plan self-serve onboarding",
      plan: {
        new_initiative: { name: "Self-serve onboarding" },
        brief: { title: "Teams set up alone", text: "New teams wait days for a person to set them up." },
        stories: [{ text: "As a new admin I set up my workspace alone", requirements: ["Setup takes under ten minutes", "No call with us is needed"] }],
        milestones: ["Guided setup", "Invites"],
        features: [{ milestone: "Guided setup", name: "Setup checklist", satisfies: ["Setup takes under ten minutes"] }],
      },
    });
    assert.equal(out.action, "write", JSON.stringify(out));
    ids["initiative"] = out.initiative_ref;
    const read = await canvas({ mode: "read", about: ids["initiative"] });
    const ini = read.initiative;
    assert.equal(ini.node.name, "Self-serve onboarding");
    assert.equal(ini.node.status, "planned");
    assert.equal(ini.briefs.length, 1);
    assert.equal(ini.stories[0].requirements.length, 2);
    assert.deepEqual(ini.milestones.map((m: { name: string; sequence: number }) => [m.name, m.sequence]), [["Guided setup", 1], ["Invites", 2]]);
    const f = ini.milestones[0].features[0];
    assert.equal(f.name, "Setup checklist");
    assert.equal(f.status, "planned");
    assert.equal(f.satisfies.length, 1);
    ids["milestone"] = ini.milestones[0].ref_id;
    ids["invites"] = ini.milestones[1].ref_id;
    ids["feature"] = f.ref_id;
    ids["req"] = read.requirements.find((r: { text: string }) => r.text === "Setup takes under ten minutes").ref_id;
    ids["req2"] = read.requirements.find((r: { text: string }) => r.text === "No call with us is needed").ref_id;
    // The app reads the same plan with its own grants.
    assert.deepEqual((await find("Initiative")).map((n) => n.name ?? n.properties?.name), ["Self-serve onboarding"]);
  });

  it("refuses a second initiative of the same name, and takes statuses as people say them", async () => {
    await assert.rejects(canvas({ plan: { new_initiative: { name: "self-serve  Onboarding" } } }), /DUPLICATE_INITIATIVE/);
    await assert.rejects(ops({ op: "add", kind: "initiative", text: "Self-serve onboarding" }), /already an initiative named/);
    await canvas({ about: ids["initiative"], plan: { edits: [{ ref_id: ids["milestone"], field: "status", value: "in progress" }] } });
    const st = await ops({ op: "set_status", ref_id: ids["feature"], value: "done" });
    assert.equal(st.status, "done");
    await ops({ op: "set_status", ref_id: ids["feature"], value: "BLOCKED", reason: "waiting on design" });
    const read = await canvas({ mode: "read", about: ids["feature"] });
    const m = read.initiative.milestones[0];
    assert.equal(m.status, "active");
    assert.equal(m.features[0].status, "done");
    assert.equal(m.features[0].blocked, true);
    await assert.rejects(ops({ op: "set_status", ref_id: ids["feature"], value: "someday" }), /is not a status/);
  });

  it("writes a brainstorm draft about a card, refusing a broken one whole", async () => {
    const effects = (score: number) => [{ name: "Faster start", description: "Teams start the same day.", score, requirement: ids["req"] }];
    const ratings = { fast: 0.5, good: 0.2, cheap: -0.1 };
    // Two recommended options under one question: refused, nothing written.
    await assert.rejects(
      canvas({
        about: ids["milestone"],
        prompt: "How should guided setup work?",
        brainstorm: {
          actions: [
            { op: "add", tmp: "q1", parent: null, kind: "question", text: "How is setup guided?", made_by: "model", criteria: "speed, effort", reversibility: "two_way" },
            { op: "add", tmp: "o1", parent: "q1", kind: "option", text: "A checklist", made_by: "model", makes: ["Checklist"], effects: effects(0.6), ratings, recommended: true },
            { op: "add", tmp: "o2", parent: "q1", kind: "option", text: "A wizard", made_by: "model", makes: ["Wizard"], effects: effects(0.4), ratings, recommended: true },
          ],
        },
      }),
      /refused and nothing was written.*recommended options/,
    );
    assert.equal((await find("Question")).length, 0);

    const out = await canvas({
      about: ids["milestone"],
      prompt: "How should guided setup work? Maybe just a video",
      brainstorm: {
        actions: [
          { op: "add", tmp: "q1", parent: null, kind: "question", text: "How is setup guided?", made_by: "model", criteria: "speed, effort", reversibility: "two_way" },
          { op: "add", tmp: "o1", parent: "q1", kind: "option", text: "A checklist", made_by: "model", makes: ["Checklist"], effects: effects(0.6), ratings, recommended: true },
          { op: "add", tmp: "o2", parent: "q1", kind: "option", text: "Just a video", made_by: "user", quote: "just a video", makes: [], effects: effects(-0.3), ratings },
        ],
      },
    });
    assert.equal(out.action, "brainstorm", JSON.stringify(out));
    ids["question"] = out.root;
    assert.match(out.outline, /How is setup guided\?/);
    assert.match(out.outline, /A\. A checklist \[model, open, recommended\]/);
    // The app's side panel.
    const tree = await page("stadeum/canvas/brainstorm-tree", { root: ids["question"] });
    assert.equal(tree.error, undefined, tree.error);
    const [q, a, b] = tree.result.nodes;
    assert.equal(q.kind, "question");
    assert.equal(a.label, "A");
    assert.equal(a.recommended, true);
    assert.deepEqual(a.ratings, { fast: 0.5, good: 0.2, cheap: -0.1 });
    assert.deepEqual(a.effects.map((e: { direction: string; score: number }) => [e.direction, e.score]), [["pro", 0.6]]);
    assert.equal(b.made_by, "user");
    assert.deepEqual(b.effects.map((e: { direction: string }) => e.direction), ["con"]);
    ids["optionA"] = a.ref_id;
    // A later turn reads the tree it continues.
    const again = await canvas({ mode: "read", about: ids["question"] });
    assert.equal(again.root, ids["question"]);
    assert.equal(again.brainstorms.length, 1);
  });

  it("lets a person add an option, choose one, and take it back", async () => {
    const added = await ops({ op: "add_option", parent: ids["question"], text: "Pair with a teammate" });
    assert.equal(added.root, ids["question"]);
    await ops({ op: "choose", ref_id: ids["optionA"] });
    let t = (await page("stadeum/canvas/brainstorm-tree", { root: ids["question"] })).result;
    assert.equal(t.state, "decided");
    assert.equal(t.nodes.find((n: { ref_id: string }) => n.ref_id === ids["optionA"]).state, "chosen");
    assert.equal(t.nodes.find((n: { ref_id: string }) => n.ref_id === added.ref_id).made_by, "user");
    await ops({ op: "unchoose", ref_id: ids["optionA"] });
    t = (await page("stadeum/canvas/brainstorm-tree", { root: ids["question"] })).result;
    assert.equal(t.state, "open");
    await assert.rejects(ops({ op: "choose", ref_id: ids["question"] }), /only an option is chosen/);
  });

  it("records a choice a person said aloud on a call, and only then", async () => {
    const effects = [{ name: "Quick", description: "Done in a day.", score: 0.5, requirement: ids["req"] }];
    const ratings = { fast: 0.5, good: 0.1, cheap: 0.3 };
    const call = [
      "[14:02] Cleo: what about a short tour instead?",
      "[14:03] Jamie: I can put a tour on the canvas.",
      "[14:03] Ben: we're agreed, the tour it is. Jamie, put that down",
    ].join("\n");
    const draft = (speaker: string, quote: string) => ({
      actions: [
        { op: "add", tmp: "t", parent: ids["question"], kind: "option", text: "A short tour", made_by: "user", quote: "a short tour", speaker: "Cleo", makes: [], effects, ratings },
        { op: "choose", option: "t", speaker, quote },
      ],
    });
    // Words that are not that speaker's, Jamie's own, or a chat with no speakers: refused whole.
    await assert.rejects(canvas({ about: ids["question"], prompt: call, brainstorm: draft("Cleo", "the tour it is") }), /not on a line of Cleo's/);
    await assert.rejects(canvas({ about: ids["question"], prompt: "we're agreed, the tour it is", brainstorm: draft("ada", "the tour it is") }), /not on a line of ada's/);
    assert.equal((await find("Option")).filter((o) => o.properties.text === "A short tour").length, 0);

    const out = await canvas({ about: ids["question"], prompt: call, brainstorm: draft("Ben", "we're agreed, the tour it is") });
    assert.equal(out.action, "brainstorm", JSON.stringify(out));
    assert.match(out.outline, /A short tour \[user, chosen, Cleo\].*\(chosen by Ben: "we're agreed, the tour it is"\)/);
    let t = (await page("stadeum/canvas/brainstorm-tree", { root: ids["question"] })).result;
    assert.equal(t.state, "decided");
    const tour = t.nodes.find((n: { text: string }) => n.text === "A short tour");
    assert.equal(tour.state, "chosen");

    // Decided: a second choice waits for a person to take the first back.
    await assert.rejects(
      canvas({ about: ids["question"], prompt: call, brainstorm: { actions: [{ op: "choose", option: ids["optionA"], speaker: "Ben", quote: "the tour it is" }] } }),
      /already has a chosen option/,
    );
    await ops({ op: "unchoose", ref_id: tour.ref_id });
    t = (await page("stadeum/canvas/brainstorm-tree", { root: ids["question"] })).result;
    assert.equal(t.state, "open");
    // Taken back, the words go with it.
    const read = await canvas({ mode: "read", about: ids["question"] });
    assert.match(read.outline, /A short tour \[user, open, Cleo\]/);
    assert.doesNotMatch(read.outline, /chosen by/);
  });

  it("removes a card with everything under it, and puts it back", async () => {
    const r = await ops({ op: "remove", ref_id: ids["invites"] });
    assert.equal(r.removed.length, 1);
    let read = await canvas({ mode: "read", about: ids["initiative"] });
    assert.deepEqual(read.initiative.milestones.map((m: { name: string }) => m.name), ["Guided setup"]);
    assert.equal((await find("Milestone")).length, 1);
    await ops({ op: "restore", ref_id: ids["invites"] });
    read = await canvas({ mode: "read", about: ids["initiative"] });
    assert.deepEqual(read.initiative.milestones.map((m: { name: string }) => m.name), ["Guided setup", "Invites"]);
    // A milestone takes its features and the brainstorm about it along, and brings them back.
    const m = await ops({ op: "remove", ref_id: ids["milestone"] });
    assert.deepEqual(new Set(m.removed.map((x: { node_type: string }) => x.node_type)), new Set(["Milestone", "Feature", "Question", "Option", "Effect"]));
    assert.equal((await find("Question")).length, 0);
    await ops({ op: "restore", ref_id: ids["milestone"] });
    assert.equal((await find("Question")).length, 1);
    assert.equal((await find("Feature")).length, 1);
  });

  it("implements a feature only once it has an architecture, and keeps its work from being removed", async () => {
    await assert.rejects(run(IMPLEMENT, { feature: ids["feature"], dry_run: true }), /has no architecture yet/);
    await canvas({ about: ids["feature"], plan: { architectures: [{ feature: ids["feature"], name: "A checklist page over the setup steps", summary: "One page, each step a row." }] } });
    const dry = await run(IMPLEMENT, { feature: ids["feature"], dry_run: true });
    assert.match(dry.title, /^Implement: Setup checklist \[/);
    // Code in a repository unless the architecture says otherwise: a Code Change job.
    assert.deepEqual([dry.builds_in, dry.workflow, dry.repos], ["repo", "job", []]);
    // The planning job says where it is built; the person may switch at Implement.
    await canvas({ about: ids["feature"], plan: { architectures: [{ feature: ids["feature"], name: "A checklist page over the setup steps", builds_in: "repo", repos: ["https://example.com/team/app"] }] } });
    const inRepo = await run(IMPLEMENT, { feature: ids["feature"], dry_run: true });
    assert.deepEqual([inRepo.workflow, inRepo.repos], ["job", ["https://example.com/team/app"]]);
    const here = await run(IMPLEMENT, { feature: ids["feature"], dry_run: true, builds_in: "strut" });
    assert.deepEqual([here.builds_in, here.workflow, here.repos], ["strut", "builder", []]);
    const arch = (await canvas({ mode: "read", about: ids["feature"] })).initiative.milestones[0].features[0].architecture[0];
    await ops({ op: "edit", ref_id: arch.ref_id, field: "builds_in", value: "workflow" });
    assert.equal((await run(IMPLEMENT, { feature: ids["feature"], dry_run: true })).workflow, "builder");
    await assert.rejects(ops({ op: "edit", ref_id: arch.ref_id, field: "builds_in", value: "somewhere" }), /builds_in is repo .* or strut/);
    await assert.rejects(canvas({ about: ids["feature"], plan: { architectures: [{ feature: ids["feature"], name: "x", builds_in: "strut", repos: ["https://example.com/a/b"] }] } }), /has no repos/);
    // A job linked to the feature (as `implement` links it) is work: the feature, and what it is under, cannot be removed.
    const built = await strut.run(CANVAS, { mode: "read" }, { actor: "ada", principal: "ada", job: "job-build-1", title: "Implement: Setup checklist" });
    assert.equal(built.status, "success", JSON.stringify(built.error));
    await strut.workspace.publishWorkflowByContent("test/record", `steps:\n  - id: s\n    type: about/link\n    config: ${JSON.stringify({ node: ids["feature"], job: "job-build-1" })}\n`);
    const rec = await strut.run("test/record", {}, { actor: "ada", principal: "ada" });
    assert.equal(rec.status, "success", JSON.stringify(rec.error));
    await assert.rejects(ops({ op: "remove", ref_id: ids["feature"] }), /work_started/);
    await assert.rejects(ops({ op: "remove", ref_id: ids["req"] }), /work_started/);
    await assert.rejects(canvas({ about: ids["initiative"], plan: { deletes: [ids["milestone"]] } }), /work_started/);
    // A requirement no feature satisfies is not work.
    const r = await ops({ op: "remove", ref_id: ids["req2"] });
    assert.equal(r.removed.length, 1);
  });

  it("enforces DEPENDS_ON PR sequencing, supports stacked-PR mode, and surfaces open repo PRs", async () => {
    const repo = "https://example.com/team/core";
    const init = await canvas({
      plan: {
        new_initiative: { name: "PR sequencing test" },
        brief: { title: "Why", text: "Sequence conflicting PRs cleanly." },
        stories: [{ text: "As a dev I want conflict-free PRs", requirements: ["Gate dependent PRs until prerequisites merge or stack"] }],
        milestones: ["M1"],
        features: [
          { milestone: "M1", name: "Prereq A", satisfies: ["Gate dependent PRs until prerequisites merge or stack"] },
          { milestone: "M1", name: "Prereq B", satisfies: ["Gate dependent PRs until prerequisites merge or stack"], depends_on: ["Prereq A"] },
          { milestone: "M1", name: "Dependent C", satisfies: ["Gate dependent PRs until prerequisites merge or stack"], depends_on: ["Prereq A", "Prereq B"] },
          { milestone: "M1", name: "Sibling D", satisfies: ["Gate dependent PRs until prerequisites merge or stack"] },
          { milestone: "M1", name: "Done Prereq", satisfies: ["Gate dependent PRs until prerequisites merge or stack"] },
          { milestone: "M1", name: "After Done", satisfies: ["Gate dependent PRs until prerequisites merge or stack"], depends_on: ["Done Prereq"] },
        ],
        architectures: [
          { feature: "Prereq A", name: "Core schema", builds_in: "repo", repos: [repo] },
          { feature: "Prereq B", name: "Queue layer", builds_in: "repo", repos: [repo] },
          { feature: "Dependent C", name: "CLI wiring", builds_in: "repo", repos: [repo] },
          { feature: "Sibling D", name: "Docs update", builds_in: "repo", repos: [repo] },
          { feature: "Done Prereq", name: "Base helper", builds_in: "repo", repos: [repo] },
          { feature: "After Done", name: "Helper consumer", builds_in: "repo", repos: [repo] },
        ],
      },
    });
    const byName = (name: string) => {
      const hit = init.written.find((w: { node_type: string; name: string }) => w.node_type === "Feature" && w.name === name);
      assert.ok(hit, `missing feature ${name}`);
      return hit.ref_id as string;
    };
    const fA = byName("Prereq A");
    const fB = byName("Prereq B");
    const fC = byName("Dependent C");
    const fD = byName("Sibling D");
    const fDone = byName("Done Prereq");
    const fAfterDone = byName("After Done");

    // 1. Unmerged prerequisites with no open PR yet: dry_run reports blocked & !can_stack; real run refuses.
    const waitNoPr = await run(IMPLEMENT, { feature: fC, dry_run: true });
    assert.equal(waitNoPr.blocked, true);
    assert.equal(waitNoPr.sequencing.mode, "wait");
    assert.equal(waitNoPr.sequencing.can_stack, false);
    assert.match(waitNoPr.reason, /Prereq A/);
    await assert.rejects(run(IMPLEMENT, { feature: fC }), /prerequisite_unmerged/);
    await assert.rejects(run(IMPLEMENT, { feature: fC, stack: true }), /has no open PR branch yet/);

    // Helper to record a job with a PR artifact linked to a feature.
    const linkPr = async (featureRef: string, jobId: string, pr: { url: string; repo: string; number: number; state: string; head: string; base: string; title: string }) => {
      const wfName = `test/pr-${jobId}`;
      const yaml = `steps:\n  - id: out\n    type: pack\n    config:\n      text: ${JSON.stringify(pr.title)}\n      artifacts:\n        - title: ${JSON.stringify(pr.title)}\n          kind: pull_request\n          url: ${JSON.stringify(pr.url)}\n          content: ${JSON.stringify(JSON.stringify(pr))}\n`;
      await strut.workspace.publishWorkflowByContent(wfName, yaml);
      const r1 = await strut.run(wfName, {}, { actor: "ada", principal: "ada", job: jobId, title: pr.title });
      assert.equal(r1.status, "success", JSON.stringify(r1.error));
      const linkWf = `test/link-${jobId}`;
      await strut.workspace.publishWorkflowByContent(linkWf, `steps:\n  - id: s\n    type: about/link\n    config: ${JSON.stringify({ node: featureRef, job: jobId })}\n`);
      const r2 = await strut.run(linkWf, {}, { actor: "ada", principal: "ada" });
      assert.equal(r2.status, "success", JSON.stringify(r2.error));
    };

    // 2. Open PRs on A and B (B depends on A): wait mode still refuses; stack mode picks tip B's head branch.
    await linkPr(fA, "job-seq-a", {
      url: "https://example.com/team/core/pull/101",
      repo: "https://example.com/team/core",
      number: 101,
      state: "open",
      head: "feat/prereq-a",
      base: "main",
      title: "team/core#101 Core schema",
    });
    await linkPr(fB, "job-seq-b", {
      url: "https://example.com/team/core/pull/102",
      repo: "https://example.com/team/core",
      number: 102,
      state: "open",
      head: "feat/prereq-b",
      base: "feat/prereq-a",
      title: "team/core#102 Queue layer",
    });

    const waitWithPr = await run(IMPLEMENT, { feature: fC, dry_run: true });
    assert.equal(waitWithPr.blocked, true);
    assert.equal(waitWithPr.sequencing.mode, "wait");
    assert.equal(waitWithPr.sequencing.can_stack, true);
    assert.match(waitWithPr.reason, /stack: true/);
    assert.match(waitWithPr.reason, /feat\/prereq-b/);
    await assert.rejects(run(IMPLEMENT, { feature: fC }), /prerequisite_unmerged/);

    const stacked = await run(IMPLEMENT, { feature: fC, stack: true, dry_run: true });
    assert.equal(stacked.blocked, false);
    assert.equal(stacked.sequencing.mode, "stack");
    assert.equal(stacked.base_branch, "feat/prereq-b");
    assert.equal(stacked.stacked_on.length, 1);
    assert.equal(stacked.stacked_on[0].head, "feat/prereq-b");
    assert.equal(stacked.stacked_on[0].pr_number, 102);
    assert.match(stacked.prompt, /Stacked PR mode \(base branch: `feat\/prereq-b`\)/);
    assert.match(stacked.prompt, /base: "feat\/prereq-b"/);
    assert.match(stacked.prompt, /retarget/i);

    // 3. Disjoint sibling D in the same repo is NOT blocked, and sees open PRs in its prompt for conflict awareness.
    const sibling = await run(IMPLEMENT, { feature: fD, dry_run: true });
    assert.equal(sibling.blocked, false);
    assert.equal(sibling.sequencing.mode, "default");
    assert.equal(sibling.base_branch, null);
    assert.ok(sibling.sequencing.open_prs.length >= 2, JSON.stringify(sibling.sequencing.open_prs));
    assert.match(sibling.prompt, /Open PRs currently active in target repo/);
    assert.match(sibling.prompt, /#101/);
    assert.match(sibling.prompt, /#102/);

    // 4. Merged/done prerequisite unblocks dependent feature cleanly onto default branch.
    await ops({ op: "edit", ref_id: fDone, field: "status", value: "done" });
    const ready = await run(IMPLEMENT, { feature: fAfterDone, dry_run: true });
    assert.equal(ready.blocked, false);
    assert.equal(ready.sequencing.mode, "default");
    assert.equal(ready.base_branch, null);

    // 5. Strut builds bypass repo PR gating.
    const strutMode = await run(IMPLEMENT, { feature: fC, builds_in: "strut", dry_run: true });
    assert.equal(strutMode.blocked, false);
    assert.equal(strutMode.sequencing.mode, "none");
  });

  it("keeps a recorded call's facts beside its transcript, lists it, and stores its summary", async () => {
    const CALL = "call-rec1";
    const SUMMARIZE = "stadeum/canvas/summarize";
    // The call's scribe job, as voice starts it: a run under the job (no model runs here).
    const started = await strut.run(CANVAS, { mode: "read" }, { actor: "ada", principal: "ada", job: CALL, title: "Call, 27 Nov 15:02" });
    assert.equal(started.status, "success");
    const t0 = Date.parse("2026-11-27T15:02:00Z");
    const at = (s: number) => new Date(t0 + s * 1000).toISOString();
    const line = (n: number, s: number, speaker: string, text: string, identity?: string) => ({ n, at: at(s), speaker, source: speaker === "Jamie" ? "jamie" : "voice", text, ...(identity ? { identity } : {}) });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const listed = async (): Promise<any> => (await page("stadeum/canvas/calls", {})).result?.calls.find((c: { job: string }) => c.job === CALL);

    const first = await server("stadeum/canvas/transcript-append", {
      job: CALL,
      lines: [line(1, 0, "Ada Park", "Let's ship the checklist first.", "box_ada"), line(2, 20, "Ben Ortiz", "Agreed. I'll write the invite emails.", "box_ben"), line(3, 30, "Jamie", "Noted.")],
    });
    assert.equal(first.count, 3);
    assert.equal(first.summarizing, undefined);
    // While it records: who spoke so far (never Jamie), not done, no summary, the job's own title.
    let c = await listed();
    assert.deepEqual(c.people, [{ name: "Ada Park", identity: "box_ada" }, { name: "Ben Ortiz", identity: "box_ben" }]);
    assert.deepEqual([c.done, c.lines, c.summary, c.title], [false, 3, undefined, "Call, 27 Nov 15:02"]);

    // The recording stops: the summary's run starts, once.
    const last = await server("stadeum/canvas/transcript-append", { job: CALL, lines: [line(4, 600, "Ada Park", "Who owns pricing?", "box_ada")], end: true });
    assert.match(String(last.summarizing), /\S/);
    const again = await server("stadeum/canvas/transcript-append", { job: CALL, lines: [], end: true });
    assert.equal(again.summarizing, undefined);
    // It read the call and got as far as the model, which this test has none of.
    const events = await ended(SUMMARIZE, last.summarizing);
    assert.ok(events.some((e) => e.type === "step.end" && e.output?.lines === 4 && e.output?.names === "Ada, Ben"), JSON.stringify(events).slice(0, 900));
    c = await listed();
    assert.deepEqual([c.done, c.lines, c.startedAt, c.endedAt, c.summary], [true, 4, at(0), at(600), undefined]);

    // What the summary's writer is given…
    const facts = await server("stadeum/canvas/call-facts", { job: CALL });
    assert.deepEqual([facts.names, facts.length, facts.lines, facts.done], ["Ada, Ben", "about 10 minutes", 4, true]);
    assert.equal(facts.text.split("\n")[0], "1 [Ada Park] Let's ship the checklist first.");
    // …and what it wrote, as the workflow's last step keeps it: checked, then shown by the list.
    await assert.rejects(server("stadeum/canvas/call-summary", { job: CALL, title: " " }), /no title/);
    await assert.rejects(server("stadeum/canvas/call-summary", { job: JOB, title: "x" }), /not a recorded call/);
    await server("stadeum/canvas/call-summary", {
      job: CALL,
      title: '"Checklist first, then invites"',
      discussed: ["- Shipping the checklist before invites", " "],
      decided: ["The checklist ships first"],
      actions: [{ who: "Ben", items: ["Write the invite emails"] }, { who: "Ada", items: [] }],
      open: ["None"],
      facts: facts.facts,
    });
    c = await listed();
    assert.equal(c.title, "Checklist first, then invites");
    assert.deepEqual(c.summary.discussed, ["Shipping the checklist before invites"]);
    assert.deepEqual(c.summary.actions, [{ who: "Ben", items: ["Write the invite emails"] }]);
    assert.deepEqual(c.summary.open, []);
    assert.deepEqual(c.people.map((p: { name: string }) => p.name), ["Ada Park", "Ben Ortiz"]);

    // The page may start a summary itself (Summarize on a call that has none).
    const launched = await page("run/launch", { workflow: SUMMARIZE, input: { job: CALL } });
    assert.match(String(launched.result?.runId), /\S/, JSON.stringify(launched));
    await ended(SUMMARIZE, launched.result.runId);
  });

  it("hands a call's action item to Jamie once, and shows each reader their own items and what was started", async () => {
    const CALL = "call-ask1";
    const HAND_OVER = "stadeum/canvas/hand-over";
    const line = (n: number, speaker: string, text: string, identity: string) => ({ n, at: new Date(Date.parse("2026-12-08T10:00:00Z") + n * 1000).toISOString(), speaker, source: "voice", text, identity });
    // The call's scribe job, as voice starts it.
    assert.equal((await strut.run(CANVAS, { mode: "read" }, { actor: "ada", principal: "ada", job: CALL, title: "Call, 8 Dec 10:00" })).status, "success");
    await server("stadeum/canvas/transcript-append", { job: CALL, lines: [line(1, "Ada Park", "I'll draft the pricing page.", "box_a1"), line(2, "Ben Ortiz", "I'll write the invites.", "box_b1")] });
    const summary = {
      job: CALL,
      title: "Pricing and invites",
      decided: ["Pricing goes out before the invites"],
      actions: [{ who: "Ada", items: ["Draft the pricing page", "Ask Peter about the budget"] }, { who: "Ben", items: ["Write the invite emails"] }],
      facts: (await server("stadeum/canvas/call-facts", { job: CALL })).facts,
    };
    await server("stadeum/canvas/call-summary", summary);
    await strut.people.setName("ada", "Ada Park", "self");
    await strut.people.setName("ben", "Ben Ortiz", "self");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const actions = async (actor = "ada"): Promise<any[]> => {
      const out = actor === "ada" ? (await page("stadeum/canvas/calls", {})).result : await server("stadeum/canvas/calls", {}, actor);
      return out.calls.find((c: { job: string }) => c.job === CALL).summary.actions;
    };

    // The reader's own items are the ones the summary names by their first name.
    let [ada, ben] = await actions();
    assert.deepEqual([ada.mine, ben.mine, ada.started, ben.started], [true, undefined, undefined, undefined]);
    [ada, ben] = await actions("ben");
    assert.deepEqual([ada.mine, ben.mine], [undefined, true]);

    // Ask Jamie: the page launches hand-over as the viewer, and the item is marked with the conversation it went to.
    const launched = await page("run/launch", { workflow: HAND_OVER, input: { job: CALL, who: "Ada", item: "Draft the pricing page", session: "canvas-mh1-abcde" } });
    assert.match(String(launched.result?.runId), /\S/, JSON.stringify(launched));
    await ended(HAND_OVER, launched.result.runId);
    [ada] = await actions();
    assert.deepEqual(Object.keys(ada.started), ["Draft the pricing page"]);
    assert.deepEqual([ada.started["Draft the pricing page"].name, ada.started["Draft the pricing page"].session], ["Ada Park", "canvas-mh1-abcde"]);
    // A second press starts nothing new: the answer is the first start.
    const hand = (item: string, session: string, actor = "ada") => run(HAND_OVER, { job: CALL, who: "Ada", item, session }, actor);
    const second = await hand("Draft the pricing page", "canvas-mh2-fghij");
    assert.deepEqual([second.session, second.already], ["canvas-mh1-abcde", true]);
    // Another reader sees that it was started and by whom, not the conversation, which is Ada's.
    [ada] = await actions("ben");
    assert.deepEqual([ada.started["Draft the pricing page"].name, ada.started["Draft the pricing page"].session], ["Ada Park", undefined]);
    assert.deepEqual(Object.keys(await hand("Draft the pricing page", "canvas-mh4-pqrst", "ben")), ["job", "who", "item", "at", "name", "already"]);

    // Only an item the summary lists, and only into a canvas conversation.
    await assert.rejects(hand("Rewrite everything", "canvas-mh3-klmno"), /lists no action item/);
    await assert.rejects(hand("Ask Peter about the budget", "../x"), /not a canvas conversation/);

    // A second summary of the call keeps what was started (it is beside the summary, not in it).
    await server("stadeum/canvas/call-summary", summary);
    [ada] = await actions();
    assert.equal(ada.started["Draft the pricing page"].session, "canvas-mh1-abcde");

    // Two people on the call share a first name: their items are nobody's own.
    await server("stadeum/canvas/transcript-append", { job: CALL, lines: [line(3, "Ben Lee", "Me too.", "box_b2")] });
    [, ben] = await actions("ben");
    assert.equal(ben.mine, undefined);
  });

  it("keeps a word corrected in a transcript in the server's vocabulary, the one dictation uses", async () => {
    // The vocabulary is strut's own (memory/lexicon, dictation/*), on a LadybugDB file and on Neo4j alike.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const heardAs = async (): Promise<any[]> => ((await page("memory/lexicon", {})).result?.entities ?? []).flatMap((e: any) => (e.heard ?? []).map((h: any) => [h.value, h.form ?? e.name]));
    assert.deepEqual(await heardAs(), []);
    // What the page's "Correct the transcript" saves: how it was heard, and how it is written.
    const saved = await page("dictation/add", { heard: "stack work", written: "Stakwork" });
    assert.equal(saved.error, undefined, JSON.stringify(saved));
    assert.deepEqual(await heardAs(), [["stack work", "Stakwork"]]);
    // Undo on the toast takes it back.
    assert.ok(saved.result.undo.length > 0);
    assert.equal((await page("dictation/undo", { undo: saved.result.undo })).error, undefined);
    assert.deepEqual(await heardAs(), []);
    // The app declares no graph type of its own for it.
    assert.doesNotMatch(await readFile(join(HERE, "apps/canvas/app.yaml"), "utf8"), /^data:|graph\/create-node/m);

    // A call's summary reads the call with the team's words put right (strut's lingo/correct: a plain replace of
    // what someone taught, no model) and is told those words. With none taught, nothing is changed and nothing told.
    const SUMMARIZE = "stadeum/canvas/summarize";
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const summarized = async (): Promise<any[]> => ended(SUMMARIZE, (await page("run/launch", { workflow: SUMMARIZE, input: { job: "call-rec1" } })).result.runId);
    const told = /The team's own words, written exactly so: /;
    await server("stadeum/canvas/transcript-append", {
      job: "call-rec1",
      lines: [{ n: 5, at: "2026-11-27T15:13:00Z", speaker: "Ada Park", identity: "box_ada", source: "voice", text: "We run it on stack work, at the stadium." }],
    });
    let facts = await server("stadeum/canvas/call-facts", { job: "call-rec1" });
    assert.deepEqual([facts.words, facts.corrected], [[], 0]);
    assert.match(facts.text, /5 \[Ada Park\] We run it on stack work, at the stadium\.$/);
    assert.doesNotMatch(JSON.stringify(await summarized()), told);

    assert.equal((await page("dictation/add", { heard: "stack work", written: "Stakwork" })).error, undefined);
    facts = await server("stadeum/canvas/call-facts", { job: "call-rec1" });
    assert.deepEqual([facts.words, facts.corrected], [["Stakwork"], 1]);
    // The taught word is put right; a word nobody taught is left as heard.
    assert.match(facts.text, /5 \[Ada Park\] We run it on Stakwork, at the stadium\.$/);
    const events = JSON.stringify(await summarized());
    assert.match(events, /The team's own words, written exactly so: Stakwork\. Where the transcript means one of them/);
    assert.match(events, /We run it on Stakwork, at the stadium\./);
    // The stored transcript is as it was heard: the page shows it with the corrections marked.
    assert.match(JSON.stringify((await page("stadeum/canvas/transcript", { job: "call-rec1" })).result.lines), /stack work/);

    // Remove, on a corrected word or in the Calls page's list: the mishearing by its id, and its word with it.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const taught = ((await page("memory/lexicon", {})).result.entities as any[]).flatMap((e) => e.heard as { ref_id: string; value: string }[]);
    assert.deepEqual(taught.map((h) => h.value), ["stack work"]);
    assert.equal((await page("dictation/remove", { ref_id: taught[0]!.ref_id })).error, undefined);
    assert.deepEqual(await heardAs(), []);
    assert.deepEqual((await server("stadeum/canvas/call-facts", { job: "call-rec1" })).words, []);
  });

  it("links what it writes from a call to the call's lines", async () => {
    // A chunk of a call as the scribe gets it: numbered lines.
    const chunk = [
      "41 [15:10] Cleo: admins should invite their whole team from a spreadsheet",
      "42 [15:11] Ben: and it has to take a few hundred rows",
      "43 [15:12] Cleo: so which format, a CSV file or a sheet link?",
      "44 [15:12] Ben: a CSV file, everyone can export one",
    ].join("\n");
    const out = await canvas({
      about: ids["initiative"],
      prompt: chunk,
      plan: {
        stories: [{
          text: "As an admin I invite my team from a spreadsheet",
          lines: [41], speaker: "Cleo", quote: "invite their whole team from a spreadsheet",
          requirements: [{ text: "Takes a few hundred rows", lines: [42], speaker: "Ben", quote: "a few hundred rows" }],
        }],
      },
    });
    assert.equal(out.action, "write", JSON.stringify(out));
    const story = (await find("UserStory")).find((n) => n.properties.text === "As an admin I invite my team from a spreadsheet");
    assert.deepEqual([story?.properties.call_job, story?.properties.call_lines, story?.properties.speaker], [JOB, "[41]", "Cleo"]);
    const req = (await find("Requirement")).find((n) => n.properties.text === "Takes a few hundred rows");
    assert.deepEqual([req?.properties.call_job, req?.properties.call_lines, req?.properties.quote], [JOB, "[42]", "a few hundred rows"]);

    const b = await canvas({
      about: ids["invites"],
      prompt: chunk,
      brainstorm: {
        actions: [
          { op: "add", tmp: "q", parent: null, kind: "question", text: "Which file does an import take?", made_by: "user", speaker: "Cleo", quote: "which format", lines: [43], criteria: "effort", reversibility: "two_way" },
          { op: "add", tmp: "o", parent: "q", kind: "option", text: "A CSV file", made_by: "user", speaker: "Ben", quote: "a CSV file", lines: [44], makes: [], effects: [{ name: "Anyone can", description: "Every tool exports one.", score: 0.5, requirement: ids["req"] }], ratings: { fast: 0.5, good: 0.3, cheap: 0.4 } },
          { op: "choose", option: "o", speaker: "Ben", quote: "a CSV file, everyone can export one", lines: [44] },
        ],
      },
    });
    assert.equal(b.action, "brainstorm", JSON.stringify(b));
    const q = (await find("Question")).find((n) => n.properties.text === "Which file does an import take?");
    assert.deepEqual([q?.properties.call_job, q?.properties.call_lines], [JOB, "[43]"]);
    const o = (await find("Option")).find((n) => n.properties.text === "A CSV file");
    assert.deepEqual(
      [o?.properties.call_job, o?.properties.call_lines, o?.properties.state, o?.properties.state_call_job, o?.properties.state_call_lines],
      [JOB, "[44]", "chosen", JOB, "[44]"],
    );
  });

  it("ships its pages", async () => {
    for (const name of ["Canvas Planning", "Brainstorm", "Brainstorm Method", "Brainstorm Framing", "Call Canvas", "Call Summary", "Canvas Upkeep"]) {
      const text = await readFile(join(HERE, "concepts", `${name}.md`), "utf8");
      assert.match(text, new RegExp(`^---\\nname: ${name}\\n`));
      assert.doesNotMatch(text, /\bHive\b|org_id|HiveInitiative|InitiativeFeature/);
    }
  });
  describe("keeps itself in step: near matches, and upkeep in passes", () => {
    const UPKEEP = "stadeum/canvas/upkeep";
    const t: Record<string, string> = {};
    /** A write as the planning job makes one. Nothing starts from it: upkeep runs in passes. */
    const quiet = async (input: Record<string, unknown>, job = JOB) => {
      const r = await strut.run(CANVAS, { job, ...input }, { actor: "ada", principal: "ada", job });
      if (r.status !== "success") throw new Error(String(r.error?.message ?? JSON.stringify(r.error)));
      return r.output.result ?? r.output;
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const node = async (ref: string): Promise<any> => (await server("graph/graph-get-batched", { ref_ids: [ref] })).nodes[0];
    /** The jobs linked to a card, as strut keeps them. */
    const jobsAbout = async (ref: string): Promise<string[]> => (await server("job/list", { about: ref })).jobs.map((j: { job: string }) => j.job);
    const reqOf = (read: { requirements: Array<{ text: string; ref_id: string }> }, text: string) => read.requirements.find((r) => r.text === text)!.ref_id;

    // A stand-in for the model: it answers the judge from the cards it is shown, as these tests script it.
    const prompts: string[] = [];
    let scripted: { same: Set<string>; built: Set<string>; failJudge?: boolean } | null = null;
    const answer = (prompt: string) => {
      // A call's summary (summarize): a title and nothing else to say.
      if (prompt.includes("<transcript>")) return { title: "Team billing", discussed: [], decided: [], actions: [], open: [] };
      // The pass's judges: every pair shown, by the ids it was given (or a judge that fails, when scripted so).
      if (scripted!.failJudge) throw new Error("the scripted judge failed");
      const isWork = prompt.includes("<work>");
      const pairs: Array<Record<string, unknown>> = [];
      let head = "";
      let kind: "job" | "chat" = "job";
      for (const line of prompt.split("\n")) {
        const h = /^## (Card|Job|Chat) (\S+?):? /.exec(line);
        if (h) {
          kind = h[1] === "Chat" ? "chat" : "job";
          head = h[2]!;
        }
        const c = isWork ? /^- \[[^\]]+\] (\S+): /.exec(line) : /^- (\S+): /.exec(line);
        if (c && head) {
          pairs.push(
            isWork
              ? { kind, id: head, ref_id: c[1], matched: scripted!.built.has(c[1]!), why: "scripted" }
              : { card: head, ref_id: c[1], same: scripted!.same.has(c[1]!), why: "scripted: the same need in other words" },
          );
        }
      }
      return { pairs };
    };
    const stub = {
      specificationVersion: "v3",
      provider: "stub",
      modelId: "stub",
      supportedUrls: {},
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      doGenerate: async (options: any) => {
        const prompt = (options.prompt as Array<{ content: unknown }>).map((m) => (typeof m.content === "string" ? m.content : (m.content as Array<{ text?: string }>).map((c) => c.text ?? "").join(""))).join("\n");
        prompts.push(prompt);
        return {
          content: [{ type: "text", text: JSON.stringify(answer(prompt)) }],
          finishReason: { unified: "stop", raw: "stop" },
          usage: { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 10, text: 10, reasoning: 0 } },
          warnings: [],
        };
      },
      doStream: async () => {
        throw new Error("not streamed");
      },
    };
    const hadKey = process.env["ANTHROPIC_API_KEY"];
    before(async () => {
      process.env["ANTHROPIC_API_KEY"] ??= "test-key";
      const { registerModelWrapper } = await from("extensions.ts");
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      registerModelWrapper((model: any) => (scripted ? stub : model));
      const out = await quiet({
        plan: {
          new_initiative: { name: "Team billing" },
          stories: [{ text: "As an owner I pay for my team in one place", requirements: ["Owners see one invoice for the whole team", "Invoices can be downloaded as PDF"] }],
          milestones: ["Billing basics"],
          features: [
            { milestone: "Billing basics", name: "Team invoice page", satisfies: ["Owners see one invoice for the whole team"] },
            { milestone: "Billing basics", name: "Card payments" },
          ],
        },
      });
      t["initiative"] = out.initiative_ref;
      const read = await canvas({ mode: "read", about: t["initiative"] });
      t["story"] = read.initiative.stories[0].ref_id;
      t["invoice"] = reqOf(read, "Owners see one invoice for the whole team");
      t["pdf"] = reqOf(read, "Invoices can be downloaded as PDF");
      t["milestone"] = read.initiative.milestones[0].ref_id;
      t["page"] = read.initiative.milestones[0].features.find((f: { name: string }) => f.name === "Team invoice page").ref_id;
      t["cards"] = read.initiative.milestones[0].features.find((f: { name: string }) => f.name === "Card payments").ref_id;
    });
    after(() => {
      scripted = null;
      if (hadKey === undefined) delete process.env["ANTHROPIC_API_KEY"];
    });

    it("scores two texts by the words they share", async () => {
      const { similarity, SIMILAR } = await import(pathToFileURL(join(HERE, "steps", "_similar.ts")).href);
      assert.equal(similarity("Owners see one invoice", "owners  SEE one Invoice."), 1);
      assert.ok(similarity("Setup takes under ten minutes", "Setting up takes less than ten minutes") < 1);
      assert.ok(similarity("Owners see one invoice for the whole team", "Owners see a single invoice for the whole team") >= SIMILAR);
      assert.ok(similarity("Invite teammates by email", "Invites go to teammates by email") >= SIMILAR);
      assert.ok(similarity("Owners see one invoice for the whole team", "Card payments") < SIMILAR);
      assert.equal(similarity("the and of", "the and of"), 0);
    });

    it("says what a write is close to, and refuses nothing", async () => {
      const out = await quiet({ about: t["initiative"], plan: { stories: [{ text: "As an owner I pay for my team in one place", requirements: ["Owners see a single invoice for the whole team"] }] } });
      assert.equal(out.action, "write", JSON.stringify(out));
      assert.equal(out.similar?.length, 1, JSON.stringify(out));
      const m = out.similar[0];
      assert.deepEqual([m.text, m.like.ref_id, m.like.text], ["Owners see a single invoice for the whole team", t["invoice"], "Owners see one invoice for the whole team"]);
      assert.ok(["strut", "jamie"].includes(m.like.by));
      assert.ok(out.text.includes(`requirement "Owners see a single invoice for the whole team" is close to "Owners see one invoice for the whole team" (${t["invoice"]}): if they are one, edit "Owners see one invoice for the whole team" and delete "Owners see a single invoice for the whole team".`), out.text);
      t["near"] = m.ref_id;
      // The same text under another story is written too (only the same story skips it): tidy finds it.
      const dup = await quiet({ about: t["initiative"], plan: { stories: [{ text: "As a finance lead I get the team's bill", requirements: ["Owners see one invoice for the whole team"] }] } });
      assert.equal(dup.similar?.[0]?.like.ref_id, t["invoice"], JSON.stringify(dup));
      t["exact"] = dup.similar[0].ref_id;
      // Nothing close: no similar, no line.
      const none = await quiet({ about: t["initiative"], plan: { milestones: ["Refunds"] } });
      assert.equal(none.similar, undefined);
      assert.doesNotMatch(none.text, /is close to/);
    });

    it("finds a near duplicate, an exact one, and none, older cards only", async () => {
      const near = await server("stadeum/canvas/tidy-candidates", { ref_id: t["near"] });
      assert.equal(near.stop, false, JSON.stringify(near));
      assert.deepEqual(near.candidates.map((c: { ref_id: string }) => c.ref_id), [t["invoice"]]);
      assert.ok(near.candidates[0].score >= 0.5 && near.candidates[0].score < 1);
      assert.match(near.cards, /Owners see one invoice for the whole team/);
      const exact = await server("stadeum/canvas/tidy-candidates", { ref_id: t["exact"] });
      assert.equal(exact.candidates[0].ref_id, t["invoice"]);
      assert.equal(exact.candidates[0].score, 1);
      // The older card of a pair has nothing older to repeat: of two cards only the newer is ever tidied.
      const older = await server("stadeum/canvas/tidy-candidates", { ref_id: t["invoice"] });
      assert.equal(older.stop, true);
      assert.match(older.reason, /no older Requirement/);
      const none = await server("stadeum/canvas/tidy-candidates", { ref_id: t["cards"] });
      assert.deepEqual([none.stop, none.candidates], [true, []]);
    });

    it("leaves a person's card alone", async () => {
      const added = await ops({ op: "add", kind: "requirement", parent: t["story"], text: "Owners see one invoice for all of the team" });
      t["person"] = added.ref_id;
      const found = await server("stadeum/canvas/tidy-candidates", { ref_id: t["person"] });
      assert.equal(found.stop, true);
      assert.match(found.reason, /written by a person/);
      const applied = await server("stadeum/canvas/tidy-apply", { card: { ref_id: t["person"] }, candidates: [{ ref_id: t["invoice"], score: 0.9 }], verdicts: [{ ref_id: t["invoice"], same: true, why: "x" }] });
      assert.equal(applied.removed, null);
      assert.match(applied.left[0].reason, /written by a person/);
      assert.equal((await node(t["person"])).properties.removed_at ?? null, null);
    });

    it("leaves a card with something under it, and removes a repeat restorably", async () => {
      // A story that repeats the first, with a requirement of its own under it.
      const out = await quiet({ about: t["initiative"], plan: { stories: [{ text: "As an owner I pay for my whole team in one place", requirements: ["Owners get receipts by email"] }] } });
      const story = out.similar.find((m: { like: { ref_id: string } }) => m.like.ref_id === t["story"]).ref_id;
      const kept = await server("stadeum/canvas/tidy-apply", { card: { ref_id: story }, candidates: [{ ref_id: t["story"], score: 0.9 }], verdicts: [{ ref_id: t["story"], same: true, why: "x" }] });
      assert.equal(kept.removed, null);
      assert.match(kept.left[0].reason, /linked to it besides its parent/);
      assert.equal((await node(story)).properties.removed_at ?? null, null);
      // A verdict about a card that was no candidate is ignored; a "not the same" changes nothing.
      const ignored = await server("stadeum/canvas/tidy-apply", { card: { ref_id: t["near"] }, candidates: [{ ref_id: t["invoice"], score: 0.8 }], verdicts: [{ ref_id: t["pdf"], same: true, why: "x" }, { ref_id: t["invoice"], same: false, why: "x" }] });
      assert.equal(ignored.removed, null);
      assert.equal((await node(t["near"])).properties.removed_at ?? null, null);
      // The model's repeat, nothing under it: removed, naming the card kept, and Restore puts it back.
      const removed = await server("stadeum/canvas/tidy-apply", { card: { ref_id: t["near"] }, candidates: [{ ref_id: t["invoice"], score: 0.8 }], verdicts: [{ ref_id: t["invoice"], same: true, why: "the same need" }] });
      assert.equal(removed.removed?.ref_id, t["near"], JSON.stringify(removed));
      assert.equal(removed.kept, t["invoice"]);
      const gone = (await node(t["near"])).properties;
      assert.ok(gone.removed_at);
      assert.match(gone.removed_reason, new RegExp(`"Owners see one invoice for the whole team" \\(${t["invoice"]}\\), which was kept`));
      await ops({ op: "restore", ref_id: t["near"] });
      assert.equal((await node(t["near"])).properties.removed_at ?? null, null);
    });

    it("checks a job's turn for features, and links a job once", async () => {
      const end = (job: string, over: Record<string, unknown> = {}) => ({ event: "job.ended", job, run: "r1", workflow: "job", status: "success", title: "Build the team invoice page", artifacts: [{ title: "stakwork/app#12 Team invoice page", kind: "pull_request", url: "https://github.com/stakwork/app/pull/12" }], ...over });
      const cand = (input: Record<string, unknown>) => server("stadeum/canvas/link-candidates", input);
      assert.match((await cand(end("job-b1", { title: "", artifacts: [] }))).reason, /no meaningful title or deliverables/);
      assert.match((await cand(end("job-b1", { title: "Fix the login colours", artifacts: [{ title: "stakwork/app#13 Login colours", kind: "pull_request" }] }))).reason, /no live Initiative, Milestone, or Feature/);
      // Failed jobs still match so link-apply can suggest blocked status.
      const failed = await cand(end("job-b1", { status: "error" }));
      assert.equal(failed.stop, false, JSON.stringify(failed));
      assert.equal(failed.state, "failed");
      assert.equal(failed.candidates[0].ref_id, t["page"]);
      const found = await cand(end("job-b1"));
      assert.equal(found.stop, false, JSON.stringify(found));
      assert.equal(found.state, "done");
      assert.equal(found.candidates[0].ref_id, t["page"]);
      assert.ok(found.candidates.length <= 6);
      // A job already linked to a card is excluded from that card's candidates.
      for (const job of ["job-b0", "job-b1"]) assert.equal((await strut.run(CANVAS, { mode: "read" }, { actor: "ada", principal: "ada", job, title: "Build the team invoice page" })).status, "success");
      await server("about/link", { node: t["page"], job: "job-b0" });
      const on = await cand(end("job-b0"));
      assert.ok(!on.candidates.some((c: { ref_id: string }) => c.ref_id === t["page"]), JSON.stringify(on));
      // Applied: only a candidate the judge said it built; twice changes nothing.
      const apply = () => server("stadeum/canvas/link-apply", { job: "job-b1", candidates: found.candidates, verdicts: [{ ref_id: t["page"], built: true, why: "x" }, { ref_id: t["pdf"], built: true, why: "not a candidate" }] });
      assert.deepEqual((await apply()).linked.map((l: { feature: string }) => l.feature), [t["page"]]);
      await apply();
      assert.deepEqual((await jobsAbout(t["page"])).sort(), ["job-b0", "job-b1"]);
      // A job no record names is no link.
      const gone = await server("stadeum/canvas/link-apply", { job: "job-not-here", candidates: found.candidates, verdicts: [{ ref_id: t["page"], built: true, why: "x" }] });
      assert.deepEqual(gone.linked, []);
    });

    it("makes no model call on a pass with nothing to do", async () => {
      scripted = { same: new Set([t["invoice"]]), built: new Set([t["page"]]) };
      const before = prompts.length;
      const later = await run(UPKEEP, { since: new Date(Date.now() + 3_600_000).toISOString() });
      assert.deepEqual([later.judged, later.merged, later.linked], [false, 0, 0], JSON.stringify(later));
      const quietCall = await run(UPKEEP, { call: "call-nothing" });
      assert.equal(quietCall.judged, false);
      assert.equal(prompts.length, before, "no model call");
      await assert.rejects(run(UPKEEP, {}), /a pass is over \{ call: call-… \} or \{ since: a time \}/);
      await assert.rejects(run(UPKEEP, { since: "yesterday-ish" }), /is not a time/);
      scripted = null;
    });

    /** The pass a summarize run started (its `upkeep` step's runId), followed to its end. */
    const passOf = async (summarizeRun: string) => {
      const events = await ended("stadeum/canvas/summarize", summarizeRun);
      const done = events.find((e) => e.type === "run.end");
      assert.ok(done && !done.error, JSON.stringify(events.filter((e) => e.error)).slice(0, 1500));
      const started = events.find((e) => e.type === "step.end" && /\/upkeep$/.test(String(e.path)))?.output;
      assert.match(String(started?.runId), /\S/, JSON.stringify(started));
      await ended(UPKEEP, started.runId);
      return { runId: String(started.runId), summary: await store.getRunSummary(UPKEEP, started.runId) };
    };
    /** A call's lines, timed from `from` (epoch ms), a few seconds apart. */
    const lines = (from: number, said: Array<[string, string]>) => said.map(([speaker, text], i) => ({ n: i + 1, at: new Date(from + i * 5_000).toISOString(), speaker, source: "voice", text }));

    it("tidies only that call's cards in the call's pass, its initiatives too, and keeps what it did for the Calls page", async () => {
      const CALL = "call-bill1";
      // The call runs from 70 s from now: the cards written before it (more than a minute before) are not its own.
      const T = Date.now() + 70_000;
      const chunk = "1 [10:00] Ada Park: Owners should see one bill for the whole team.\n2 [10:01] Ben Ortiz: And invoices as a PDF download.";
      // The call's scribe writes its cards, citing its lines: one repeats an older card, one is new.
      const out = await quiet({ about: t["initiative"], prompt: chunk, plan: { stories: [{ text: "As an owner I pay for my team in one place", requirements: [{ text: "Owners see one bill for the whole team", lines: [1], speaker: "Ada Park" }, { text: "Teams pay by card or bank transfer", lines: [2] }] }] } }, CALL);
      const fromCall = out.similar?.find((m: { like: { ref_id: string } }) => m.like.ref_id === t["invoice"])?.ref_id;
      assert.ok(fromCall, JSON.stringify(out));
      assert.equal((await node(fromCall)).properties.call_job, CALL);
      // An initiative written while the call ran cites no line: the call's pass takes it by when it was made.
      await new Promise((ok) => setTimeout(ok, Math.max(0, T - 60_000 - Date.now()) + 1_000));
      const ini = await quiet({ plan: { new_initiative: { name: "Billing for teams" } } }, CALL);
      const callInitiative = ini.initiative_ref;
      // The recording stops: the summary, then the call's pass, started and not waited for.
      scripted = { same: new Set([t["invoice"], t["initiative"]]), built: new Set() };
      const before = prompts.length;
      const last = await server("stadeum/canvas/transcript-append", { job: CALL, lines: lines(T, [["Ada Park", "Owners should see one bill for the whole team."], ["Ben Ortiz", "And invoices as a PDF download."]]), end: true });
      const pass = await passOf(last.summarizing);
      assert.equal(pass.summary?.status, "success");
      // The summary and one judge of the call's close pairs: two model calls, no more.
      assert.equal(prompts.length, before + 2);
      assert.match(prompts[prompts.length - 1]!, /When two cards are the same card/);
      // The call's repeats are merged, restorably — its requirement and its initiative; the repeats written before the call are not this pass's.
      for (const ref of [fromCall, callInitiative]) {
        const gone = (await node(ref)).properties;
        assert.ok(gone.removed_at, `the call's repeat ${ref} is removed`);
      }
      assert.match((await node(fromCall)).properties.removed_reason, new RegExp(`\\(${t["invoice"]}\\), which was kept`));
      assert.match((await node(callInitiative)).properties.removed_reason, new RegExp(`"Team billing" \\(${t["initiative"]}\\), which was kept`));
      for (const other of [t["near"], t["exact"]]) assert.equal((await node(other)).properties.removed_at ?? null, null);
      // Kept beside the summary, and on the Calls page under it.
      const listed = (await page("stadeum/canvas/calls", {})).result?.calls.find((c: { job: string }) => c.job === CALL);
      assert.equal(listed?.summary?.title, "Team billing", JSON.stringify(listed));
      assert.deepEqual([listed.upkeep?.merged, listed.upkeep?.linked], [2, 0]);
      // Merged cards keep Restore.
      await ops({ op: "restore", ref_id: fromCall });
      assert.equal((await node(fromCall)).properties.removed_at ?? null, null);
      scripted = null;
    });

    it("writes the summary and succeeds when the call's pass fails", async () => {
      const CALL = "call-bill2";
      const chunk = "1 [11:00] Ada Park: Owners see one bill for all the team.";
      await quiet({ about: t["initiative"], prompt: chunk, plan: { stories: [{ text: "As an owner I pay for my team in one place", requirements: [{ text: "Owners see one bill for all the team", lines: [1] }] }] } }, CALL);
      scripted = { same: new Set([t["invoice"]]), built: new Set(), failJudge: true };
      const last = await server("stadeum/canvas/transcript-append", { job: CALL, lines: lines(Date.now(), [["Ada Park", "Owners see one bill for all the team."]]), end: true });
      const pass = await passOf(last.summarizing);
      assert.equal(pass.summary?.status, "error", "the pass failed");
      const listed = (await page("stadeum/canvas/calls", {})).result?.calls.find((c: { job: string }) => c.job === CALL);
      assert.equal(listed?.summary?.title, "Team billing", JSON.stringify(listed));
      assert.equal(listed.upkeep, undefined);
      scripted = null;
    });

    it("picks up only what changed since the last pass, hourly, cards and jobs", async () => {
      // The package's schedule: every hour, since the last successful pass began, or today.
      const key = `key-${randomBytes(8).toString("hex")}`;
      process.env["STRUT_API_KEY"] = key;
      try {
        const res = await strut.app.request(`/automations?workflow=${encodeURIComponent(UPKEEP)}`, { headers: { authorization: `Bearer ${key}`, "x-strut-actor": "root" } });
        const body = await res.json();
        const list = (Array.isArray(body) ? body : body.automations ?? []) as Array<{ trigger?: { every?: string; minutes?: number }; input?: Record<string, unknown> }>;
        assert.equal(list.length, 1, JSON.stringify(body));
        assert.deepEqual([list[0]!.trigger?.every, list[0]!.trigger?.minutes, list[0]!.input?.["since"]], ["interval", 60, "{{ last.startedAt || today }}"]);
        // A job that delivered a pull request, as a job's turn does.
        const pub = await strut.app.request("/workflows", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${key}`, "x-strut-actor": "root" },
          body: JSON.stringify({ name: "test-deliver", yaml: 'steps:\n  - id: out\n    type: pack\n    config:\n      text: "The team invoice page is up for review."\n      artifacts:\n        - { title: "stakwork/app#12 Team invoice page", kind: pull_request, url: "https://github.com/stakwork/app/pull/12" }\n' }),
        });
        assert.ok(pub.status < 300, await pub.text());
      } finally {
        delete process.env["STRUT_API_KEY"];
      }
      const t0 = new Date().toISOString();
      await new Promise((ok) => setTimeout(ok, 20));
      const pdf = await quiet({ about: t["initiative"], plan: { stories: [{ text: "As an owner I pay for my team in one place", requirements: ["Invoices can be downloaded as a PDF file"] }] } });
      const fresh = pdf.similar?.[0]?.ref_id;
      assert.ok(fresh, JSON.stringify(pdf));
      const job = await strut.run("test-deliver", {}, { actor: "ada", principal: "ada", job: "job-billing-pr", title: "Build the team invoice page" });
      assert.equal(job.status, "success");

      scripted = { same: new Set([t["invoice"], t["pdf"]]), built: new Set([t["page"]]) };
      const before = prompts.length;
      const out = await run(UPKEEP, { since: t0 });
      assert.equal(out.judged, true, JSON.stringify(out));
      // One judge for the cards, one for the jobs.
      assert.equal(prompts.length, before + 2);
      // Only the card written since: the older repeats of "Owners see one invoice…" are left to no one.
      assert.deepEqual(out.removed.map((r: { ref_id: string }) => r.ref_id), [fresh]);
      for (const other of [t["near"], t["exact"]]) assert.equal((await node(other)).properties.removed_at ?? null, null);
      assert.deepEqual(out.links.map((l: { job: string; feature: string }) => [l.job, l.feature]), [["job-billing-pr", t["page"]]]);
      assert.deepEqual([out.merged, out.linked], [1, 1]);
      assert.ok((await jobsAbout(t["page"])).includes("job-billing-pr"));
      // The next pass, from when this one began: nothing new, no model call.
      const next = await run(UPKEEP, { since: new Date().toISOString() });
      assert.equal(next.judged, false, JSON.stringify(next));
      assert.equal(prompts.length, before + 2);
      scripted = null;
    });

    it("links a running job immediately and refreshes it when its turn ends", async () => {
      const key = `key-${randomBytes(8).toString("hex")}`;
      process.env["STRUT_API_KEY"] = key;
      try {
        const pub = await strut.app.request("/workflows", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${key}`, "x-strut-actor": "root" },
          body: JSON.stringify({ name: "test-slow", yaml: 'steps:\n  - id: work\n    type: wait\n    config:\n      durationMs: 2000\n  - id: out\n    type: pack\n    depends: work\n    config:\n      text: "The team invoice page export is up."\n      artifacts:\n        - { title: "stakwork/app#14 Team invoice page export", kind: pull_request, url: "https://github.com/stakwork/app/pull/14" }\n' }),
        });
        assert.ok(pub.status < 300, await pub.text());
      } finally {
        delete process.env["STRUT_API_KEY"];
      }
      scripted = { same: new Set(), built: new Set([t["page"]]) };
      const previous = new Date().toISOString();
      // The job starts before a pass and is still working when it runs: upkeep links active jobs immediately.
      const working = strut.run("test-slow", {}, { actor: "ada", principal: "ada", job: "job-late", title: "Build the team invoice page export" });
      await new Promise((ok) => setTimeout(ok, 400));
      const passBegan = new Date().toISOString();
      const first = await run(UPKEEP, { since: previous });
      assert.deepEqual(first.links.map((l: { job: string; feature: string }) => [l.job, l.feature]), [["job-late", t["page"]]], JSON.stringify(first));
      assert.ok((await jobsAbout(t["page"])).includes("job-late"));
      assert.equal((await working).status, "success");
      // Its turn ended after that pass began: the next pass sees it as already_linked and does not duplicate the link.
      const next = await run(UPKEEP, { since: passBegan });
      assert.deepEqual(next.links ?? [], [], JSON.stringify(next));
      assert.equal((await jobsAbout(t["page"])).filter((j) => j === "job-late").length, 1);
      scripted = null;
    });

    /** A chat of ada's, as a turn of hers makes one. */
    const chatOf = async (session: string, prompt: string) => {
      await strut.services.conversations.launched(session, { runId: `r-${session.replace(/\W/g, "-")}`, workflow: "orchestrator", actor: "ada", principal: "ada", prompt });
      await strut.services.conversations.ended(session, `r-${session.replace(/\W/g, "-")}`, "success");
    };
    /** A job of ada's, as a run under it makes one. */
    const jobOf = async (job: string, title: string) => assert.equal((await strut.run(CANVAS, { mode: "read" }, { actor: "ada", principal: "ada", job, title })).status, "success");

    it("lists a card's chats and jobs as strut links them, and keeps a person's unlink from every pass", async () => {
      const since = new Date(Date.now() - 1_000).toISOString();
      const chat = "ada/chat-invoice-layout";
      await chatOf(chat, "Plan the team invoice page layout");
      await jobOf("job-person-1", "Polish the invoice header");
      // The picker lists the viewer's own chats, from strut, not the graph.
      const picker = await page("stadeum/canvas/linkable", { kind: "all" });
      assert.ok(picker.result?.chats.some((c: { id: string }) => c.id === chat), JSON.stringify(picker));
      // A person links a chat and a job from the card: theirs, not a workflow's.
      const link = (kind: "chat" | "job", id: string, unlink = false) => page("stadeum/canvas/link", { card: t["page"], kind, id, unlink });
      assert.equal((await link("chat", chat)).error, undefined);
      assert.equal((await link("job", "job-person-1")).error, undefined);
      const mine = await server("conversation/get", { session: chat });
      assert.deepEqual(mine.about.map((l: { node: string; by: string; auto?: boolean; name?: string; type?: string }) => [l.node, l.by, !!l.auto, l.type, l.name]), [[t["page"], "ada", false, "Feature", "Team invoice page"]]);
      // A card is the only thing the page links work to.
      assert.match(String((await page("stadeum/canvas/link", { card: t["story"], kind: "chat", id: chat })).error), /Initiative, Milestone or Feature/);
      // The card's Work tab: the chat, and the jobs, each with who linked it.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const work = async (): Promise<any> => (await page("stadeum/canvas/work", { features: [{ ref_id: t["page"], name: "Team invoice page" }] })).result;
      let w = await work();
      assert.deepEqual(w.links[t["page"]].filter((l: { kind: string }) => l.kind === "chat").map((l: { id: string }) => l.id), [chat]);
      const jobs = new Map(w.jobs_by_ref[t["page"]].map((j: { job: string; linked?: string; why?: string }) => [j.job, [j.linked, j.why]]));
      assert.deepEqual([jobs.get("job-person-1"), jobs.get("job-b1")], [["person", undefined], ["auto", "x"]]);
      // Unlinked: gone from the card, and a pass that judges the chat the card's work does not link it again.
      assert.equal((await link("chat", chat, true)).error, undefined);
      w = await work();
      assert.ok(!(w.links[t["page"]] ?? []).some((l: { id: string }) => l.id === chat), JSON.stringify(w.links));
      scripted = { same: new Set(), built: new Set([t["page"]]) };
      const before = prompts.length;
      const pass = await run(UPKEEP, { since });
      assert.ok(prompts.slice(before).some((p) => p.includes(`## Chat ${chat}`)), "the pass judged the chat");
      assert.ok(!(pass.chat_links ?? []).some((l: { session: string }) => l.session === chat), JSON.stringify(pass));
      w = await work();
      assert.ok(!(w.links[t["page"]] ?? []).some((l: { id: string }) => l.id === chat));
      scripted = null;
      // The person may link it again.
      assert.equal((await link("chat", chat)).error, undefined);
      assert.ok((await work()).links[t["page"]].some((l: { id: string }) => l.id === chat));
    });

    it("copies the links its cards kept themselves into strut's once, then drops the fields", async () => {
      // A graph that never had the fields has nothing to copy.
      assert.equal((await server("stadeum/canvas/links-copy", {})).cards, 0);
      // One from before: a package update only adds attributes, so its types still declare them.
      for (const type of ["Initiative", "Milestone", "Feature"]) await server("graph/create-schema", { type, attributes: { jobs: "?string", chats: "?string", unlinked_work: "?string" } });
      await jobOf("job-old-1", "Card payments checkout");
      await jobOf("job-old-2", "Card payments refunds");
      await chatOf("ada/chat-old", "Which card processor?");
      await server("graph/edit-node", {
        ref_id: t["cards"],
        node_data: {
          jobs: JSON.stringify(["job-old-1"]),
          chats: JSON.stringify([{ session: "ada/chat-old", linked_by: "person", why: "picked the processor here" }, { session: "canvas-gone-1" }]),
          unlinked_work: JSON.stringify(["job-old-2"]),
        },
      });
      const out = await server("stadeum/canvas/links-copy", {});
      assert.deepEqual([out.cards, out.linked, out.unlinked, out.missing, out.failed], [1, 2, 1, 1, []], JSON.stringify(out));
      assert.deepEqual(await jobsAbout(t["cards"]), ["job-old-1"]);
      const chat = await server("conversation/get", { session: "ada/chat-old" });
      assert.deepEqual(chat.about.map((l: { node: string; why?: string }) => [l.node, l.why]), [[t["cards"], "picked the processor here"]]);
      const props = (await node(t["cards"])).properties;
      assert.deepEqual([props.jobs, props.chats, props.unlinked_work], [undefined, undefined, undefined]);
      // What a person had unlinked stays unlinked: a workflow's link is refused.
      await assert.rejects(server("about/link", { node: t["cards"], job: "job-old-2" }), /only a person links it again/);
      // Once: the next pass finds nothing.
      assert.equal((await server("stadeum/canvas/links-copy", {})).cards, 0);
    });
  });
});

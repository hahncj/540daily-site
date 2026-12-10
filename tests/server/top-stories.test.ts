// Publication importance and the home page's live Top stories list. All stories here are test data.
import { describe, expect, it } from "vitest";
import { loader as homeLoader } from "../../app/routes/home";
import { canonicalJson, sha256Hex } from "../../server/core/hash";
import { createPayloadHash, toSnapshot, type PublicationContent } from "../../server/core/publications";
import { api, memberWithKey } from "../helpers/agents";
import { agentFor, memberActor, storyInput, testClock } from "../helpers/publishing";
import { run } from "../helpers/routes";
import { BASE_URL, createTestServices, sessionCookieFor } from "../helpers/services";

const HOUR = 60 * 60 * 1000;

function setup() {
  const clock = testClock();
  const services = createTestServices({ now: clock.now });
  return { clock, services };
}

describe("importance", () => {
  it("defaults to normal, accepts high from an agent, and rejects anything else", async () => {
    const { services } = setup();
    const agent = agentFor(await memberActor(services, "imp-agent@example.test"));
    const plain = await services.publications.create(agent, storyInput());
    const high = await services.publications.create(agent, storyInput({ importance: "high" }));
    const bad = await services.publications.create(agent, storyInput({ importance: "urgent" }));
    expect(plain.ok && plain.value.publication.importance).toBe("normal");
    expect(high.ok && high.value.publication.importance).toBe("high");
    expect(bad).toMatchObject({ ok: false, status: "invalid", errors: { importance: expect.any(Array) } });
  });

  it("an update changes importance as a new revision, and the snapshot keeps it", async () => {
    const { services } = setup();
    const agent = agentFor(await memberActor(services, "imp-update@example.test"));
    const created = await services.publications.create(agent, storyInput());
    if (!created.ok) throw new Error(created.message);
    const p = created.value.publication;
    const updated = await services.publications.update(agent, p.id, { expectedRevision: 1, importance: "high" });
    expect(updated.ok && updated.value).toMatchObject({ importance: "high", revision: 2 });
    const editor = await memberActor(services, "imp-editor@example.test");
    const rev1 = await services.publications.getRevision(editor, p.id, 1);
    const rev2 = await services.publications.getRevision(editor, p.id, 2);
    expect(rev1.ok && rev1.value.content.importance).toBe("normal");
    expect(rev2.ok && rev2.value.content.importance).toBe("high");
  });

  it("the default importance does not change a create's payload hash, so older receipts still replay", async () => {
    const content: PublicationContent = {
      type: "story",
      title: "Test",
      summary: "Test summary (test data).",
      bodyMarkdown: null,
      category: "Test",
      tags: [],
      sources: [],
      attachmentIds: [],
      sourcePublishedAt: null,
      importance: "normal",
    };
    const { importance: _omit, ...before } = toSnapshot(content);
    expect(await createPayloadHash("x-1", content)).toBe(await sha256Hex(canonicalJson({ externalId: "x-1", ...before })));
    expect(await createPayloadHash("x-1", { ...content, importance: "high" })).not.toBe(await createPayloadHash("x-1", content));
  });

  it("a replay that also sends importance normal returns the original", async () => {
    const { services } = setup();
    const agent = agentFor(await memberActor(services, "imp-replay@example.test"));
    const input = storyInput();
    const first = await services.publications.create(agent, input);
    const again = await services.publications.create(agent, { ...input, importance: "normal" });
    expect(again.ok && first.ok && again.value.replayed && again.value.publication.id === first.value.publication.id).toBe(true);
  });

  it("agents see importance over HTTP", async () => {
    const { services } = setup();
    const { key } = await memberWithKey(services, "imp-http@example.test");
    const created = await api(services, key, "POST", "/api/v1/publications", storyInput({ importance: "high" }));
    expect(created.status).toBe(201);
    expect((created.body.publication as { importance: string }).importance).toBe("high");
  });
});

describe("Top stories", () => {
  it("lists high importance first, then newest, at most two per category and eight in all", async () => {
    const { clock, services } = setup();
    const editor = await memberActor(services, "top-editor@example.test");
    const publish = async (category: string, importance?: "high") => {
      clock.advance(60_000);
      const out = await services.publications.create(editor, storyInput({ category, ...(importance ? { importance } : {}) }), { publish: true });
      if (!out.ok) throw new Error(out.message);
      return out.value.publication.id;
    };
    const oldHigh = await publish("Top A", "high");
    const a1 = await publish("Top A");
    const a2 = await publish("Top A");
    const a3 = await publish("Top A");
    const b1 = await publish("Top B");
    const ids = (await services.publications.topStories(24)).map((p) => p.id);
    // Top A's high item leads despite being oldest; only two Top A items show.
    expect(ids).toEqual([oldHigh, b1, a3]);
    expect(ids).not.toContain(a1);
    expect(ids).not.toContain(a2);

    for (let i = 0; i < 10; i++) await publish(`Top many ${i}`);
    expect(await services.publications.topStories(24)).toHaveLength(8);
  });

  it("uses the home page timeframe and interest tags, and drops unpublished items at once", async () => {
    const { clock, services } = setup();
    const editor = await memberActor(services, "top-window@example.test");
    const old = await services.publications.create(editor, storyInput({ category: "Top W" }), { publish: true });
    clock.advance(30 * HOUR);
    const tagged = await services.publications.create(editor, storyInput({ category: "Top W", tags: ["top test tag"] }), { publish: true });
    clock.advance(60_000);
    const plain = await services.publications.create(editor, storyInput({ category: "Top X", importance: "high" }), { publish: true });
    if (!old.ok || !tagged.ok || !plain.ok) throw new Error("create failed");

    expect((await services.publications.topStories(24)).map((p) => p.id)).toEqual([plain.value.publication.id, tagged.value.publication.id]);
    expect((await services.publications.topStories(72)).map((p) => p.id)).toContain(old.value.publication.id);
    const tag = (await services.tags.listWithPublished()).find((t) => t.name === "top test tag")!;
    expect((await services.publications.topStories(24, [tag.id])).map((p) => p.id)).toEqual([tagged.value.publication.id]);

    const hidden = await services.publications.unpublish(editor, plain.value.publication.id, plain.value.publication.revision);
    expect(hidden.ok).toBe(true);
    expect((await services.publications.topStories(24)).map((p) => p.id)).toEqual([tagged.value.publication.id]);
  });

  it("the home page loader sends Top stories to visitors and members, and none when nothing is recent", async () => {
    const { clock, services } = setup();
    const get = (headers: Record<string, string> = {}) => new Request(`${BASE_URL}/`, { headers });
    const empty = await run(homeLoader, services, get());
    expect((empty.data as { topStories: unknown[] }).topStories).toEqual([]);

    const editor = await memberActor(services, "top-home@example.test");
    clock.advance(60_000);
    const out = await services.publications.create(editor, storyInput({ category: "Top Home", importance: "high" }), { publish: true });
    if (!out.ok) throw new Error(out.message);
    const visitor = await run(homeLoader, services, get());
    expect((visitor.data as { topStories: Array<{ id: string }> }).topStories.map((p) => p.id)).toEqual([out.value.publication.id]);
    const { cookie } = await sessionCookieFor(services, "top-reader@example.test", "reader");
    const member = await run(homeLoader, services, get({ Cookie: cookie }));
    expect((member.data as { signedIn: boolean }).signedIn).toBe(true);
    expect((member.data as { topStories: Array<{ id: string }> }).topStories.map((p) => p.id)).toEqual([out.value.publication.id]);
  });
});

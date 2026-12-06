/**
 * 5d. The online workspace (ADR-047 as amended 2026-10-07, M6-06), scene
 * flag `?codespace=1` — without it the platform has no portal, and every
 * route below answers 404, as the API does with `CODESPACE_URL` empty.
 *
 * With it (and `?projects=1`): "Labo 2 — pointeurs" runs in the workspace,
 * already opened by three students (its mode frozen), synced two hours ago,
 * with four workspaces — one of an account the classroom does not hold;
 * "Labo 3 — listes chaînées" is a draft in the students' own tools whose
 * mode the persona may set (an owner with the grant; `?assistant=1` makes
 * them an assistant, refused); "Labo 5 — arbres" runs under Safe Exam
 * Browser (D21, M6-07). The student persona's
 * open project runs in the workspace, and the invited one under Safe Exam
 * Browser (`mock/student.ts`; `?sebproject=1` puts the student inside SEB,
 * on that project's `seb` session). The administration's teachers carry a
 * grant.
 */
import {
  ProjectWorkModeBody,
  ProjectWorkspaceImageBody,
  type DeviceLevel,
  type ProjectWorkspace,
  type ProjectWorkspaceSessions,
  type ProjectWorkspaceSyncAccepted,
  type WorkMode,
  type WorkspaceReview,
  type WorkspaceStart,
} from "@quiz/contracts";
import { distributionReviewRefusal, staffReviewRefusal, workModeChoices, workModeRefusal, workSettingOf } from "@quiz/domain";

import { classroomRoster, rooms } from "./org";
import { githubRepoIdOf, projectOr404 } from "./project";
import { flags, H, iso, MockError, MockPayload, on, refuse } from "./runtime";
import { mockProjectImage, setMockProjectImage } from "./workspaceImages";

interface MockWorkspace {
  mode: WorkMode;
  /** The device level (ADR-089): `any` out of `online_seb`. */
  devices: DeviceLevel;
  launched: boolean;
  syncedAt: string | null;
  syncError: string | null;
}

const WORKSPACES = new Map<string, MockWorkspace>([
  // `?hybrid=1` (ADR-149): at the students' choice instead.
  ["pj-published", { mode: flags.hybrid ? "hybrid" : "online", devices: "any", launched: true, syncedAt: iso(-2 * H), syncError: null }],
  // D21 (M6-07): a draft under Safe Exam Browser, synced like an online project.
  // `?pjkiosk=1` (ADR-089): at Kiosk only instead.
  [
    "pj-draft-manual",
    { mode: "online_seb", devices: flags.pjkiosk ? "kiosk" : "seb", launched: false, syncedAt: iso(-30 * 60_000), syncError: null },
  ],
  // ADR-145: the lab test sat under SEB, over and released (`mock/project.ts`, its repositories' opening).
  ["pj-seb", { mode: "online_seb", devices: "seb", launched: true, syncedAt: iso(-200 * H), syncError: null }],
]);

/** `?kioskprojects=1`: the platform offers kiosk stations to projects (`KIOSK_PROJECTS`, ADR-089). */
const KIOSK_OFFERED = flags.kioskprojects;

function workspaceOr404(id: string): MockWorkspace {
  if (!flags.codespace) throw new MockError(404, "Not found");
  let ws = WORKSPACES.get(id);
  if (!ws) {
    ws = { mode: "free", devices: "any", launched: false, syncedAt: null, syncError: null };
    WORKSPACES.set(id, ws);
  }
  return ws;
}

/** The project's workspace for the persona: an owner with the grant, unless `?assistant=1`. */
function view(projectId: string, ws: MockWorkspace): ProjectWorkspace {
  const facts = { owner: !flags.assistant, granted: true, launched: ws.launched, groupMode: false, kioskOffered: KIOSK_OFFERED };
  return {
    mode: ws.mode,
    devices: ws.devices,
    kioskOffered: KIOSK_OFFERED,
    ...workModeChoices(facts, ws),
    syncedAt: ws.syncedAt,
    syncError: ws.syncError,
    review: true,
    // ADR-147: the distribution's session is an owner's; `?assistant=1` hides it.
    distributionReview: !flags.assistant,
    // ADR-089 point 7: the persona's grant (mock/org.ts, 3 at once) against PRG1-2026's claimed students.
    quota: { max: 3, seats: classroomRoster("r1").filter((s) => s.status === "claimed" && !s.staff).length },
    // ADR-146 §4: "Labo 2 — pointeurs" runs a course image (`mock/workspaceImages.ts`), the others the default.
    image: mockProjectImage(projectId),
  };
}

on("GET", "/app/api/projects/:id/workspace", (m) => view(m.groups!.id!, workspaceOr404(m.groups!.id!)));

/**
 * The staff's *Open in workspace* (ADR-129 §5, `?codespace=1`): THE rule of
 * `@quiz/domain`, then the portal's address.
 */
on("POST", "/app/api/projects/:id/repos/:rid/workspace/review", (m): WorkspaceReview => {
  const ws = view(m.groups!.id!, workspaceOr404(m.groups!.id!));
  const p = projectOr404(m.groups!.id!);
  const r = p.repos.find((x) => x.id === m.groups!.rid);
  if (!r) throw new MockError(404, "Not found");
  const refusal = staffReviewRefusal({
    holderGranted: ws.review,
    classroomArchived: rooms.find((room) => room.id === p.classroom.id)?.archivedAt != null,
    projectArchived: p.summary.archivedAt !== null,
    repo: {
      provisionStatus: r.provisionStatus,
      fullName: r.fullName,
      deletedAt: r.deleted ? iso(0) : null,
      githubRepoId: githubRepoIdOf(r),
      deadlineAppliedAt: r.deadlineAppliedAt,
    },
    workMode: ws.mode,
  });
  if (refusal) throw refuse(409, refusal, refusal);
  return { url: `https://workspace.heig-vd.example/review?token=mock-${r.id}` };
});

/** An owner's review session of the distribution (ADR-147 §4): an assistant's 403, then THE rule of `@quiz/domain`. */
on("POST", "/app/api/projects/:id/workspace/distribution", (m): WorkspaceReview => {
  const ws = view(m.groups!.id!, workspaceOr404(m.groups!.id!));
  const p = projectOr404(m.groups!.id!);
  if (!ws.distributionReview) throw refuse(403, "owner_required", "Only an owner of this course may do that");
  const refusal = distributionReviewRefusal({
    holderGranted: ws.review,
    classroomArchived: rooms.find((room) => room.id === p.classroom.id)?.archivedAt != null,
    projectArchived: p.summary.archivedAt !== null,
    distributionBuilt: p.summary.distribution !== null,
  });
  if (refusal) throw refuse(409, refusal, refusal);
  return { url: `https://workspace.heig-vd.example/review?token=mock-dist-${p.summary.id}` };
});

on("PUT", "/app/api/projects/:id/workspace/mode", (m, raw) => {
  const ws = workspaceOr404(m.groups!.id!);
  const body = ProjectWorkModeBody.safeParse(raw);
  if (flags.assistant) throw refuse(403, "owner_required", "Only an owner of this course may do that");
  if (!body.success) throw new MockPayload(400, { error: "validation", message: body.error.message });
  const to = workSettingOf(body.data);
  const facts = { owner: true, granted: true, launched: ws.launched, groupMode: false, kioskOffered: KIOSK_OFFERED };
  const refusal = workModeRefusal(facts, ws, to);
  const status = refusal === "kiosk_unavailable" ? 422 : refusal === "work_mode_frozen" || refusal === "work_mode_group" ? 409 : 403;
  if (refusal) throw refuse(status, refusal, refusal);
  ws.mode = to.mode;
  ws.devices = to.devices;
  // The portal takes an online project at once, under Safe Exam Browser too (M6-07).
  if (ws.mode !== "free") ws.syncedAt = iso(0);
  return view(m.groups!.id!, ws);
});

/** ADR-146 §4: the project's image, the default or one of its course's with a digest in service. */
on("PUT", "/app/api/projects/:id/workspace/image", (m, raw) => {
  const ws = workspaceOr404(m.groups!.id!);
  if (flags.assistant) throw refuse(403, "owner_required", "Only an owner of this course may do that");
  const body = ProjectWorkspaceImageBody.safeParse(raw);
  if (!body.success) throw new MockPayload(400, { error: "validation", message: body.error.message });
  setMockProjectImage(m.groups!.id!, body.data.imageId);
  return view(m.groups!.id!, ws);
});

/**
 * The student's start route (ADR-047 §6): the portal's launch address. The
 * mock has no portal: a stand-in page, which a station's frame shows (ADR-089 §3).
 */
const STAND_IN =
  '<!doctype html><body style="margin:0;display:grid;place-items:center;height:100vh;background:#1e1e1e;color:#ccc;font:14px system-ui">' +
  '<div style="text-align:center"><div style="font-size:18px;color:#fff">code-server</div><div>Portal stand-in (mock)</div></div></body>';

on("POST", "/app/api/projects/:id/workspace/start", (): WorkspaceStart => {
  if (!flags.codespace) throw new MockError(404, "Not found");
  return { url: URL.createObjectURL(new Blob([STAND_IN], { type: "text/html" })) };
});

on("POST", "/app/api/projects/:id/workspace/sync", (m) => {
  const ws = workspaceOr404(m.groups!.id!);
  if (ws.mode === "free") throw refuse(409, "not_online", "This project does not use the online workspace");
  ws.syncedAt = iso(0);
  ws.syncError = null;
  const answer: ProjectWorkspaceSyncAccepted = { requestedAt: iso(0) };
  return answer;
});

on("GET", "/app/api/projects/:id/workspace/sessions", (m): ProjectWorkspaceSessions => {
  const id = m.groups!.id!;
  const ws = workspaceOr404(id);
  if (ws.mode === "free" || !ws.launched) return { reachable: true, sessions: [] };
  const states = ["running", "running", "stopped"] as const;
  const students = classroomRoster("r1")
    .filter((s) => s.status === "claimed" && !s.staff)
    .slice(0, states.length);
  const at = (minutes: number) => iso(-minutes * 60_000);
  return {
    reachable: true,
    sessions: [
      ...students.map((s, i) => ({
        sessionId: `ws-${i + 1}`,
        user: { id: `0190d3c4-0000-7000-8000-00000000c0${String(i + 1).padStart(2, "0")}`, name: `${s.prenom} ${s.nom}` },
        state: states[i]!,
        createdAt: at(180 - i * 20),
        lastSeenAt: at(i === 2 ? 95 : 2 + i * 3),
        lastPushAt: i === 1 ? null : at(30 + i * 10),
        // The first student's last push came after a restore by Quiz's App: GitHub refused it (ADR-078 §6).
        rejectedPush: i === 0 ? { ref: "refs/heads/main", at: at(30), reason: "fetch first" } : null,
      })),
      // An account the classroom does not hold: named by nobody.
      { sessionId: "ws-9", user: null, state: "closed", createdAt: at(3 * 24 * 60), lastSeenAt: at(2 * 24 * 60), lastPushAt: null, rejectedPush: null },
    ],
  };
});

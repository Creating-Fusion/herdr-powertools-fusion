// Linear's GraphQL API over `fetch`, with a personal API key. The key is passed in by the
// panel, which holds it in memory only (secret.js keeps it in the Keychain). Nothing here
// logs a key or writes one anywhere. The parse functions are pure, so tests feed them JSON.

export const ENDPOINT = "https://api.linear.app/graphql";

// A failure the panel can say something about. `kind`: "auth" (the key was refused),
// "network" (no answer) or "api" (Linear answered with errors).
export class LinearError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

// One request. `fetchImpl` is the host's fetch, or a test's.
export async function gql(key, query, variables = {}, fetchImpl = globalThis.fetch) {
  let res;
  try {
    res = await fetchImpl(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: key },
      body: JSON.stringify({ query, variables }),
    });
  } catch (e) {
    throw new LinearError("network", "Linear could not be reached");
  }
  return readResponse(res.status, await res.text());
}

export function readResponse(status, text) {
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    /* not JSON: said below */
  }
  const errors = body?.errors ?? [];
  const auth = status === 401 || status === 403 ||
    errors.some((e) => e?.extensions?.code === "AUTHENTICATION_ERROR" || /authenticat/i.test(e?.message ?? ""));
  if (auth) throw new LinearError("auth", "Linear refused the API key");
  if (errors.length) throw new LinearError("api", errors[0]?.message || "Linear answered with an error");
  if (status < 200 || status >= 300 || !body?.data) throw new LinearError("api", `Linear answered ${status}`);
  return body.data;
}

const ISSUE = `id identifier title url branchName priority updatedAt
  state { id name type color position } team { id key } project { id name }`;

// Who the key belongs to, their open issues, the projects they are a member of, and the
// issues waiting in triage in the teams they are a member of, whoever they are assigned to.
export const SYNC = `query Sync {
  viewer {
    id name
    assignedIssues(first: 100, filter: { state: { type: { nin: ["completed", "canceled"] } } }) {
      nodes { ${ISSUE} }
    }
  }
  projects(first: 50, filter: {
    members: { some: { isMe: { eq: true } } },
    status: { type: { nin: ["completed", "canceled"] } }
  }) {
    nodes { id name url progress targetDate status { name type color } }
  }
  triage: issues(first: 100, filter: {
    state: { type: { eq: "triage" } },
    team: { members: { some: { isMe: { eq: true } } } }
  }) {
    nodes { ${ISSUE} createdAt creator { name } }
  }
}`;

export function parseSync(data) {
  const v = data?.viewer;
  if (!v?.id) throw new LinearError("api", "Linear's answer had no viewer");
  return {
    me: { id: v.id, name: v.name ?? "" },
    issues: (v.assignedIssues?.nodes ?? []).filter((i) => i?.id && i.identifier),
    projects: (data.projects?.nodes ?? []).filter((p) => p?.id),
    triage: (data.triage?.nodes ?? []).filter((i) => i?.id && i.identifier),
  };
}

export async function sync(key, fetchImpl) {
  return parseSync(await gql(key, SYNC, {}, fetchImpl));
}

// A project's open issues, whoever they are assigned to.
export const PROJECT_ISSUES = `query ProjectIssues($id: String!) {
  project(id: $id) {
    issues(first: 100, filter: { state: { type: { nin: ["completed", "canceled"] } } }) {
      nodes { ${ISSUE} assignee { name } }
    }
  }
}`;

export async function projectIssues(key, id, fetchImpl) {
  const data = await gql(key, PROJECT_ISSUES, { id }, fetchImpl);
  return (data?.project?.issues?.nodes ?? []).filter((i) => i?.id);
}

// A team's workflow states, for the menu's Status list, in the team's own order.
export const TEAM_STATES = `query TeamStates($id: String!) {
  team(id: $id) { states { nodes { id name type color position } } }
}`;

export function parseStates(data) {
  return [...(data?.team?.states?.nodes ?? [])].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
}

export async function teamStates(key, id, fetchImpl) {
  return parseStates(await gql(key, TEAM_STATES, { id }, fetchImpl));
}

export const SET_STATE = `mutation SetState($id: String!, $stateId: String!) {
  issueUpdate(id: $id, input: { stateId: $stateId }) { success issue { id state { id name type color position } } }
}`;

export async function setState(key, id, stateId, fetchImpl) {
  const data = await gql(key, SET_STATE, { id, stateId }, fetchImpl);
  if (!data?.issueUpdate?.success) throw new LinearError("api", "Linear did not change the status");
  return data.issueUpdate.issue;
}

// One issue in full, for the issue dialog: its description, labels, comments, and what its
// fields may be set to (the team's states and members). Comments come oldest first.
const DETAIL = `id identifier title description url branchName priority createdAt updatedAt
  state { id name type color position }
  team { id key name
    states { nodes { id name type color position } }
    members(first: 100) { nodes { id name displayName active } } }
  project { id name }
  assignee { id name }
  creator { name }
  labels { nodes { id name color } }
  comments(first: 100) { nodes { id body createdAt user { name } } }`;

export const ISSUE_DETAIL = `query IssueDetail($id: String!) { issue(id: $id) { ${DETAIL} } }`;

export function parseDetail(data) {
  const i = data?.issue;
  if (!i?.id) throw new LinearError("api", "Linear has no such issue");
  return {
    ...i,
    description: i.description ?? "",
    labels: i.labels?.nodes ?? [],
    comments: [...(i.comments?.nodes ?? [])].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))),
    states: parseStates({ team: i.team }),
    members: (i.team?.members?.nodes ?? []).filter((m) => m?.id && m.active !== false)
      .sort((a, b) => String(a.name).localeCompare(String(b.name))),
  };
}

export async function issueDetail(key, id, fetchImpl) {
  return parseDetail(await gql(key, ISSUE_DETAIL, { id }, fetchImpl));
}

// Changes any of title, description, stateId, priority and assigneeId (null unassigns), and
// answers the issue in full, as issueDetail does.
export const UPDATE_ISSUE = `mutation UpdateIssue($id: String!, $input: IssueUpdateInput!) {
  issueUpdate(id: $id, input: $input) { success issue { ${DETAIL} } }
}`;

export async function updateIssue(key, id, input, fetchImpl) {
  const data = await gql(key, UPDATE_ISSUE, { id, input }, fetchImpl);
  if (!data?.issueUpdate?.success) throw new LinearError("api", "Linear did not save the change");
  return parseDetail({ issue: data.issueUpdate.issue });
}

export const ADD_COMMENT = `mutation AddComment($issueId: String!, $body: String!) {
  commentCreate(input: { issueId: $issueId, body: $body }) { success comment { id body createdAt user { name } } }
}`;

export async function addComment(key, issueId, body, fetchImpl) {
  const data = await gql(key, ADD_COMMENT, { issueId, body }, fetchImpl);
  if (!data?.commentCreate?.success || !data.commentCreate.comment) throw new LinearError("api", "Linear did not add the comment");
  return data.commentCreate.comment;
}

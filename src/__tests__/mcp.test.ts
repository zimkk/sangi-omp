import { expect, test } from "bun:test";
import { McpWorkspace, planOf } from "../lib/mcp";
import type { SessionTab } from "../types/omp";

function setup() {
  const hub = new McpWorkspace();
  const tab = {
    id: "visible", cwd: "C:/Project", extraDirs: [], subagents: [], queuedPrompts: [],
    entries: [], permissionMode: "ask", ompState: {}, connectionStatus: "ready",
    pendingUiRequests: [], gitStatus: { files: [] },
  } as unknown as SessionTab;
  const sent: string[] = [];
  const update = (mcp: "off" | "read" | "develop" = "develop", mcpPermissions?: "off" | "standard" | "bypass") =>
    hub.update([tab, { ...tab, id:"private", cwd:"C:/Other" }], { "c:/project": { mcp, mcpPermissions } });
  const run = (name:string, args: Record<string,unknown> = {}) =>
    hub.run({ name, args, client:"test" }, {
      permission: async (target, mode) => { target.permissionMode = mode; },
      send: (_,message) => sent.push(message),
      start: async () => "new",
      resume: async () => {},
      diff: async () => "",
      stop: async () => {},
      cancel: async () => true,
      redirect: async () => "direct",
    });
  return { tab, update, run, sent };
}
async function denied(promise: Promise<unknown>) {
  const result = await promise.then(() => false, () => true);
  expect(result).toBe(true);
}

test("MCP shares only opted-in single-folder chats and never routes to a recycled tab", async () => {
  const { tab, update, run } = setup();
  update("off");
  expect(await run("list_projects")).toEqual([]);
  update("read");
  expect(await run("list_projects")).toEqual([{ project: tab.cwd, access: "read" }]);
  await denied(run("get_status",{session:"private"}));
  await denied(run("send_prompt",{session:tab.id,message:"hello"}));
  tab.mcpId = "replacement";
  update();
  await denied(run("get_status",{session:tab.id}));
  tab.extraDirs = ["C:/Other"];
  update();
  expect(await run("list_projects")).toEqual([]);
});

test("development access never becomes a shell, approval or bypass command", async () => {
  const { tab, update, run, sent } = setup();
  update();
  const send = (message: string) => run("send_prompt",{session:tab.id,message});
  for (const message of ["", " !echo hi", "\n/model test"]) await denied(send(message));
  await send("Review the patch");
  tab.permissionMode = "yolo";
  await denied(send("again"));
  await denied(run("approve",{session:tab.id}));
  expect(sent).toEqual(["Review the patch"]);
});

test("blocked, failed and finished runs wake subscribers and revocation removes history", async () => {
  const { tab, update, run } = setup();
  update();
  const feed = async () => await run("get_events") as { cursor: number; events: { kind:string }[] };
  const pending = run("wait_for_event",{after:(await feed()).cursor});
  tab.pendingUiRequests = [{} as SessionTab["pendingUiRequests"][number]];
  update();
  expect(await pending).toEqual(await feed());
  tab.pendingUiRequests = [];
  tab.connectionStatus = "error";
  update();
  tab.connectionStatus = "ready";
  tab.ompState.isStreaming = true;
  update();
  tab.ompState.isStreaming = false;
  update();
  expect((await feed()).events.map(e=>e.kind)).toEqual(["approval_required","failed","working","completed"]);
  update("off");
  expect((await feed()).events).toEqual([]);
});

test("native workflow dependencies point only to earlier steps", () => {
  const tasks = [{name:"Build",task:"Compile",after:[]},{name:"Test",task:"Check",after:["Build"]}];
  expect(planOf("Goal",tasks).edges).toEqual([{from:"step-0",to:"step-1"}]);
  expect(() => planOf("Goal",tasks.reverse())).toThrow();
  expect(() => planOf("!command",tasks)).toThrow();
});

test("only explicit artifacts expose tool output, never hidden reasoning or arguments", async () => {
  const { tab, update, run } = setup();
  tab.entries = [{kind:"assistant", id:"a",timestamp:1,text:"Visible",thinking:"private",isStreaming:false,
    toolCalls:[{id:"t",status:"success",toolName:"test",args:{token:"private"},output:"passed",startedAt:1,
      images:[{name:"frame",dataUrl:"data:image/png;base64,AA=="}]}]}];
  update("read");
  const session = tab.id;
  expect(await run("read_messages",{session})).toEqual([{role:"assistant",text:"Visible",timestamp:1}]);
  expect(await run("read_artifact",{session,artifact:"t/output"})).toEqual({text:"passed",truncated:false});
  expect(await run("read_artifact",{session,artifact:"t/image/0"})).toEqual({image:"AA==",mimeType:"image/png"});
  await denied(run("read_artifact",{session,artifact:"../other"}));
});

test("an unacknowledged prompt cannot be reported as complete", async () => {
  const { tab, update, run } = setup();
  tab.ompState.isStreaming = true;
  update();
  tab.ompState.isStreaming = false;
  tab.entries = [{kind:"user",text:"pending",id:"u",timestamp:1,awaitingEcho:true}];
  update();
  const result = await run("get_events") as { events: { kind:string }[] };
  expect(result.events.map(e => e.kind)).toEqual(["working"]);
});

test("agent controls target a known OMP agent and require development access", async () => {
  const { tab, update, run } = setup();
  tab.subagents = [{id:"Docs", agent:"task", status:"running", startedAt:1, toolCount:0, cost:0, tokens:0}];
  const target = {session:tab.id, agent:"Docs"};
  update("read");
  await denied(run("cancel_agent",target));
  update();
  await denied(run("redirect_agent",{...target,agent:"other",message:"test"}));
  expect(await run("redirect_agent",{...target,message:"focus on settings"})).toEqual({delivery:"direct"});
  expect(await run("cancel_agent",target)).toEqual({cancelled:true});
  await denied(run("resume_session",target));
  tab.connectionStatus = "error";
  tab.ompState.sessionFile = "C:/chat.jsonl";
  update();
  expect(await run("resume_session",{session:tab.id})).toEqual({reconnecting:true});
});

test("MCP permission changes require development and explicit project consent", async () => {
  const { tab, update, run, sent } = setup();
  const set = (mode: string, session = tab.id) => run("set_permission_mode", {session,mode});
  update("read","bypass");
  await denied(set("bypass"));
  update();
  await denied(set("auto"));
  update("develop","standard");
  for (const invalid of ["bypass","yolo","constructor","__proto__","unknown"]) await denied(set(invalid));
  await denied(set("auto","private"));
  expect(tab.permissionMode).toBe("ask");
  expect(await set("auto")).toEqual({session:tab.id,previous:"ask",mode:"auto"});
  expect(tab.permissionMode).toBe("auto_edits");
  await set("plan");
  expect(tab.permissionMode).toBe("plan");
  update("develop","bypass");
  await set("bypass");
  expect(tab.permissionMode).toBe("yolo");
  update("develop","bypass");
  const feed = await run("get_events") as {events:{kind:string}[]};
  expect(feed.events.some(e => e.kind === "permission:bypass")).toBe(true);
  await run("send_prompt",{session:tab.id,message:"test"});
  expect(sent).toEqual(["test"]);
  update("develop","standard");
  await denied(run("send_prompt",{session:tab.id,message:"test"}));
  await set("ask");
  expect(tab.permissionMode).toBe("ask");
});

test("remote changes never answer a pending approval or interrupt Plan mode", async () => {
  const { tab, update, run } = setup();
  update("develop","bypass");
  const set = (mode:string) => run("set_permission_mode",{session:tab.id,mode});
  tab.pendingUiRequests = [{} as SessionTab["pendingUiRequests"][number]];
  await denied(set("bypass"));
  expect(tab.pendingUiRequests.length).toBe(1);
  tab.pendingUiRequests = [];
  tab.ompState.isStreaming = true;
  await denied(set("plan"));
  tab.connectionStatus = "disconnected";
  await denied(set("auto"));
  expect(tab.permissionMode).toBe("ask");
});

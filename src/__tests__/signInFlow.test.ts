import { describe, expect, it } from "bun:test";
import { ANSWERED, readSignIn, refusesApps, whySignInFailed, endsSignIn } from "../lib/signInFlow";

const open = (url: string, says: string, shortcut = "") =>
  `\nOpen this URL in your browser:\n${url}\n${shortcut}${says}\n\n`;

describe("signing in", () => {
  it("finds the page once it is complete", () => {
    const whole = open(
      "https://claude.ai/oauth/authorize?x=1",
      "Complete login in your browser. If the browser cannot reach this machine, paste the final redirect URL or authorization code when prompted.",
      "Local shortcut (this machine only): http://localhost:54545/launch\n"
    );
    expect(readSignIn("")).toEqual({ page: null, question: null, finishing: false });
    expect(readSignIn("\nOpen this URL in your browser:\nhttps://claude.ai/oau").page).toBeNull();
    const { page, question } = readSignIn(whole);
    expect(page).toEqual({ url: "https://claude.ai/oauth/authorize?x=1", code: "", help: "" });
    expect(question).toBeNull();
    for (const asks of [
      "Paste the address from your browser (or the code it shows): ",
      "Paste the authorization code (or full redirect URL):: ",
    ]) {
      const next = readSignIn(`${whole}Waiting for you to finish in the browser…\n${asks}`);
      expect(next.page?.url).toBe("https://claude.ai/oauth/authorize?x=1");
      expect(next.question).toMatchObject({ kind: "paste", secret: false });
    }
    expect(readSignIn(`${whole}Finishing sign-in…\r\n`).finishing).toBe(true);
    expect(readSignIn(open("https://a.com", "A browser window should open. Complete login to finish.")).page?.help).toBe("");
    const again = readSignIn(`${whole}Paste the address from your browser (or the code it shows): ${ANSWERED}Paste the address from your browser (or the code it shows): `);
    expect(again.question?.detail).toContain("did not contain the code");
    expect(again.page).not.toBeNull();
    expect(readSignIn(open("file:///etc/passwd", "x")).page).toBeNull();
  });

  it("shows codes that a page asks for", () => {
    const github = open("https://github.com/login/device", "Enter code: 1A2B-3C4D");
    expect(readSignIn(github).page).toMatchObject({ code: "1A2B-3C4D", help: "" });
    const codex = `${open("https://auth.openai.com/codex/device", "")}Waiting for browser authorization (code: ABCD-12345)…\n`;
    expect(readSignIn(codex).page?.code).toBe("ABCD-12345");
    const kiro = open("https://view.awsapps.com/start", "Confirm code ABCD-EFGH in the browser");
    expect(readSignIn(kiro).page).toMatchObject({ code: "ABCD-EFGH", help: "" });
    expect(readSignIn(`${kiro}Select a Kiro profile\n1. One\n2. Two: `)).toMatchObject({ page: null, question: { kind: "choice" } });
  });

  it("knows where a sign-in ends", () => {
    const page = "https://gitlab.com/oauth/authorize?redirect_uri=vscode%3A%2F%2Fgitlab.gitlab-workflow%2Fauthentication";
    expect(endsSignIn(page, "vscode://gitlab.gitlab-workflow/authentication?code=x")).toBe(true);
    expect(endsSignIn(page, "msteams:/x?code=1")).toBe(false);
    expect(endsSignIn("https://a.com", "x:/")).toBe(false);
  });

  it("asks what the engine asks, one after the other", () => {
    const first = "GitHub Enterprise URL/domain (blank for github.com) (company.ghe.com): ";
    expect(readSignIn(first).question).toEqual({
      kind: "text",
      text: "GitHub Enterprise URL/domain",
      detail: "",
      example: "company.ghe.com",
      secret: false,
      choices: [],
      empty: "Leave it empty for github.com.",
    });
    expect(readSignIn(first + ANSWERED).question).toBeNull();
    const next = readSignIn(`${first}${ANSWERED}${open("https://github.com/login/device", "Enter code: 1A2B-3C4D")}`);
    expect(next.page?.code).toBe("1A2B-3C4D");
    expect(next.question).toBeNull();

    const key = readSignIn(`${open("https://x.ai", "Create an API token, then copy it here.")}Paste your Cloudflare API token (abc): `);
    expect(key.page?.help).toBe("Create an API token, then copy it here.");
    expect(key.question).toMatchObject({ text: "Paste your Cloudflare API token", secret: true, empty: null });
    const then = `${open("https://x.ai", "x")}Paste your token: ${ANSWERED}`;
    expect(readSignIn(then).page).toBeNull();
    expect(readSignIn(`${then}Paste your token: `).page).not.toBeNull();
    expect(readSignIn("Enter your Cloudflare AI Gateway ID: ").question?.secret).toBe(false);
    expect(readSignIn("Perplexity email address for a login code (blank for browser SSO) (user@example.com): ").question).toMatchObject({
      text: "Perplexity email address for a login code",
      empty: null,
    });
  });

  it("turns lists into choices", () => {
    const region = readSignIn("Select Otari region: 1=US (default), 2=EU, 3=Custom (self-hosted) — enter 1, 2, or 3 (1): ").question;
    expect(region).toMatchObject({ kind: "choice", text: "Select Otari region" });
    expect(region?.choices).toEqual([
      { value: "1", label: "US", usual: true },
      { value: "2", label: "EU", usual: false },
      { value: "3", label: "Custom (self-hosted)", usual: false },
    ]);
    const kiro = readSignIn("Select Kiro login method\n1. Identity Center (your AWS organization)\n2. API key (ksk_…)\n3. GitHub (1): ").question;
    expect(kiro?.text).toBe("Select Kiro login method");
    expect(kiro?.choices.map((c) => c.label)).toEqual(["Identity Center (your AWS organization)", "API key (ksk_…)", "GitHub"]);
  });

  it("asks before a risk is taken", () => {
    const risk = readSignIn('⚠ Example: use at your own risk\n\nThe terms forbid\nthis.\n\nType "yes" to accept the risk and continue (yes): ');
    expect(risk.question).toMatchObject({ kind: "accept", text: "Example: use at your own risk", detail: "The terms forbid this." });
  });

  it("says why it failed in words that people know", () => {
    expect(whySignInFailed("12 | throw new Error()\n        ^\nOAuthError: OAuth state mismatch\n   at x.ts:1")).toBe("State mismatch.");
    expect(whySignInFailed("error: Login failed at omp's end.")).toBe("Login failed at Sangi's end.");
    expect(whySignInFailed('error: token exchange failed: 400 {"error":"invalid_grant","error_description":"x"}')).toContain("did not accept the code");
    const why = (text: string) => whySignInFailed(`error: ${text}`);
    expect(why("invalid_grant: Muse Code subscription is inactive")).toBe("Muse Code subscription is inactive.");
    expect(why("Callback ports 1455 and 1457 are in use, but oauth.redirectUri (http://localhost:1455/auth/callback) requires this exact port.")).toStartWith("Another program");
    expect(why("Perplexity send login code failed (403): <!DOCTYPE html><html><p>x")).toBe("Perplexity send login code failed (403).");
    expect(why("Google did not return a refresh token; run /login google-ai-ultra to sign in again")).toBe("Google did not return a refresh token; start the sign-in again.");
    expect(why("workspace can't be used; run /login again and pick another workspace")).toBe("Workspace can't be used; start the sign-in again and pick another workspace.");
    expect(whySignInFailed('error: x failed: 403 {"error":{"message":"No \\"seat\\" left","code":1}}')).toBe('X failed: 403 No "seat" left.');
    expect(whySignInFailed("error: OAuth callback timed out")).toContain("too long");
    expect(whySignInFailed("")).toBe("It ended before it was complete.");
  });

  it("knows who refuses apps", () => {
    expect(refusesApps("https://accounts.google.com/v3/signin")).toBe(true);
    expect(refusesApps("https://claude.ai/login?to=https://accounts.google.com/")).toBe(false);
  });
});

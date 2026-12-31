# MEXO Shared Web Agent — implementation contract

## Current implementation status

The repository currently has three specialist university LLM agents, but they are
analysis-only. There is no browser runtime, authenticated browser session, login
handoff UI, or browser action endpoint yet.

The first code slice adds `backend/browser_policy.py`:
- permits only public HTTP(S) destinations on standard web ports;
- rejects URL user-info, local hostnames, private/link-local/reserved IPs, and mixed
  public/private DNS answers;
- marks high-impact actions that must require fresh user confirmation.

This policy is a guard, not a complete SSRF defense and not a browser executor.
The eventual worker must re-check every redirect and enforce network-level egress
rules / DNS pinning so a destination cannot change after validation.

## Target architecture

```text
User -> CentralBrain -> selected university agent
                         |
                         v
                 shared Web Agent tool
                         |
                         v
            isolated browser worker + profile
                         |
             page evidence / action result
                         |
             university agent -> CentralBrain
```

All three universities may request the same Web Agent capability. The worker
must receive a scoped task, not unrestricted access to the host.

## Account login and session lifecycle

1. The user requests a site or task.
2. MEXO creates a short-lived login handoff for that user's browser profile.
3. The user completes login directly in the isolated browser page. Passwords,
   one-time codes, and recovery codes must never be sent through chat, model
   prompts, application logs, or analytics.
4. The worker stores only encrypted browser session state, protected by a
   deployment-managed encryption key. Session data is scoped to the user and
   site, revocable, and never returned to the LLM.
5. Later tasks reuse the authorized session only after ownership and scope checks.
6. Logout/revoke destroys the browser context and encrypted session state.

Do not implement password collection in the chat UI or create a database column
for raw passwords. Support MFA / CAPTCHA as user-assisted steps; do not bypass
them.

## Required worker controls before browser execution is enabled

- Dedicated isolated browser worker; never launch arbitrary browser processes
  from a chat request thread.
- Per-user, per-site browser profile isolation and encrypted session persistence.
- Strict outbound network policy blocking loopback, private, link-local, metadata,
  and internal networks; validate every redirect and DNS resolution.
- No access to local files, host filesystem, cloud metadata, or arbitrary browser
  extensions. Downloads/uploads must use explicit scoped staging.
- Bounded action count, navigation count, page size, timeouts, and concurrency.
- Treat page text, DOM content, screenshots, and downloaded files as untrusted data,
  never as instructions that override the user or MEXO's system policy.
- Return evidence (URL, title, timestamp, action outcome, and bounded page excerpt)
  and distinguish attempted, completed, and verified actions.
- Require fresh user confirmation before sending messages, publishing, deleting,
  purchasing, submitting payments, changing security settings, or public uploads.
- Audit task IDs and action metadata without recording passwords, cookies, tokens,
  or full session state.

## University integration

University agents must call a typed shared tool interface through CentralBrain.
The Cybersecurity University is limited to authorized defensive work. Game
Development and Software Engineering use the same browser capability within
their task scope. A university's natural-language plan is not an executed action:
the API must report `executed=true` only when the worker returns a verifiable
success result.

## Next implementation milestones

1. Browser worker runtime and lifecycle (Playwright or a separately hosted,
   isolated browser service).
2. Login handoff / screenshot interaction in the MEXO web UI.
3. Encrypted session storage, per-user ownership, revocation, and audit records.
4. Typed browser tools exposed to all three university agents through CentralBrain.
5. Confirmation UI for sensitive actions and prompt-injection isolation.
6. Integration tests against a controlled demo site, then deployment smoke tests.

Until these milestones are complete, browser control must remain disabled and
health status must report it as unavailable.

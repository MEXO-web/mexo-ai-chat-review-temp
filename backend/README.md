# MEXO API backend

Python 3.12 service implementing the MEXO Chat API v1 contract.

## Run locally
The backend imports the pinned ENGINEERING-BRAIN-100K source tree. Clone that repository at commit
\`ed4281d964f0eea87bd3087ee1f1ddba2cdc797e\`, then:

\`\`\`bash
PYTHONPATH=/path/to/ENGINEERING-BRAIN-100K:$PWD/backend python backend/server.py
\`\`\`

## Container
Build and run with a persistent volume mounted at \`/data\`:

\`\`\`bash
docker build -t mexo-api .
docker run --rm -p 8000:8000 -v mexo-data:/data --env-file backend/.env mexo-api
\`\`\`

## Providers
Set \`MEXO_LLM_PROVIDER=openai\` or \`gemini\`, \`MEXO_LLM_MODEL\`, and the corresponding API key.
Set \`TAVILY_API_KEY\` to enable \`POST /api/search\`. Secrets must be configured in the host, never committed.

## Important current limits
- CentralBrain is the real pinned repository implementation, but its current \`handle()\` only classifies/routes and saves tasks.
- LLM response generation is optional and does not perform tools/actions.
- Explicit requests such as «ابحث» or «هاتلي معلومة من النت» now trigger a live Tavily search regardless of the routed university; research-development routing also triggers search automatically. Search requests fail visibly with `503 web_search_unavailable` when Tavily is not configured, rather than pretending a live lookup occurred. The search asks Tavily for extracted page text and passes source URLs and content to the specialist model. Independent claim verification and general iterative tool-calling are not implemented.
- Chat dispatches CentralBrain-routed work to three separate specialist LLM agents: Game Development, Software Engineering, and Cybersecurity. Cross-university routes run the relevant agents concurrently and synthesize their results. Manual department selection invokes only its owning university. Responses expose `universities` and `university_agent_status`; each result is explicitly `analysis_completed` with `executed=false`.
- These are real specialist reasoning calls through the configured LLM provider, not general-purpose tool executors. A draft file named `backend/university_curricula.json` exists in the repository, but it is intentionally not loaded into specialist prompts or used by runtime until the project owner approves the curriculum scope. Filesystem writes, Blender/Unity editing, repository changes, deployments, and security scans remain unavailable until scoped tools are connected. `department_execution_connected` therefore remains `false`.
- SQLite and image uploads require persistent writable storage at \`MEXO_DATA_DIR\`.
- Image uploads are owner-bound in SQLite; the gallery lists only the authenticated device's uploads, and direct image reads enforce the same owner check.
- The browser loads protected images through authenticated fetch requests and temporary object URLs; it does not rely on unauthenticated `<img src>` requests.
- Chat regeneration reuses the latest user turn and replaces its latest brain reply; it does not append a duplicate user message.
- New user turns and generated replies are committed together only after generation succeeds. Provider failures do not leave orphan conversations, and regeneration failures preserve the previous answer.
- Request bodies must be JSON objects; malformed JSON and non-object JSON return a controlled `400 bad_request`. Provider errors return a generic client message without exposing provider response details.
- Routed research-development requests automatically call the configured Tavily search endpoint and pass returned titles, snippets, and URLs to the answer model. Search results are leads, not independently verified page contents.
- Backend integration tests cover upload ownership, gallery retrieval, device proof, and regeneration.
- `/api/health` reports non-secret runtime readiness fields, including provider/model configuration, official brain context, device-proof requirement, and storage writability. Writability does not prove that the host disk is persistent; verify the Render disk mount separately.
- Configure CORS to the exact frontend origin in production and put this service behind HTTPS and authentication before exposing it publicly.

## Official MEXO brain context

The container also checks out the public `MEXO-web/brain` rules repository at
`8a1fe851c751c765e1c7c3ccd212d4f6dd9bc4ac`. `backend/brain_context.py` injects the
core owner rules and the most relevant sections from `مهندس عالم مفتوح.md` into
each model request. The source repository is read-only and is not modified.
The historical `sources.md` file is intentionally not sent to the model.

## Device workspace proof

Each browser profile registers a random 256-bit device secret using the shared access-token gate.
Subsequent API calls must present both the device ID and its secret; the server stores only a SHA-256
digest and checks ownership for conversations and uploads. This is stronger than trusting a client-
supplied device ID alone, but it is not a full account identity system: anyone who possesses the
shared access token can enroll another device. Use per-user authentication before treating this as
strong multi-user isolation.

## Per-phone conversations

Each browser profile creates a separate random device ID and 256-bit device secret. Conversation listing, reads, deletion, uploads, gallery results, and image reads are scoped to that device. Two phones therefore have separate chat histories even when they share the same network/IP.

This is device-local separation, not account login or cross-device sync. The service access token is shared; anyone holding it can enroll another browser profile. Clearing browser site data creates a new empty device workspace and does not recover the old chat history.

## Conversation context and CentralBrain task isolation

The chat API sends up to the previous 12 messages (each clipped to 2,000 characters) from the same device-owned conversation to the answer model. Regeneration uses the history before the last user turn, so the previous answer is not fed back as context. CentralBrain task records are stored under a project namespace derived from the authenticated device ID.

The department selector is enforced by the backend: a valid explicit key overrides the classifier's primary route, preserves the original ranking as classifier evidence, and writes a separate override event to the CentralBrain audit log. Invalid keys return `400 bad_department`.

## Shared Web Agent (in progress)

`browser_policy.py` contains the first navigation-safety primitives for the planned shared browser worker. It rejects non-public destinations and identifies high-impact actions that require explicit confirmation. This is not a browser executor: browser runtime, login handoff, encrypted session persistence, UI integration, and university tool dispatch are not implemented yet. See `docs/WEB_AGENT_IMPLEMENTATION.md` for the required architecture and milestones. Do not collect passwords in chat or enable browser execution until the worker's network isolation and session protections are in place.

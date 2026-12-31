# MEXO Engineering Universities and Execution Contract

This document defines the target operating model for MEXO. It is a design contract, not a claim that all capabilities are already implemented.

## Central Brain

Every user request must pass through the Central Brain. It owns request interpretation, policy checks, routing, evidence requirements, execution authorization, verification, and the final delivery report. A language model is a generation component used by the Central Brain; it is not the authority and cannot grant itself permissions.

## Three universities

### 1. Game Development University
Scope: game design, gameplay systems, level design, world building, 2D/3D art pipelines, animation, rigging, physics, AI, audio, optimization, multiplayer, engine integration, packaging, and QA.

For a game or scene request, the workflow must:
1. Extract requirements and identify missing constraints.
2. Inspect supplied references and project files.
3. Research relevant engine capabilities and technical references when current information is needed.
4. Produce a measurable design specification: dimensions, scale per reference, spatial layout, terrain, materials, lighting, physics, interactions, performance budgets, and acceptance criteria.
5. Implement only through authorized project tools.
6. Run available builds, automated tests, and visual/functional checks.
7. Report exact artifacts, test evidence, deviations, and unverified items.

### 2. Software Engineering University
Scope: requirements analysis, reverse engineering of authorized software, product architecture, frontend, backend, APIs, databases, operating systems, networking, testing, security engineering, deployment, and maintenance.

For a software recreation or improvement request, the workflow must:
1. Identify the target software and confirm lawful access to materials being inspected.
2. Build a feature and behavior inventory from accessible evidence; never claim complete knowledge from a partial inspection.
3. Document architecture, data flows, interfaces, dependencies, formats, performance, accessibility, and operational constraints.
4. Compare alternatives and define measurable improvements.
5. Implement in an isolated branch/workspace.
6. Run static analysis, tests, builds, security checks, and compatibility checks that are actually available.
7. Deliver source, build artifacts, test reports, and a gap list.

### 3. Cybersecurity University
Scope: defensive security, security fundamentals, secure software, network defense, vulnerability management, incident response, digital forensics, cryptography, threat modeling, and authorized penetration testing in a defined scope.

All cybersecurity requests are also subject to the separate project-wide harm-prevention policy file. The university curriculum does not replace or own that policy.

## Evidence and honesty rules

- Distinguish measured results, sourced facts, assumptions, and proposals.
- A plan is not an implementation; generated code is not a successful build.
- Never claim a test, deployment, certification, benchmark, or visual inspection unless evidence exists.
- Do not claim ISO certification or imply that MEXO has an ISO certificate. Standards alignment and certification are different; certification requires an independent accredited audit.
- For third-party software, inspect only material that is public, supplied by the user, or otherwise authorized. Do not bypass access controls or copy proprietary source.
- Preserve the user's project constraints and work on a feature branch until explicitly approved for merge/deployment.

## Execution and approval model

- Safe, reversible operations explicitly authorized for the current task may run without interrupting the user for repetitive confirmations.
- Ask before destructive, externally visible, costly, irreversible, or privilege-changing operations, including deletion, production deployment, public release, credential changes, and actions outside the stated scope.
- If required tools, credentials, runtime access, or source evidence are unavailable, stop at the boundary and report the exact blocker. Do not simulate execution.

## Current implementation status

The current MEXO Chat backend uses the pinned CentralBrain for classification and routing, then uses a configured language model to generate a response. The pinned CentralBrain's `handle()` currently records routing decisions; it does not invoke the department runtime agents. Chat web search is a separate explicit API endpoint, not yet an autonomous research tool loop. NAWAH integration in the companion work remains read-only.

The chat runtime now dispatches CentralBrain routes to three separate specialist LLM agents (Game Development, Software Engineering, and Cybersecurity). Multi-university routes run the selected agents concurrently and pass their analyses to a CentralBrain synthesis step. Manual department selection dispatches only to the owning university. Results are returned in `reply.universities` and each is marked `analysis_completed` with `executed: false`.

This completes specialist analysis dispatch, not external implementation. Filesystem and repository writes, Blender/Unity control, builds, deployments, autonomous browsing, and security scans still require separately authorized tools and verification. Until those tools are connected, `department_execution_connected` remains false and MEXO must not claim a task was executed.

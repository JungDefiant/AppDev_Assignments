
# AD371 - Strangler Fig Lab

## Incremental Modernization of a Legacy Monolith

A working prototype of the Strangler Fig pattern: a legacy monolith and a modernized microservice **coexist** behind a single Nginx API gateway on port `:8080`. Nothing is rewritten in a big bang. Domains are extracted one at a time, the gateway decides who answers each route, and a migration dashboard proves - request by request - which implementation served each call, and how fast it answered.

**Project layout**

```
StranglerFigLab/
|-- docker-compose.yml          # Service topology: gateway + legacy + modern
|-- README.md                   # This document
|-- gateway/
|   |-- nginx.conf              # Service C: routing rules (the strangler facade)
|   `-- dashboard/
|       |-- index.html          # Migration dashboard, served BY the gateway
|       `-- favicon.ico         # Lab icon (fig-leaf, generated)
|-- legacy-monolith/
|   |-- Dockerfile              # Service A container
|   `-- server.js               # Service A: /api/users + /api/orders (legacy format)
`-- modern-service/
    |-- Dockerfile              # Service B container
    `-- server.js               # Service B: /api/orders v2.0 + /api/inventory
```

---

## 1) Application Context & Migration Plan

### 1.1 The legacy context

The starting point is a classic on-premise monolith: user management, product catalog, and order processing all live in **one codebase** talking to **one shared database**. The concrete pain:

- **Deployment blast radius.** Shipping a small catalog fix means re-deploying the whole application - including the checkout logic. A regression in any module can take orders down.
- **A single shared connection pool.** Every domain queues behind every other domain; user lookups wait behind checkout transactions (simulated here as a 380-640 ms latency).
- **A frozen wire format.** Flat pipe-delimited records, string decimals, no line-item detail - public consumers depend on it, which makes change risky.

The modernization strategy is deliberately **incremental (Strangler Fig)**: put a routing facade in front first, grow the modern services around the monolith domain by domain, and only decommission the monolith when it no longer receives traffic. Legacy and modernized components coexist at every step, and every cutover has an instant rollback lever.

### 1.2 Architectural diagram - the Strangler Fig routing pattern

```mermaid
flowchart TB
    subgraph CLIENT["Client tier - single public origin"]
        DASH["Migration dashboard
(static page served by the gateway)"]
        CURL["curl / API consumers"]
    end

    GW["SERVICE C - Strangler Fig API Gateway (Nginx)
container: strangler_gateway
THE ONLY public port :8080
All route decisions live here"]

    subgraph LEGACY["SERVICE A - Legacy Monolith (Node.js)
container: legacy_service :3000 (internal only)"]
        LU["GET /api/users
legacy flat pipe format"]
        LO["GET /api/orders
legacy format (rollback pin only)"]
        LDB[("Shared legacy RDBMS
users + catalog + orders
simulated in-process")]
    end

    subgraph MODERN["SERVICE B - Modern Microservice (Node.js)
container: modern_service :3001 (internal only)"]
        MO["GET /api/orders
schema v2.0 - itemized totals"]
        MI["GET /api/inventory
NEW domain, no legacy predecessor"]
        MDB[("Decoupled datastore
own persistence, CDC-fed replica
simulated in-process")]
    end

    DASH -->|":8080"| GW
    CURL -->|":8080"| GW

    GW -->|"/api/users + /api/* catch-all - NOT YET MIGRATED"| LU
    GW -.->|"X-API-Version: legacy - rollback pin"| LO
    GW -->|"/api/orders - default (MIGRATED)"| MO
    GW -->|"/api/inventory - NEW domain"| MI

    LU --- LDB
    LO --- LDB
    MO --- MDB
    MI --- MDB

    CDC["Production design: Debezium CDC over Kafka
legacy orders table -> change events -> Service B replica store
(NOT application-level dual writes)"]
    LDB -.->|"row-level change events"| CDC
    CDC -.->|"sync feed during coexistence"| MDB

    style GW fill:#2e3d28,stroke:#a9d468,color:#e9e4d4
    style MODERN fill:#16221a,stroke:#a9d468,color:#e9e4d4
    style LEGACY fill:#241c10,stroke:#d9a441,color:#e9e4d4
```

Reading the diagram: clients only ever speak to the gateway. Solid arrows through the gateway are the live routes; the dotted arrow is the rollback pin (a request header flips `/api/orders` back to the monolith with zero client code changes); the dashed data path at the bottom is the production data-coexistence design (Debezium CDC), which the prototype simulates with a seeded replica store.

### 1.3 Phased migration roadmap

| Phase | Focus | Key activities | Exit criteria |
|---|---|---|---|
| **Phase 0 - Assessment** | Understand before touching anything | Map the monolith domains (users, catalog, orders); identify seams and bounded contexts; baseline latency and deployment-frequency metrics; build the risk register | Domain boundaries + full route inventory documented; stakeholders sign off on the incremental strangler approach (explicitly rejecting a big-bang rewrite) |
| **Phase 1 - Strangler Proxy (ingress setup)** | Put a facade in front; change nothing else | Deploy the Nginx gateway as the single ingress on `:8080`; route **100% of traffic to the monolith unchanged**; clients keep their existing base URLs | All production traffic flows through the gateway; direct client-to-monolith paths are closed; rollback is a one-line DNS/proxy revert |
| **Phase 2 - Component extraction** | Grow the modern services around the host | Extract the **Orders read path** into Service B with schema v2.0 behind the same public route; build the new **Inventory** domain natively in Service B; sync data with **Debezium CDC** (not dual writes); canary traffic and compare latency/payloads; rehearse the `X-API-Version: legacy` rollback pin | Orders served by Service B at functional parity with far lower p95 latency; CDC lag near zero; rollback pin exercised successfully |
| **Phase 3 - Monolith decommissioning (cutover)** | Retire deliberately, not abruptly | Freeze legacy orders code; cut the remaining write paths over to Service B; soak period with CDC still running; stop the CDC feed once legacy writes cease; archive the monolith and the shared database; `/api/users` is either extracted next or kept on the frozen monolith | Monolith receives **zero** production traffic; decommissioned artifacts archived; only the gateway + microservices remain |

**Mapping to this prototype:** the lab ships mid-Phase-2. The gateway, the extracted Orders domain, the new Inventory domain, and the rollback pin are all live; `/api/users` still runs on the monolith (Phase 2/3 work), which is exactly what makes the fault-isolation drill meaningful.

### 1.4 Data coexistence strategy (avoiding the dual-write trap)

During Phase 2 both implementations are alive, so data has to stay consistent between the monolith's shared database and the modern service's own store. Three options were considered:

1. **Share the legacy tables indefinitely** - rejected. It recreates the coupling the migration is meant to remove: a schema change in the monolith can break the microservice, and the failure domains stay welded together. It is only acceptable as a short-lived transitional step.
2. **Application-level dual writes** - rejected. Two write paths in two codebases drift silently: one succeeds, the other fails, and nobody notices until the stores disagree. Dual writes are the classic blind spot of naive strangler migrations.
3. **Change Data Capture (Debezium)** - selected. Debezium reads the legacy database's transaction log (binlog/WAL) and streams row-level change events into Kafka; the modern service materializes them into **its own decoupled datastore**. There is exactly one writer (the monolith) during coexistence, so divergence is structurally impossible. Writes cut over to the microservice only after parity checks pass, and the CDC feed is stopped in Phase 3.

**In this prototype** the modern service's `cdcReplicaStore` (in `modern-service/server.js`) stands in for that CDC-fed replica: the same three orders exist in both services, but each implementation owns its own copy. The `dataSource` field in its responses documents the difference.

### 1.5 Summary of evaluated migration and modernization tools

| Tool | Category | What it is actually designed for | Role in this project | Viability notes (limitations) |
|---|---|---|---|---|
| **Docker** | Containerization | Packaging an app plus its runtime into isolated, portable images | Containers for Service A and Service B, with the gateway as a third container | Packages and isolates - it does **not** refactor code. The monolith's business logic still had to be re-implemented deliberately in the extracted service. |
| **Docker Compose** | Single-host orchestration | Declaring and running multi-container applications locally | Wires the three services onto one bridge network; only the gateway publishes a host port | Local/dev scope only; production would use Kubernetes, ECS, or similar - no rescheduling or multi-host placement. |
| **Nginx** | Reverse proxy / L7 gateway | HTTP routing, load balancing, static file serving | Service C - the strangler facade: all routing rules, the rollback pin, the fail-fast timeouts, and it serves the dashboard (single origin, no CORS) | Pure routing; contains no domain logic. Runtime upstream resolution needs a DNS resolver configured (Docker's embedded DNS). |
| **Debezium (on Kafka Connect)** | Change Data Capture | Log-based streaming of row-level changes from a database's transaction log into Kafka topics | The chosen Phase-2 data sync mechanism: legacy orders table -> Kafka -> Service B replica store, replacing dual writes | It syncs **data**, not business logic - it cannot extract or transform application code. Requires access to the DB's binlog/WAL. The write cutover itself remains an application-level change. |
| **AWS DMS** | Database migration service | Homogeneous or heterogeneous database migration, plus ongoing CDC replication between supported engines | Evaluated as the alternative to Debezium when the extraction also involves changing the database engine (e.g., Oracle -> PostgreSQL) | Migrates **data** only - it will not decompose a monolith or carry over application logic. |
| **Azure Migrate** | Server discovery, assessment, lift-and-shift | Discovering and assessing on-prem servers and replicating whole VMs into Azure | Evaluated for Phase 0 discovery and for a possible preliminary IaaS move - explicitly **not** for the modernization itself | A block/VM-level server mover: it has no understanding of application internals and cannot extract business logic or split a codebase. |

The tools were each matched to what they are genuinely designed to do: Docker/Compose for isolation and wiring, Nginx for the routing facade, Debezium for data coexistence, and the cloud migration services evaluated as engine/VM movers rather than as refactoring magic.

---

## 2) Setup & Execution Guide

### 2.0 Prerequisites

- **Docker Desktop** (with Compose v2+, bundled) running on the host
- Port **8080** free on the host (the only port this lab publishes)
- On Windows PowerShell, use **`curl.exe`** for the tests below - plain `curl` is an alias for `Invoke-WebRequest` and behaves differently

### 2.1 Launch the gateway, legacy service, and modern service

```powershell
cd C:/Users/Bade/Documents/School/AppDev_Assignments/AD371/Assignments/StranglerFigLab
docker compose up --build --detach
docker compose ps
```

Wait for the three containers to report healthy/running: `legacy_service`, `modern_service`, `strangler_gateway`. Open the dashboard in a browser:

```
http://localhost:8080/
```

Click **RUN FULL ROUTE SWEEP** (or the per-route RUN buttons). Every probe is issued from the page to the single gateway origin; each result card shows which backend answered (from the `X-Served-By` response header), the HTTP status, the measured latency, and the response payload for schema comparison.

### 2.2 Test both legacy and modernized endpoints through the gateway

**Legacy route - still served by the monolith (expect ~400-650 ms and the flat pipe format):**

```powershell
curl.exe -i http://localhost:8080/api/users
```

Expected markers: `HTTP/1.1 200 OK`, `X-Served-By: legacy-monolith`, `X-Engine-Version: MONOLITH-v4.2.1`, and a body whose `schema` is `LEGACY_FLAT_PIPE_v1` with pipe-delimited rows like `u_1001|Alice Henderson|alice.henderson@legacycorp.local|ACTIVE|2019-01-15`.

**Migrated route - served by the modern microservice (expect single-digit ms and schema v2.0):**

```powershell
curl.exe -i http://localhost:8080/api/orders
```

Expected markers: `HTTP/1.1 200 OK`, `X-Served-By: modern-microservice`, `X-Schema-Version: 2.0`, and a structured body: camelCase keys, `items` arrays, computed `totals`, ISO-8601 timestamps, and a `pagination` block.

**New domain - born in the modern service (no legacy predecessor):**

```powershell
curl.exe -i http://localhost:8080/api/inventory
```

Expected markers: `X-Served-By: modern-microservice` and an `inventory` array with per-SKU availability (`onHand`, `reserved`, `available`, `reorderThreshold`).

**Gateway self-health:**

```powershell
curl.exe -i http://localhost:8080/healthz
```

**Strangler default:** any unmigrated `/api/*` path still lands on the monolith (the fig seedling). For example `/api/catalog` returns the monolith's own legacy 404 envelope - proving the catch-all routes to the legacy side:

```powershell
curl.exe -i http://localhost:8080/api/catalog
```

### 2.3 Rollback pin - flip the migrated route back to the monolith

The gateway routes `/api/orders` to the modern service by default. Sending the `X-API-Version: legacy` header pins the request back to the monolith - the cutover rollback lever, exercised without touching any client code:

```powershell
curl.exe -i -H "X-API-Version: legacy" http://localhost:8080/api/orders
```

Expected markers: `X-Served-By: legacy-monolith`, the `LEGACY_FLAT_PIPE_v1` schema, and monolith-level latency - same public URL, different backend. (The dashboard exposes the same drill as a checkbox on the `/api/orders` probe.)

### 2.4 Simulate service isolation tests (negative test)

This is the proof that the extracted domain is decoupled from the monolith's failure domain:

```powershell
docker stop legacy_service
```

**1) The migrated domain must keep working, zero degradation:**

```powershell
curl.exe -i http://localhost:8080/api/orders      # expect 200 OK, X-Served-By: modern-microservice
curl.exe -i http://localhost:8080/api/inventory   # expect 200 OK, X-Served-By: modern-microservice
```

**2) The stopped legacy route must fail fast and cleanly - a 502 from the gateway, not a hang:**

```powershell
curl.exe -i http://localhost:8080/api/users        # expect 502 Bad Gateway within a few seconds, cleanly
```

The gateway's fail-fast timeouts (`proxy_connect_timeout 2s`, `proxy_read_timeout 5s`) turn the dead backend into a clean 502 within a few seconds (the measured run took ~4 s including Docker DNS retries on the stopped container name) - never an indefinite hang. Watch the same drill in the dashboard: re-run the sweep while the monolith is stopped and only the `/api/users` probe fails - the request log records the 502 and the tally counts it under FAILED, while the MODERN badges stay green.

### 2.5 Restore and teardown

```powershell
docker compose start legacy_service    # bring the monolith back (or: docker start legacy_service)
docker compose ps                       # confirm healthy again, then re-run the sweep
docker compose down                     # stop and remove everything
```
Add `--rmi local` to `docker compose down` if you also want to remove the locally built images.

---

## 3) AI Disclosure & Prompt Appendix

**AI tool(s) used:** GLM 5.3 hosted on GreenPT

**Exact prompt submitted:**

<details>
<summary>Original Prompt</summary>

Act as an Enterprise Cloud Architect and Application Modernization specialist. I need to modernize a legacy on-premise monolithic web application using the Strangler Fig Pattern and containerized microservices.

The Legacy Context:
- Monolithic backend running user management, product catalog, and order processing in a single codebase with a shared database.
- High deployment risk: deploying a small fix to the catalog risks breaking order checkout.

The Assignment Deliverables:
    Modernization & Migration Assessment:
   - A phased modernization roadmap (Phase 1: Ingress proxy setup, Phase 2: Domain extraction, Phase 3: Monolith decommissioning).
   - Evaluation of at least two migration tools (Debezium for database sync, Docker for containerization).
    - Working Strangler Fig Prototype (Node.js, Python, or Go via Docker Compose):
   - Service A (Legacy Monolith): Serves /api/users and /api/orders (legacy implementation with simulated legacy response format).
   - Service B (Modern Microservice): Serves modernized, optimized endpoints (e.g., /api/orders v2 or /api/inventory with faster response times and updated JSON schema).
   - Service C (API Gateway / Reverse Proxy): An Nginx, Traefik, or lightweight gateway listening on a single public port (e.g., :8080) that transparently routes legacy traffic to Service A and migrated domain paths to Service B.

    Minimal Frontend or Dashboard:
   - A web dashboard or client page that issues requests to the single gateway and displays whether each response was served by the 'Legacy Monolith' or the 'Modernized Microservice', including response latency.

Provide the Docker Compose file, API gateway configuration, application source code for both services, and step-by-step setup commands.

Create the project in the Assignments/AD371 folder.

Use the following structure for the README file:
"1) Application Context & Migration Plan:
    - Architectural diagram showing the Strangler Fig routing pattern. Create the diagram using Mermaid.
    - Phased migration roadmap (Assessment Strangler Proxy Component Extraction Cutover) as a table.
    - Summary of evaluated migration and modernization tools.

2) Setup & Execution Guide: Exact commands to:
    - Launch the gateway, legacy service, and modern service (docker compose up --build).
    - Test both legacy and modernized endpoints through the gateway.
    - Simulate service isolation tests.

3) AI Disclosure & Prompt Appendix:
    - AI tool(s) used (ChatGPT, Claude, Gemini, etc.).
    - The exact prompts submitted.
    - The following text; DO NOT answer the questions.

```
1) The "Big Bang" Hallucination: Did the AI propose shutting down the legacy system and rewriting everything simultaneously?
- Correction: Reject this approach. Verify that the proposal uses an incremental pattern (e.g., Strangler Fig) where legacy and modernized components coexist.

2) Unified Ingress Boundary: Does the client interact with a single API Gateway endpoint, or did the AI require the client to change its base URLs to hit the new service directly?
- Correction: The API Gateway must shield clients from internal architectural refactoring. The public interface should remain consistent.

3) Dual-Write / Data Decoupling Blind Spot: Did the AI address how data is synchronized between the legacy database and the newly extracted microservice database, or did it assume both services share the exact same legacy database tables indefinitely?

4) Tool Viability: Are the evaluated migration tools (e.g., AWS DMS, Azure Migrate, Docker, Debezium) used in scenarios matching their actual design, or did the AI hallucinate their capabilities (e.g., claiming a block-level server migrator can automatically extract business logic)? 
```

4) QA Test Summary: Completed checklist documenting transparent routing, fault isolation, and console health.

- [] 1. Transparent Ingress Routing Verification:
	- [] Requests to legacy paths (e.g., /api/users) route seamlessly through the gateway to the Legacy Monolith (returning HTTP 200 OK and a legacy payload identifier).
	- [] Requests to the newly migrated path (e.g., /api/orders or /api/inventory) route through the gateway to the Modern Microservice (returning HTTP 200 OK and modern response headers/payload).

- [] 2. Fault Isolation & Decoupling Test (Negative Test):
	- [] Stop or crash the Legacy Monolith service (docker stop legacy_service).
	- [] Verify that calls to the Modernized Microservice continue to operate with 200 OK and zero degradation, proving that the domain has been decoupled from the monolith's failure domain.
	- [] Verify that calls to the stopped legacy route fail gracefully with a clean 502 Bad Gateway from the gateway rather than hanging indefinitely.

- [] 3. UI & Responsive Design (If using a dashboard):
	- [] The migration status dashboard renders cleanly across desktop (1920x1080) and mobile viewports.
	- [] Displays clear visual indicators distinguishing legacy-served vs. modern-served requests.

- [] 4. Browser Console & Gateway Health:
	- [] DevTools Network tab shows all requests routed to the single gateway origin port (no cross-origin CORS hacks between separate client ports).
	- [] DevTools Console is free of unhandled JavaScript runtime exceptions.
"

DO NOT fill out the checklist.

</details>

---
**Modernization & Migration Audit Checklist**

*The "Big Bang" Hallucination: Did the AI propose shutting down the legacy system and rewriting everything simultaneously?*
- Correction: Reject this approach. Verify that the proposal uses an incremental pattern (e.g., Strangler Fig) where legacy and modernized components coexist.

The AI never proposed shutting down the legacy system and rewriting everything.


*Unified Ingress Boundary: Does the client interact with a single API Gateway endpoint, or did the AI require the client to change its base URLs to hit the new service directly?*
- Correction: The API Gateway must shield clients from internal architectural refactoring. The public interface should remain consistent.

The client interacts with a single API Gateway endpoint and the API Gateway handles routing. At no point is the client required to change its base URL to hit the new service. This is proven for endpoints that are routed to both the legacy and modern serveers. Running against these endpoints with the legacy server down will still work since the modern server is connected. Endpoints only routed to the legacy server fill fail.


*Dual-Write / Data Decoupling Blind Spot: Did the AI address how data is synchronized between the legacy database and the newly extracted microservice database, or did it assume both services share the exact same legacy database tables indefinitely?*

Yes, the AI addressed data synchronization between both databases. One note is that the 'databases' are simulated on each server as simple JSON maps and not full solutions.


*Tool Viability: Are the evaluated migration tools (e.g., AWS DMS, Azure Migrate, Docker, Debezium) used in scenarios matching their actual design, or did the AI hallucinate their capabilities (e.g., claiming a block-level server migrator can automatically extract business logic)?*

The AI "simulated" the capabilities of Debezium CDC with notable differences. The databases are JSON maps instead of MySQL/Postgres containers, there is no Kafka container pointed at the legacy database, and there is no consumer in the modern service. Everything is simulated using nginx and Docker containers.


---

## 4) QA Test Summary

Completed checklist documenting transparent routing, fault isolation, and console health.

- [x] 1. Transparent Ingress Routing Verification:
  - [x] Requests to legacy paths (e.g., `/api/users`) route seamlessly through the gateway to the Legacy Monolith (returning HTTP 200 OK and a legacy payload identifier).
  - [x] Requests to the newly migrated path (e.g., `/api/orders` or `/api/inventory`) route through the gateway to the Modern Microservice (returning HTTP 200 OK and modern response headers/payload).

- [x] 2. Fault Isolation & Decoupling Test (Negative Test):
  - [x] Stop or crash the Legacy Monolith service (`docker stop legacy_service`).
  - [x] Verify that calls to the Modernized Microservice continue to operate with 200 OK and zero degradation, proving that the domain has been decoupled from the monolith's failure domain.
  - [x] Verify that calls to the stopped legacy route fail gracefully with a clean 502 Bad Gateway from the gateway rather than hanging indefinitely.

- [x] 3. UI & Responsive Design (If using a dashboard):
  - [x] The migration status dashboard renders cleanly across desktop (1920x1080) and mobile viewports.
  - [x] Displays clear visual indicators distinguishing legacy-served vs. modern-served requests.

- [x] 4. Browser Console & Gateway Health:
  - [x] DevTools Network tab shows all requests routed to the single gateway origin port (no cross-origin CORS hacks between separate client ports).
  - [x] DevTools Console is free of unhandled JavaScript runtime exceptions.

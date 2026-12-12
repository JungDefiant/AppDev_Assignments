# Event-Driven Job Queue (Node.js + RabbitMQ)

AD371 assignment: a decoupled, event-driven service demonstrating **synchronous REST ingestion** (HTTP `202 Accepted`) and **asynchronous message-queue processing** (RabbitMQ worker with explicit ACK/NACK semantics, retries, and dead-lettering).

---

## Architecture Topology & Data Flow

```mermaid
flowchart LR
    C(("CLIENT<br/>(browser / curl)"))

    subgraph PRODUCER["REST PRODUCER — src/server.js (node:http)"]
        IN["POST /api/jobs<br/><i>validate input</i>"]
        ST["GET /api/jobs/:id<br/><i>status polling</i>"]
    end

    subgraph MQ["MESSAGE QUEUE — RabbitMQ 3.13 broker (Docker Compose)"]
        DX["jobs.dx<br/><i>direct exchange, durable</i>"]
        Q["jobs.process<br/><i>durable queue</i>"]
        DLX["jobs.dlx<br/><i>dead-letter exchange</i>"]
        DQ["jobs.dead<br/><i>parking-lot queue</i>"]
    end

    subgraph CONSUMER["WORKER CONSUMER — src/worker.js"]
        W["consume · prefetch(1)<br/>3–5 s simulated work<br/>ACK / NACK logic"]
    end

    DB[("STATUS STORE<br/>SQLite jobs.db (WAL)<br/>src/jobStore.js<br/>queued · processing · completed · failed")]

    C -- "1. POST /api/jobs<br/>{type, data}" --> IN
    IN -- "4. 202 Accepted + Job ID<br/>(immediate, &lt;100 ms)" --> C
    IN -- "2. INSERT job<br/>(status = queued)" --> DB
    IN -- "3. PUBLISH persistent message<br/>(routing key: job.new)" --> DX
    DX -- "route to queue" --> Q
    Q -- "5. DELIVER (unacked)" --> W
    W -- "7. ACK (success) ·<br/>NACK requeue=true (transient) ·<br/>NACK requeue=false (attempts = MAX)" --> Q
    Q -. "attempts exhausted →<br/>dead-letter" .-> DLX
    DLX -.-> DQ
    W -- "6. WRITE status transitions<br/>(processing / completed / failed)" --> DB
    C -- "8. GET /api/jobs/:id (poll)" --> ST
    ST -- "7. READ status" --> DB
```

### Step-by-step data flow

| # | Step | Component |
|---|------|-----------|
| 1 | Client submits `POST /api/jobs` with a JSON payload | REST Producer |
| 2 | Producer validates input and inserts the job as `queued` | Status Store (SQLite, WAL) |
| 3 | Producer publishes a **persistent** message (`job.new`) to `jobs.dx` | Message Queue (RabbitMQ) |
| 4 | Producer returns **HTTP 202 Accepted** immediately with the Job ID (< 100 ms) | REST Producer |
| 5 | Message routed to the durable `jobs.process` queue and delivered to the worker (unacked, `prefetch(1)`) | Message Queue |
| 6 | Worker marks the job `processing` (`attempts += 1`), simulates 3–5 s of work | Worker Consumer |
| 7 | Worker writes the terminal status: `completed` (ACK) / `failed` (NACK, dead-lettered to `jobs.dead`) | Status Store |
| 8 | Client polls `GET /api/jobs/:id` until a terminal status | REST Producer ↔ Status Store |

**Delivery guarantee:** at-least-once. Messages are persistent, the queue is durable, and acknowledgments are explicit — if the worker crashes mid-job, the unacked message is redelivered. Retries are capped (default 3, `MAX_ATTEMPTS`), after which the message is dead-lettered to `jobs.dead` instead of being lost.

### Components

| Component | Implementation |
|-----------|----------------|
| **REST Producer** | Zero-dependency `node:http` API (`src/server.js`) — `POST /api/jobs` (202 + Job ID), `GET /api/jobs/:id` (status polling), plus an HTML dashboard at `/` with live 1.5 s polling badges |
| **Message Queue** | RabbitMQ 3.13 via Docker Compose (`docker-compose.yml`) — durable `jobs.process` queue, dead-letter exchange `jobs.dlx` routing rejects to `jobs.dead`, management UI on port 15672 |
| **Worker Consumer** | Node process (`src/worker.js`) — explicit ACK on success, NACK + requeue on transient failure, NACK + dead-letter after max attempts (default 3, `MAX_ATTEMPTS`) |
| **Status Store** | SQLite (`node:sqlite`, no dependency) in WAL mode (`src/jobStore.js`) — shared by API and worker so `GET /api/jobs/:id` reports `queued → processing → completed/failed` |

### Project layout

```
EventDrivenJobs/
├── docker-compose.yml    # RabbitMQ 3.13 broker (+ management UI)
├── package.json
├── scripts/smoke-test.js # end-to-end verification (spawns API + worker)
└── src/
    ├── server.js         # REST producer  (POST /api/jobs, GET /api/jobs/:id, dashboard)
    ├── worker.js         # AMQP consumer (ACK / NACK / dead-letter logic)
    ├── broker.js         # shared topology: exchanges, queues, bindings, publisher
    ├── jobStore.js       # SQLite status store (node:sqlite, WAL)
    ├── validation.js     # POST /api/jobs input validation
    └── public/index.html # live dashboard
```

---

## Prerequisites & Run Guide

**Prerequisites:**

- **Node.js ≥ 22.9** (`node --version` — the code uses `node:sqlite` and `--env-file-if-exists`)
- **Docker** with Compose v2 (`docker compose version`)
- **curl** (or any HTTP client) for the sample requests

### 1. Install dependencies

```bash
cd AD371/Assignments/EventDrivenJobs
npm install          # installs the single runtime dependency (amqplib)
```

### 2. Start the message broker

```bash
npm run broker:up    # = docker compose up -d --wait (RabbitMQ 3.13, durable volume)
```

Verify the broker is healthy:

```bash
docker compose ps    # the rabbitmq service should report "healthy"
```

RabbitMQ management UI: **http://localhost:15672** (guest / guest) — watch `jobs.process` drain and `jobs.dead` collect rejects.

### 3. Start the API server and worker process

Use **two separate terminals** — the producer and the consumer are independent processes:

```bash
# Terminal A — start the REST API (defaults to http://127.0.0.1:3000)
npm run api

# Terminal B — start the worker consumer
# (run the same command in more terminals to scale out parallel workers)
npm run worker
```

The dashboard is served at **http://127.0.0.1:3000/** (submit form + live 1.5 s polling status badges).

### 4. Submit a sample payload

```bash
curl -i -X POST http://127.0.0.1:3000/api/jobs \
  -H "Content-Type: application/json" \
  -d '{"type":"image.resize","data":{"source":"banner.png","width":1280}}'
```

Expected response — **HTTP 202 Accepted**, returned immediately (< 100 ms):

```json
{ "id": "<JOB_ID>", "status": "queued", "statusUrl": "/api/jobs/<JOB_ID>" }
```

### 5. Poll for status

```bash
# repeat until status becomes "completed" (the worker simulates 3–5 s of work)
curl http://127.0.0.1:3000/api/jobs/<JOB_ID>
```

Expected progression: `queued` → `processing` → `completed` (or `failed` after retries).

### Extra: failure / retry / dead-letter demos

```bash
# transient failure: NACK + requeue, succeeds on retry
curl -X POST http://127.0.0.1:3000/api/jobs -H "Content-Type: application/json" \
  -d '{"type":"report.generate","simulateTransientFailure":true}'

# permanent failure: 3 attempts -> failed + dead-lettered to jobs.dead
curl -X POST http://127.0.0.1:3000/api/jobs -H "Content-Type: application/json" \
  -d '{"type":"email.send","simulatePermanentFailure":true}'
```

### Extra: automated end-to-end verification

```bash
npm run smoke       # spawns its own API + worker, asserts all outcomes
```

### API reference

| Method | Path            | Description |
|--------|-----------------|-------------|
| POST   | `/api/jobs`     | Submit a job. Returns **202** `{id, status:"queued", statusUrl}` immediately. `400` on validation errors, `503` if the broker is unreachable. |
| GET    | `/api/jobs/:id` | Current status: `{id, status, attempts, maxAttempts, result, error, ...}`. `404` if unknown. |
| GET    | `/api/jobs`     | 50 most recent jobs (dashboard history). |
| GET    | `/api/stats`    | Live `jobs.process` / `jobs.dead` depths and consumer count via AMQP. |
| GET    | `/healthz`     | Liveness probe. |
| GET    | `/`             | HTML dashboard (form + live polling). |

**Request body** (validated in `src/validation.js`):

```jsonc
{
  "type": "image.resize",           // required: [A-Za-z0-9._:-], max 64 chars
  "data": { },                      // optional: arbitrary JSON for the worker
  "simulateTransientFailure": true, // demo: fail once, NACK + requeue, retry OK
  "simulatePermanentFailure": true, // demo: fail every attempt -> dead-letter
  "processingMs": 3000              // optional: override the 3-5 s simulated work
}
```

### Message semantics (worker ACK/NACK rules)

1. `channel.prefetch(1)` — one unacked message per worker; run multiple workers for parallelism.
2. On delivery: job moves to `processing`, `attempts += 1`, simulated work runs (3–5 s).
3. **Success** → `markCompleted` + `channel.ack(msg)` (message removed from the queue).
4. **Transient error** & attempts < max → status back to `queued` + `channel.nack(msg, false, true)` (requeue, retry).
5. **Attempts exhausted** → `markFailed` + `channel.nack(msg, false, false)` → RabbitMQ dead-letters via `jobs.dlx` to `jobs.dead`.

### Configuration

Defaults work out of the box; copy `.env.example` to `.env` to override: `PORT`, `HOST`, `RABBITMQ_URL`, `DATA_DIR`, `MAX_ATTEMPTS`.

### Teardown

```bash
npm run broker:down        # stop RabbitMQ (add -v to wipe broker state)
rm -rf data                # optional: wipe the local job status store
```

---

## AI Disclosure & Prompt Appendix

### AI tool(s) used

GLM 5.3 on Cline, hosted by GreenPT

### Exact prompts submitted

<details>

Act as a senior distributed systems architect. Build a decoupled, event-driven service demonstrating synchronous REST ingestion and asynchronous message queue processing using [Language/Framework, e.g., Node.js/Express, Python/FastAPI, or Go] and [Broker, e.g., RabbitMQ, Redis/BullMQ, or AWS SQS].

The project must include:

    Ingress REST API (Producer):

   - POST /api/jobs (or /orders): Validates input, generates a unique Job ID, pushes the payload onto a durable message queue, and IMMEDIATELY returns an HTTP 202 Accepted response with the Job ID.

   - GET /api/jobs/:id: Returns the current job status (e.g., 'queued', 'processing', 'completed', 'failed').

    Message Broker:

   - A running broker instance (e.g., configured via Docker Compose for RabbitMQ or Redis).

    Worker Service (Consumer):

   - Continuously listens on the queue.

   - Simulates work (e.g., a 3-5 second processing delay).

   - Updates the job status store upon completion.

   - Implements explicit message acknowledgments (ACK upon success, NACK/requeue on transient failure).

    A lightweight frontend (or Postman collection / HTML dashboard) showing:

   - A button/form to submit jobs.

   - A live polling status indicator updating from 'queued' to 'processing' to 'completed'.

Provide the API code, worker consumer code, Docker Compose file for the broker, and step-by-step setup commands.

Create the new application under AD371\Assignments in its own folder.

</details>

### What the AI produced correctly vs. what I had to manually patch

*True Asynchronous Decoupling vs. Fake Queues: Did the AI use an actual external broker (RabbitMQ, Redis, SQS), or did it take a shortcut by using an in-memory JavaScript array or Python background task that vanishes if the process restarts?*

Yes, the AI used RabbitMQ as an external broker.


*Immediate Response (202 Accepted): Does the REST API respond immediately after publishing to the queue, or did the AI accidentally await the worker's processing completion before returning the HTTP response?*

Yes, the REST API responds immediately with a 202 response.


*Acknowledgment Mechanics (ACK / NACK): Does the worker explicitly acknowledge the message only after successful processing? If autoAck: true is configured, messages will be lost forever if the worker crashes mid-task.*

Yes, the worker explicitly ACK's after successfully completing a job.


*Worker Crash Recovery & Durability: Are queues and messages declared as durable / persistent so they survive broker restarts?*

Yes, even if the broker restarts, the worker continues processing jobs. The queues and messages are declared explicitly as durable in the code.


---

## QA Test Summary

- [x] **1. Asynchronous Decoupling Verification:**
  - [x] Submitting a job returns an immediate 202 Accepted response with a unique Job ID (response time < 100 ms).
  - [x] The frontend/client displays queued or processing state without blocking the UI.
  - [x] After the simulated worker duration (e.g., 3–5 seconds), polling the status endpoint confirms the job transition to completed.

- [x] **2. Burst Traffic & Queue Buffering Test:**
  - [x] Fire at least 5 jobs in rapid succession.
  - [x] Verify in terminal logs or broker management UI (e.g., RabbitMQ Management / Redis CLI) that jobs sit in the queue buffer and are processed smoothly one-by-one (or in controlled worker concurrency) without crashing the API or worker.

- [x] **3. Worker Resilience & Crash Recovery (Negative Test):**
  - [x] Stop or kill the worker process while jobs are pending in the queue (Ctrl+C or docker stop worker).
  - [x] Submit 2 new jobs via the REST API to confirm ingestion still functions and enqueues messages.
  - [x] Restart the worker process and verify that it picks up the unacknowledged messages and completes them with zero lost data.

- [x] **4. Browser Console & Terminal Health:**
  - [x] Browser DevTools Network tab displays clean 202 Accepted and 200 OK status codes during polling.
  - [x] Worker and API terminal logs clearly show publish events, worker consumption, and explicit ACK logs.


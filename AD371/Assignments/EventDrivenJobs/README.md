# Event-Driven Job Queue (Node.js + RabbitMQ)

AD371 assignment: a decoupled, event-driven service demonstrating **synchronous REST ingestion** and **asynchronous message-queue processing**.

- **Producer** — zero-dependency `node:http` REST API. `POST /api/jobs` validates input, persists the job as `queued`, publishes a *persistent* message to RabbitMQ, and immediately returns **HTTP 202 Accepted** with a Job ID.
- **Broker** — RabbitMQ 3.13 (Docker Compose) with a durable `jobs.process` queue and a dead-letter exchange routing rejects to `jobs.dead`.
- **Consumer** — Node worker that consumes with explicit **ACK on success**, **NACK + requeue on transient failure**, and **NACK + dead-letter** after max attempts. Simulates 3–5 s of work.
- **Status store** — SQLite (`node:sqlite`, no dependency) in WAL mode, shared by the API and worker so `GET /api/jobs/:id` can report `queued → processing → completed/failed`.
- **Dashboard** — HTML ops console at `http://127.0.0.1:3000/` with a submit form and live 1.5 s polling status badges.

## Architecture

```mermaid
flowchart LR
    C(("client<br/>(browser / curl)"))

    subgraph API["REST API - producer (node:http)"]
        IN["POST /api/jobs"]
        ST["GET /api/jobs/:id"]
    end

    subgraph MQ["RabbitMQ 3.13 broker (Docker Compose)"]
        DX["jobs.dx<br/><i>direct, durable</i>"]
        Q["jobs.process<br/><i>durable queue</i>"]
        DLX["jobs.dlx<br/><i>dead-letter exchange</i>"]
        DQ["jobs.dead<br/><i>parking-lot queue</i>"]
    end

    W["worker - consumer<br/>prefetch(1) · 3-5s simulated work"]
    DB[("SQLite jobs.db (WAL)<br/>queued · processing · completed · failed")]

    C ==>|POST /api/jobs| IN
    IN ==>|202 Accepted + Job ID| C
    IN -->|"persistent message<br/>routing key: job.new"| DX
    DX --> Q
    Q -->|"deliver (unacked)"| W
    W -->|"ACK (success) · NACK requeue=true (transient)"| Q
    Q -.->|"NACK requeue=false<br/>(attempts exhausted)"| DLX
    DLX -.-> DQ
    W -->|"writes status"| DB
    ST -.->|"reads status (polling)"| DB
    C -.->|GET /api/jobs/:id| ST
```


**Delivery guarantee:** at-least-once. Messages are persistent, the queue is durable, and acknowledgments are explicit — if the worker crashes mid-job, the unacked message is redelivered. Retries are capped (default 3, `MAX_ATTEMPTS`), after which the message is dead-lettered instead of lost.

## Project layout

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

## Setup

Prerequisites: **Node.js ≥ 22.9** and **Docker** (with Compose v2).

```bash
cd AD371/Assignments/EventDrivenJobs

# 1. install the single runtime dependency (amqplib)
npm install

# 2. start the RabbitMQ broker (durable volume keeps state across restarts)
npm run broker:up          # = docker compose up -d --wait

# 3. terminal A - start the REST API
npm run api

# 4. terminal B - start the worker (run again in more terminals for scaling)
npm run worker
```

Open the dashboard: **http://127.0.0.1:3000/** — or drive it by hand:

```bash
# submit a job -> 202 Accepted with Job ID
curl -i -X POST http://127.0.0.1:3000/api/jobs \
  -H "Content-Type: application/json" \
  -d '{"type":"image.resize","data":{"source":"banner.png","width":1280}}'

# watch it progress: queued -> processing -> completed
curl http://127.0.0.1:3000/api/jobs/<JOB_ID>

# failure/retry demos
curl -X POST http://127.0.0.1:3000/api/jobs -H "Content-Type: application/json" \
  -d '{"type":"report.generate","simulateTransientFailure":true}'        # NACK+requeue, succeeds on retry

curl -X POST http://127.0.0.1:3000/api/jobs -H "Content-Type: application/json" \
  -d '{"type":"email.send","simulatePermanentFailure":true}'             # 3 attempts -> failed + jobs.dead
```

RabbitMQ management UI: **http://localhost:15672** (guest / guest) — watch `jobs.process` drain and `jobs.dead` collect rejects.

Automated end-to-end verification (starts its own API + worker, asserts all outcomes):

```bash
npm run smoke
```

## API reference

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
  "type": "image.resize",          // required: [A-Za-z0-9._:-], max 64 chars
  "data": { },                     // optional: arbitrary JSON for the worker
  "simulateTransientFailure": true, // demo: fail once, NACK + requeue, retry OK
  "simulatePermanentFailure": true,  // demo: fail every attempt -> dead-letter
  "processingMs": 3000             // optional: override the 3-5s simulated work
}
```

## Message semantics (worker)

**Job status lifecycle:**

```mermaid
stateDiagram-v2
    [*] --> queued: POST /api/jobs → 202 Accepted
    queued --> processing: worker picks up message (attempts += 1)
    processing --> completed: work succeeded → ACK
    processing --> queued: transient error → NACK(requeue=true)
    processing --> failed: attempts = MAX → NACK(requeue=false) → jobs.dead
    completed --> [*]
    failed --> [*]
```

**End-to-end delivery flow:**

```mermaid
sequenceDiagram
    autonumber
    participant C as Client
    participant A as REST API (producer)
    participant B as RabbitMQ
    participant W as Worker (consumer)
    participant S as SQLite status store

    C->>A: POST /api/jobs {type, data}
    A->>S: insert job (status=queued)
    A->>B: publish persistent message (jobs.dx → jobs.process)
    B-->>A: broker confirm
    A-->>C: 202 Accepted {id}
    B->>W: deliver message (unacked, prefetch=1)
    W->>S: status=processing, attempts += 1
    Note over W: simulate 3-5 s of work
    alt attempt succeeds
        W->>S: status=completed + result
        W->>B: channel.ack(msg)
    else transient failure, attempts < MAX
        W->>S: status=queued (requeued)
        W->>B: channel.nack(msg, requeue=true)
        B->>W: redeliver message (retry)
    else attempts exhausted
        W->>S: status=failed
        W->>B: channel.nack(msg, requeue=false)
        B->>B: dead-letter via jobs.dlx → jobs.dead
    end
    loop until terminal status
        C->>A: GET /api/jobs/:id
        A->>S: read status
        A-->>C: queued | processing | completed | failed
    end
```

1. `channel.prefetch(1)` — one unacked message per worker; run multiple workers for parallelism.
2. On delivery: job moves to `processing`, `attempts += 1`, simulated work runs.
3. **Success** → `markCompleted` + `channel.ack(msg)` (message removed).
4. **Transient error** & attempts < max → `requeue` (status back to `queued`) + `channel.nack(msg, false, true)`.
5. **Attempts exhausted** → `markFailed` + `channel.nack(msg, false, false)` → RabbitMQ dead-letters to `jobs.dead`.

## Configuration

Defaults work out of the box; copy `.env.example` to `.env` to override: `PORT`, `HOST`, `RABBITMQ_URL`, `DATA_DIR`, `MAX_ATTEMPTS`.

## Teardown

```bash
npm run broker:down        # stop RabbitMQ (add -v to wipe broker state)
rm -rf data                # optional: wipe the local job status store
```


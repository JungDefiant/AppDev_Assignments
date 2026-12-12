# AutoScaleCache — Auto-Scaling Web Service with External Distributed Cache

A high-performance, auto-scaling web application that implements the
**Cache-Aside pattern** against an **external Redis** cluster, with
**dynamic horizontal auto-scaling on Kubernetes (Option A)** and a
**synthetic load generator** for triggering scale-out.

The system is built from three cooperating pieces — a **load balancer**
fronting a **scalable app pool**, both backed by a **shared Redis cache**:

| Tier | Kubernetes object | What it does |
|---|---|---|
| **Load Balancer** | Service `webapp` (NodePort `:30080` → pod `:3000`) | Single stable entry point; kube-proxy spreads requests round-robin across every ready pod. *(In a cloud setup this would be a LoadBalancer/Ingress instead — see the note in `k8s/webapp.yaml`.)* |
| **Scalable App Pool** | Deployment `webapp` (2–6 replicas, CPU req `100m` / lim `500m`) + `HorizontalPodAutoscaler` | Stateless Node.js/Express pods running the Cache-Aside flow; the HPA grows and shrinks the pool based on average pod CPU (target 50%). |
| **Shared Redis Cache** | Deployment `redis` + ClusterIP Service `redis:6379` | One external cache shared by *every* pod in the pool — `maxmemory 256mb`, `allkeys-lru` eviction, no persistence. No pod ever owns cache data locally. |

## Architecture Topology & Cache Flow

### Topology diagram

```mermaid
flowchart LR
    subgraph HOST["Developer machine"]
        LG["Load generator<br/>scripts/loadgen.js<br/>(autocannon: warmup → spike → cooldown)"]
        CURL["curl / smoke test"]
    end

    subgraph K8S["Kubernetes cluster — Minikube"]
        direction TB
        subgraph WEB_TIER["Web tier — auto-scaled by HPA"]
            SVC["Service: webapp<br/>NodePort :30080 → pod :3000"]
            HPAC["HorizontalPodAutoscaler<br/>min 2 · max 6 · target 50% CPU"]
            P1["webapp pod 1<br/>Node.js + Express<br/>req 100m / lim 500m"]
            P2["webapp pod 2"]
            P3["webapp pod N<br/>(2–6 replicas)"]
        end
        subgraph CACHE_TIER["Cache tier — fixed size"]
            RSVC["Service: redis<br/>ClusterIP :6379"]
            RDB[("Redis<br/>maxmemory 256mb<br/>allkeys-lru · no persistence")]
        end
        MS["metrics-server<br/>(Minikube addon)"]
        API["kube-apiserver"]
    end

    LG -- "HTTP GET /api/data/:id · /api/compute" --> SVC
    CURL --> SVC
    SVC -- round-robin --> P1
    SVC -- round-robin --> P2
    SVC -- round-robin --> P3
    P1 -- "redis://redis:6379<br/>GET / SET EX 60" --> RSVC
    P2 --> RSVC
    P3 --> RSVC
    RSVC --> RDB

    MS -. "pod CPU/RAM metrics" .-> API
    HPAC -. "watches metrics,<br/>scales replicas 2–6" .-> API
    HPAC -. "scale up / down" .-> WEB_TIER
```

**Key idea:** the web tier is stateless and elastic (HPA); the cache tier is
external, shared by every pod, and disposable. No pod ever owns cache data
locally.

### Cache flow (Cache-Aside request lifecycle)

1. `GET /api/data/42` arrives at the load balancer and is routed to one of
   the app pods.
2. Pod does `GET data:v1:42` on the **external shared** Redis.
   - **HIT** → JSON returned immediately, header `X-Cache: HIT` (sub-5ms).
   - **MISS** → run the expensive operation (500 ms simulated DB query +
     CPU work), `SET data:v1:42 <json> EX 60`, return with `X-Cache: MISS`.
3. After 60 s the key expires and the next request is a MISS again.

> Full diagram set (request sequence, HPA control loop, scaling timeline,
> pod lifecycle) in **[docs/diagrams.md](docs/diagrams.md)** — all in
> Mermaid format, renders on GitHub and in VS Code.

### Endpoints

| Endpoint | Purpose |
|---|---|
| `GET /api/data/:id` | Expensive simulated DB lookup (500 ms delay + CPU), cached 60 s |
| `GET /api/compute?n=9000` | CPU-heavy n-th-prime computation (drives HPA), cached 60 s |
| `GET /stats` | Per-pod cache hit/miss counters and hit ratio |
| `GET /healthz` / `GET /readyz` | Liveness / readiness probes (readiness also pings Redis) |

All data responses carry `X-Cache: HIT|MISS` and `X-Response-Time-Ms` headers.

### Project layout

```
AutoScaleCache/
├── docs/
│   ├── diagrams.md      # Mermaid diagrams (architecture, sequences, HPA, lifecycle)
│   └── diagram-*.svg    # pre-rendered SVG exports of the same diagrams
├── src/
│   ├── server.js        # Express app + endpoints + graceful shutdown
│   ├── cache.js         # ioredis client + getOrCompute() Cache-Aside helper
│   ├── slowOp.js        # simulated expensive operations (DB delay / primes)
│   └── config.js        # env-driven configuration
├── scripts/
│   ├── loadgen.js       # autocannon spike generator (warmup→spike→cooldown)
│   └── smoke-test.js    # verifies HIT/MISS behavior end to end
├── k8s/
│   ├── redis.yaml       # cache tier Deployment + Service
│   ├── webapp.yaml      # web tier Deployment (requests/limits) + NodePort Service
│   └── hpa.yaml         # HorizontalPodAutoscaler (min 2, max 6, 50% CPU)
├── docker-compose.yml   # local dev stack (app + redis, no scaling)
├── Dockerfile           # multi-stage, non-root production image
└── package.json
```

## Prerequisites & Run Guide


- `minikube` (any recent version), `kubectl`, `docker`, Node.js ≥ 18
- Minikube with **at least 4 CPUs** recommended so 6 pods + Redis fit comfortably

### 1. Start the application and Redis service

```bash
cd AD371/Assignments/AutoScaleCache
npm install                 # installs express, ioredis, autocannon (for loadgen/smoke)

# Start the cluster (4 CPUs / 6 GB fits 6 webapp pods + Redis comfortably)
minikube start --cpus 4 --memory 6g

# Build the app image straight into Minikube's Docker daemon — no registry
# needed (tag matches k8s/webapp.yaml)
minikube image build -t autoscale-cache/webapp:1.0.0 .

# Deploy the shared cache tier first, then the web tier it depends on
kubectl apply -f k8s/redis.yaml
kubectl apply -f k8s/webapp.yaml

kubectl get pods,svc
# redis-xxxxxx-xxxx   1/1 Running   # cache tier (ClusterIP redis:6379)
# webapp-xxxxxx-xxxx 2/2 Running   # app pool, fronted by NodePort :30080

# Get the externally reachable URL of the load balancer
minikube service webapp --url
# e.g. hhttp://127.0.0.1:58486
```

Quick sanity check (use the URL from above):

```bash
curl -i http://127.0.0.1:58486/api/data/42      # X-Cache: MISS
curl -i http://127.0.0.1:58486/api/data/42      # X-Cache: HIT
npm run smoke -- --target http://127.0.0.1:58486
```

### 2. Enable the metrics server and apply the HPA manifest

The HPA computes pod CPU utilization from metrics-server — without it the
HPA target stays `<unknown>` and no scaling happens.

```bash
minikube addons enable metrics-server

# metrics can take ~1-2 minutes to produce data; verify with:
kubectl top nodes        # should show CPU/MEM percentages, not "<unknown>"

kubectl apply -f k8s/hpa.yaml

kubectl get hpa
#   NAME    REFERENCE          TARGETS   MINPODS   MAXPODS   REPLICAS
#   webapp  Deployment/webapp  3%/50%    2         6         2
```

### 3. Execute the load-testing script to trigger scaling

Terminal 1 — watch the HPA react (leave running):

```bash
kubectl get hpa -w
```

Terminal 2 (optional) — watch pods come and go:

```bash
kubectl get pods -w
```

Terminal 3 — fire the load generator at the spike (unique `n` per request ⇒
every request is a cache MISS and does real CPU work, which is what trips
the 50% CPU target):

```bash
npm run loadgen -- --target http://127.0.0.1:58486 --mode compute --connections 60 --spike 120
```

**What you should observe:**

- HPA `REPLICAS` climbs from 2 → 4 → 6 as pod CPU exceeds 50% of the 100m
  request (scale-up policy: +2 pods / 15 s).
- Spike-phase latency improves as new pods spread the load.
- ~2 minutes after traffic drops (cooldown phase), replicas shrink back
  toward 2 (scale-down policy: −1 pod / 30 s, 120 s stabilization).

**Why `--mode compute` for scaling and `--mode data` for caching?**

| Mode | Requests | Effect |
|---|---|---|
| `compute` | `/api/compute?n=<unique>` | Always MISS + heavy CPU ⇒ best HPA trigger |
| `data` | `/api/data/1..20` | Small working set ⇒ near-100% HIT rate after warmup ⇒ huge req/s |
| `mixed` | 75% compute + 25% data | Realistic blend |

This demonstrates the two levers working together: the cache absorbs
repeated-read load (so the HPA doesn't over-scale), while genuinely new
work scales the fleet out.

### 4. Inspect the cache state in Redis

The cache is shared by every pod, so all writes are visible from one place —
inside the `redis` pod.

Open an interactive `redis-cli`:

```bash
kubectl exec -it deploy/redis -- redis-cli
```

From another terminal, generate a cache entry through the load balancer:

```bash
curl -i http://127.0.0.1:58486/api/data/42      # X-Cache: MISS
curl -i http://127.0.0.1:58486/api/data/42      # X-Cache: HIT
```

Back in `redis-cli`:

```text
127.0.0.1:6379> DBSIZE                      # number of keys currently cached
127.0.0.1:6379> SCAN 0 MATCH data:v1:* COUNT 50   # find the key the pod wrote
127.0.0.1:6379> GET data:v1:42              # the cached JSON payload
127.0.0.1:6379> TTL data:v1:42              # seconds until expiry (starts at 60)
127.0.0.1:6379> OBJECT IDLETIME data:v1:42   # seconds since last access (LRU evidence)
127.0.0.1:6379> EXISTS data:v1:42            # 1 while cached, 0 after the TTL expires
127.0.0.1:6379> INFO keyspace                # per-database key / expiry aggregates
127.0.0.1:6379> INFO stats                   # keyspace_hits / keyspace_misses counters
```

**What this demonstrates:**

- After the first (MISS) request, `data:v1:42` exists in the shared cache
  with a 60-second TTL; the second (HIT) request is served straight from it.
- Re-run `TTL data:v1:42` a few seconds apart to watch the countdown; once
  it hits 0, `EXISTS data:v1:42` returns `0` and the next request is a
  MISS again.
- While the `--mode compute` load test runs you will instead see
  `compute:v1:*` keys (one per unique `n`), each also expiring after 60 s.

One-liners without opening the shell:

```bash
kubectl exec deploy/redis -- redis-cli --scan --pattern 'data:v1:*'
kubectl exec deploy/redis -- redis-cli TTL data:v1:42
kubectl exec deploy/redis -- redis-cli INFO stats | grep keyspace
```

### 5. Watch pod-level metrics

```bash
kubectl top pods -l app=webapp
```

### 6. Quick local test with Docker Compose (no Kubernetes needed)

Verifies the caching behavior on your machine in ~1 minute:

```bash
cd AD371/Assignments/AutoScaleCache
npm install                 # installs express, ioredis, autocannon (for loadgen/smoke)
docker compose up -d --build
# wait a few seconds, then:
npm run smoke               # expect: MISS (slow) then HIT (fast) on both endpoints
npm run loadgen -- --mode data --spike 30 --connections 20   # watch hit ratio climb
docker compose down
```

Manual check of the cache headers:

```bash
curl -i http://localhost:3000/api/data/42              # X-Cache: MISS  (~500ms)
curl -i http://localhost:3000/api/data/42              # X-Cache: HIT   (<5ms)
curl -i "http://localhost:3000/api/compute?n=9000"     # X-Cache: MISS
curl -s http://localhost:3000/stats
```

### 7. Teardown

```bash
kubectl delete hpa/webapp deployment/webapp deployment/redis svc/webapp svc/redis
minikube stop          # or: minikube delete
```

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| HPA shows `<unknown>/50%` | metrics-server not ready/installed — `minikube addons enable metrics-server`, wait 1–2 min, `kubectl top nodes` to confirm |
| HPA never scales out | Load too light — raise `--connections` (e.g. 100) or `--spike` duration; each miss costs tens of ms of CPU, so 60 connections saturate a 100m-request pod quickly |
| Pods `Pending` | Cluster too small — `minikube start --cpus 4 --memory 6g` |
| Pods crash-loop with redis errors | Check `kubectl logs -l app=webapp` and that redis is Running: `kubectl get pods -l app=redis` |
| Requests slow even on HIT | You are hitting `/api/compute` with unique `n` values — by design always MISS; use `--mode data` to see HITs |
| Loadgen can't connect | Use the exact URL from `minikube service webapp --url` (NodePort 30080) |
| No keys visible in `redis-cli` | Keys expire after 60 s (TTL) — generate traffic first, then check quickly; `--scan` shows only keys that still exist |

## AI Disclosure & Prompt Appendix
**AI Tool Used:** GLM 5.3 on Cline, hosted by GreenPT

<details>  

<summary>Original Submitted Prompt</summary>

Act as a senior cloud infrastructure and scalability architect. I need to build a high-performance, auto-scaling web application with an external distributed caching layer.

The project must include:

    Web Service (Node.js, Python FastAPI, or Go):

   - An endpoint (/api/data/:id or /api/compute) that simulates an expensive operation (e.g., a complex DB query with a 500ms delay or mathematical computation).

   - Implements the Cache-Aside pattern using an external Redis instance:

     * Check Redis for the key.

     * On Cache Hit: Return data immediately with an HTTP header 'X-Cache: HIT'.

     * On Cache Miss: Run the slow operation, store the result in Redis with a 60-second TTL, and return with 'X-Cache: MISS'.

    Distributed Caching Layer:

   - An external Redis service (configured in Docker Compose or Kubernetes).

    Dynamic Auto-Scaling (Choose Option A or Option B):

   - Option A (Kubernetes / Minikube): A Deployment with resource requests/limits (CPU/RAM), a metrics-server setup, and a HorizontalPodAutoscaler (HPA) targeting 50% CPU utilization (min 2, max 6 replicas).

   - Option B (Docker Compose / Cloud): Multi-container service with an automated scaling script or target-tracking policy based on CPU/request load.

    Load Generation Tool:

   - A lightweight script (e.g., using Autocannon, k6, Apache Bench 'ab', or Python Locust) to generate synthetic traffic spikes and trigger auto-scaling.

Provide the application source code, Redis integration, orchestration/HPA YAML manifests, load-testing script, and step-by-step commands to run and test it.

Place this new project and folder in AD371\Assignments.
  
</details>


<details>

<summary>AI Output Verification Checklist</summary>

*External Shared Cache vs. In-Memory Anti-Pattern: Did the AI use an external Redis service, or did it try to store cached values inside a local variable in the server process?*

Yes, the AI uses an external Redis service for caching.


*Cache Expiration (TTL): Did the AI specify an explicit Time-To-Live (EX in Redis)? Without a TTL, keys persist indefinitely, risking memory saturation or stale data bugs.*

Yes, the AI specifies a TTL for each key in the cache.


*Resource Requests & Limits (Kubernetes): For HPA to function, container manifests must define resources.requests.cpu. If the AI omitted this block, the Kubernetes Metrics Server cannot calculate utilization percentages, and the HPA will remain in an \<unknown\> state.*

Yes, the AI defines the resources.requests.cpu in the redis.yaml and the webapp.yaml.


*Flapping / Stabilization Windows: Did the AI account for scale-down stabilization windows (cooldowns) to prevent pods from thrashing up and down during momentary traffic fluctuations?*

Yes, the AI accounts for cooldowns in the loadgen.js script.


</details>


## QA Test Summary

**[X] 1. Cache Hit vs. Miss Latency Verification:**
  - First Request (Cache Miss): Invoke the endpoint; observe slow response time (e.g., 500ms) and verify the header X-Cache: MISS.
  - Second Request (Cache Hit): Invoke the exact same endpoint; observe sub-millisecond or near-instant response time (<15ms) and verify the header X-Cache: HIT.
  - Verify in Redis CLI (redis-cli KEYS * or TTL) that the key exists with an active decreasing TTL.

**[X] 2. Synthetic Load & Auto-Scaling Trigger Test:**
  - Launch your baseline application (e.g., showing 1 or 2 baseline pods/containers).
  - Run your load generator (e.g., k6 run, autocannon, or ab -n 10000 -c 50).
  - Monitor the autoscaler live (e.g., kubectl get hpa -w or container fleet metrics).
  - Verify that CPU utilization crosses the configured threshold and the orchestrator provisions additional replicas up to the configured maximum.

**[X] 3. Scale-Down & Cooldown Verification:**
  - Terminate the load test.
  - Verify that the autoscaler holds capacity through the stabilization window and then safely scales the replica pool back down to the baseline minimum.

**[X] 4. Browser Console & Health Check Status:**
  - DevTools Network tab shows clean 200 OK status codes, low latency on cached routes, and proper cache headers (X-Cache).
  - Terminal and container logs are free of Redis connection pool exhaustion or crash loops.

## Design decisions & assumptions

- **Node.js/Express + ioredis** — matches the toolchain used across this course's projects; ioredis supports `enableAutoPipelining` for high throughput.
- **Cache treated as disposable** — Redis runs with `allkeys-lru` and no persistence; losing it only costs performance, never data (the source of truth is the "DB" simulation).
- **Graceful degradation** — if Redis is down, `getOrCompute()` logs and falls through to the slow path instead of failing requests.
- **Cache-Aside (not Read-Through)** — the application owns cache logic, keeping the Redis tier generic and the DB as the system of record.
- **TTL 60 s** — short enough to demonstrate expiry in a class demo, long enough to show hit ratios under load; tune via `CACHE_TTL_SECONDS`.
- **Redis has no auth** — acceptable for an in-cluster demo; in production add `--requirepass`/ACLs, TLS, and network policies.



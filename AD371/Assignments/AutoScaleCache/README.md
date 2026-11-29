# AutoScaleCache — Auto-Scaling Web Service with External Distributed Cache

A high-performance, auto-scaling web application that implements the
**Cache-Aside pattern** against an **external Redis** cluster, with
**dynamic horizontal auto-scaling on Kubernetes (Option A)** and a
**synthetic load generator** for triggering scale-out.

## Architecture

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

**Request flow (Cache-Aside):**
1. `GET /api/data/42` arrives at a webapp pod.
2. Pod does `GET data:v1:42` on the **external** Redis.
   - **HIT** → JSON returned immediately, header `X-Cache: HIT` (sub-5ms).
   - **MISS** → run the expensive operation (500 ms simulated DB query +
     CPU work), `SET data:v1:42 <json> EX 60`, return with `X-Cache: MISS`.
3. After 60 s the key expires and the next request is a MISS again.

> Full diagram set (request sequence, HPA control loop, scaling timeline,
> pod lifecycle) in **[docs/diagrams.md](docs/diagrams.md)** — all in
> Mermaid format, renders on GitHub and in VS Code.

## Endpoints

| Endpoint | Purpose |
|---|---|
| `GET /api/data/:id` | Expensive simulated DB lookup (500 ms delay + CPU), cached 60 s |
| `GET /api/compute?n=9000` | CPU-heavy n-th-prime computation (drives HPA), cached 60 s |
| `GET /stats` | Per-pod cache hit/miss counters and hit ratio |
| `GET /healthz` / `GET /readyz` | Liveness / readiness probes (readiness also pings Redis) |

All data responses carry `X-Cache: HIT|MISS` and `X-Response-Time-Ms` headers.

## Project layout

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

## Quick local test with Docker Compose (no Kubernetes needed)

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

---

## Option A — Kubernetes (Minikube) with HPA

### 0. Prerequisites

- `minikube` (any recent version), `kubectl`, `docker`
- Minikube with **at least 4 CPUs** recommended so 6 pods + Redis fit comfortably:
  `minikube start --cpus 4 --memory 6g`

### 1. Start the cluster and enable metrics-server (required by the HPA)

```bash
minikube start --cpus 4 --memory 6g
minikube addons enable metrics-server

# metrics can take ~1-2 minutes to produce data; verify with:
kubectl top nodes        # should show CPU/MEM percentages, not "<unknown>"
```

### 2. Build the image into Minikube's Docker daemon

`minikube image build` uploads the built image straight into the cluster —
no registry needed (image `autoscale-cache/webapp:1.0.0` matches `k8s/webapp.yaml`):

```bash
cd AD371/Assignments/AutoScaleCache
minikube image build -t autoscale-cache/webapp:1.0.0 .
```

### 3. Deploy the cache tier, web tier, and HPA

```bash
kubectl apply -f k8s/redis.yaml
kubectl apply -f k8s/webapp.yaml
kubectl apply -f k8s/hpa.yaml

kubectl get pods,svc,hpa
# webapp should show 2/2 running replicas; hpa shows TARGETS once metrics flow:
#   NAME    REFERENCE          TARGETS   MINPODS   MAXPODS   REPLICAS
#   webapp  Deployment/webapp  3%/50%    2         6         2
```

### 4. Get the service URL

```bash
minikube service webapp --url
# e.g. http://192.168.49.2:30080
```

Quick sanity check (use the URL from above):

```bash
curl -i http://192.168.49.2:30080/api/data/42      # X-Cache: MISS
curl -i http://192.168.49.2:30080/api/data/42      # X-Cache: HIT
npm run smoke -- --target http://192.168.49.2:30080
```

### 5. Generate a traffic spike and watch auto-scaling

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
npm run loadgen -- --target http://192.168.49.2:30080 --mode compute --connections 60 --spike 120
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

### 6. Inspect pod-level metrics

```bash
kubectl top pods -l app=webapp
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

## Design decisions & assumptions

- **Node.js/Express + ioredis** — matches the toolchain used across this course's projects; ioredis supports `enableAutoPipelining` for high throughput.
- **Cache treated as disposable** — Redis runs with `allkeys-lru` and no persistence; losing it only costs performance, never data (the source of truth is the "DB" simulation).
- **Graceful degradation** — if Redis is down, `getOrCompute()` logs and falls through to the slow path instead of failing requests.
- **Cache-Aside (not Read-Through)** — the application owns cache logic, keeping the Redis tier generic and the DB as the system of record.
- **TTL 60 s** — short enough to demonstrate expiry in a class demo, long enough to show hit ratios under load; tune via `CACHE_TTL_SECONDS`.
- **Redis has no auth** — acceptable for an in-cluster demo; in production add `--requirepass`/ACLs, TLS, and network policies.


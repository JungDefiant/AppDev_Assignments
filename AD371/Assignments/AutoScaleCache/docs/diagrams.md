# AutoScaleCache — System Diagrams (Mermaid)

All diagrams below are written in [Mermaid](https://mermaid.js.org) and render
automatically on GitHub/GitLab and in VS Code (with the built-in Markdown
Mermaid support or the *Markdown Preview Mermaid Support* extension).

Render locally without any install: paste any block into
<https://mermaid.live>.

Pre-rendered SVG exports are included next to this file
(`diagram-1-architecture.svg` … `diagram-6-pod-lifecycle.svg`) so the
diagrams can be viewed with no Mermaid tooling at all.

---

## 1. System Architecture (Kubernetes deployment)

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
external, shared by every pod, and disposable (`allkeys-lru`, no persistence).
No pod ever owns cache data locally.

---

## 2. Cache-Aside Request Lifecycle (sequence)

```mermaid
sequenceDiagram
    autonumber
    participant C as Client / load generator
    participant W as webapp pod (Express)
    participant R as Redis (external cache)
    participant S as Expensive operation

    C->>W: GET /api/data/42
    W->>R: GET data:v1:42

    alt Cache HIT (key present)
        R-->>W: cached JSON payload
        W-->>C: 200 OK · header "X-Cache: HIT" (~4 ms)
    else Cache MISS (key absent / expired)
        R-->>W: nil
        W->>S: expensiveDataLookup(42)<br/>500 ms delay + CPU work
        S-->>W: result object
        W->>R: SET data:v1:42 "<json>" EX 60
        R-->>W: OK
        W-->>C: 200 OK · header "X-Cache: MISS" (~570 ms)
    else Redis unavailable (graceful degradation)
        W--xR: GET fails (connection error)
        W->>S: expensiveDataLookup(42)
        S-->>W: result object
        Note over W: SET skipped, error logged,<br/>request still succeeds
        W-->>C: 200 OK · header "X-Cache: MISS"
    end

    Note over R: every cached key expires automatically<br/>60 s after it was written (TTL)
```

**Measured on the reference machine:** MISS ≈ 574 ms, HIT ≈ 4 ms — roughly a
**140× latency improvement** for repeated reads.

---

## 3. HPA Control Loop (how scaling decisions are made)

```mermaid
flowchart TD
    MS["metrics-server<br/>(Kubernetes addon)"] -- "pod CPU usage,<br/>scraped every ~15 s" --> HPA["HPA controller<br/>(webapp, autoscaling/v2)"]

    HPA --> CALC["Compute desired replicas:<br/>desired = ceil(current × avgCPU% / 50%)<br/>clamped to [2 … 6]"]

    CALC --> DEC{"average CPU utilization<br/>compared to 50% target?"}

    DEC -- "usage above 50%<br/>(under-provisioned)" --> UP["Scale UP<br/>policy: +2 pods / 15 s<br/>stabilization: 0 s"]
    DEC -- "usage below 50%<br/>(over-provisioned)" --> DW["Scale DOWN<br/>policy: −1 pod / 30 s<br/>stabilization: 120 s"]
    DEC -- "usage ≈ target" --> OK["No change"]

    UP --> DEP["kube-apiserver → Deployment<br/>spec.replicas updated"]
    DW --> DEP
    OK --> LOOP["Re-evaluate on next metrics window"]

    DEP --> NEW["New webapp pod scheduled<br/>(CPU request 100m guaranteed)<br/>readiness /readyz gates traffic"]
    NEW --> LOOP

    style UP fill:#c8e6c9
    style DW fill:#ffe0b2
    style OK fill:#e3f2fd
```

**Why CPU % works here:** each pod *requests* 100 millicores, so "50% average
utilization" means the HPA scales out whenever the average pod sustains more
than 50 millicores of CPU. `/api/compute` misses burn tens of milliseconds of
real CPU per request, so a 60-connection spike pushes pods over the target
within one or two metrics windows.

---

## 4. Traffic Spike → Auto-Scaling Timeline

Typical demo run (`npm run loadgen -- --mode compute --connections 60 --spike 120`)
watched with `kubectl get hpa -w`:

```mermaid
gantt
    title Load-test phases and the HPA response (indicative timings)
    dateFormat X
    axisFormat %S s
    section Load generator
    Warmup — ~5 connections           :active, 0, 10
    Spike — 60 connections, unique n    :crit, 10, 130
    Cooldown — ~5 connections            :active, 130, 145
    section Pod CPU (per pod, vs 100m request)
    ~30% of target                      :done, cpu1, 0, 25
    150-500% of target                  :crit, cpu2, 25, 130
    ~20% of target                      :done, cpu3, 130, 145
    section HPA replicas
    2 replicas (min)                    :active, r1, 0, 40
    4 replicas                          :active, r2, 40, 70
    6 replicas (max)                    :crit, r3, 70, 250
    120 s stabilization window          :r4, 130, 250
    Scale-down 1 pod / 30 s             :done, r5, 250, 280
```

**What to expect:**
1. Warmup stays under the 50% CPU target → still 2 replicas.
2. The spike pushes every pod over the target → HPA adds pods (+2 every 15 s)
   until either load per pod drops below target or `maxReplicas: 6` is hit.
3. After the spike ends, per-pod CPU falls; the HPA waits out the 120 s
   stabilization window, then removes pods one at a time (−1 every 30 s)
   back toward `minReplicas: 2`.

---

## 5. Load-Generator Modes — Cache vs Scale Trade-off

```mermaid
flowchart LR
    MODE{"loadgen --mode"}

    subgraph COMPUTE["mode = compute (drives SCALING)"]
        A1["/api/compute?n= unique each request"] --> A2["always cache MISS"]
        A2 --> A3["real CPU work per request<br/>~20-100 ms compute"]
        A3 --> A4["pod CPU above 50% target<br/>HPA scales 2 → 6"]
    end

    subgraph DATA["mode = data (drives the CACHE)"]
        B1["/api/data/1..20<br/>tiny working set"] --> B2["first pass: MISS"]
        B2 --> B3["every later request: HIT"]
        B3 --> B4["~2400 req/s at ~8 ms p50<br/>cache absorbs the load,<br/>HPA stays at 2"]
    end

    MODE --> COMPUTE
    MODE --> DATA

    style COMPUTE fill:#ffe0b2
    style DATA fill:#c8e6c9
```

This is the two-lever design of the assignment in one picture:

- **Redis (cache tier)** absorbs *repeated reads* — identical requests never
  reach the expensive path, so the web tier does **not** need to over-scale.
- **HPA (web tier)** absorbs *new work* — genuinely uncacheable load spreads
  across more pods.

`--mode mixed` blends both behaviors (75% compute / 25% data) for a
realistic profile.

---

## 6. Pod Lifecycle (probes and graceful shutdown)

```mermaid
stateDiagram-v2
    [*] --> Pending : pod scheduled by Deployment
    Pending --> Starting : node resources available<br/>(100m CPU / 128Mi reserved)
    Starting --> Ready : /readyz passes<br/>(HTTP 200 and Redis PING succeeds)
    Starting --> CrashLoop : container exits<br/>or probe fails 3 times
    CrashLoop --> Starting : kubelet retry backoff
    Ready --> Serving : Service endpoints add pod<br/>(starts receiving traffic)
    Serving --> Terminating : HPA scale-down or rollout<br/>(SIGTERM sent)
    Terminating --> [*] : in-flight requests drain<br/>(15 s grace period),<br/>then Redis client quits

    note right of Serving
        /healthz (liveness) runs every 10 s —
        a failing pod is restarted.
        /readyz (readiness) runs every 5 s —
        a not-ready pod stops receiving traffic.
    end note
```

---

## Diagram index

| # | Diagram | Type | Shows |
|---|---|---|---|
| 1 | [System architecture](diagram-1-architecture.svg) | flowchart | Full deployment topology: load gen → Service → pods → Redis, metrics-server, HPA |
| 2 | [Cache-Aside lifecycle](diagram-2-cache-aside-sequence.svg) | sequence | HIT / MISS / Redis-down request flows with TTL and `X-Cache` headers |
| 3 | [HPA control loop](diagram-3-hpa-control-loop.svg) | flowchart | How desired replicas are computed from pod CPU vs the 50% target |
| 4 | [Spike timeline](diagram-4-scaling-timeline.svg) | gantt | Load phases mapped to pod CPU and replica count over time |
| 5 | [Load modes](diagram-5-loadgen-modes.svg) | flowchart | Why `compute` triggers scaling and `data` is absorbed by the cache |
| 6 | [Pod lifecycle](diagram-6-pod-lifecycle.svg) | state | Probes, readiness gating, and graceful shutdown |

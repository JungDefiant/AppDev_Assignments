# AD371 — Observability Lab: Structured Logging, Prometheus Metrics & Automated Alerting

An Express web service instrumented end-to-end for observability:

- **Structured JSON logging** (Winston) — every log line is one
  machine-parseable JSON object with `timestamp`, `level`,
  `correlationId`, `method`, `path`, `route`, `statusCode`, and
  `durationMs`. 5xx responses log at `error` level with a complete
  `stack` trace.
- **Prometheus metrics** (`prom-client`, exposed at `/metrics`):
  - `http_requests_total` — request counter labeled by `method`,
    `route`, `status_code` (low, bounded cardinality — the `route` label
    is the *parameterized* Express path, never a raw URL with ids).
  - `http_request_duration_seconds` — latency **Histogram** with buckets
    `[0.05, 0.1, 0.25, 0.5, 1, 2, 5]` seconds, so p50/p95/p99 are
    computable with `histogram_quantile()`.
  - `http_requests_active` — gauge of in-flight requests.
- **Symptom-based alerting** (`prometheus/alerts.yml`): `HighErrorRate`
  (5xx > 5% of traffic over 1m) and `HighLatency` (p95 > 500ms).
- **Docker Compose stack**: web app (:3000), Prometheus (:9090),
  Grafana (:3001).

---

## Section 1) Observability Topology Overview

```mermaid
flowchart LR
    subgraph clients
        U["Client / curl / Browser"]
    end

    subgraph webapp["Web App — Node.js/Express :3000"]
        WA["Request handlers<br/>/api/fast /api/slow /api/error"]
        RC["Request-context middleware<br/>(correlationId + start time)"]
        LG["Winston JSON logger"]
        ME["Metrics Exposer<br/>GET /metrics"]
    end

    LA["Log Aggregator<br/>(Docker json-file driver → docker logs)"]

    subgraph monitoring
        P["Prometheus :9090<br/>(scrape every 5s)"]
        AE["Alerting Engine<br/>(alerts.yml: HighErrorRate, HighLatency)"]
        G["Grafana :3001"]
    end

    U -->|HTTP requests| RC --> WA
    WA -->|1 structured JSON line per request| LG
    LG -->|stdout| LA
    WA -->|counter / histogram / gauge| ME
    ME -->|pull scrape every 5s| P
    P -->|rule evaluation| AE
    P -->|PromQL queries| G
    AE -.->|firing alerts visible at| U
```

**Flow of telemetry**

| Signal | Path | Notes |
|---|---|---|
| Logs | Web App → Winston → stdout → Docker log driver | JSON objects, one per request, correlated by `correlationId` |
| Metrics | Web App → `/metrics` → Prometheus (pull, 5s) | Counter + Histogram + Gauge in Prometheus text format |
| Alerts | Prometheus rule evaluation → `/alerts` UI | `HighErrorRate`, `HighLatency` (INACTIVE → PENDING → FIRING) |
| Dashboards | Prometheus → Grafana | Datasource auto-provisioned; build ad-hoc panels with the PromQL below |

---

## Section 2) Prerequisites & Run Guide

**Prerequisites:** Docker Desktop (with Compose v2+) and, optionally,
Node ≥ 22 if you want to run the app outside Docker (`npm install && npm start`).

### 2.1 Launch the application and monitoring stack

```bash
cd "AD371/Assignments/ObservabilityLab"
docker compose up -d --build
docker compose ps          # all three services should be Up/healthy
```

### 2.2 Access the application, /metrics, and the UIs

| What | URL |
|---|---|
| Fast endpoint | http://localhost:3000/api/fast |
| Slow endpoint (~800ms) | http://localhost:3000/api/slow |
| Error endpoint (intermittent 500s) | http://localhost:3000/api/error |
| Raw metrics | http://localhost:3000/metrics |
| Prometheus UI | http://localhost:9090 |
| Prometheus target health | http://localhost:9090/targets |
| Prometheus alerts | http://localhost:9090/alerts |
| Grafana (admin/admin) | http://localhost:3001 |

Smoke-test from a terminal (PowerShell or bash):

```bash
curl http://localhost:3000/api/fast
curl http://localhost:3000/api/slow
curl http://localhost:3000/api/error      # repeat a few times — ~50% will be 500s
curl http://localhost:3000/metrics        # look for TYPE/HELP comments and
                                          # http_requests_total, _bucket, _sum, _count
```

Inspect the structured JSON logs:

```bash
docker compose logs -f web-app
```

Each request produces one line such as:

```json
{"service":"observability-lab-web","timestamp":"2026-12-10T09:15:42.123Z","level":"error","message":"http_request","correlationId":"3f9c...","method":"GET","path":"/api/error","route":"/api/error","statusCode":500,"durationMs":1.42,"errorMessage":"Synthetic intermittent failure (simulated internal error)","stack":"Error: Synthetic intermittent failure ...\n    at ..."}
```

Useful PromQL for the Prometheus UI (Graph tab) or Grafana panels:

```promql
# 5xx error rate over 1 minute (this is what HighErrorRate evaluates)
sum(rate(http_requests_total{status_code=~"5.."}[1m])) / sum(rate(http_requests_total[1m]))

# p50 / p95 / p99 latency
histogram_quantile(0.50, sum by (le) (rate(http_request_duration_seconds_bucket[5m])))
histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket[5m])))
histogram_quantile(0.99, sum by (le) (rate(http_request_duration_seconds_bucket[5m])))

# In-flight requests
http_requests_active
```

### 2.3 Trigger the synthetic error load to test the alert rule

Open http://localhost:9090/alerts and watch `HighErrorRate`.

**Bash / Git Bash:**

```bash
for i in $(seq 1 300); do curl -s -o /dev/null http://localhost:3000/api/error & done; wait
```

Because `/api/error` fails ~50% of the time, the 5xx rate stays far above
the 5% threshold. Expected alert lifecycle (`for: 1m`, evaluated every 15
1. **INACTIVE** → condition starts being true
2. **PENDING** → condition true, but the 1-minute `for` window is still running
3. **FIRING** → condition held true for the full window — the incident is confirmed

To test `HighLatency` instead, hammer the slow endpoint:

```bash
for i in $(seq 1 200); do curl -s -o /dev/null http://localhost:3000/api/slow & done; wait
```

### 2.4 Tear down

```bash
docker compose down          # add -v to also drop volumes (Prometheus TSDB)
```

---

## Section 3) AI Disclosure & Prompt Appendix

**AI tool(s) used:**

- Tool: GLM 5.3 hosted on GreenPT

**Check List**

- **Structured JSON vs. Raw Text:** Did the AI use plain `console.log` or string interpolation (e.g., `logger.info("Request from " + ip)`)?
  - Correction: All logs must be output as valid, machine-parseable JSON objects with key-value fields.

The AI used structured JSON when processed through winston, as seen below.

```
  winston.format.combine(
    winston.format.timestamp({ format: 'YYYY-MM-DDTHH:mm:ss.SSSZ' }),
    winston.format.errors({ stack: true }),
    winston.format.json()
  )
```
Log statements are written using the format provided by Winston, then processed into JSON.

```
  logger.log({
      level: levelForStatus(res.statusCode),
      message: 'http_request',
      correlationId: req.correlationId,
      method: req.method,
      path: req.path,
      route: routeFor(req),
      statusCode: res.statusCode,
      durationMs: Math.round(durationMs * 100) / 100,
      ...(err ? { errorMessage: err.message, stack: err.stack } : {}),
    });
```

-  **The High-Cardinality Metric Trap:** Did the AI include unique user IDs, email addresses, or raw URLs with unparameterized IDs (e.g., `/api/users/12345` instead of `/api/users/:id`) in the Prometheus metric labels?
  - Correction: Metric labels must have low, bounded cardinality. High cardinality causes memory explosion in time-series databases.

The API does not use parameterization for any of the Prometheus metric labels. Metric labels have low, bounded cardinality due to the small number of unparameterized routes and associated methods.

  
- **Histograms vs. Averages for Latency:** Did the AI use a summary/average metric for duration instead of a Histogram with sensible buckets (e.g., 0.05, 0.1, 0.5, 1, 2 seconds)? Averages hide latency outliers; histograms allow calculating p95 and p99.

The AI uses a histogram for HighLatencyRate. Only HighErrorRate uses an averaging metric.

  
-  **Symptom-Based vs. Noise-Based Alerting:** Is the alert rule based on actual user pain (e.g., high 5xx error rate or high p95 latency) rather than noisy infrastructure blips (e.g., "CPU briefly touched 80%")?

The alerts are based on high 5xx error rate (HighErrorRate) and high p95 latency (HighLatencyRate) respectively.


<details>

<summary>Original Prompt</summary>

Act as a senior Site Reliability Engineer (SRE) and observability architect. I need to instrument a web application with structured logging, Prometheus metrics, and automated alerting.

The project must include:
    Web Service (Node.js/Express):
   - Structured JSON Logging using Winston:
     * Logs must include timestamp, level, method, path, status, and a unique correlation/request ID.
   - Prometheus Metrics (/metrics endpoint):
     * HTTP request counter (total requests partitioned by method, route, status code).
     * HTTP request duration histogram (latency percentiles: p50, p95, p99).
     * Active requests gauge.

   - Endpoints:
     * GET /api/fast: Returns 200 OK immediately.
     * GET /api/slow: Simulates high latency (e.g., 800ms sleep).
     * GET /api/error: Simulates intermittent 500 Internal Server Errors to test alert triggers.

    Monitoring & Alerting Infrastructure (Docker Compose):
   - Prometheus instance configured to scrape the web app's /metrics endpoint every 5s.
   - An alerting rule file (alerts.yml) defining an alert (e.g., 'HighErrorRate' if 5xx errors exceed 5% of traffic over 1 minute, or 'HighLatency' if p95 latency > 500ms).
   - Grafana.

Provide the application code, logger middleware, Prometheus scrape config, alerting rule YAML, and docker-compose.yml setup.

Create the project in its own folder under AD371\Assignments.

The Readme should be structured as follows:
Section 1) Observability Topology Overview: Mermaid diagram showing the Web App, Metrics Exposer, Log Aggregator, and Prometheus/Alerting engine.

Section 2) Prerequisites & Run Guide: Exact commands to:
- Launch the application and Prometheus stack (docker compose up -d).
- Access the application, /metrics, and Prometheus UI (:9090).
- Trigger the synthetic error load to test the alert rule.

Section 3) AI Disclosure & Prompt Appendix:
- AI tool(s) used (ChatGPT, Claude, Gemini, etc.).
- The exact prompts submitted.
- A summary of what the AI produced correctly versus what telemetry flaws (e.g., high-cardinality labels, unstructured logs, missing histogram buckets) you had to manually patch. DO NOT write the actual summary. Create a checklist from the following content with nothing answered/filled in:
" Structured JSON vs. Raw Text: Did the AI use plain console.log or string interpolation (e.g., logger.info("Request from " + ip))?

    Correction: All logs must be output as valid, machine-parseable JSON objects with key-value fields.

The High-Cardinality Metric Trap: Did the AI include unique user IDs, email addresses, or raw URLs with unparameterized IDs (e.g., /api/users/12345 instead of /api/users/:id) in the Prometheus metric labels?

    Correction: Metric labels must have low, bounded cardinality. High cardinality causes memory explosion in time-series databases.

Histograms vs. Averages for Latency: Did the AI use a summary/average metric for duration instead of a Histogram with sensible buckets (e.g., 0.05, 0.1, 0.5, 1, 2 seconds)? Averages hide latency outliers; histograms allow calculating p95 and p99.
Symptom-Based vs. Noise-Based Alerting: Is the alert rule based on actual user pain (e.g., high 5xx error rate or high p95 latency) rather than noisy infrastructure blips (e.g., "CPU briefly touched 80%")? "

Section 4) QA Test Summary: Completed checklist documenting structured log inspection, Prometheus target health, and the live alert firing lifecycle.
The checklist is as follows. DO NOT complete the checklist; leave it unfinished.
"[ ] 1. Structured Logging & Context Verification:

    Invoke standard and error endpoints.
    Inspect the application stdout/terminal to verify logs are formatted as valid JSON containing timestamp, level, route, status_code, and a distinct correlationId.
    Verify that an error request (/api/error) logs an ERROR level entry with a complete stack trace.

[ ] 2. Metrics Exposure & Scrape Health:

    Open /metrics in the browser or terminal.
    Confirm that Prometheus-formatted metrics are exposed (TYPE and HELP comments, counter/histogram values).
    Open Prometheus UI (http://localhost:9090/targets) and confirm the target is in the UP state with successful scrapes.

[ ] 3. Alerting Trigger & Synthetic Incident Test (Negative Test):

    Generate a traffic burst to the /api/error or /api/slow endpoint (e.g., using curl in a loop, Postman runner, or ab/autocannon).
    In the Prometheus UI (/alerts), show the alert moving from INACTIVE to PENDING.
    Keep triggering errors until the evaluation window passes, proving the alert transitions to FIRING.

[ ] 4. Browser Console & Dashboard Health:

    DevTools Network tab shows proper HTTP status codes (200, 500).
    If using Grafana, charts display real-time spikes in the error rate or latency graph without rendering errors."

</details>

## Section 4) QA Test Summary

- [x] **1. Structured Logging & Context Verification:**
  - [X] Invoke standard and error endpoints.
  - [x] Inspect the application stdout/terminal to verify logs are formatted as valid JSON containing timestamp, level, route, status_code, and a distinct correlationId.
  - [x] Verify that an error request (`/api/error`) logs an ERROR level entry with a complete stack trace.
 
  
- [x]  **2. Metrics Exposure & Scrape Health:**
  - [X] Open `/metrics` in the browser or terminal.
  - [x] Confirm that Prometheus-formatted metrics are exposed (TYPE and HELP comments, counter/histogram values).
  - [x] Open Prometheus UI (http://localhost:9090/targets) and confirm the target is in the UP state with successful scrapes.
  

- [x] **3. Alerting Trigger & Synthetic Incident Test (Negative Test):**
  - [x] Generate a traffic burst to the `/api/error` or `/api/slow` endpoint (e.g., using curl in a loop, Postman runner, or ab/autocannon).
  - [x] In the Prometheus UI (/alerts), show the alert moving from INACTIVE toPENDING.
   - [x] Keep triggering errors until the evaluation window passes, proving the
    alert transitions to FIRING.

- [x] **4. Browser Console & Dashboard Health:**
  - [x] DevTools Network tab shows proper HTTP status codes (200, 500).
  - [x] If using Grafana, charts display real-time spikes in the error rate or latency graph without rendering errors.

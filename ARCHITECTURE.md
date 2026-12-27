# Tomato Live architecture

```mermaid
flowchart LR
  Client[Browser or evaluator] --> API[HTTP and JWT]
  Provider[Mock payment provider] --> Verify[HMAC verification]
  Verify --> DB[(SQLite WAL)]
  API --> DB
  API --> Support[Intent classifier and tools]
  Support --> DB
  DB --> Jobs[Ready jobs]
  Jobs --> Worker[Dispatch every 200 ms]
  Worker --> Geo[R-tree and great-circle distance]
  Geo --> DB
  Worker --> DB
  DB --> SSE[Snapshot gateway]
  SSE --> Client
```

## Data model

| Table | Purpose and constraints |
|---|---|
| actors | Integer identity, role, coordinates, capacity and last ping |
| geo | One R-tree point per rider keyed by actor id |
| orders | UUID, customer, kitchen, optional rider, destination, amount, status, payment flag, time fields and request fingerprint. Unique customer and idempotency key |
| payments | Unique event id and unique order id |
| jobs | One job per ready order with indexed next run time |
| offers | UUID, order, rider, deadline and state. Partial unique index allows one open offer per order |

## Why assignment is safe

The READY change and queue insertion share one transaction. The HTTP handler never selects a rider. The timer reads due jobs in bounded batches. BEGIN IMMEDIATE reserves the writer before each assignment decision. A 5 km bounding box selects candidate points. Great-circle distance filters corners and ranks candidates. Only pings younger than 60 seconds qualify. Assigned READY and PICKED_UP orders plus unexpired open offers consume capacity. Expired offers are skipped for a minute after expiry to rotate candidates.

Acceptance verifies identity, offer state, wall-clock deadline, freshness and load inside the write transaction. A conditional update requires READY and an empty rider field. Exactly one changed row is required. Closing the offer and deleting the job commit with the assignment. Rollback preserves the previous state on error. Delivery removes the order from active load. Offline riders with an assigned order are flagged for support instead of silently reassigning food.

## Lifecycle and tracking

A new order is PLACED. Only a signed payment with matching amount and timestamp within five minutes unlocks acceptance. A unique event and unique paid order prevent repeated effects. The kitchen moves through ACCEPTED and READY. The assigned rider controls PICKED_UP and DELIVERED. Cancellation stops before READY.

Each stream checks the authorized record every 500 ms and writes changed snapshots plus idle keepalives. A location upsert replaces the previous point. The ETA assumes 20 km/h, adds 15 minutes before acceptance, 10 in preparation and 2 at pickup. Before pickup the route includes the kitchen. Unpaid or stale active orders have no ETA. Completed orders show zero. Road traffic and routing are not modeled.

## Grounded support

Multinomial naive Bayes scores two English intents with add-one smoothing. The get_order tool enforces ownership. classify_delay uses payment state, rider freshness, offers and stage age. A template quotes only retrieved facts. Fifteen minutes in a stage triggers a stage-specific label, which identifies where waiting occurs without claiming a hidden cause. The tiny training set can misunderstand phrasing. Classification cannot change the order or add a fabricated status.

## Limits and scaling

The service targets one city and one Node process. SQLite serializes writes and the timer shares the event loop. The queue survives process restarts on a persistent disk. A free ephemeral disk cannot guarantee this across redeployments. Long write bursts and many SSE subscribers increase latency. At higher scale move orders and jobs to PostgreSQL, lock order and rider rows consistently, use PostGIS or Redis GEO for current positions and publish committed changes to a fan-out gateway. Add per-tenant isolation, account provisioning, retention, monitoring and real pricing before using this with real customers.

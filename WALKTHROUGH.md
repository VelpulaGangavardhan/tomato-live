# Tomato Live | 20-minute rehearsal

Use this as a study guide. Practice without notes, change the code yourself and explain what you observe. Be explicit about how Codex generated and tested the implementation.

## Demonstration plan

| Time | Show | Explain |
|---|---|---|
| 0–2 min | README and diagram | The kitchen needs a nearby rider, the rider has limited capacity, and the customer needs a trustworthy ETA. |
| 2–5 min | Start demo, then server.mjs | A signed event unlocks kitchen acceptance. Show the Idempotency-Key and the fingerprint comparison in create(). |
| 5–9 min | Mark ready, accept promptly, then store.mjs | READY enqueues a job. dispatch() selects nearby riders. accept() commits once. Show the unique index and conditional update. |
| 9–12 min | Pick up, observe movement, ask both questions | Walk through snapshot(), the SSE stream, predict() and the two tools. Explain why stale positions hide the ETA. |
| 12–15 min | Complete delivery and run node --test test.mjs | Show the 20-way race, expired offer and forged signature cases. |
| 15–18 min | simulate.mjs and architecture | Explain the 100-rider burst, the single writer and how to scale. |
| 18–20 min | AI usage and limitations | Identify the generated work, your own review, a real failure and a change you can demonstrate. |

## Questions to answer in your own words

**What stops two riders taking one order?** The partial unique index allows one open offer. The acceptance transaction checks its owner and only updates a ready order with an empty rider field. A second claimant cannot pass both checks.

**What if two orders target the final capacity slot?** The worker counts active assignments plus live reservations while holding the write lock. The next decision sees the first reservation. Acceptance also checks actual load.

**What happens at 30 seconds if the worker is late?** The accept endpoint compares expires_at with the server clock. At or after expiry it returns 409 even if the worker has not run. The worker closes the old offer, skips that rider temporarily and looks for the next one.

**What happens with no rider?** The job stays queued and retries after a second. Riders with no ping for 60 seconds are excluded. A rider who disappears after accepting is flagged offline. Automatic reassignment after acceptance would risk duplicate pickup.

**How do writes scale?** At one ping per five seconds, 100 active riders generate about 20 writes per second to the location endpoint. Each transaction updates the latest coordinates and one R-tree point. There is no growing GPS history. At much higher load, partition by city and separate hot positions from the order ledger.

**Why use an R-tree and then calculate distance?** The rectangle cheaply removes distant points. Its corners extend outside the circle. Haversine distance applies the actual radius and ranks the remaining candidates.

**Why store the idempotency key?** A client may retry after a lost response. The same customer, key and checkout return the original order. Changing material fields under that key returns 409. Another customer has a separate key space.

**Why verify raw bytes?** Reformatting JSON changes the signed message. HMAC covers timestamp and raw body. The age limit rejects stale events and unique event and order constraints reject fresh replays. Payment success marks the order paid. Restaurant acceptance remains a separate action.

**What if a server dies while dispatching?** A committed job is durable on persistent storage. An unfinished transaction rolls back. On restart the timer finds due jobs. A host that replaces an ephemeral disk can lose the entire database.

**Why SSE?** Customer tracking flows in one direction. Ordinary HTTP carries rider writes. Streaming fetch supports bearer headers. New subscribers get a fresh snapshot. Polling at 500 ms can merge very fast intermediate changes and costs reads per subscriber.

**How is the ETA calculated?** At 20 km/h each kilometre costs three minutes. Before pickup add the distance to the kitchen and a stage allowance. After pickup use the remaining straight-line distance. The estimate ignores traffic.

**What is AI doing here?** A tiny trained classifier chooses delay or location intent. Read-only tools supply current data and an operational reason. Grounded templates keep status authoritative. A prompt cannot override ownership checks. Explain that the training data is limited and this is not an LLM.

**What did testing catch?** The initial test helper sent a null body with GET and Node rejected it before calling the API. It now omits the body. The browser screenshot also showed a prior support ETA next to a newer tracking ETA, so replies now include a timestamp.

**What do the load results prove?** A local burst completed 300 orders with unique claims and capacity checks. Twenty requests competing for one offer produced one success. These results cannot guarantee hosted latency or the official score.

**What would you improve next?** Measure queue delay and stream latency, add durable hosting and isolate evaluation sessions. For multiple servers, lock rider and order rows inside one database transaction and publish committed updates through an outbox.

## Practice changes

1. In a local branch, change the delivery speed and predict the ETA for a 4 km trip. Re-run tracking tests.
2. Add a cancellation test and show why READY cannot be cancelled under the chosen policy.
3. Explain why moving the expiry check outside the transaction creates a race. Trace the exact SQL statements with two competing requests.
4. Close this guide and explain each file from memory before making the portal declaration.

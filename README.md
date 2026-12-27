# Tomato Live

[Live dispatch desk](https://tomato-live-suo3.onrender.com/) · [Live API reference](https://tomato-live-suo3.onrender.com/docs) · [Health check](https://tomato-live-suo3.onrender.com/health)

The free Singapore service can take a minute to wake. Test data is temporary.

Order dispatch and live tracking for a single-city food delivery service. A kitchen marks a paid order ready, a background worker offers it to a nearby rider, and the customer watches the delivery over server-sent events.

**Run locally** at [the dispatch desk](http://localhost:3000/) · [Swagger UI](http://localhost:3000/docs) · [OpenAPI](http://localhost:3000/openapi.json) · [Architecture](ARCHITECTURE.md)

![Delivery in progress](desktop.jpg)

[Mobile screenshot](mobile.jpg)

## Problem and approach

At 50,000 daily orders, concurrent checkouts, delayed webhooks and stale GPS data can lead to duplicate work. This implementation uses a single Node.js 24 service, SQLite WAL transactions, an R-tree spatial index and a persistent jobs table. A small browser client uses the same APIs as the simulator. No runtime npm install, external map key or model account is needed. Swagger UI loads from jsDelivr with a JSON fallback.

## Setup

Use Node.js 24.22 or a compatible 24.x version with node:sqlite and R-tree support. Copy .env.example to .env. Set JWT_SECRET and ADMIN_KEY to separate random values. Generate each with the following command.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Set WEBHOOK_SECRET to a separate test value shared with your simulator. For official evaluation use the exact test value in the signed-in assignment portal. Keep it in the host environment. Set ENABLE_EVAL=true for evaluation and the demo. PORT defaults to 3000. DB defaults to tomato.db. Start with

```sh
node --env-file=.env server.mjs
```

Open / and click through each action. Accept the rider offer within 30 seconds. If the offer expires with only one rider, wait for the retry window. After pickup, leave the page open for five seconds to see movement. Ask about a delay or the order's location. The route drawing is schematic. The demo creates real sandbox records and signs a simulated payment server-side. It never charges money.

## Test logins and HTTP contract

POST /api/eval/actors with the JSON below. The response includes each actor's id and 24-hour JWT. Send Authorization: Bearer TOKEN on authenticated requests. There are no static user passwords. Admin access uses POST /api/admin/token with X-Admin-Key. Disable public seeding outside evaluation. This is a mock environment and its evaluation credentials must never protect real data.

```json
{"riders":2,"restaurants":1,"customers":1,"near":{"lat":17.385,"lng":78.4867},"rider_capacity":2}
```

1. As customer, POST /api/orders with Idempotency-Key and a body such as `{"restaurant_id":3,"total":320,"delivery_location":{"lat":17.40,"lng":78.49}}`. Use the returned restaurant id. The destination defaults to the shop. Total is a positive numeric amount in the same units as the webhook.
2. POST /api/payments/webhook with `{"id":"evt_1","type":"payment.succeeded","data":{"order_id":"UUID","amount":320}}`. X-Signature is `t=SECONDS,v1=HEX` with HMAC-SHA256 over the timestamp, a dot and exact UTF-8 request body. See pay() in simulate.mjs. A replay returns 409 without changing data.
3. As restaurant, POST /api/orders/:id/status with `{"status":"ACCEPTED"}`, then READY. Customers and restaurants can cancel with CANCELLED while PLACED or ACCEPTED. Admin can perform legal transitions. No refunds are simulated.
4. As rider, POST /api/riders/:id/location every five seconds with lat and lng. GET /api/riders/:id/offers then POST /api/riders/:id/offers/:offerId/accept. Use the status endpoint for PICKED_UP and DELIVERED.
5. GET /api/orders/:id for the current state. GET /api/orders/:id/track with a customer bearer token via streaming fetch or curl -N. SSE data frames contain complete order snapshots, rider_location and eta_minutes. Reconnecting returns the latest snapshot. Times other than JWT and signature times use Unix milliseconds.
6. POST /api/support/ask as customer or admin with `{"order_id":"UUID","question":"Why is it late?"}`. The response includes answer, intent, delay_reason, tool_calls and the authorized order. Unknown or inaccessible orders yield 404. Errors use `{"error":{"code":409,"message":"..."}}`.

## Verification and feature status

M1–M7 are implemented locally. G1 covers concurrent checkout and offer acceptance. G2 creates 200 orders and 100 moving riders by default. The simulator also accepts 300 orders. Support has a fixed-window limit of 60 calls per bearer per minute. Demo and seeding share 600 requests per minute per process. Multi-stop route optimization and surge pricing are outside this implementation.

```sh
node --test test.mjs
node --env-file=.env simulate.mjs
node --env-file=.env simulate.mjs 300
```

Start the service separately for the simulator. Use a fresh database and set BASE_URL if the service uses a different port. The simulator generates real writes. For optional screenshot tests install playwright-core as a development dependency and run node browser-test.mjs with Edge installed or BROWSER_CHANNEL=chrome. The browser suite starts a temporary service.

Local results on Windows with Node 24.22 included 300 unique claims and deliveries in 9.8 seconds with a file-backed database and 100 riders. This is a burst test, independent of the official grader. The browser suite checked desktop and mobile widths, live movement, support and delivery.

## Deployment

Build Dockerfile and expose the assigned PORT. Use a single instance with a writable /data directory owned by the node user. Mount persistent storage there to retain data across replacements. render.yaml configures an evaluation service with generated JWT and admin keys. Set WEBHOOK_SECRET separately. Free ephemeral instances can lose records when replaced and may have cold starts. Check /health, /docs and a full order in a private browser after deployment. Keep the service available through January 31.

## AI usage log

OpenAI Codex assisted with interpreting the brief, generating the implementation, tests, simulator, interface and documentation, and debugging the GET request body and browser test environment. The runtime uses a local intent classifier and restricted read tools. No order data is sent to a hosted model. The participant must review the generated code and independently explain the choices and limitations.

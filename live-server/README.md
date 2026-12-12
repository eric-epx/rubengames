# Ruben Games live play

This folder is a small, separate Cloudflare Worker named `rubengames-live`. It lets players who are skating
Southbank at the same time see each other.

- It holds one "room" per game (a Durable Object). It passes each player's position and pose to everyone else
  in the room about ten times a second, and tells everyone when someone joins or leaves.
- It stores nothing. It has no public address of its own (`workers_dev` is off), and it has no passwords or keys.
- Players reach it only through the arcade's own server (`_worker.js`). That server checks who they are and
  passes their player name and avatar to the room, so nobody can pretend to be someone else.
- The arcade server finds the room through a Durable Object binding named `LIVE` on the Pages project.

## One-time setup in Cloudflare

1. **Create the worker.** Go to Workers & Pages → Create → Import a repository.
   - Pick the `rubengames` repo.
   - Name the project `rubengames-live`.
   - Under Advanced settings, set the root directory (path) to `live-server`.
   - Leave the build command empty, keep the deploy command as `npx wrangler deploy`, and click Deploy.
2. **Bind it to the site.** Open the `rubengames` Pages project → Settings → Bindings → Add → Durable Object namespace.
   - Set the variable name to `LIVE`.
   - For the namespace, pick `Room` from `rubengames-live`.
   - Save. Do this for Production; Preview is optional.
3. **Redeploy the site.** Open the Pages project → Deployments → the newest one → ⋯ → Retry deployment.
   Bindings only take effect on a new deployment.

If the `LIVE` binding is missing, or the worker is down, Southbank just plays solo as before.

## Costs

This runs on the Workers Free plan. Durable Objects on the free plan allow 100,000 requests and 13,000 GB-seconds a
day, and both reset at midnight UTC. Each skater sends 10 updates a second while riding.

- Cloudflare's pricing page says incoming WebSocket messages count as 1 request per 20 messages. If that applies
  on the free plan, a day covers more than 1,500 two-minute games.
- If every message counted as a full request, a day would still cover about 80 two-minute games.

If a daily limit is ever reached, live play stops until the next day, and the games keep working solo.

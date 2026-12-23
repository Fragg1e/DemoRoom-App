# Host the DemoRoom pilot

Use one Node process behind an HTTPS reverse proxy. Express serves the Angular build, the API and direct listening links on port 3000. Use a MongoDB replica set or sharded cluster and a persistent volume for original uploads and generated listening copies.

```sh
docker build -t demoroom .
docker run --name demoroom --restart unless-stopped --env-file demoroom.env \
  --mount source=demoroom-uploads,target=/app/backend/uploads \
  -p 127.0.0.1:3000:3000 demoroom
```

Set `MONGODB_URI`, `JWT_SECRET` and `JWT_EXPIRES_IN` in the environment file. If exactly one trusted proxy connects to the private backend, set `TRUST_ONE_PROXY=true` and have the proxy overwrite forwarded client headers. Keep the upload directory writable by the container's `node` user. Set the proxy request limit above 50 MiB to allow a maximum-size MP3 plus multipart overhead.

Disable or redact request-path logging for `/s/*` and `/api/shared/*` at the proxy, CDN and hosting provider. Redact account headers and bodies from application monitoring. Use `/healthz` for liveness. Keep MongoDB and the upload volume backed up together.

## Pilot verification

1. Start with a sample recording in a personal workspace. Open one listening link in two signed-out browsers and approve both accounts from the creator's library. Verify a third account only gets the request screen.
2. Play and seek on two phones. Post a listener comment and react. Upload a revision while one phone is playing and the other has a draft. Confirm the old player continues, the draft is preserved, and both can switch to the new mix from the same link. Confirm the old comment remains in the creator's version history.
3. Download both originals as a band member and compare their hashes with the uploaded files. Remove membership while retaining explicit listener approval and confirm only listening and feedback work.
4. Interrupt a revision, restart the service and reopen the same link. Confirm the last published recording still plays. Remove one listener and then stop sharing. Confirm both changes take effect on new requests. Re-enable sharing and confirm it issues a fresh URL.
5. Before migrating from an existing host, restore both MongoDB and recordings into staging and check the current pointers and original downloads. During cutover, freeze writes on the old host and retain it for rollback with private access controls.

The first play of each version generates a 64 kbps mono MP3 on demand. The listener page buffers this copy before displaying the native player so a version change does not interrupt playback. Use the original download route for the exact uploaded bytes.

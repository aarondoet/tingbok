# Reverse proxy examples

Minimal, working starting points for putting Tingbok behind a reverse proxy or load balancer. Each example round-robins over two app instances named `app-1` and `app-2` on port 3000, the names used by `docker-compose.replicas.yml`. Change the host name, TLS and the instances to fit your setup.

| Proxy | Files | Readiness check |
| --- | --- | --- |
| Caddy | `caddy/Caddyfile` | Active, on `/readyz`. The proxy of `docker-compose.replicas.yml`. |
| nginx | `nginx/tingbok.conf` | Passive only: open-source nginx skips an instance after failed requests and has no active check. |
| Traefik | `traefik/traefik.yml`, `traefik/dynamic.yml` | Active, on `/readyz`. Routes come from the file provider. |
| Apache httpd | `apache/httpd.conf` | Active, on `/readyz`. A complete configuration for the `httpd:2.4-alpine` image. |
| HAProxy | `haproxy/haproxy.cfg` | Active, on `/readyz`. A complete configuration for the `haproxy:3.2-alpine` image. |

All examples serve plain HTTP on port 80, as the Caddy example does. Terminate TLS in front of them, or add it as described in each file.

## What every proxy must do

These follow from the README's "Reverse proxy" and "Running several instances" sections:

- **Set `PUBLIC_URL`** to the public address that users open, and make the proxy answer for it.
- **Forward WebSocket upgrades** for `/collab/` (live collaboration) and `/live` (pages that update by themselves). The examples do this and were checked with a WebSocket round trip through each one.
- **Pass the client's address** in `X-Forwarded-For`. The app reads it when `ADDRESS_HEADER=X-Forwarded-For` and `XFF_DEPTH=1` are set, as in `docker-compose.replicas.yml`, so that sign-in limits count each client rather than the proxy. The address must be the proxy's own view of the client. All examples replace any value the client sent, so a client cannot choose its address.
- **Use `/readyz` for readiness.** It answers 503 when an instance cannot take traffic; `/healthz` only says that the process is alive.
- **No sticky sessions.** Any instance can serve any request.

## Running an example with `docker-compose.replicas.yml`

The compose file runs the Caddy example. To use another proxy, replace the `proxy` service with one of these, keeping the other services as they are. Each snippet starts the proxy after both instances are healthy, because nginx, HAProxy and Traefik resolve the instance names when they start.

nginx:

```yaml
  proxy:
    image: nginx:1.28-alpine
    restart: unless-stopped
    ports:
      - "3000:80"
    volumes:
      - ./deploy/nginx/tingbok.conf:/etc/nginx/conf.d/default.conf:ro
    depends_on:
      app-1:
        condition: service_healthy
      app-2:
        condition: service_healthy
```

Traefik:

```yaml
  proxy:
    image: traefik:v3.6
    restart: unless-stopped
    ports:
      - "3000:80"
    volumes:
      - ./deploy/traefik/traefik.yml:/etc/traefik/traefik.yml:ro
      - ./deploy/traefik/dynamic.yml:/etc/traefik/dynamic.yml:ro
    depends_on:
      app-1:
        condition: service_healthy
      app-2:
        condition: service_healthy
```

Apache httpd:

```yaml
  proxy:
    image: httpd:2.4-alpine
    restart: unless-stopped
    ports:
      - "3000:80"
    volumes:
      - ./deploy/apache/httpd.conf:/usr/local/apache2/conf/httpd.conf:ro
    depends_on:
      app-1:
        condition: service_healthy
      app-2:
        condition: service_healthy
```

HAProxy:

```yaml
  proxy:
    image: haproxy:3.2-alpine
    restart: unless-stopped
    ports:
      - "3000:80"
    volumes:
      - ./deploy/haproxy/haproxy.cfg:/usr/local/etc/haproxy/haproxy.cfg:ro
    depends_on:
      app-1:
        condition: service_healthy
      app-2:
        condition: service_healthy
```

Then open <http://localhost:3000>, as with the Caddy example.

## Using an example elsewhere

- **Caddy:** `caddy/Caddyfile` runs on port 80. Mount it as `/etc/caddy/Caddyfile`.
- **nginx on a host or in another container:** copy `nginx/tingbok.conf` to `/etc/nginx/conf.d/`, replace `server_name _;` with your domain and the `app-1:3000` and `app-2:3000` addresses with your instances, and reload nginx.
- **Traefik outside compose:** keep the two files together, and change the `url` entries in `dynamic.yml` to your instances. Traefik reloads `dynamic.yml` when it changes (`watch: true`).
- **Apache httpd outside the image:** the file is a complete configuration for the official image's layout (`ServerRoot`, `modules/`). On a system package install, take the `LoadModule` lines and the proxy block into your own configuration, with the same modules (`proxy_http`, `proxy_balancer`, `lbmethod_byrequests`, `proxy_wstunnel`, `proxy_hcheck` and `watchdog`), and check that the module names match your build.
- **HAProxy outside the image:** `haproxy/haproxy.cfg` is self-contained; check it with `haproxy -c -f haproxy.cfg` and start HAProxy with it.

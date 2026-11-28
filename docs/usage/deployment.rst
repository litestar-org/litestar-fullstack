==========
Deployment
==========

The application requires only PostgreSQL at runtime—sessions, rate limiting, security tokens, and
background queues all persist in PostgreSQL tables.

Docker
------

Multi-stage Dockerfiles live under ``tools/deploy/docker/``:

- ``Dockerfile`` — Python 3.13 slim API runtime built from the ``uv_build`` wheel with embedded static SPA and React Email assets.
- ``Dockerfile.distroless`` — hardened distroless API image.
- ``Dockerfile.worker`` — dedicated ``app queues run`` worker image (includes compiled email templates, excludes SPA assets).
- ``Dockerfile.dev`` — hot-reload development image.

Railway
-------

``tools/deploy/railway/deploy.sh`` provisions a cost-effective single-service deployment by default:
a private PostgreSQL service (no public TCP proxy; the app connects through ``${{Postgres.DATABASE_URL}}``
on Railway's private network) plus one distroless API service running ``QUEUES_PLACEMENT=asgi``
(embedding the ``litestar-queues`` worker inside the ASGI lifespan with automatic terminal-task
pruning via ``QUEUES_TERMINAL_RETENTION_SECONDS=604800``). The script sets each service's build and
deploy settings directly, including ``app database upgrade --no-prompt`` as the pre-deploy command
before traffic cutover and ``/health`` as the healthcheck. Pass ``--dedicated-worker`` when scaling
horizontally with ``Dockerfile.worker`` and ``QUEUES_PLACEMENT=external``.

``LITESTAR_TRUSTED_PROXIES=*`` trusts forwarding headers only from loopback, private, shared, and
link-local networks, which covers Railway's edge and Docker networks without letting a client set its
own ``X-Forwarded-For`` address. ``ALLOWED_CORS_ORIGINS`` is pinned to the public domain.

Kubernetes
----------

``tools/deploy/k8s/deploy.py`` renders Jinja2 manifests for the API deployment, standalone
``app queues run`` worker deployment with HPA, PostgreSQL, Ingress, ConfigMap, Secrets, and
optional PodDisruptionBudget.

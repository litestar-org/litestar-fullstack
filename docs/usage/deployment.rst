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

Deploy from GitHub
~~~~~~~~~~~~~~~~~~

After the first deploy, you can let merges to ``main`` deploy the app instead of running ``railway up``.
In the service's settings:

1. **Source**: connect the GitHub repository and choose the ``main`` branch. Railway then builds every
   push to ``main``; the pre-deploy command migrates the database before traffic moves over.
2. **Wait for CI**: turn it on so a deployment waits until every GitHub Actions workflow on the commit
   has passed. Checks from other GitHub apps are not considered.
3. **Watch paths**: limit rebuilds to changes that reach the image, so docs, CI, and test-only changes
   don't redeploy:

   .. code-block:: text

       src/**
       tools/**
       pyproject.toml
       uv.lock
       README.md
       !src/py/tests/**
       !src/js/web/tests/**

PR environments are optional. Each pull request then gets its own temporary environment with its own
database and bucket, which costs an app and a database for as long as the pull request is open.
Railway only deploys pull requests from members of your workspace, and pull requests opened by bots
such as Dependabot stay off unless you turn them on.

Kubernetes
----------

``tools/deploy/k8s/deploy.py`` renders Jinja2 manifests for the API deployment, standalone
``app queues run`` worker deployment with HPA, PostgreSQL, Ingress, ConfigMap, Secrets, and
optional PodDisruptionBudget.

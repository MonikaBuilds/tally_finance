from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.auth import router as auth_router
from app.api.chat import router as chat_router
from app.api.admin import router as admin_router
from app.api.dashboard import router as dashboard_router
from app.api.dashboard_export import router as dashboard_export_router
from app.api.reports import router as reports_router
from app.api.tally import router as tally_router
from app.api.daybook import router as daybook_router
from app.audit import audit_request_middleware, audit_router, initialize_audit_store
from app.core.logging_config import configure_logging
from app.security.config import get_auth_settings
from app.security.daybook_store import initialize_daybook_store
from app.security.export_guard import export_guard
from app.security.refresh_store import initialize_refresh_store
from app.security.organization_store import (
    initialize_organization_store,
)

from app.security.user_store import (
    initialize_user_store,
    bootstrap_initial_admin,
)
from app.tally.client import TallyClient
from app.security.csrf import (
    csrf_protection_middleware,
)
from app.cache import (
    init_redis_client,
    close_redis_client,
    start_background_refresher,
    stop_background_refresher,
)


from fastapi import Depends

from app.security.permissions import (
    initialize_rbac_store,
    require_permission,
)


configure_logging()
auth_settings = get_auth_settings()

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Create authentication tables in dependency order.
    initialize_organization_store()
    initialize_user_store()
    initialize_rbac_store()
    bootstrap_initial_admin()
    initialize_refresh_store()
    initialize_daybook_store()
    initialize_audit_store()

    # Start shared HTTP client for Tally connections.
    await TallyClient.start_shared_client()

    # Initialize Redis client pool and start background cache refresher (fail-open)
    await init_redis_client()
    start_background_refresher()

    try:
        yield
    finally:
        await stop_background_refresher()
        await close_redis_client()
        await TallyClient.close_shared_client()


app = FastAPI(
    title="Tally Financial Intelligence API",
    version="1.0.0",
    lifespan=lifespan,
)

app.middleware("http")(
    audit_request_middleware
)

app.middleware("http")(
    csrf_protection_middleware
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=list(
        auth_settings.cors_allowed_origins
    ),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Auth-Action"],
)


app.include_router(
    auth_router,
    prefix="/api/v1/auth",
    tags=["Authentication"],
)

app.include_router(
    admin_router,
    prefix="/api/v1/admin",
    tags=["Admin"],
)

app.include_router(
    audit_router,
    prefix="/api/v1/admin",
    tags=["Audit"],
)

app.include_router(
    tally_router,
    prefix="/api/v1/tally",
    tags=["Tally"],
)

app.include_router(
    dashboard_router,
    prefix="/api/v1/dashboard",
    tags=["Dashboard"],
    dependencies=[
        Depends(require_permission("financial")),
        Depends(require_permission("sensitive_data")),
    ],
)

app.include_router(
    dashboard_export_router,
    prefix="/api/v1/dashboard",
    tags=["Dashboard"],
    dependencies=[
        Depends(require_permission("financial")),
        Depends(require_permission("sensitive_data")),
        Depends(export_guard),
    ],
)

app.include_router(
    reports_router,
    prefix="/api/v1/reports",
    tags=["Reports"],
)

app.include_router(
    daybook_router,
    prefix="/api/v1/day-book",
    tags=["Day Book"],
    dependencies=[
        Depends(require_permission("financial")),
        Depends(require_permission("sensitive_data")),
    ],
)

app.include_router(
    chat_router,
    prefix="/api/v1",
    tags=["Chatbot"],
    dependencies=[
        Depends(export_guard),
    ],
)


@app.get("/")
async def root():
    return {
        "message": "Tally Financial Intelligence API is running"
    }
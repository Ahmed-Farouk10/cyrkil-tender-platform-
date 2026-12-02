"""Hash-chained immutable audit log module."""

from app.modules.audit.router import router
from app.modules.audit.service import AuditService, compute_audit_hash

__all__ = ["AuditService", "compute_audit_hash", "router"]

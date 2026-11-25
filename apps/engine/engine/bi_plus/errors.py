"""Errores que el usuario puede entender y arreglar (auditoría, plan y fiscalidad de BI+)."""


class AuditError(Exception):
    """Un error que el usuario puede entender y arreglar."""

    status = 422


class NoSnapshot(AuditError):
    status = 409


class Conflict(AuditError):
    status = 409


class NotFound(AuditError):
    status = 404

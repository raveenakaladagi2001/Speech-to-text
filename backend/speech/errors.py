class ApiError(Exception):
    """Raise from a view to return {"detail": ...} with the given HTTP status."""

    def __init__(self, status: int, detail: str | list):
        super().__init__(str(detail))
        self.status = status
        self.detail = detail

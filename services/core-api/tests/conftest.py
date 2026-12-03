"""Shared test settings, applied before any test module imports the app."""

import os

# The app's rate limiter is built once for the whole run, so the suite's combined requests
# must not trip it; tests of the limiter build their own app with a small limit.
os.environ.setdefault("RATE_LIMIT_RPM", "100000")

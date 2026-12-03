"""SigV4 signing for S3-compatible requests, checked against a fixed reference output."""

import hashlib
from datetime import datetime

import pytest

from app.core.sigv4 import EMPTY_PAYLOAD_SHA256, sign_request

# Produced by botocore 1.44.18 (SigV4Auth, service "s3", region "auto") for the request below, with the clock pinned to
# 2026-01-02 03:04:05 UTC. The signer must reproduce it byte for byte.
REFERENCE_AUTHORIZATION = (
    "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20260102/auto/s3/aws4_request, "
    "SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, "
    "Signature=05c972bd837e691d8fa17436e751f6c4e881fe1091018934ca09fef627c205d8"
)
URL = "https://acct.r2.cloudflarestorage.com/cyrkil-docs/tenant/abc/tender/t1/v1/deadbeef.pdf"
NOW = datetime(2026, 1, 2, 3, 4, 5)


def _sign(**overrides: object) -> dict[str, str]:
    arguments: dict[str, object] = {
        "headers": {"content-type": "application/pdf"},
        "payload_sha256": hashlib.sha256(b"hello").hexdigest(),
        "access_key": "AKIDEXAMPLE",
        "secret_key": "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
        "region": "auto",
        "service": "s3",
        "now": NOW,
    }
    arguments.update(overrides)
    return sign_request("PUT", URL, **arguments)  # type: ignore[arg-type]


def test_signature_matches_the_reference_output() -> None:
    assert _sign()["Authorization"] == REFERENCE_AUTHORIZATION


def test_signed_headers_carry_the_date_and_payload_hash() -> None:
    headers = _sign()
    assert headers["x-amz-date"] == "20260102T030405Z"
    assert headers["x-amz-content-sha256"] == hashlib.sha256(b"hello").hexdigest()


def test_changing_the_payload_changes_the_signature() -> None:
    other = _sign(payload_sha256=EMPTY_PAYLOAD_SHA256)["Authorization"]
    assert other != REFERENCE_AUTHORIZATION


def test_a_query_string_is_refused_rather_than_signed_wrongly() -> None:
    with pytest.raises(ValueError):
        sign_request(
            "GET",
            URL + "?list-type=2",
            headers={},
            payload_sha256=EMPTY_PAYLOAD_SHA256,
            access_key="a",
            secret_key="b",
            region="auto",
            service="s3",
            now=NOW,
        )

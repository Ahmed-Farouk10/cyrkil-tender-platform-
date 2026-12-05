"""AWS Signature Version 4 for S3-compatible requests, such as Cloudflare R2. Standard library only.

The caller passes an already percent-encoded URL with no query string, so the canonical path is the URL path as sent.
Two forms: sign_request authorises a request with headers; presign_url puts the signature in the query string, so a
browser can send the request itself (its signed headers and payload are then bound by the signature).
"""

import hashlib
import hmac
from datetime import datetime
from urllib.parse import quote, urlsplit

ALGORITHM = "AWS4-HMAC-SHA256"
EMPTY_PAYLOAD_SHA256 = hashlib.sha256(b"").hexdigest()
UNSIGNED_PAYLOAD = "UNSIGNED-PAYLOAD"


def _hmac(key: bytes, message: str) -> bytes:
    return hmac.new(key, message.encode("utf-8"), hashlib.sha256).digest()


def _signature(
    secret_key: str, date_stamp: str, region: str, service: str, string_to_sign: str
) -> str:
    key = _hmac(f"AWS4{secret_key}".encode(), date_stamp)
    for part in (region, service, "aws4_request"):
        key = _hmac(key, part)
    return hmac.new(key, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()


def sign_request(
    method: str,
    url: str,
    *,
    headers: dict[str, str],
    payload_sha256: str,
    access_key: str,
    secret_key: str,
    region: str,
    service: str,
    now: datetime,
) -> dict[str, str]:
    """Return the headers that authorise the request: Authorization, x-amz-date and x-amz-content-sha256."""
    parts = urlsplit(url)
    if parts.query:
        raise ValueError("signed URLs must not carry a query string")
    amz_date = now.strftime("%Y%m%dT%H%M%SZ")
    date_stamp = now.strftime("%Y%m%d")

    signed = {name.lower(): " ".join(value.split()) for name, value in headers.items()}
    signed["host"] = parts.netloc
    signed["x-amz-content-sha256"] = payload_sha256
    signed["x-amz-date"] = amz_date
    names = sorted(signed)
    canonical_headers = "".join(f"{name}:{signed[name]}\n" for name in names)
    signed_headers = ";".join(names)

    canonical_request = "\n".join(
        [method, parts.path or "/", "", canonical_headers, signed_headers, payload_sha256]
    )
    scope = f"{date_stamp}/{region}/{service}/aws4_request"
    string_to_sign = "\n".join(
        [ALGORITHM, amz_date, scope, hashlib.sha256(canonical_request.encode("utf-8")).hexdigest()]
    )
    signature = _signature(secret_key, date_stamp, region, service, string_to_sign)

    return {
        "Authorization": (
            f"{ALGORITHM} Credential={access_key}/{scope}, SignedHeaders={signed_headers}, Signature={signature}"
        ),
        "x-amz-date": amz_date,
        "x-amz-content-sha256": payload_sha256,
    }


def _query_value(value: str) -> str:
    return quote(value, safe="-_.~")


def presign_url(
    method: str,
    url: str,
    *,
    headers: dict[str, str],
    access_key: str,
    secret_key: str,
    region: str,
    service: str,
    now: datetime,
    expires_seconds: int,
) -> str:
    """A URL that performs `method` on its own until it expires. Each header in `headers` must be sent exactly as given,
    because it is part of the signature: a PUT with a different Content-Length or Content-Type is refused."""
    parts = urlsplit(url)
    if parts.query:
        raise ValueError("signed URLs must not carry a query string")
    if not 1 <= expires_seconds <= 7 * 24 * 3600:
        raise ValueError("a presigned URL lasts between one second and seven days")
    amz_date = now.strftime("%Y%m%dT%H%M%SZ")
    date_stamp = now.strftime("%Y%m%d")
    scope = f"{date_stamp}/{region}/{service}/aws4_request"

    signed = {name.lower(): " ".join(value.split()) for name, value in headers.items()}
    signed["host"] = parts.netloc
    names = sorted(signed)
    canonical_headers = "".join(f"{name}:{signed[name]}\n" for name in names)
    signed_headers = ";".join(names)

    query = {
        "X-Amz-Algorithm": ALGORITHM,
        "X-Amz-Credential": f"{access_key}/{scope}",
        "X-Amz-Date": amz_date,
        "X-Amz-Expires": str(expires_seconds),
        "X-Amz-SignedHeaders": signed_headers,
    }
    canonical_query = "&".join(f"{_query_value(k)}={_query_value(v)}" for k, v in sorted(query.items()))
    canonical_request = "\n".join(
        [method, parts.path or "/", canonical_query, canonical_headers, signed_headers, UNSIGNED_PAYLOAD]
    )
    string_to_sign = "\n".join(
        [ALGORITHM, amz_date, scope, hashlib.sha256(canonical_request.encode("utf-8")).hexdigest()]
    )
    signature = _signature(secret_key, date_stamp, region, service, string_to_sign)
    return f"{url}?{canonical_query}&X-Amz-Signature={signature}"

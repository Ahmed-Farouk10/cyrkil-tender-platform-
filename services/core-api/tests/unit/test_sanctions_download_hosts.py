import asyncio

import httpx
import pytest

from app.modules.sanctions.refresh import _only_allowed_hosts, allowed_download_host


@pytest.mark.parametrize(
    "host",
    [
        "sanctionslistservice.ofac.treas.gov",
        "wc2h-sls-prod-public-published.s3.us-gov-west-1.amazonaws.com",
        "unsolprodfiles.blob.core.windows.net",
        "webgate.ec.europa.eu",
    ],
)
def test_official_hosts_and_their_storage_are_allowed(host: str) -> None:
    assert allowed_download_host(host)


@pytest.mark.parametrize("host", ["evil.com", "s3.us-gov-west-1.amazonaws.com.evil.com", "blob.core.windows.net", "169.254.169.254"])
def test_other_hosts_are_refused(host: str) -> None:
    assert not allowed_download_host(host)


def test_hook_refuses_plain_http_and_unknown_hosts() -> None:
    for url in ("http://scsanctions.un.org/x.xml", "https://evil.com/x.csv"):
        with pytest.raises(ValueError):
            asyncio.run(_only_allowed_hosts(httpx.Request("GET", url)))
    asyncio.run(_only_allowed_hosts(httpx.Request("GET", "https://scsanctions.un.org/x.xml")))

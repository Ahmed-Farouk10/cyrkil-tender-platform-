"""Read-only relationships and the stored records behind every figure."""

from typing import Literal
from pydantic import BaseModel, Field


class NetworkRecord(BaseModel):
    id: str
    kind: str
    label: str
    tender_id: str | None = None
    buyer: str | None = None
    country: str | None = None
    cpv: str | None = None
    winner: str | None = None
    currency: str | None = None
    value: str | None = None
    date: str | None = None
    party_id: str | None = None
    party_name: str | None = None
    sanctions: str | None = None
    coverage: list[str] = Field(default_factory=list)
    certificates: list[str] = Field(default_factory=list)
    missing: list[str] = Field(default_factory=list)


class NetworkNode(BaseModel):
    id: str
    kind: Literal["BUYER", "TENDER", "AWARD", "COMPETITOR", "SUPPLIER", "PARTNER"]
    label: str
    count: int


class NetworkEdge(BaseModel):
    id: str
    source: str
    target: str
    kind: str
    count: int


class NetworkResponse(BaseModel):
    nodes: list[NetworkNode]
    edges: list[NetworkEdge]
    record_count: int
    truncated: bool
    period: Literal["ALL_RECORDED_DATES"] = "ALL_RECORDED_DATES"


class NetworkMetric(BaseModel):
    kind: str
    label: str | None = None
    value: str
    currency: str | None = None
    source_ids: list[str]


class NetworkDetail(BaseModel):
    node: NetworkNode
    metrics: list[NetworkMetric]
    records: list[NetworkRecord]
    truncated: bool


class CountryCount(BaseModel):
    country: str
    open_tenders: int


class CountryCountsResponse(BaseModel):
    countries: list[CountryCount]
    record_count: int

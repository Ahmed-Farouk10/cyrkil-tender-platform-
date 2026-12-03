"use client";

import { useEffect, useState } from "react";
import { compareSuppliers } from "@/lib/bffClient";

export interface TenderSupplier {
  id: string;
  name: string;
}

/** Distinct suppliers quoted on a tender, in first-seen order. Empty when the comparison cannot load. */
export function useTenderSuppliers(tenderId: string): TenderSupplier[] {
  const [suppliers, setSuppliers] = useState<TenderSupplier[]>([]);

  useEffect(() => {
    let active = true;
    compareSuppliers(tenderId)
      .then((res) => {
        if (!active) return;
        const unique = new Map<string, string>();
        for (const item of res.items) unique.set(item.supplier_id, item.legal_name);
        setSuppliers([...unique].map(([id, name]) => ({ id, name })));
      })
      .catch(() => {
        if (active) setSuppliers([]);
      });
    return () => {
      active = false;
    };
  }, [tenderId]);

  return suppliers;
}

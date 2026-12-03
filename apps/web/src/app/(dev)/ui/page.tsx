"use client";

import { useState } from "react";
import { Moon, Sun, X } from "lucide-react";
import {
  Button,
  DataTable,
  Dialog,
  Drawer,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Panel,
  Select,
  Skeleton,
  StatusBadge,
  Tabs,
  Textarea,
  type Column,
} from "@/components/ui";
import { formatMoney, formatQty } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";

const VARIANTS = ["primary", "secondary", "ghost", "danger"] as const;

const CODES = [
  "APPROVED",
  "IN_REVIEW",
  "NEEDS_REAPPROVAL",
  "BLOCKED",
  "DRAFT",
  "NEEDS_REVIEW",
  "NON_COMPLIANT",
  "OFFICIAL_NOTICE",
  "SIMULATED_TRIAL_SEED",
  "SOMETHING_NEW",
];

type Row = { id: string; name: string; status: string; qty: string; total: string };

const ROWS: Row[] = [
  { id: "1", name: "Supplier A (sample)", status: "COMPLIANT", qty: "40.0000", total: "610900.0000" },
  {
    id: "2",
    name: "Supplier B with a deliberately very long registered company name, GmbH & Co. KG (sample)",
    status: "NON_COMPLIANT",
    qty: "1250.5000",
    total: "12345678.9050",
  },
];

/** Showcase of components/ui with made-up sample values. Not linked from the app. */
export default function UiPage() {
  const { locale, toggleLocale } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const [tab, setTab] = useState<"one" | "two" | "three">("one");
  const [dialog, setDialog] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);

  const columns: Column<Row>[] = [
    { key: "name", header: "Supplier", cell: (r) => <span className="font-medium">{r.name}</span> },
    { key: "status", header: "Status", cell: (r) => <StatusBadge code={r.status} /> },
    { key: "qty", header: "Quantity", numeric: true, cell: (r) => formatQty(r.qty, locale) },
    { key: "total", header: "Landed cost", numeric: true, cell: (r) => formatMoney(r.total, "EUR", locale) },
  ];

  return (
    <main className="mx-auto max-w-4xl space-y-6 px-4 py-6">
      <PageHeader
        title="UI primitives"
        description="Every component in components/ui, in all its states. Sample values only."
        meta={<span className="font-mono">apps/web/src/components/ui</span>}
        actions={
          <>
            <Button onClick={toggleLocale}>{locale === "en" ? "Français" : "English"}</Button>
            <Button iconOnly aria-label="Toggle theme" data-testid="ui-theme-toggle" onClick={toggleTheme}>
              {theme === "dark" ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
            </Button>
          </>
        }
      />

      <Panel title="Button">
        <div className="space-y-3">
          {(["md", "sm"] as const).map((size) => (
            <div key={size} className="flex flex-wrap items-center gap-2">
              {VARIANTS.map((variant) => (
                <Button key={variant} variant={variant} size={size}>
                  {variant}
                </Button>
              ))}
              <Button variant="primary" size={size} loading>
                Saving
              </Button>
              <Button size={size} disabled>
                Disabled
              </Button>
              <Button size={size} iconOnly aria-label="Remove">
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          ))}
        </div>
      </Panel>

      <Panel title="StatusBadge" description="Icon, plain label, and the code in its own element.">
        <div className="flex flex-wrap gap-2">
          {CODES.map((code) => (
            <StatusBadge key={code} code={code} />
          ))}
          <StatusBadge code="IN_REVIEW" showCode />
          <StatusBadge code="PENDING" label="Not screened yet" />
        </div>
      </Panel>

      <Panel title="Field, Input, Select, Textarea">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Reference" hint="As printed on the notice.">
            <Input placeholder="2026/S 001-000001" />
          </Field>
          <Field label="Freight cost" error="Enter an amount, for example 1200.00.">
            <Input defaultValue="abc" inputMode="decimal" />
          </Field>
          <Field label="Incoterm">
            <Select defaultValue="DAP">
              <option>EXW</option>
              <option>DAP</option>
              <option>DDP</option>
            </Select>
          </Field>
          <Field label="Locked">
            <Input disabled value="Read only" readOnly />
          </Field>
          <Field label="Review note" className="sm:col-span-2">
            <Textarea placeholder="Why are you approving this?" />
          </Field>
        </div>
      </Panel>

      <Panel title="DataTable" description={picked ? `Last clicked: ${picked}` : "Click a row, or tab to it."} flush>
        <DataTable caption="Sample suppliers" columns={columns} rows={ROWS} rowKey={(r) => r.id} onRowClick={(r) => setPicked(r.name)} />
      </Panel>

      <Panel title="DataTable, empty" flush>
        <DataTable
          caption="No suppliers"
          columns={columns}
          rows={[]}
          rowKey={(r) => r.id}
          empty={<EmptyState title="No suppliers yet" description="Add one to compare compliance and cost." action={<Button variant="primary">Add supplier</Button>} />}
        />
      </Panel>

      <Panel title="EmptyState, error" flush>
        <EmptyState tone="error" title="Could not load this tender" description="The server took too long to answer. Your data is unchanged." action={<Button>Retry</Button>} />
      </Panel>

      <Panel title="Skeleton">
        <Skeleton lines={3} />
      </Panel>

      <Panel title="Tabs">
        <Tabs
          label="Sample tabs"
          value={tab}
          onChange={setTab}
          items={[
            { id: "one", label: "Demand" },
            { id: "two", label: "Awards" },
            { id: "three", label: "Live" },
          ]}
        >
          <p className="text-sm text-secondary">Selected: {tab}</p>
        </Tabs>
      </Panel>

      <Panel title="Dialog and Drawer">
        <div className="flex flex-wrap gap-2">
          <Button data-testid="ui-open-dialog" onClick={() => setDialog(true)}>
            Open dialog
          </Button>
          <Button data-testid="ui-open-drawer" onClick={() => setDrawer(true)}>
            Open drawer
          </Button>
        </div>
      </Panel>

      <Dialog
        open={dialog}
        onClose={() => setDialog(false)}
        title="Apply this addendum?"
        description="Approved sections will need approval again."
        data-testid="ui-dialog"
        footer={
          <>
            <Button onClick={() => setDialog(false)}>Cancel</Button>
            <Button variant="primary" onClick={() => setDialog(false)}>
              Apply addendum
            </Button>
          </>
        }
      >
        <Field label="Note">
          <Input />
        </Field>
      </Dialog>

      <Drawer open={drawer} onClose={() => setDrawer(false)} title="Calculate landed cost" data-testid="ui-drawer">
        <Field label="Goods value">
          <Input inputMode="decimal" />
        </Field>
      </Drawer>
    </main>
  );
}

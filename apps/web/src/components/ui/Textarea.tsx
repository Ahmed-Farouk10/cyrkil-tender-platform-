"use client";

import type { ComponentProps } from "react";
import { cx } from "./cx";
import { useFieldControl } from "./Field";

export function Textarea(props: ComponentProps<"textarea">) {
  const control = useFieldControl(props);
  return <textarea rows={4} {...props} {...control} className={cx(control.className, "py-2")} />;
}

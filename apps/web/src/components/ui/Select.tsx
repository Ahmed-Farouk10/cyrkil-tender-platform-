"use client";

import type { ComponentProps } from "react";
import { useFieldControl } from "./Field";

export function Select(props: ComponentProps<"select">) {
  const control = useFieldControl(props);
  return <select {...props} {...control} />;
}

"use client";

import type { ComponentProps } from "react";
import { useFieldControl } from "./Field";

export function Input(props: ComponentProps<"input">) {
  const control = useFieldControl(props);
  return <input {...props} {...control} />;
}

import type { InputHTMLAttributes, ReactNode } from "react";

export interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  /** Icon or hint before the input. */
  leading?: ReactNode;
  /** Shortcut or unit after the input, e.g. ⌘K. */
  trailing?: ReactNode;
}

export function TextField({ leading, trailing, className, ...rest }: TextFieldProps) {
  return (
    <label className={className ? `tb-field ${className}` : "tb-field"}>
      {leading}
      <input {...rest} />
      {trailing}
    </label>
  );
}

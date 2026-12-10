import { useId, type InputHTMLAttributes, type ReactNode } from "react";

export interface CheckFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  label: ReactNode;
  /** What ticking it means, beside the label. */
  hint?: ReactNode;
}

/**
 * Something that is so or is not, of several that may all be so (a `SegmentedControl` is one of
 * several): the browser's own checkbox with its label, which is as good to click as the box.
 */
export function CheckField({ label, hint, id, className, ...rest }: CheckFieldProps) {
  const made = useId();
  const fieldId = id ?? made;
  const noteId = `${fieldId}-note`;
  return (
    <div className={className ? `tb-check ${className}` : "tb-check"}>
      <input type="checkbox" id={fieldId} aria-describedby={hint === undefined ? undefined : noteId} {...rest} />
      <label htmlFor={fieldId}>{label}</label>
      {hint !== undefined && (
        <span className="tb-check-hint" id={noteId}>
          {hint}
        </span>
      )}
    </div>
  );
}

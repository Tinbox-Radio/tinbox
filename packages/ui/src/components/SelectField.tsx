import { useId, type ReactNode, type SelectHTMLAttributes } from "react";
import { Icon } from "./Icon.tsx";

export interface SelectFieldProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: ReactNode;
  /** Help that is always there, under the choice. */
  hint?: ReactNode;
  /** What is wrong with the choice. Shown instead of the hint, and read out. */
  error?: ReactNode;
  /** The `<option>`s to choose from. */
  children: ReactNode;
}

/**
 * A labelled choice of one from a list that is too long, or too open, for a `SegmentedControl`:
 * the browser's own select, with its help and what is wrong tied to it as in a `FormField`.
 */
export function SelectField({ label, hint, error, id, className, children, ...rest }: SelectFieldProps) {
  const made = useId();
  const fieldId = id ?? made;
  const noteId = `${fieldId}-note`;
  const wrong = error !== undefined && error !== null && error !== false && error !== "";
  const noted = wrong || hint !== undefined;
  return (
    <div className={className ? `tb-form-field ${className}` : "tb-form-field"}>
      <label className="tb-form-label" htmlFor={fieldId}>
        {label}
      </label>
      <div className="tb-field tb-field-select" data-invalid={wrong ? "" : undefined}>
        <select
          id={fieldId}
          aria-invalid={wrong ? true : undefined}
          aria-describedby={noted ? noteId : undefined}
          {...rest}
        >
          {children}
        </select>
        <Icon name="chevronDown" />
      </div>
      {wrong ? (
        <p className="tb-form-error" id={noteId} role="alert">
          {error}
        </p>
      ) : (
        hint !== undefined && (
          <p className="tb-form-hint" id={noteId}>
            {hint}
          </p>
        )
      )}
    </div>
  );
}

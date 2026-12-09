import { useId, type InputHTMLAttributes, type ReactNode } from "react";

export interface FormFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: ReactNode;
  /** Help that is always there, under the input. */
  hint?: ReactNode;
  /** What is wrong with the value. Shown instead of the hint, and read out. */
  error?: ReactNode;
}

/** A labelled input of a form, with its help and what is wrong with it tied to it for screen readers. */
export function FormField({ label, hint, error, id, className, ...rest }: FormFieldProps) {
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
      <div className="tb-field" data-invalid={wrong ? "" : undefined}>
        <input
          id={fieldId}
          aria-invalid={wrong ? true : undefined}
          aria-describedby={noted ? noteId : undefined}
          {...rest}
        />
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

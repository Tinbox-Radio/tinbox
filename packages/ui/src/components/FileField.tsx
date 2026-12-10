import { useId, type InputHTMLAttributes, type ReactNode } from "react";

export interface FileFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value"> {
  label: ReactNode;
  /** Help that is always there, under the field. */
  hint?: ReactNode;
  /** What is wrong with the file. Shown instead of the hint, and read out. */
  error?: ReactNode;
}

/**
 * A labelled file to send: the browser's own file input drawn as a field, with its help and
 * what is wrong tied to it as in a `FormField`. The browser holds the file; take it from the
 * change event (`event.target.files`), and empty the field by resetting its form.
 */
export function FileField({ label, hint, error, id, className, ...rest }: FileFieldProps) {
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
      <div className="tb-field tb-field-file" data-invalid={wrong ? "" : undefined}>
        <input
          type="file"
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

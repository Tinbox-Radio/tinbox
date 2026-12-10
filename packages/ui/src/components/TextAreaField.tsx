import { useId, type ReactNode, type TextareaHTMLAttributes } from "react";

export interface TextAreaFieldProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: ReactNode;
  /** Help that is always there, under the text. */
  hint?: ReactNode;
  /** What is wrong with the text. Shown instead of the hint, and read out. */
  error?: ReactNode;
}

/**
 * A labelled text of several lines, such as an address or a note: the browser's own textarea,
 * with its help and what is wrong tied to it as in a `FormField`. It starts three lines high
 * (`rows`) and whoever types more pulls it taller.
 */
export function TextAreaField({ label, hint, error, id, className, rows = 3, ...rest }: TextAreaFieldProps) {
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
      <div className="tb-field tb-field-text" data-invalid={wrong ? "" : undefined}>
        <textarea
          id={fieldId}
          rows={rows}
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

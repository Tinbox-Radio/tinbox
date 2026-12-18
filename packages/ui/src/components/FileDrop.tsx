import { useId, useState, type DragEvent, type ReactNode } from "react";

export interface FileDropProps {
  /** What to do, in the middle of the box: "Drop the audio file here". */
  label: ReactNode;
  /** The words of the button that opens the computer's files: "Choose a file". */
  choose: ReactNode;
  /** Help that is always there, under the box. */
  hint?: ReactNode;
  /** What is wrong with the file. Shown instead of the hint, and read out. */
  error?: ReactNode;
  /** The kinds of file offered, as an input's `accept`. */
  accept?: string;
  /** Takes no file while something is under way, such as sending the last one. */
  disabled?: boolean;
  /** One file, dropped on the box or chosen. */
  onFile: (file: File) => void;
  id?: string;
  className?: string;
}

/**
 * One file to send, by dropping it on the box or choosing it from the computer. Unlike the
 * browser's own file input, every word on it is the app's, so it speaks the app's language.
 * The file goes to `onFile` at once; what follows (sending it) is the app's.
 */
export function FileDrop({
  label,
  choose,
  hint,
  error,
  accept,
  disabled = false,
  onFile,
  id,
  className,
}: FileDropProps) {
  const made = useId();
  const fieldId = id ?? made;
  const noteId = `${fieldId}-note`;
  const [over, setOver] = useState(false);
  const wrong = error !== undefined && error !== null && error !== false && error !== "";
  const noted = wrong || hint !== undefined;
  const take = (files: FileList | null) => {
    const file = files?.[0];
    if (file !== undefined && !disabled) onFile(file);
  };
  const dragging = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (!disabled) setOver(true);
  };
  return (
    <div className={className ? `tb-form-field ${className}` : "tb-form-field"}>
      <div
        className="tb-file-drop"
        data-over={over ? "" : undefined}
        data-invalid={wrong ? "" : undefined}
        data-disabled={disabled ? "" : undefined}
        onDragEnter={dragging}
        onDragOver={dragging}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          take(event.dataTransfer.files);
        }}
      >
        <span className="tb-file-drop-label">{label}</span>
        <label className="tb-button" data-size="sm" htmlFor={fieldId} data-disabled={disabled ? "" : undefined}>
          {choose}
        </label>
        <input
          type="file"
          id={fieldId}
          accept={accept}
          disabled={disabled}
          aria-invalid={wrong ? true : undefined}
          aria-describedby={noted ? noteId : undefined}
          onChange={(event) => {
            take(event.target.files);
            // The same file chosen again is another try.
            event.target.value = "";
          }}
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

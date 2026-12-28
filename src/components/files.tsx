import type { ReactNode } from 'react';
import { ACCEPT } from '../state/store.ts';

/** A file picker that looks like a button and works with the keyboard. */
export function FileButton({ onFiles, multiple = true, className = 'btn', children }: { onFiles(files: File[]): void; multiple?: boolean; className?: string; children: ReactNode }) {
  return (
    <label className={`${className} focus-within:outline-3 focus-within:outline-offset-2 focus-within:outline-blue`}>
      {children}
      <input
        type="file"
        className="sr-only"
        accept={ACCEPT}
        multiple={multiple}
        onChange={(e) => {
          onFiles([...(e.target.files ?? [])]);
          e.target.value = ''; // Lets the same file be chosen again.
        }}
      />
    </label>
  );
}

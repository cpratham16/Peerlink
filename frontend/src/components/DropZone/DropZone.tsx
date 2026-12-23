import { useState, useRef } from 'react';
import { Plus } from '../Icons';
import styles from './DropZone.module.css';

export function DropZone({ onFilesSelected }: { onFilesSelected(files: File[]): void }) {
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className={styles.zone} data-dragging={dragging}
      onDragOver={event => { event.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={event => {
        event.preventDefault();
        setDragging(false);
        if (event.dataTransfer.files.length) onFilesSelected(Array.from(event.dataTransfer.files));
      }}>
      <input type="file" multiple hidden ref={input} aria-label="Files to send"
        onChange={event => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = '';
          if (files.length) onFilesSelected(files);
        }} />
      <button type="button" onClick={() => input.current?.click()}>
        <svg className={styles.folder} viewBox="0 0 180 140" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id="front" x1="0" y1="0" x2="0.4" y2="1">
              <stop stopColor="#918BFF"/><stop offset="1" stopColor="#584BE1"/>
            </linearGradient>
          </defs>
          <circle cx="90" cy="70" r="67" fill="currentColor" opacity=".07"/>
          <path d="M14 54h10m-5-5v10m130-33h12m-6-6v12" stroke="#9b92ff" strokeWidth="3" strokeLinecap="round"/>
          <circle cx="157" cy="97" r="3" fill="#9389ff"/>
          <g transform="rotate(-7 90 75)">
            <path d="M34 48a8 8 0 0 1 8-8h32l12 11h47q9 0 9 9v49H34Z" fill="#493AC4"/>
            <rect x="55" y="28" width="70" height="74" rx="6" fill="#CEE1FF" transform="rotate(15 90 65)"/>
            <rect x="52" y="24" width="66" height="74" rx="6" fill="white" stroke="#DAD8FF" strokeWidth="2"/>
            <path d="M65 39h25m-25 10h41m-41 10h33" stroke="#B5B3F6" strokeWidth="4" strokeLinecap="round"/>
            <path d="M33 73q-1-8 8-8h96q8 0 7 8l-5 37q-1 8-9 8H47q-8 0-9-8Z" fill="url(#front)"/>
          </g>
          <path d="M90 103V80m-10 10 10-10 10 10" stroke="white" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
        <span className={styles.title}>{dragging ? 'Release to add files' : 'Drag & drop files here'}</span>
        <span className={styles.hint}>Select one or more files from your device</span>
        <span className="primary"><Plus size={19} />Choose files</span>
      </button>
    </div>
  );
}
